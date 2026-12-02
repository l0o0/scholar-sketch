import { diff } from "@codemirror/merge";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import {
  prepareAssets,
  randomID,
  requireEditable,
  itemRef,
  writeExclusive,
} from "../artifacts/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  positiveID,
  record,
  text,
  type StoredAsset,
} from "../artifacts/schema";
import { readFileVersions } from "../file-safety";
import {
  MAX_CANDIDATES,
  MAX_REPLACEMENT_LENGTH,
  adjacentContext,
  candidateStatus,
  collabConflict,
  editAnchor,
  locateEditAnchor,
  parseCollabAsset,
  parseCollabMode,
  parseCollabSource,
  parseCollabSummary,
  parseFeedbackIds,
  type CollabContribution,
  type CollabMode,
  type CollabState,
  type CollabSuggestion,
  type EditRange,
  type PostCollabSummary,
  type SubmitEdit,
} from "./collab-model";
import {
  assetName,
  absentPromotionAssets,
  finishCollabCommit,
  hasPendingCollabCommit,
  persistCollabJournal,
  prepareCheckpoint,
  finalizeCheckpoint,
  promoteImages,
  readCheckpoint,
  readCheckpointInfo,
  readCollabContent,
  readCollabDocument,
  recoverCollabCommit,
  removeUnusedStaging,
  rollbackCollabCommit,
  stageImages,
  writeCollabDocument,
} from "./collab-storage";
import { validateNewCollabImages } from "./collab-images";
import { withDocumentRangeEdit } from "./collab-transaction";
import { parseMarkdownImages } from "./images/model";
import { assertCleanEditors } from "./live-editors";
import { getManuscriptCitations } from "./paper/citations";
import { reviewService } from "./review";
import { isReviewAttachment } from "./review-identity";
import {
  MAX_REVIEW_MESSAGE_LENGTH,
  MAX_REVIEW_QUOTE_LENGTH,
  locateReviewAnchor,
  reviewRevision,
  type ReviewAnchor,
} from "./review-model";
import { readPublishedReview } from "./review-storage";

const listeners = new Map<number, Set<() => void>>();

function subscribe(itemID: number, listener: () => void) {
  let subscribers = listeners.get(itemID);
  if (!subscribers) listeners.set(itemID, (subscribers = new Set()));
  const current = subscribers;
  current.add(listener);
  return () => {
    current.delete(listener);
    if (!current.size && listeners.get(itemID) === current)
      listeners.delete(itemID);
  };
}

function notify(itemID: number) {
  for (const listener of listeners.get(itemID) ?? []) {
    try {
      listener();
    } catch (error) {
      ztoolkit.log("Markdown collaboration listener failed", error);
    }
  }
}

async function getItem(itemID: number) {
  const item = await Zotero.Items.getAsync(
    positiveID(itemID, "Markdown item ID"),
  );
  if (!item || item.deleted)
    throw new ArtifactError(
      "ITEM_NOT_FOUND",
      "Markdown attachment is unavailable",
    );
  if (!isReviewAttachment(item))
    throw new ArtifactError(
      "UNSUPPORTED_ATTACHMENT",
      "Collaboration requires a stored Markdown attachment",
    );
  return item;
}

async function run<T>(
  itemID: number,
  action: (item: Zotero.Item) => Promise<T>,
) {
  try {
    return await action(await getItem(itemID));
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    if (
      [
        "WRITE_CONFLICT",
        "ATTACHMENT_SYNC_BUSY",
        "ATTACHMENT_SYNC_CONFLICT",
      ].includes((error as { code?: string })?.code ?? "")
    )
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "The attachment changed or is syncing. Reload and try again.",
        true,
      );
    ztoolkit.log("Markdown collaboration operation failed", error);
    throw new ArtifactError(
      "OPERATION_FAILED",
      "Markdown collaboration could not be completed",
      true,
    );
  }
}

function write<T>(itemID: number, action: (item: Zotero.Item) => Promise<T>) {
  return run(itemID, (item) =>
    withAttachmentWrite(
      item,
      async () => {
        requireEditable(item.libraryID);
        await recoverCollabCommit(item);
        const result = await action(item);
        notify(itemID);
        return result;
      },
      undefined,
      { waitForSync: false },
    ),
  );
}

async function readSavedRevisions(item: Zotero.Item) {
  const saved = (await readFileVersions(item))
    .filter((version) => version.kind === "saved")
    .reverse();
  const snapshots = await Promise.all(
    saved.map(async ({ content }) => {
      const doc = content.replace(/\r\n?/g, "\n");
      return { doc, revision: await reviewRevision(doc) };
    }),
  );
  return snapshots;
}

