import { markAttachmentForUpload } from "../attachment-sync";
import { pluginDataDirectory } from "../data-directory";
import {
  attachmentLocation,
  digest,
  makeDirectory,
  readBounded,
  randomID,
  removeOwnedPaths,
  requireEditable,
  serialized,
  tryReadJSON,
  writeExclusive,
  writeJSON,
  type PreparedAsset,
} from "../research-package/repository";
import {
  ASSET_TYPES,
  ArtifactError,
  MAX_ASSETS,
  MAX_PACKAGE_BYTES,
  type ArtifactSource,
  array,
  date,
  hashId,
  id,
  record,
  text,
  type StoredAsset,
} from "../research-package/schema";
import {
  preserveFileDraft,
  readFileVersions,
  writeProtectedFile,
} from "../file-safety";
import {
  newCollabDocument,
  parseCollabAsset,
  parseCollabDocument,
  type CollabCheckpoint,
  type CollabDocument,
  type CollabSuggestion,
} from "./collab-model";
import { referencedAssets } from "./images/model";
import { MAX_REVIEW_JSON_BYTES, reviewRevision } from "./review-model";

const DOCUMENT_FILE = "markdown-collaboration.json";
const MAX_CHECKPOINT_BYTES = 64 * 1024 * 1024;
const MAX_JOURNAL_BYTES = MAX_REVIEW_JSON_BYTES * 3;

export async function readCollabContent(item: Zotero.Item) {
  const { path } = await attachmentLocation(item);
  if (Zotero.File.pathToFile(path).isSymlink())
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown collaboration cannot use a symbolic link",
    );
  return (await IOUtils.readUTF8(path)).replace(/\r\n?/g, "\n");
}

async function checkDirectory(path: string) {
  if (
    (await IOUtils.exists(path)) &&
    (Zotero.File.pathToFile(path).isSymlink() ||
      (await IOUtils.stat(path)).type !== "directory")
  )
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown collaboration directory is invalid",
    );
}

async function reviewDirectory(item: Zotero.Item) {
  const { directory } = await attachmentLocation(item);
  const review = PathUtils.join(directory, "review");
  await checkDirectory(review);
  return review;
}

function localDirectory(item: Zotero.Item) {
  return PathUtils.join(
    pluginDataDirectory(),
    "markdown-collaboration",
    String(item.libraryID),
    id(item.key, "attachment key"),
  );
}

function documentIdentity(item: Zotero.Item) {
  return { libraryID: item.libraryID, key: `${item.key}-collaboration` };
}

export async function readCollabDocument(item: Zotero.Item) {
  const directory = await reviewDirectory(item);
  const file = await tryReadJSON(
    PathUtils.join(directory, DOCUMENT_FILE),
    MAX_REVIEW_JSON_BYTES,
  );
  return {
    data: file ? parseCollabDocument(file.value) : newCollabDocument("human"),
    source: file?.source,
  };
}

/** A candidate can change image syntax outside its recorded context excerpt. */
export async function pendingCollabAssetReferences(
  item: Zotero.Item,
  markdown: string,
): Promise<Set<string> | null> {
  const { data } = await readCollabDocument(item);
  const pending = data.suggestions.filter(({ status }) => status === "pending");
  const retained = new Set<string>();
  if (!pending.length) return retained;

  const content = markdown.replace(/\r\n?/g, "\n");
  const revision = await reviewRevision(content);
  for (const { baseRevision, anchor, candidates } of pending) {
    // A stale or invalid anchor cannot establish that a file is unused.
    if (
      baseRevision !== revision ||
      anchor.to > content.length ||
      content.slice(anchor.from, anchor.to) !== anchor.quote
    )
      return null;

    for (const candidate of candidates) {
      if (candidate.status !== "pending") continue;
      const proposed =
        content.slice(0, anchor.from) +
        candidate.replacement +
        content.slice(anchor.to);
      for (const path of referencedAssets(proposed)) retained.add(path);
    }
  }
  return retained;
}