function checkRevision(expectedRevision: string, revision: string) {
  if (hashId(expectedRevision, "expected Markdown revision") !== revision)
    throw collabConflict(revision);
}

function mapEditRange(
  doc: string,
  anchor: ReviewAnchor,
  changes: ReturnType<typeof diff>,
): EditRange | null {
  let offset = 0;
  for (const change of changes) {
    if (
      change.fromA >= anchor.to &&
      (anchor.from !== anchor.to || change.fromA > anchor.to)
    )
      break;
    if (change.toA <= anchor.from && change.fromA < anchor.from) {
      offset = change.toB - change.toA;
      continue;
    }
    // An insertion at an endpoint is ambiguous for a point anchor.
    if (
      anchor.from !== anchor.to &&
      change.fromA === anchor.from &&
      change.toA === anchor.from
    ) {
      offset = change.toB - change.toA;
      continue;
    }
    return null;
  }
  const from = anchor.from + offset;
  const to = anchor.to + offset;
  return doc.slice(from, to) === anchor.quote ? { from, to } : null;
}

type Snapshot = { doc: string; revision: string };

function rangeLocator(doc: string, revision: string, snapshots: Snapshot[]) {
  const revisions = new Map(
    snapshots.map((snapshot) => [snapshot.revision, snapshot.doc]),
  );
  const changes = new Map<string, ReturnType<typeof diff>>();
  return (anchor: ReviewAnchor, baseRevision: string) => {
    const base = revisions.get(baseRevision);
    if (baseRevision === revision || base === undefined)
      return locateEditAnchor(doc, anchor, baseRevision === revision);
    let mapping = changes.get(baseRevision);
    if (!mapping) {
      mapping = diff(base, doc, { scanLimit: 1000, timeout: 25 });
      changes.set(baseRevision, mapping);
    }
    return base.slice(anchor.from, anchor.to) === anchor.quote
      ? mapEditRange(doc, anchor, mapping)
      : null;
  };
}

// Editor refreshes reuse only the snapshots required by active review records
// until the saved document or the set of relevant baselines changes.
const cachedStateHistory = new WeakMap<
  Zotero.Item,
  {
    savedRevision: string;
    keys: string;
    snapshots: Promise<Snapshot[]>;
  }
>();

function stateSnapshots(
  item: Zotero.Item,
  savedRevision: string,
  revisions: Set<string>,
) {
  const keys = [...revisions].sort().join(":");
  const cached = cachedStateHistory.get(item);
  if (cached?.savedRevision === savedRevision && cached.keys === keys)
    return cached.snapshots;
  const snapshots = readSavedRevisions(item).then((rows) =>
    rows.filter((row) => revisions.has(row.revision)),
  );
  const entry = { savedRevision, keys, snapshots };
  cachedStateHistory.set(item, entry);
  void snapshots.catch(() => {
    if (cachedStateHistory.get(item) === entry) cachedStateHistory.delete(item);
  });
  return snapshots;
}

async function recoverIfPending(item: Zotero.Item) {
  if (!(await hasPendingCollabCommit(item))) return;
  await withAttachmentWrite(item, () => recoverCollabCommit(item), undefined, {
    waitForSync: false,
  });
}

async function getState(
  itemID: number,
  editorDoc?: string,
  includeContributionRanges = true,
): Promise<CollabState> {
  return run(itemID, async (item) => {
    await recoverIfPending(item);
    const { data } = await readCollabDocument(item);
    const checkpoint = await readCheckpointInfo(item, data.checkpointId);
    const revisions = new Set([
      ...data.suggestions
        .filter((item) => item.status === "pending")
        .map((item) => item.baseRevision),
      ...(includeContributionRanges
        ? data.contributions
            .filter((item) => !item.reverted)
            .map((item) => item.afterRevision)
        : []),
    ]);
    const saved = revisions.size ? await readCollabContent(item) : "";
    const doc = editorDoc ?? saved;
    const savedRevision = revisions.size ? await reviewRevision(saved) : "";
    const revision =
      doc !== saved && revisions.size
        ? await reviewRevision(doc)
        : savedRevision;
    revisions.delete(revision);
    revisions.delete(savedRevision);
    const snapshots = revisions.size
      ? await stateSnapshots(item, savedRevision, revisions)
      : [];
    const locate = rangeLocator(doc, revision, [
      ...snapshots,
      { doc: saved, revision: savedRevision },
    ]);
    const lookups = new Map<
      string,
      ReturnType<typeof getManuscriptCitations>
    >();
    const suggestions = await Promise.all(
      data.suggestions.map(async (suggestion) => {
        const range =
          suggestion.status === "pending"
            ? locate(suggestion.anchor, suggestion.baseRevision)
            : null;
        return {
          ...suggestion,
          range,
          stale: suggestion.status === "pending" && !range,
          candidates: await Promise.all(
            suggestion.candidates.map(async (candidate) => {
              if (candidate.status !== "pending")
                return { ...candidate, citations: [] };
              let citations = lookups.get(candidate.replacement);
              if (!citations) {
                citations = getManuscriptCitations(candidate.replacement);
                lookups.set(candidate.replacement, citations);
              }
              return { ...candidate, citations: await citations };
            }),
          ),
        };
      }),
    );
    return {
      mode: data.mode,
      origin: data.origin,
      ...(checkpoint
        ? { checkpoint: { revision: checkpoint.revision, at: checkpoint.at } }
        : {}),
      suggestions,
      contributions: data.contributions.map((contribution) => {
        const range =
          contribution.reverted || !includeContributionRanges
            ? null
            : locate(contribution.anchor, contribution.afterRevision);
        return {
          ...contribution,
          range,
          stale: includeContributionRanges && !contribution.reverted && !range,
        };
      }),
      summaries: data.summaries,
    };
  });
}

function replacedRange(
  doc: string,
  from: number,
  to: number,
  replacement: string,
) {
  return doc.slice(0, from) + replacement + doc.slice(to);
}

function updateImageTargets(
  content: string,
  transform: (target: string) => string,
) {
  let result = content;
  for (const image of parseMarkdownImages(content).reverse()) {
    if (!image.source.startsWith("review/")) continue;
    const whole = content.slice(image.from, image.to);
    const target = image.source;
    // Accept inline Markdown image destinations. Reference definitions and
    // raw HTML have different source spans and are not staging contracts.
    const marker = new RegExp(
      "^(!!?\\[[^\\]\\n]*\\]\\(\\s*<?)" +
        target.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&") +
        "(?=[>\\s)])",
    );
    if (!marker.test(whole)) invalid("staged image reference");
    const replacement = whole.replace(
      marker,
      (_whole, prefix: string) =>
        prefix + transform(target.slice("review/".length)),
    );
    result = result.slice(0, image.from) + replacement + result.slice(image.to);
  }
  return result;
}

async function assertFeedback(item: Zotero.Item, feedbackIds: string[]) {
  if (!feedbackIds.length) return;
  const { threads } = await readPublishedReview(item);
  const published = new Set(
    threads.flatMap((thread) => thread.messages.map((message) => message.id)),
  );
  if (feedbackIds.some((feedbackId) => !published.has(feedbackId)))
    throw new ArtifactError(
      "FEEDBACK_NOT_FOUND",
      "Linked feedback is unavailable or has not been submitted",
    );
}

async function parseEdit(input: SubmitEdit) {
  record(
    input,
    [
      "expectedRevision",
      "from",
      "to",
      "quote",
      "source",
      "feedbackIds",
      "candidates",
      "assets",
      "summary",
    ],
    "suggested edit",
  );
  const { from, to } = input;
  const expectedRevision = hashId(
    input.expectedRevision,
    "expected Markdown revision",
  );
  const source = parseCollabSource(input.source);
  const quote = text(
    input.quote,
    "original edit text",
    MAX_REVIEW_QUOTE_LENGTH,
    true,
  );
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to - from !== quote.length
  )
    invalid("edit range");
  const feedbackIds =
    input.feedbackIds === undefined ? [] : parseFeedbackIds(input.feedbackIds);
  const summaries =
    input.summary === undefined
      ? []
      : [parseCollabSummary({ source, body: input.summary })];
  const assets = await prepareAssets(input.assets ?? []);
  const byId = new Map(
    assets.map((image) => [
      image.descriptor.id,
      parseCollabAsset(image.descriptor),
    ]),
  );
  const allUsed = new Set<StoredAsset>();
  const candidates = array(input.candidates, "candidates", MAX_CANDIDATES).map(
    (input) => {
      const value = record(input, ["replacement", "reason"], "candidate");
      const used = new Set<StoredAsset>();
      const replacement = updateImageTargets(
        text(
          value.replacement,
          "candidate replacement",
          MAX_REPLACEMENT_LENGTH,
          true,
        ).replace(/\r\n?/g, "\n"),
        (target) => {
          const asset = byId.get(target);
          if (!asset) invalid("unprovided suggestion image");
          used.add(asset);
          allUsed.add(asset);
          return "review/" + assetName(asset);
        },
      );
      if (replacement === quote || replacement.length > MAX_REPLACEMENT_LENGTH)
        invalid("candidate replacement");
      return {
        id: randomID(),
        replacement,
        reason: text(
          value.reason,
          "candidate reason",
          MAX_REVIEW_MESSAGE_LENGTH,
        ),
        status: "pending" as const,
        assets: [...used],
      };
    },
  );
  if (!candidates.length || allUsed.size !== assets.length)
    invalid("candidates or unused suggestion images");
  return {
    from,
    to,
    expectedRevision,
    source,
    quote,
    feedbackIds,
    summaries,
    assets,
    candidates,
  };
}