export async function initializeAutoDraft(
  staging: string,
  content: string,
  origin?: ArtifactSource,
) {
  const normalized = content.replace(/\r\n?/g, "\n");
  const directory = PathUtils.join(staging, "review");
  await makeDirectory(directory);
  await writeJSON(
    PathUtils.join(directory, DOCUMENT_FILE),
    {
      ...newCollabDocument("auto"),
      ...(origin
        ? {
            origin,
            originLocation: {
              revision: await reviewRevision(normalized),
              range: { from: 0, to: normalized.length },
            },
          }
        : {}),
    },
    MAX_REVIEW_JSON_BYTES,
  );
}

export async function writeCollabDocument(
  item: Zotero.Item,
  expected: string | undefined,
  data: CollabDocument,
  assertCurrent?: () => Promise<void>,
  assertAtCommit?: () => void,
) {
  const content = serialized(parseCollabDocument(data), MAX_REVIEW_JSON_BYTES);
  const directory = await reviewDirectory(item);
  const path = PathUtils.join(directory, DOCUMENT_FILE);
  await makeDirectory(directory);
  const current = await tryReadJSON(path, MAX_REVIEW_JSON_BYTES);
  if (current?.source === content) return;
  if (current?.source !== expected)
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Markdown collaboration data changed concurrently",
      true,
    );
  const authorizeReplacement = () => {
    requireEditable(item.libraryID);
    assertAtCommit?.();
  };
  const beforeWrite = async () => {
    await assertCurrent?.();
    authorizeReplacement();
  };
  const identity = documentIdentity(item);
  await beforeWrite();
  await preserveFileDraft(identity, content);
  if (expected === undefined) {
    await writeExclusive(
      path,
      new TextEncoder().encode(content),
      beforeWrite,
      authorizeReplacement,
    );
  } else {
    await writeProtectedFile(
      path,
      content,
      { content: expected },
      identity,
      () => {
        authorizeReplacement();
        return writeJSON(path, data, MAX_REVIEW_JSON_BYTES);
      },
      undefined,
      beforeWrite,
    );
  }
  try {
    await markAttachmentForUpload(item, { packageChanged: true });
  } catch (error) {
    ztoolkit.log(
      "Collaboration data saved but upload registration failed",
      error,
    );
  }
}

type CheckpointInfo = Omit<CollabCheckpoint, "content">;
const checkpointInfo = new WeakMap<
  Zotero.Item,
  { checkpointId?: string; info: CheckpointInfo | null }
>();

export async function readCheckpointInfo(
  item: Zotero.Item,
  checkpointId?: string,
) {
  const known = checkpointInfo.get(item);
  if (known && known.checkpointId === checkpointId) return known.info;
  const checkpoint = await readCheckpoint(item, checkpointId);
  const info = checkpoint && {
    revision: checkpoint.revision,
    at: checkpoint.at,
  };
  checkpointInfo.set(item, { checkpointId, info });
  return info;
}

async function readCheckpointFile(value: unknown): Promise<CollabCheckpoint> {
  const input = record(
    value,
    ["revision", "at", "content"],
    "human checkpoint",
  );
  const content = text(
    input.content,
    "checkpoint content",
    MAX_CHECKPOINT_BYTES,
    true,
  );
  const revision = hashId(input.revision, "checkpoint revision");
  if ((await reviewRevision(content)) !== revision)
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown checkpoint bytes do not match the pinned revision",
    );
  return { revision, at: date(input.at, "checkpoint timestamp"), content };
}

function pendingCheckpointPath(item: Zotero.Item) {
  return PathUtils.join(localDirectory(item), "pending-checkpoint.json");
}

export async function readCheckpoint(
  item: Zotero.Item,
  checkpointId?: string,
): Promise<CollabCheckpoint | null> {
  const file = await tryReadJSON(
    pendingCheckpointPath(item),
    MAX_CHECKPOINT_BYTES,
  );
  if (file && checkpointId !== undefined) {
    const pending = record(
      file.value,
      ["id", "checkpoint"],
      "prepared checkpoint",
    );
    if (pending.id === checkpointId)
      return readCheckpointFile(pending.checkpoint);
  }
  const current = await tryReadJSON(
    PathUtils.join(localDirectory(item), "checkpoint.json"),
    MAX_CHECKPOINT_BYTES,
  );
  return current ? readCheckpointFile(current.value) : null;
}

/** Stage the pin locally. The synced mode change makes it visible by ID. */
export async function prepareCheckpoint(
  item: Zotero.Item,
  checkpoint: CollabCheckpoint,
  currentId?: string,
) {
  const current = await readCheckpoint(item, currentId);
  if (currentId !== undefined) await finalizeCheckpoint(item, currentId);
  if (current?.revision === checkpoint.revision)
    return { id: currentId, prepared: false } as const;
  const id = randomID();
  await makeDirectory(localDirectory(item));
  await writeJSON(
    pendingCheckpointPath(item),
    { id, checkpoint },
    MAX_CHECKPOINT_BYTES,
  );
  return { id, prepared: true } as const;
}

export async function finalizeCheckpoint(
  item: Zotero.Item,
  checkpointId: string,
) {
  const path = pendingCheckpointPath(item);
  const file = await tryReadJSON(path, MAX_CHECKPOINT_BYTES);
  if (!file) return;
  const pending = record(
    file.value,
    ["id", "checkpoint"],
    "prepared checkpoint",
  );
  if (pending.id !== checkpointId) return;
  const checkpoint = await readCheckpointFile(pending.checkpoint);
  await writeJSON(
    PathUtils.join(localDirectory(item), "checkpoint.json"),
    checkpoint,
    MAX_CHECKPOINT_BYTES,
  );
  await removeOwnedPaths([path]);
  checkpointInfo.delete(item);
}

export function assetName(descriptor: StoredAsset) {
  return `${descriptor.hash}.${ASSET_TYPES[descriptor.mimeType].extension}`;
}

async function checkImage(path: string, descriptor: StoredAsset) {
  const bytes = await readBounded(path, descriptor.size);
  if (
    bytes.length !== descriptor.size ||
    (await digest(bytes)) !== descriptor.hash
  )
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown suggestion image bytes do not match their recorded hash",
    );
  return bytes;
}

async function writeImage(path: string, { descriptor, bytes }: PreparedAsset) {
  if (!(await IOUtils.exists(path))) await writeExclusive(path, bytes);
  await checkImage(path, descriptor);
}

export async function stageImages(item: Zotero.Item, images: PreparedAsset[]) {
  if (!images.length) return;
  const directory = await reviewDirectory(item);
  await makeDirectory(directory);
  const newImages = new Map(
    images.map((image) => [assetName(image.descriptor), image]),
  );
  let total = 0;
  for (const path of await IOUtils.getChildren(directory)) {
    const name = PathUtils.filename(path);
    if (!/^[a-f0-9]{64}\.(?:png|jpg|webp)$/.test(name)) continue;
    if (newImages.has(name)) newImages.delete(name);
    const info = await IOUtils.stat(path);
    total += info.size ?? 0;
  }
  for (const { descriptor } of newImages.values()) total += descriptor.size;
  if (total > MAX_PACKAGE_BYTES)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Pending images exceed the Markdown review resource limit",
    );
  for (const image of images) {
    await writeImage(
      PathUtils.join(directory, assetName(image.descriptor)),
      image,
    );
  }
}

export async function absentPromotionAssets(
  item: Zotero.Item,
  images: StoredAsset[],
) {
  if (!images.length) return [];
  const review = await reviewDirectory(item);
  const assets = PathUtils.join(PathUtils.parent(review)!, "assets");
  await checkDirectory(assets);
  const missing: StoredAsset[] = [];
  for (const image of images) {
    const path = PathUtils.join(assets, assetName(image));
    if (!(await IOUtils.exists(path))) missing.push(image);
  }
  return missing;
}

export async function promoteImages(item: Zotero.Item, images: StoredAsset[]) {
  if (!images.length) return;
  const review = await reviewDirectory(item);
  const assets = PathUtils.join(PathUtils.parent(review)!, "assets");
  await checkDirectory(assets);
  await makeDirectory(assets);
  for (const descriptor of images) {
    const name = assetName(descriptor);
    const destination = PathUtils.join(assets, name);
    if (await IOUtils.exists(destination)) {
      await checkImage(destination, descriptor);
      continue;
    }
    const bytes = await checkImage(PathUtils.join(review, name), descriptor);
    await writeImage(destination, { descriptor, bytes });
  }
}