function findSuggestion(
  suggestions: CollabSuggestion[],
  suggestionId: string,
  candidateId: string,
) {
  const suggestion = suggestions.find(
    (entry) => entry.id === id(suggestionId, "suggestion ID"),
  );
  const candidate = suggestion?.candidates.find(
    (entry) => entry.id === id(candidateId, "candidate ID"),
  );
  if (!suggestion || !candidate)
    throw new ArtifactError(
      "INVALID_STATE",
      "Suggestion candidate is unavailable",
    );
  return { suggestion, candidate };
}

function replaceSuggestion(
  suggestions: CollabSuggestion[],
  replacement: CollabSuggestion,
) {
  return suggestions.map((suggestion) =>
    suggestion.id === replacement.id ? replacement : suggestion,
  );
}

function publishReview(
  item: Zotero.Item,
  current: Awaited<ReturnType<typeof readCollabDocument>>,
  next: typeof current.data,
  cleanup: StoredAsset[] = [],
) {
  return writeCollabDocument(item, current.source, next).then(() =>
    removeUnusedStaging(item, cleanup, next),
  );
}

async function applyCandidate(
  item: Zotero.Item,
  current: Awaited<ReturnType<typeof readCollabDocument>>,
  suggestion: CollabSuggestion,
  candidate: CollabSuggestion["candidates"][number],
  anchor: ReviewAnchor,
  revision: string,
  kind: CollabContribution["kind"],
  undoSourceID?: string,
  summaries: typeof current.data.summaries = [],
  assertAtCommit?: () => void,
) {
  const replacement = updateImageTargets(candidate.replacement, (target) => {
    if (!candidate.assets.some((asset) => assetName(asset) === target))
      throw new ArtifactError(
        "INCOMPLETE_PACKAGE",
        "Suggestion image does not match its recorded asset",
      );
    return "assets/" + target;
  });
  await getManuscriptCitations(replacement);
  const candidates = suggestion.candidates.map((entry) => ({
    ...entry,
    status:
      entry.id === candidate.id ? ("accepted" as const) : ("rejected" as const),
  }));
  const suggestions =
    kind === "direct"
      ? current.data.suggestions
      : replaceSuggestion(current.data.suggestions, {
          ...suggestion,
          candidates,
          status: "accepted",
        });
  const contributionID = randomID();
  let contribution: CollabContribution | undefined;
  let journal: Parameters<typeof persistCollabJournal>[1] | undefined;
  let denied = false;
  const result = await withDocumentRangeEdit(item, anchor, replacement, {
    expectedRevision: revision,
    undoSourceID,
    beforeCommit: async ({ before, after, from, revision: afterRevision }) => {
      await validateNewCollabImages(
        item,
        before,
        after,
        new Set(candidate.assets.map((asset) => "assets/" + assetName(asset))),
      );
      contribution = {
        id: contributionID,
        anchor: editAnchor(after, from, from + replacement.length),
        before: anchor.quote,
        replacement,
        source: suggestion.source,
        feedbackIds: suggestion.feedbackIds,
        kind,
        reverted: false,
        beforeRevision: await reviewRevision(before),
        afterRevision,
        ...(kind === "accepted"
          ? { suggestionId: suggestion.id, candidateId: candidate.id }
          : {}),
      };
      journal = {
        before: contribution.beforeRevision,
        after: afterRevision,
        at: new Date().toISOString(),
        uncommitted: await absentPromotionAssets(item, candidate.assets),
        expected: current.source,
        data: {
          ...current.data,
          suggestions,
          summaries: [...current.data.summaries, ...summaries],
          contributions: [...current.data.contributions, contribution],
        },
        assets: candidate.assets,
        cleanup: suggestion.candidates.flatMap((entry) => entry.assets),
      };
      // Reserve sync and provenance before the text may reference new bytes.
      await persistCollabJournal(item, journal);
      await markAttachmentForUpload(item, { packageChanged: true });
      await promoteImages(item, candidate.assets);
    },
    validateCommit: async ({ before, after }) => {
      await validateNewCollabImages(item, before, after);
      return (await readCollabDocument(item)).source === current.source;
    },
    assertAtCommit() {
      try {
        assertAtCommit?.();
      } catch (error) {
        denied = true;
        throw error;
      }
    },
    afterCommit: async () => {
      if (!journal) throw new Error("Missing prepared contribution");
      await finishCollabCommit(item, journal);
    },
  }).catch(async (error) => {
    if (denied && journal) {
      // Revoke landed before the body commit. Clear the prepared transaction
      // directly, including no-op body edits whose two revisions are equal.
      await rollbackCollabCommit(item, journal);
    }
    throw error;
  });
  if (result.kind === "conflict" && journal) {
    if (assertAtCommit && journal.before === journal.after)
      await rollbackCollabCommit(item, journal);
    else await recoverCollabCommit(item);
  }
  return { result, contribution };
}