/** Keep an image staged only while a pending candidate uses it. */
export async function removeUnusedStaging(
  item: Zotero.Item,
  images: StoredAsset[],
  data: CollabDocument,
) {
  if (!images.length) return;
  const live = new Set(
    data.suggestions.flatMap((suggestion) =>
      suggestion.candidates.flatMap((candidate) =>
        candidate.status === "pending" ? candidate.assets.map(assetName) : [],
      ),
    ),
  );
  const directory = await reviewDirectory(item);
  const paths = [...new Set(images.map(assetName))]
    .filter((name) => !live.has(name))
    .map((name) => PathUtils.join(directory, name));
  await removeOwnedPaths(paths);
}

interface CollabJournal {
  before: string;
  after: string;
  expected?: string;
  data: CollabDocument;
  at: string;
  uncommitted: StoredAsset[];
  assets: StoredAsset[];
  cleanup: StoredAsset[];
}

function journalPath(item: Zotero.Item) {
  return PathUtils.join(localDirectory(item), "transaction.json");
}

export async function hasPendingCollabCommit(item: Zotero.Item) {
  return IOUtils.exists(journalPath(item));
}

export async function persistCollabJournal(
  item: Zotero.Item,
  journal: CollabJournal,
) {
  serialized(parseCollabDocument(journal.data), MAX_REVIEW_JSON_BYTES);
  await makeDirectory(localDirectory(item));
  await writeJSON(journalPath(item), journal, MAX_JOURNAL_BYTES);
}

function mergeAcceptedCandidate(
  current: CollabSuggestion,
  before: CollabSuggestion,
  committed: CollabSuggestion,
): CollabSuggestion {
  const { status, candidates, ...target } = current;
  const {
    status: priorStatus,
    candidates: priorCandidates,
    ...priorTarget
  } = before;
  if (
    status !== "pending" ||
    priorStatus !== "pending" ||
    JSON.stringify(target) !== JSON.stringify(priorTarget)
  )
    return current;
  const selected = committed.candidates.find(
    (candidate) => candidate.status === "accepted",
  );
  const old = priorCandidates.find(
    (candidate) => candidate.id === selected?.id,
  );
  const existing = candidates.find(
    (candidate) => candidate.id === selected?.id,
  );
  // A concurrent decision on this candidate takes precedence. A decision on
  // an alternative does not invalidate the already-committed selection.
  if (
    !selected ||
    old?.status !== "pending" ||
    !existing ||
    JSON.stringify(existing) !== JSON.stringify(old)
  )
    return current;
  return {
    ...current,
    status: "accepted",
    candidates: candidates.map((candidate) => {
      if (candidate.id === selected.id)
        return { ...candidate, status: "accepted" };
      return candidate.status === "pending"
        ? { ...candidate, status: "rejected" }
        : candidate;
    }),
  };
}

function mergeCollabCommit(
  before: CollabDocument,
  committed: CollabDocument,
  current: CollabDocument,
): CollabDocument {
  const oldSuggestions = new Map(
    before.suggestions.map((entry) => [entry.id, entry]),
  );
  const accepted = new Map(
    committed.suggestions
      .filter(
        (entry) =>
          entry.status === "accepted" &&
          oldSuggestions.get(entry.id)?.status === "pending",
      )
      .map((entry) => [entry.id, entry]),
  );
  const oldContributions = new Map(
    before.contributions.map((entry) => [entry.id, entry]),
  );
  const contributions = new Map(
    current.contributions.map((entry) => [entry.id, entry]),
  );
  for (const entry of committed.contributions) {
    const old = oldContributions.get(entry.id);
    const existing = contributions.get(entry.id);
    if (!old && !existing) contributions.set(entry.id, entry);
    if (old && !old.reverted && entry.reverted)
      contributions.set(entry.id, { ...(existing ?? entry), reverted: true });
  }
  const summaries = current.summaries.slice();
  const existingSummaries = new Set(
    summaries.map((entry) => JSON.stringify(entry)),
  );
  for (const summary of committed.summaries.slice(before.summaries.length)) {
    const key = JSON.stringify(summary);
    if (!existingSummaries.has(key)) {
      summaries.push(summary);
      existingSummaries.add(key);
    }
  }
  return {
    ...current,
    suggestions: current.suggestions.map((entry) => {
      const committed = accepted.get(entry.id);
      const before = oldSuggestions.get(entry.id);
      return before && committed
        ? mergeAcceptedCandidate(entry, before, committed)
        : entry;
    }),
    contributions: [...contributions.values()],
    summaries,
  };
}

export async function finishCollabCommit(
  item: Zotero.Item,
  journal: CollabJournal,
) {
  requireEditable(item.libraryID);
  await promoteImages(item, journal.assets);
  const base =
    journal.expected === undefined
      ? newCollabDocument("human")
      : parseCollabDocument(JSON.parse(journal.expected));
  for (let attempt = 0; ; attempt++) {
    const current = await readCollabDocument(item);
    const data =
      current.source === journal.expected
        ? journal.data
        : mergeCollabCommit(base, journal.data, current.data);
    try {
      await writeCollabDocument(item, current.source, data);
    } catch (error) {
      // A package can change between reading it and the new CAS. Retry with
      // its actual state instead of replaying stale reviews or user decisions.
      const concurrent =
        (error as { code?: string })?.code === "WRITE_CONFLICT" ||
        (error as DOMException)?.name === "NotAllowedError";
      if (
        concurrent &&
        attempt === 0 &&
        (await readCollabDocument(item)).source !== current.source
      )
        continue;
      throw error;
    }
    await removeUnusedStaging(
      item,
      journal.cleanup,
      (await readCollabDocument(item)).data,
    );
    await removeOwnedPaths([journalPath(item)]);
    return;
  }
}

/**
 * Body and sidecars have separate atomic renames. A local write-ahead record
 * distinguishes an interrupted body commit from a failed write. Later normal
 * saves preserve the committed body in file history for crash recovery.
 */
export async function recoverCollabCommit(item: Zotero.Item) {
  const file = await tryReadJSON(journalPath(item), MAX_JOURNAL_BYTES);
  if (!file) return;
  const input = record(
    file.value,
    [
      "before",
      "after",
      "expected",
      "data",
      "at",
      "uncommitted",
      "assets",
      "cleanup",
    ],
    "collaboration transaction",
  );
  const journal: CollabJournal = {
    before: hashId(input.before, "transaction original revision"),
    after: hashId(input.after, "transaction committed revision"),
    expected:
      input.expected === undefined
        ? undefined
        : text(
            input.expected,
            "transaction expected metadata",
            MAX_REVIEW_JSON_BYTES,
          ),
    data: parseCollabDocument(input.data),
    at: date(input.at, "transaction timestamp"),
    uncommitted: array(
      input.uncommitted,
      "transaction new images",
      MAX_ASSETS,
    ).map(parseCollabAsset),
    assets: array(input.assets, "transaction images", MAX_ASSETS).map(
      parseCollabAsset,
    ),
    cleanup: array(
      input.cleanup,
      "transaction staging cleanup",
      MAX_ASSETS * 10,
    ).map(parseCollabAsset),
  };
  const doc = await readCollabContent(item);
  const current = await reviewRevision(doc);
  if (current === journal.after) {
    await finishCollabCommit(item, journal);
    return;
  }
  for (const version of await readFileVersions(item)) {
    if (
      version.kind === "saved" &&
      Date.parse(version.created) >= Date.parse(journal.at) &&
      (await reviewRevision(version.content)) === journal.after
    ) {
      await finishCollabCommit(item, journal);
      return;
    }
  }
  await rollbackCollabCommit(item, journal, doc);
}

export async function rollbackCollabCommit(
  item: Zotero.Item,
  journal: CollabJournal,
  doc?: string,
) {
  if (journal.uncommitted.length) {
    const referenced = new Set(
      referencedAssets(doc ?? (await readCollabContent(item))),
    );
    const assets = PathUtils.join(
      PathUtils.parent(await reviewDirectory(item))!,
      "assets",
    );
    await checkDirectory(assets);
    for (const image of journal.uncommitted) {
      const name = assetName(image);
      if (referenced.has("assets/" + name) || referenced.has(name)) continue;
      const path = PathUtils.join(assets, name);
      if (!(await IOUtils.exists(path))) continue;
      // Never remove a path another writer replaced with different bytes.
      const bytes = await readBounded(path, image.size);
      if (bytes.length === image.size && (await digest(bytes)) === image.hash)
        await IOUtils.remove(path, { ignoreAbsent: true });
    }
  }
  const { data } = await readCollabDocument(item);
  await removeUnusedStaging(item, journal.cleanup, data);
  await removeOwnedPaths([journalPath(item)]);
}