function submitEdit(
  itemID: number,
  input: SubmitEdit,
  alwaysSuggest = false,
  assertAtCommit?: () => void,
) {
  return write(itemID, async (item) => {
    assertAtCommit?.();
    const edit = await parseEdit(input);
    const [current, doc] = await Promise.all([
      readCollabDocument(item),
      readCollabContent(item),
    ]);
    const revision = await reviewRevision(doc);
    checkRevision(edit.expectedRevision, revision);
    if (edit.to > doc.length || doc.slice(edit.from, edit.to) !== edit.quote)
      throw collabConflict(
        revision,
        "The supplied range no longer matches its Markdown revision.",
      );
    const suggestion: CollabSuggestion = {
      id: randomID(),
      anchor: editAnchor(doc, edit.from, edit.to),
      baseRevision: edit.expectedRevision,
      source: edit.source,
      feedbackIds: edit.feedbackIds,
      candidates: edit.candidates,
      status: "pending",
    };
    await assertFeedback(item, edit.feedbackIds);
    await Promise.all(
      edit.candidates.map((candidate) =>
        getManuscriptCitations(candidate.replacement),
      ),
    );
    for (const candidate of edit.candidates) {
      await validateNewCollabImages(
        item,
        doc,
        replacedRange(doc, edit.from, edit.to, candidate.replacement),
        new Set(candidate.assets.map((asset) => "review/" + assetName(asset))),
      );
    }
    const assets = edit.assets.map(({ descriptor }) => descriptor);
    const assertCurrent = async () =>
      checkRevision(
        revision,
        await reviewRevision(await readCollabContent(item)),
      );
    try {
      // Reserve an upload before staged bytes become visible in the package.
      if (assets.length)
        await markAttachmentForUpload(item, { packageChanged: true });
      await stageImages(item, edit.assets);
      if (
        !alwaysSuggest &&
        current.data.mode === "auto" &&
        edit.candidates.length === 1
      ) {
        const { result, contribution } = await applyCandidate(
          item,
          current,
          suggestion,
          edit.candidates[0],
          suggestion.anchor,
          revision,
          "direct",
          undefined,
          edit.summaries,
          assertAtCommit,
        );
        if (result.kind === "committed" && contribution) {
          return {
            kind: "applied" as const,
            revision: result.revision,
            contribution,
          };
        }
        await assertCurrent();
        // A last-moment prepared-then-aborted edit may have cleaned staging.
        await stageImages(item, edit.assets);
      }
      await writeCollabDocument(
        item,
        current.source,
        {
          ...current.data,
          suggestions: [...current.data.suggestions, suggestion],
          summaries: [...current.data.summaries, ...edit.summaries],
        },
        assertCurrent,
        assertAtCommit,
      );
      return { kind: "suggestion" as const, revision, suggestion };
    } catch (error) {
      if (assets.length) {
        try {
          // A prepared body transaction owns its staged bytes until recovery.
          if (!(await hasPendingCollabCommit(item))) {
            const { data } = await readCollabDocument(item);
            await removeUnusedStaging(item, assets, data);
          }
        } catch (cleanupError) {
          ztoolkit.log(
            "Could not clear unpublished suggestion images",
            cleanupError,
          );
        }
      }
      throw error;
    }
  });
}

function acceptCandidate(
  itemID: number,
  suggestionId: string,
  candidateId: string,
  undoSourceID?: string,
) {
  return write(itemID, async (item) => {
    const current = await readCollabDocument(item);
    id(suggestionId, "suggestion ID");
    id(candidateId, "candidate ID");
    const previous = current.data.contributions.find(
      (entry) =>
        entry.suggestionId === suggestionId &&
        entry.candidateId === candidateId,
    );
    // A successful earlier acceptance remains recorded across text undo or
    // a concurrent change to the suggestion state.
    if (previous) return previous;
    const { suggestion, candidate } = findSuggestion(
      current.data.suggestions,
      suggestionId,
      candidateId,
    );
    if (candidate.status === "accepted") {
      const prior = current.data.contributions.find(
        (entry) =>
          entry.suggestionId === suggestion.id &&
          entry.candidateId === undefined,
      );
      if (!prior)
        throw new ArtifactError(
          "INCOMPLETE_PACKAGE",
          "Accepted suggestion contribution is unavailable",
        );
      return prior;
    }
    if (suggestion.status !== "pending" || candidate.status !== "pending")
      throw new ArtifactError(
        "INVALID_STATE",
        "Suggestion candidate is no longer pending",
      );
    const doc = await readCollabContent(item);
    const revision = await reviewRevision(doc);
    const snapshots =
      revision === suggestion.baseRevision
        ? []
        : await readSavedRevisions(item);
    const range = rangeLocator(
      doc,
      revision,
      snapshots,
    )(suggestion.anchor, suggestion.baseRevision);
    if (!range)
      throw collabConflict(revision, "The suggestion target has changed.");
    const { result, contribution } = await applyCandidate(
      item,
      current,
      suggestion,
      candidate,
      editAnchor(doc, range.from, range.to),
      revision,
      "accepted",
      undoSourceID,
    );
    if (result.kind === "conflict")
      throw collabConflict(await reviewRevision(await readCollabContent(item)));
    if (!contribution) throw new Error("Missing committed contribution");
    return contribution;
  });
}

function rejectCandidate(
  itemID: number,
  suggestionId: string,
  candidateId: string,
) {
  return write(itemID, async (item) => {
    const current = await readCollabDocument(item);
    const { suggestion, candidate } = findSuggestion(
      current.data.suggestions,
      suggestionId,
      candidateId,
    );
    if (candidate.status === "rejected") return suggestion;
    if (candidate.status !== "pending")
      throw new ArtifactError(
        "INVALID_STATE",
        "Suggestion was already accepted",
      );
    const candidates = suggestion.candidates.map((entry) =>
      entry.id === candidate.id
        ? { ...entry, status: "rejected" as const }
        : entry,
    );
    const next = {
      ...suggestion,
      candidates,
      status: candidateStatus(candidates),
    };
    await publishReview(
      item,
      current,
      {
        ...current.data,
        suggestions: replaceSuggestion(current.data.suggestions, next),
      },
      candidate.assets,
    );
    return next;
  });
}

function setMode(itemID: number, mode: CollabMode) {
  return write(itemID, async (item) => {
    parseCollabMode(mode);
    const current = await readCollabDocument(item);
    if (mode === current.data.mode) return mode;
    let assertCurrent: (() => Promise<void>) | undefined;
    let checkpointId = current.data.checkpointId;
    let finalizeId: string | undefined;
    if (mode === "auto") {
      const doc = await readCollabContent(item);
      const revision = await reviewRevision(doc);
      assertCurrent = async () => {
        if ((await readCollabContent(item)) !== doc)
          throw collabConflict(revision);
        await assertCleanEditors(item, doc);
      };
      await assertCleanEditors(item, doc, true);
      await assertCurrent();
      const prepared = await prepareCheckpoint(
        item,
        {
          revision,
          at: new Date().toISOString(),
          content: doc,
        },
        checkpointId,
      );
      checkpointId = prepared.id;
      if (prepared.prepared) finalizeId = prepared.id;
    }
    await writeCollabDocument(
      item,
      current.source,
      { ...current.data, checkpointId, mode },
      assertCurrent,
    );
    if (finalizeId !== undefined) {
      try {
        await finalizeCheckpoint(item, finalizeId);
      } catch (error) {
        // The sidecar committed the pin. Its staged local bytes remain
        // authoritative until the checkpoint can be finalized.
        ztoolkit.log("Markdown checkpoint finalization deferred", error);
      }
    }
    return mode;
  });
}

function restoreCheckpoint(
  itemID: number,
  expectedRevision: string,
  undoSourceID?: string,
  checkpointRevision?: string,
) {
  return write(itemID, async (item) => {
    const [{ data }, doc] = await Promise.all([
      readCollabDocument(item),
      readCollabContent(item),
    ]);
    const checkpoint = await readCheckpoint(item, data.checkpointId);
    if (!checkpoint)
      throw new ArtifactError(
        "REVISION_NOT_FOUND",
        "Human checkpoint is unavailable",
      );
    const revision = await reviewRevision(doc);
    checkRevision(expectedRevision, revision);
    if (
      checkpointRevision !== undefined &&
      hashId(checkpointRevision, "checkpoint revision") !== checkpoint.revision
    )
      throw collabConflict(
        revision,
        "The human checkpoint changed. Open the new checkpoint before restoring it.",
      );
    if (revision === checkpoint.revision) return { revision };
    const result = await withDocumentRangeEdit(
      item,
      { from: 0, to: doc.length, quote: doc },
      checkpoint.content,
      { expectedRevision: revision, undoSourceID },
    );
    if (result.kind === "conflict")
      throw collabConflict(await reviewRevision(await readCollabContent(item)));
    return { revision: result.revision };
  });
}

function revertContribution(
  itemID: number,
  contributionId: string,
  undoSourceID?: string,
) {
  return write(itemID, async (item) => {
    const [current, doc] = await Promise.all([
      readCollabDocument(item),
      readCollabContent(item),
    ]);
    const contribution = current.data.contributions.find(
      (entry) => entry.id === id(contributionId, "contribution ID"),
    );
    if (!contribution)
      throw new ArtifactError("INVALID_STATE", "Contribution is unavailable");
    if (contribution.reverted) return contribution;
    const revision = await reviewRevision(doc);
    const snapshots =
      revision === contribution.afterRevision
        ? []
        : await readSavedRevisions(item);
    const range = rangeLocator(
      doc,
      revision,
      snapshots,
    )(contribution.anchor, contribution.afterRevision);
    if (!range)
      throw collabConflict(revision, "The AI contribution has since changed.");
    const reverted = { ...contribution, reverted: true };
    const data = {
      ...current.data,
      contributions: current.data.contributions.map((entry) =>
        entry.id === reverted.id ? reverted : entry,
      ),
    };
    let journal: Parameters<typeof persistCollabJournal>[1] | undefined;
    const result = await withDocumentRangeEdit(
      item,
      editAnchor(doc, range.from, range.to),
      contribution.before,
      {
        expectedRevision: revision,
        undoSourceID,
        beforeCommit: async ({ before, revision: after }) => {
          journal = {
            before: await reviewRevision(before),
            after,
            at: new Date().toISOString(),
            uncommitted: [],
            expected: current.source,
            data,
            assets: [],
            cleanup: [],
          };
          await persistCollabJournal(item, journal);
        },
        validateCommit: async () =>
          (await readCollabDocument(item)).source === current.source,
        afterCommit: async () => {
          if (!journal) throw new Error("Missing prepared reversion");
          await finishCollabCommit(item, journal);
        },
      },
    );
    if (result.kind === "conflict") {
      if (journal) await recoverCollabCommit(item);
      throw collabConflict(await reviewRevision(await readCollabContent(item)));
    }
    return reverted;
  });
}

function postSummary(
  itemID: number,
  input: PostCollabSummary,
  assertAtCommit?: () => void,
) {
  return write(itemID, async (item) => {
    assertAtCommit?.();
    record(input, ["expectedRevision", "source", "body"], "session summary");
    const { expectedRevision, ...value } = input;
    const summary = parseCollabSummary(value);
    const [doc, current] = await Promise.all([
      readCollabContent(item),
      readCollabDocument(item),
    ]);
    const revision = await reviewRevision(doc);
    checkRevision(expectedRevision, revision);
    await writeCollabDocument(
      item,
      current.source,
      { ...current.data, summaries: [...current.data.summaries, summary] },
      async () => {
        const latest = await reviewRevision(await readCollabContent(item));
        checkRevision(expectedRevision, latest);
      },
      assertAtCommit,
    );
    return summary;
  });
}

async function getReviewBundle(
  itemID: number,
  sinceRevision?: string,
  publicRead = false,
) {
  return run(itemID, async (item) => {
    // A read-only grant must not recover pending local writes or resolve library
    // items outside the authorized manuscript.
    if (!publicRead) await recoverIfPending(item);
    const [bundle, doc, { data, source }] = await Promise.all([
      reviewService.getReviewBundle(itemID),
      readCollabContent(item),
      readCollabDocument(item),
    ]);
    const revision = await reviewRevision(doc);
    if (bundle.revision !== revision) throw collabConflict(revision);
    const context = await Promise.all(
      bundle.threads.map(async (thread) => {
        const range =
          thread.baseRevision === revision
            ? { from: thread.anchor.from, to: thread.anchor.to }
            : locateReviewAnchor(doc, thread.anchor);
        const adjacent = range
          ? adjacentContext(doc, range.from, range.to)
          : "";
        return {
          threadId: thread.id,
          heading: range
            ? editAnchor(doc, range.from, range.to).heading
            : thread.anchor.heading,
          adjacent,
          citations: publicRead ? [] : await getManuscriptCitations(adjacent),
          range,
        };
      }),
    );
    const baseline =
      sinceRevision === undefined
        ? data.contributions.at(-1)?.afterRevision
        : hashId(sinceRevision, "change baseline revision");
    const changes =
      baseline === undefined
        ? null
        : await humanChanges(
            item,
            { doc, revision },
            baseline,
            data.contributions,
          );
    const [latestDoc, latestData] = await Promise.all([
      readCollabContent(item),
      readCollabDocument(item),
    ]);
    if (
      latestDoc !== doc ||
      latestData.source !== source ||
      (await hasPendingCollabCommit(item))
    )
      throw collabConflict(await reviewRevision(latestDoc));
    // Do not expose private drafts, checkpoints, pending alternatives or their bytes.
    return {
      ...bundle,
      mode: data.mode,
      origin: data.origin,
      context,
      changes,
    };
  });
}

async function humanChanges(
  item: Zotero.Item,
  current: Snapshot,
  baseline: string,
  contributions: CollabContribution[],
) {
  const latest = {
    fromRevision: baseline,
    toRevision: current.revision,
    changes: [] as Array<{
      fromRevision: string;
      toRevision: string;
      from: number;
      to: number;
      deleted: string;
      inserted: string;
    }>,
    available: true,
    truncated: false,
  };
  if (baseline === current.revision) return latest;
  const snapshots = [...(await readSavedRevisions(item)), current];
  // A later repeat of the same revision is the most recent valid baseline.
  const start = snapshots.findLastIndex(
    ({ revision }) => revision === baseline,
  );
  if (start < 0) return { ...latest, available: false };
  const aiTransitions = new Set(
    contributions.map(
      ({ beforeRevision, afterRevision }) => beforeRevision + afterRevision,
    ),
  );
  let remaining = 24_576;
  for (let index = start + 1; index < snapshots.length; index++) {
    const before = snapshots[index - 1];
    const after = snapshots[index];
    if (aiTransitions.has(before.revision + after.revision)) continue;
    for (const change of diff(before.doc, after.doc, {
      scanLimit: 1000,
      timeout: 25,
    })) {
      const deleted = before.doc.slice(change.fromA, change.toA);
      const inserted = after.doc.slice(change.fromB, change.toB);
      if (
        deleted.length + inserted.length > remaining ||
        latest.changes.length >= 100
      )
        return { ...latest, truncated: true };
      remaining -= deleted.length + inserted.length;
      latest.changes.push({
        fromRevision: before.revision,
        toRevision: after.revision,
        from: change.fromA,
        to: change.toA,
        deleted,
        inserted,
      });
    }
  }
  return latest;
}

export const collabService = {
  subscribe,
  getState,
  setMode,
  readCheckpoint(itemID: number) {
    return run(itemID, async (item) => {
      const { data } = await readCollabDocument(item);
      return readCheckpoint(item, data.checkpointId);
    });
  },
  restoreCheckpoint,
  acceptCandidate,
  rejectCandidate,
  revertContribution,
  submitEdit,
  suggest(itemID: number, input: SubmitEdit) {
    return submitEdit(itemID, input, true);
  },
  postSummary,
  getReviewBundle,
  exportAttribution(
    itemID: number,
    destination: string,
    assertCurrent?: () => void,
  ) {
    return run(itemID, async (item) => {
      await recoverIfPending(item);
      const { data } = await readCollabDocument(item);
      const contributions = data.contributions.map((entry) => ({
        id: entry.id,
        source: entry.source,
        kind: entry.kind,
        text: entry.replacement,
        heading: entry.anchor.heading,
        range: { from: entry.anchor.from, to: entry.anchor.to },
        beforeRevision: entry.beforeRevision,
        afterRevision: entry.afterRevision,
        feedbackIds: entry.feedbackIds,
        reverted: entry.reverted,
      }));
      await writeExclusive(
        destination,
        new TextEncoder().encode(
          JSON.stringify(
            {
              schemaVersion: 1,
              target: itemRef(item),
              ...(data.origin
                ? { origin: { source: data.origin, ...data.originLocation } }
                : {}),
              contributions,
            },
            null,
            2,
          ),
        ),
        undefined,
        assertCurrent,
      );
    });
  },
  getPublishedReviewBundle(itemID: number, sinceRevision?: string) {
    return getReviewBundle(itemID, sinceRevision, true);
  },
};
