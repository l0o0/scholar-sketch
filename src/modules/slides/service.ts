import {
  attachmentLocation,
  digestJSON,
  encodeBase64,
  itemForRef,
  itemRef,
  makeDirectory,
  prepareAssets,
  randomID,
  readAsset,
  readJSON,
  removeOwnedPaths,
  requireEditable,
  reserveItemKey,
  serialized,
  tryReadJSON,
  writeExclusive,
  writeJSON,
  type PreparedAsset,
  type AssetWriteInput,
} from "../research-package/repository";
import {
  parseStoredAsset,
  ASSET_TYPES,
  ArtifactError,
  hashId,
  invalid,
  parseRef,
  parseSource,
  positiveID,
  record,
  type ArtifactIdentifier,
  type ArtifactSource,
  type AssetInput,
  type StoredAsset,
} from "../research-package/schema";
import {
  markAttachmentForUpload,
  titleSyncNotifierData,
  withAttachmentWrite,
} from "../attachment-sync";
import { writeProtectedFile } from "../file-safety";
import { isSlidesAttachment, SLIDES_MIME_TYPE } from "./detect";
import {
  readSlidePackage,
  readPortableSlideImage,
  writeSlidePackage,
  type SlidePackageTarget,
} from "./package";
import {
  assertPublishedSlideFeedback,
  slideReviewBaseRevisions,
  slideRevisionHasReview,
} from "./review";
import {
  SLIDES_FILENAME,
  SLIDES_LIMITS,
  parseSlideAssetPath,
  inheritSlideVisuals,
  parseSlideDeck,
  parseSlideDeckPreview,
  parseSlideDeckStyle,
  previewSlideDeckStyle,
  parseSlideFeedbackIds,
  parseSlidesRevision,
  patchSlideDeck,
  slideAssetPath,
  slideImagePaths,
  type SlideDeck,
  type SlideDeckStyle,
  type SlidePatch,
  type SlidesRevision,
} from "./schema";

export { isSlidesAttachment, SLIDES_MIME_TYPE, SLIDES_LIMITS };

export interface CreateSlidesOptions extends SlidePackageTarget {
  deck: SlideDeck;
  assets?: AssetWriteInput[];
  source?: ArtifactSource;
}

export interface RestoreSlidesRevisionOptions {
  revisionId: string;
  expectedRevision: string;
}

export type UpdateSlidesOptions = {
  expectedRevision: string;
  assets?: AssetWriteInput[];
  source: ArtifactSource;
  feedbackIds?: string[];
} & ({ deck: SlideDeck; patch?: never } | { deck?: never; patch: SlidePatch });

function incomplete(message: string): never {
  throw new ArtifactError("INCOMPLETE_PACKAGE", message, true);
}

async function safe<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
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
        "Slides changed or are syncing. Read the current revision and retry.",
        true,
      );
    ztoolkit.log("Slides operation failed", error);
    throw new ArtifactError(
      "OPERATION_FAILED",
      "Slides operation could not be completed",
      true,
    );
  }
}

export async function readSlidesItem(
  identifier: ArtifactIdentifier,
): Promise<Zotero.Item> {
  const item =
    typeof identifier === "number"
      ? await Zotero.Items.getAsync(positiveID(identifier, "slides item ID"))
      : await itemForRef(parseRef(identifier));
  if (!item || item.deleted)
    throw new ArtifactError(
      "ITEM_NOT_FOUND",
      "Slides attachment is unavailable",
    );
  if (
    !isSlidesAttachment(item) ||
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
  )
    throw new ArtifactError(
      "UNSUPPORTED_ATTACHMENT",
      "Slides require an imported attachment",
    );
  return item;
}

function mainContent(revision: SlidesRevision) {
  return { ...revision.deck, revision: revision.revision };
}

function revisionFile(directory: string, revision: string) {
  return PathUtils.join(directory, "revisions", `${revision}.json`);
}

function revisionIdOf(path: string) {
  return /[/\\]([a-f0-9]{64})\.json$/.exec(path)?.[1];
}

/**
 * Pruning removes the oldest part of the revision chain. This synced marker
 * names the oldest retained revision, so a missing parent beyond it means
 * pruned history rather than a partially downloaded package.
 */
function historyStartFile(directory: string) {
  return PathUtils.join(directory, "revisions", "history-start.json");
}

async function readHistoryStart(directory: string) {
  const file = await tryReadJSON(historyStartFile(directory));
  if (!file) return undefined;
  try {
    const value = record(
      file.value,
      ["schemaVersion", "revision"],
      "slide history start",
    );
    if (value.schemaVersion !== 1) invalid("slide history start version");
    return hashId(value.revision, "slide history start");
  } catch {
    return incomplete("Slide revision history start is invalid");
  }
}

async function assertDirectory(path: string) {
  if (
    Zotero.File.pathToFile(path).isSymlink() ||
    !(await IOUtils.exists(path)) ||
    (await IOUtils.stat(path)).type !== "directory"
  )
    incomplete("Slides package directory is unavailable");
}

async function readRevision(directory: string, revision: string) {
  await assertDirectory(PathUtils.join(directory, "revisions"));
  const file = revisionFile(directory, hashId(revision, "slides revision"));
  let saved: SlidesRevision;
  try {
    saved = parseSlidesRevision((await readJSON(file)).value);
  } catch (error) {
    if ((error as ArtifactError)?.code === "LIMIT_EXCEEDED") throw error;
    return incomplete("Slides revision is unavailable or invalid");
  }
  const { revision: id, ...body } = saved;
  if (id !== revision || (await digestJSON(body)) !== revision)
    incomplete("Slides revision contents do not match the revision ID");
  return saved;
}

async function readCurrent(item: Zotero.Item) {
  const { directory, path } = await attachmentLocation(item);
  const file = await readJSON(path);
  try {
    const { revision, ...deck } = record(
      file.value,
      ["schemaVersion", "title", "slides", "style", "revision"],
      "stored slides document",
    );
    const current = await readRevision(
      directory,
      hashId(revision, "current slides revision"),
    );
    if (serialized(parseSlideDeck(deck)) !== serialized(current.deck))
      incomplete("Slides document does not match its revision");
    return { current, directory, path, source: file.source };
  } catch (error) {
    if (!(error instanceof ArtifactError) || error.code !== "INVALID_ARGUMENT")
      throw error;
    return incomplete(
      "Import this slide deck as a package before editing, or recover its verified revision",
    );
  }
}

function publicSnapshot(
  item: Zotero.Item,
  {
    revision,
    deck,
    createdAt,
    parentRevision,
    source,
    feedbackIds,
    visualReviewSlideIds,
  }: SlidesRevision,
) {
  return {
    itemID: item.id,
    ref: itemRef(item),
    ...(visualReviewSlideIds && { visualReviewSlideIds }),
    revision,
    deck,
    createdAt,
    parentRevision,
    source,
    feedbackIds,
  };
}

export async function readSlidesSnapshot(item: Zotero.Item, revision?: string) {
  const { current, directory } = await readCurrent(item);
  const snapshot =
    revision === undefined || revision === current.revision
      ? current
      : await readRevision(directory, revision);
  return publicSnapshot(item, snapshot);
}

export type SlidesSnapshot = Awaited<ReturnType<typeof readSlidesSnapshot>> & {
  issue?: "portable" | "damaged";
  styleIssue?: true;
};

async function readViewRevision(item: Zotero.Item, requested?: string) {
  const { directory, path } = await attachmentLocation(item);
  if (requested !== undefined) {
    hashId(requested, "slides revision");
    try {
      return {
        directory,
        snapshot: await readRevision(directory, requested),
        verified: true,
        issue: undefined,
      };
    } catch (error) {
      if (
        !(error instanceof ArtifactError) ||
        error.code !== "INCOMPLETE_PACKAGE"
      )
        throw error;
    }
  }
  const file = await readJSON(path);
  const manifest = record(
    file.value,
    ["schemaVersion", "title", "slides", "style", "revision"],
    "slides document",
  );
  const { revision: pointer, ...deck } = manifest;
  if (typeof pointer === "string" && /^[a-f0-9]{64}$/.test(pointer)) {
    try {
      const snapshot = await readRevision(directory, pointer);
      if (requested !== undefined && requested !== snapshot.revision)
        throw new ArtifactError(
          "REVISION_NOT_FOUND",
          "The requested slide revision is unavailable",
        );
      // The verified immutable copy also covers damage in only one block of
      // the current document. The write path still requires a matching deck.
      let issue: "damaged" | undefined;
      try {
        if (serialized(parseSlideDeck(deck)) !== serialized(snapshot.deck))
          issue = "damaged";
      } catch (error) {
        if (!(error instanceof ArtifactError)) throw error;
        issue = "damaged";
        if (previewSlideDeckStyle(deck.style).styleIssue) {
          const { style: _style, ...content } = snapshot.deck;
          return {
            directory,
            snapshot: { ...snapshot, deck: content },
            verified: true,
            issue,
            styleIssue: true as const,
          };
        }
      }
      return { directory, snapshot, verified: true, issue };
    } catch (error) {
      if (
        !(error instanceof ArtifactError) ||
        error.code !== "INCOMPLETE_PACKAGE"
      )
        throw error;
    }
  }
  const preview = parseSlideDeckPreview(deck);
  const issue =
    pointer !== undefined || preview.damaged
      ? ("damaged" as const)
      : ("portable" as const);
  const snapshot: SlidesRevision = {
    revision: await digestJSON(preview.deck),
    deck: preview.deck,
    createdAt: new Date(
      (await IOUtils.stat(path)).lastModified ?? 0,
    ).toISOString(),
    assets: [],
    feedbackIds: [],
  };
  if (requested !== undefined && requested !== snapshot.revision)
    throw new ArtifactError(
      "REVISION_NOT_FOUND",
      "The requested slide revision is unavailable",
    );
  return {
    directory,
    snapshot,
    verified: false,
    issue,
    styleIssue: preview.styleIssue,
  };
}

async function getSnapshot(
  identifier: ArtifactIdentifier,
  revision?: string,
): Promise<SlidesSnapshot> {
  return safe(async () => {
    const item = await readSlidesItem(identifier);
    const { snapshot, issue, styleIssue } = await readViewRevision(
      item,
      revision,
    );
    return {
      ...publicSnapshot(item, snapshot),
      issue,
      ...(styleIssue && { styleIssue }),
    };
  });
}

async function prepareResources(
  deck: SlideDeck,
  attachments: AssetWriteInput[] = [],
  prior: StoredAsset[] = [],
) {
  const prepared = await prepareAssets(attachments);
  const known = new Map(prior.map((asset) => [slideAssetPath(asset), asset]));
  const names = new Map<string, PreparedAsset>();
  for (const asset of prepared) {
    const descriptor = parseStoredAsset(asset.descriptor);
    const name = parseSlideAssetPath(
      `assets/${descriptor.filename ?? descriptor.id + "." + ASSET_TYPES[descriptor.mimeType]}`,
    );
    if (names.has(name.toLowerCase())) invalid("duplicate slide image names");
    if (
      /^assets\/[a-f0-9]{64}\.[a-z]+$/i.test(name) &&
      name !== slideAssetPath(descriptor)
    )
      invalid("content-addressed slide image filename");
    names.set(name.toLowerCase(), asset);
  }
  const used = new Set<PreparedAsset>();
  const assets = new Map<string, StoredAsset>();
  const resolveImage = (value: string) => {
    const incoming = names.get(value.toLowerCase());
    const asset = incoming?.descriptor ?? known.get(value);
    if (!asset) incomplete("Slides image is missing from the revision");
    if (incoming) used.add(incoming);
    const path = slideAssetPath(asset);
    assets.set(path, {
      id: asset.hash,
      mimeType: asset.mimeType,
      size: asset.size,
      hash: asset.hash,
    });
    return path;
  };
  const slides = deck.slides.map((slide) => ({
    ...slide,
    blocks: slide.blocks.map((block) =>
      block.type === "image"
        ? { ...block, asset: resolveImage(block.asset) }
        : block,
    ),
    ...(slide.overlays && {
      overlays: slide.overlays.map((o) =>
        o.type === "image" ? { ...o, asset: resolveImage(o.asset) } : o,
      ),
    }),
  }));
  if (used.size !== prepared.length) invalid("unreferenced slide image");
  return { deck: { ...deck, slides }, assets: [...assets.values()], prepared };
}

async function buildRevision(
  deck: SlideDeck,
  assets: StoredAsset[],
  source?: ArtifactSource,
  parentRevision?: string,
  feedbackIds: string[] = [],
  visualReviewSlideIds?: string[],
) {
  const body = {
    ...(parentRevision ? { parentRevision } : {}),
    createdAt: new Date().toISOString(),
    deck,
    ...(source ? { source } : {}),
    ...(visualReviewSlideIds?.length && { visualReviewSlideIds }),
    feedbackIds,
    assets,
  };
  const revision = await digestJSON(body);
  return parseSlidesRevision({ revision, ...body });
}

async function storedImageBytes(folder: string) {
  let bytes = 0;
  for (const path of await IOUtils.getChildren(folder)) {
    const meta = await IOUtils.stat(path);
    if (meta.type === "regular") bytes += meta.size ?? 0;
  }
  return bytes;
}

/**
 * Frees image quota held only by replaced or pruned revisions. Images of every
 * revision file on disk, including ones this save will retire, and of the
 * revision being written stay. One unreadable revision stops the cleanup
 * because its images are unknown. Runs only when the quota would block a
 * save: until then an open editor's undo can still read a removed image.
 */
async function removeUnreferencedImages(
  directory: string,
  writing: SlidesRevision,
) {
  const referenced = new Set(writing.assets.map(slideAssetPath));
  for (const path of await IOUtils.getChildren(
    PathUtils.join(directory, "revisions"),
  )) {
    const id = revisionIdOf(path);
    if (id === undefined) continue;
    try {
      for (const asset of (await readRevision(directory, id)).assets)
        referenced.add(slideAssetPath(asset));
    } catch (error) {
      ztoolkit.log("Kept slide images: a revision is unreadable", error);
      return false;
    }
  }
  let removed = false;
  for (const path of await IOUtils.getChildren(
    PathUtils.join(directory, "assets"),
  )) {
    const relative = `assets/${PathUtils.filename(path)}`;
    if (
      !/^assets\/[a-f0-9]{64}\.(?:png|jpg|webp)$/.test(relative) ||
      referenced.has(relative)
    )
      continue;
    await IOUtils.remove(path);
    removed = true;
  }
  return removed;
}

async function writeRevision(
  directory: string,
  revision: SlidesRevision,
  prepared: PreparedAsset[],
  created?: string[],
  retiring: ReadonlySet<string> = new Set(),
) {
  const revisions = PathUtils.join(directory, "revisions");
  await makeDirectory(revisions);
  const path = revisionFile(directory, revision.revision);
  const files = await IOUtils.getChildren(revisions);
  const exists = files.includes(path);
  if (
    !exists &&
    files.filter((path) => {
      const id = revisionIdOf(path);
      return id !== undefined && !retiring.has(id);
    }).length >= SLIDES_LIMITS.revisions
  )
    throw new ArtifactError("LIMIT_EXCEEDED", "Slides revision limit reached");
  if (revision.assets.length) {
    const folder = PathUtils.join(directory, "assets");
    await makeDirectory(folder);
    const inputs = new Map(
      prepared.map((asset) => [slideAssetPath(asset.descriptor), asset.bytes]),
    );
    let usedBytes = await storedImageBytes(folder);
    let incoming = 0;
    for (const descriptor of revision.assets) {
      const relative = slideAssetPath(descriptor);
      if (!(await IOUtils.exists(PathUtils.join(directory, relative))))
        incoming += inputs.get(relative)?.length ?? 0;
    }
    if (
      usedBytes + incoming > SLIDES_LIMITS.storedAssetBytes &&
      (await removeUnreferencedImages(directory, revision))
    )
      usedBytes = await storedImageBytes(folder);
    for (const descriptor of revision.assets) {
      const relative = slideAssetPath(descriptor);
      const path = PathUtils.join(folder, relative.slice("assets/".length));
      if (!(await IOUtils.exists(path))) {
        const bytes = inputs.get(relative);
        if (!bytes) incomplete("Slides revision references a missing image");
        usedBytes += bytes.length;
        if (usedBytes > SLIDES_LIMITS.storedAssetBytes)
          throw new ArtifactError(
            "LIMIT_EXCEEDED",
            "Slides stored images exceed the attachment limit",
          );
        await writeExclusive(path, bytes);
        created?.push(path);
      }
      await readAsset(directory, descriptor);
    }
  }
  if (exists) {
    await readRevision(directory, revision.revision);
  } else {
    await writeExclusive(path, new TextEncoder().encode(serialized(revision)));
    created?.push(path);
  }
}

async function creationTarget(options: SlidePackageTarget) {
  const parent =
    options.parentItemID === undefined
      ? undefined
      : await Zotero.Items.getAsync(
          positiveID(options.parentItemID, "presentation parent ID"),
        );
  if (
    options.parentItemID !== undefined &&
    (!parent ||
      parent.deleted ||
      !parent.isRegularItem() ||
      Zotero.ItemTypes.getName(parent.itemTypeID) !== "presentation")
  )
    invalid("presentation parent");
  const libraryID =
    options.libraryID ??
    (parent ? parent.libraryID : Zotero.Libraries.userLibraryID);
  positiveID(libraryID, "slides library ID");
  if (parent && parent.libraryID !== libraryID)
    invalid("slides parent library");
  return { libraryID, parent: parent || undefined };
}

async function createSlides(
  options: CreateSlidesOptions,
  assertAtCommit?: () => void,
  onValidated?: () => void,
) {
  return safe(async () => {
    record(
      options,
      ["deck", "assets", "libraryID", "parentItemID", "source"],
      "slides create options",
    );
    const { libraryID, parent } = await creationTarget(options);
    requireEditable(libraryID);
    const resources = await prepareResources(
      parseSlideDeck(options.deck),
      options.assets,
    );
    const revision = await buildRevision(
      resources.deck,
      resources.assets,
      options.source === undefined ? undefined : parseSource(options.source),
    );
    onValidated?.();
    const key = await reserveItemKey(libraryID);
    const destination = Zotero.Attachments.getStorageDirectoryByLibraryAndKey(
      libraryID,
      key,
    ).path;
    const storageParent = PathUtils.parent(destination)!;
    await makeDirectory(storageParent);
    const staging = await IOUtils.createUniqueDirectory(
      storageParent,
      ".slides-staging",
    );
    let placed = false;
    const item = new Zotero.Item("attachment");
    item.libraryID = libraryID;
    item.key = key;
    try {
      await writeRevision(staging, revision, resources.prepared);
      await writeJSON(
        PathUtils.join(staging, SLIDES_FILENAME),
        mainContent(revision),
      );
      await IOUtils.move(staging, destination, { noOverwrite: true });
      placed = true;
      await Zotero.DB.executeTransaction(async () => {
        requireEditable(libraryID);
        await item.loadPrimaryData(false);
        if (item.id)
          throw new ArtifactError(
            "WRITE_CONFLICT",
            "Slides attachment key is in use",
          );
        let presentation = parent;
        if (
          presentation &&
          (presentation.deleted || !presentation.isEditable())
        )
          throw new ArtifactError(
            "READ_ONLY",
            "Presentation parent is unavailable or read-only",
          );
        if (!presentation) {
          presentation = new Zotero.Item("presentation");
          presentation.libraryID = libraryID;
          presentation.setField("title", revision.deck.title);
          await presentation.save({ skipSelect: true });
        }
        item.parentID = presentation.id;
        item.attachmentLinkMode = Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
        item.attachmentContentType = SLIDES_MIME_TYPE;
        item.attachmentFilename = SLIDES_FILENAME;
        item.attachmentCharset = "utf-8";
        item.setField("title", revision.deck.title);
        assertAtCommit?.();
        await item.save({ skipSelect: true });
        assertAtCommit?.();
      });
      return publicSnapshot(item, revision);
    } catch (error) {
      if (placed && !Zotero.Items.getIDFromLibraryAndKey(libraryID, key))
        await removeOwnedPaths([destination], true);
      throw error;
    } finally {
      await removeOwnedPaths([staging], true);
    }
  });
}

function conflict(revision: string) {
  return new ArtifactError(
    "WRITE_CONFLICT",
    "Slides changed. Read the latest revision and retry.",
    true,
    revision,
  );
}

async function updateSlides(
  identifier: ArtifactIdentifier,
  options: UpdateSlidesOptions,
  assertAtCommit?: () => void,
  onValidated?: (revision: string) => void,
) {
  record(
    options,
    ["expectedRevision", "deck", "patch", "assets", "source", "feedbackIds"],
    "slides update options",
  );
  if ((options.deck === undefined) === (options.patch === undefined))
    invalid("slides update body");
  const source = parseSource(options.source);
  return publishSlideChange(
    identifier,
    { ...options, source },
    (current) => {
      if (options.deck === undefined)
        return patchSlideDeck(current, options.patch);
      const deck = parseSlideDeck(options.deck);
      const old = new Map(current.slides.map((slide) => [slide.id, slide]));
      deck.slides = deck.slides.map((slide) => {
        const previous = old.get(slide.id);
        return previous ? inheritSlideVisuals(previous, slide) : slide;
      });
      if (deck.style === undefined && current.style) deck.style = current.style;
      return deck;
    },
    assertAtCommit,
    "external",
    onValidated,
  );
}

function saveEdits(
  identifier: ArtifactIdentifier,
  options: {
    deck: SlideDeck;
    expectedRevision: string;
    assets?: AssetWriteInput[];
    source: ArtifactSource;
  },
  assertAtCommit?: () => void,
) {
  return publishSlideChange(
    identifier,
    { ...options, source: parseSource(options.source) },
    (current) => {
      const deck = parseSlideDeck(options.deck);
      if (!deck.style && current.style) deck.style = current.style;
      return deck;
    },
    assertAtCommit,
    "local",
  );
}

async function setSlideStyle(
  identifier: ArtifactIdentifier,
  options: { expectedRevision: string; style: SlideDeckStyle | null },
) {
  record(options, ["expectedRevision", "style"], "slides style options");
  const style =
    options.style === null ? null : parseSlideDeckStyle(options.style);
  return publishSlideChange(identifier, options, (current) => {
    const { style: _previous, ...deck } = current;
    return style ? { ...deck, style } : deck;
  });
}

/**
 * Reader autosaves replace the head written earlier by the same editing
 * session, so a long session does not exhaust the synced revision limit.
 * A head that started a history, linked feedback or anchored a review keeps
 * its identity. Clients holding it get the ordinary WRITE_CONFLICT.
 */
async function isReplaceableEditorHead(
  item: Zotero.Item,
  directory: string,
  head: SlidesRevision,
  source: ArtifactSource | undefined,
) {
  if (
    !head.parentRevision ||
    !source ||
    head.source?.agent !== source.agent ||
    head.source.sessionId !== source.sessionId ||
    head.feedbackIds.length ||
    // Its parent was pruned; a replacement would point at a missing file.
    head.revision === (await readHistoryStart(directory))
  )
    return false;
  try {
    return !(await slideRevisionHasReview(item, head.revision));
  } catch (error) {
    // Unreadable review data must not block saving; keep the head instead.
    ztoolkit.log("Could not check slide review before replacing", error);
    return false;
  }
}

/** Pruning frees this many files at once so later saves skip the chain walk. */
const RETAINED_AFTER_PRUNE = SLIDES_LIMITS.revisions - 20;

interface RevisionPrune {
  remove: string[];
  /** Oldest retained chain revision after older chain revisions go. */
  start?: string;
}

/**
 * Makes room for one more revision at the limit. Files outside the current
 * chain go first, then the oldest chain revisions. Revisions that linked
 * feedback or anchor a review stay readable by ID outside the listed history.
 * The head and the new revision's parent always remain.
 */
async function planRevisionPrune(
  item: Zotero.Item,
  directory: string,
  head: SlidesRevision,
  parent: string | undefined,
  replaced: string | undefined,
): Promise<RevisionPrune | undefined> {
  const folder = PathUtils.join(directory, "revisions");
  if (!(await IOUtils.exists(folder))) return undefined;
  const files = (await IOUtils.getChildren(folder))
    .map(revisionIdOf)
    .filter((id): id is string => id !== undefined && id !== replaced);
  if (files.length < SLIDES_LIMITS.revisions) return undefined;
  let referenced: Set<string>;
  try {
    referenced = await slideReviewBaseRevisions(item);
  } catch (error) {
    // Without review data nothing is provably unreferenced.
    ztoolkit.log("Could not read slide review before pruning", error);
    return undefined;
  }
  const chain: SlidesRevision[] = [];
  for await (const revision of sourceRevisions(directory, head))
    chain.push(revision);
  const kept = new Set([
    head.revision,
    ...(parent ? [parent] : []),
    ...referenced,
    ...chain.filter((r) => r.feedbackIds.length).map((r) => r.revision),
  ]);
  const onChain = new Set(chain.map(({ revision }) => revision));
  const target = files.length + 1 - RETAINED_AFTER_PRUNE;
  const remove = files
    .filter((id) => !onChain.has(id) && !kept.has(id))
    .slice(0, target);
  let start: string | undefined;
  const oldestFirst = chain.reverse();
  for (let index = 0; remove.length < target; index++) {
    const { revision } = oldestFirst[index];
    const next = oldestFirst[index + 1];
    if (!next || revision === parent || revision === head.revision) break;
    if (!kept.has(revision)) remove.push(revision);
    start = next.revision;
  }
  if (files.length - remove.length >= SLIDES_LIMITS.revisions) return undefined;
  return { remove, start };
}

/**
 * Runs after publication, only while this revision is still current. The
 * history start is written before older parents disappear. A failure leaves
 * only unreferenced files, which a later prune removes.
 */
async function retireRevisions(
  item: Zotero.Item,
  directory: string,
  published: SlidesRevision,
  replaced: string | undefined,
  prune: RevisionPrune | undefined,
) {
  try {
    // A downloaded package may still use these revisions.
    const { current } = await readCurrent(item);
    if (current.revision !== published.revision) return;
    if (replaced) await IOUtils.remove(revisionFile(directory, replaced));
    if (!prune) return;
    if (prune.start)
      await writeJSON(historyStartFile(directory), {
        schemaVersion: 1,
        revision: prune.start,
      });
    for (const id of prune.remove)
      await IOUtils.remove(revisionFile(directory, id));
  } catch (error) {
    ztoolkit.log("Could not remove retired slide revisions", error);
  }
}

/**
 * Slides whose free layout or overlays need a visual check after this change.
 * External content edits flag a slide; a local edit that changes the slide
 * clears an existing flag.
 */
function visualReviewSlides(
  current: SlidesRevision,
  deck: SlideDeck,
  author: "local" | "external" | undefined,
) {
  const priorSlides = new Map(
    current.deck.slides.map((slide) => [slide.id, slide]),
  );
  return deck.slides
    .filter((slide) => {
      const previous = priorSlides.get(slide.id);
      if (
        !previous ||
        (slide.positioning !== "free" && !slide.overlays?.length)
      )
        return false;
      if (
        author === "external" &&
        serialized(previous.blocks) !== serialized(slide.blocks)
      )
        return true;
      return (
        current.visualReviewSlideIds?.includes(slide.id) &&
        (author !== "local" || serialized(previous) === serialized(slide))
      );
    })
    .map((slide) => slide.id);
}

/**
 * Moves files a failed publication created back into its staging folder.
 * Only the surviving package qualifies: the staged main still exists, the
 * base main is untouched and no independent revision change could have
 * adopted the new immutable resources.
 */
async function withdrawUnpublishedFiles(attempt: {
  created: string[];
  baseline: ReadonlySet<string>;
  staging: string;
  pendingMain: string;
  revisions: string;
  path: string;
  source: string;
}) {
  const { created, baseline, staging, pendingMain, revisions, path, source } =
    attempt;
  try {
    if (!(await IOUtils.exists(pendingMain))) return;
    const independent = (await IOUtils.getChildren(revisions)).filter(
      (file) => !created.includes(file),
    );
    if (
      independent.length !== baseline.size ||
      !independent.every((file) => baseline.has(file)) ||
      (await IOUtils.readUTF8(path)) !== source
    )
      return;
    for (const file of created.reverse()) {
      if (await IOUtils.exists(file)) {
        // A replaced package lacks this unique destination, so
        // rollback cannot move bytes from the downloaded folder.
        await IOUtils.move(
          file,
          PathUtils.join(staging, PathUtils.filename(file)),
          { noOverwrite: true },
        );
      }
    }
  } catch (cleanupError) {
    ztoolkit.log(
      "Could not identify unpublished Slides files for cleanup",
      cleanupError,
    );
  }
}

/** Side effects after publication. Failures are logged, never thrown. */
async function registerPublishedRevision(
  item: Zotero.Item,
  revision: SlidesRevision,
  assertAtCommit?: () => void,
) {
  try {
    await markAttachmentForUpload(item, { packageChanged: true });
  } catch (error) {
    ztoolkit.log("Slide revision saved but upload registration failed", error);
  }
  const title = item.getField("title");
  if (title === revision.deck.title) return;
  try {
    assertAtCommit?.();
    item.setField("title", revision.deck.title);
    await item.saveTx({
      skipSelect: true,
      notifierData: titleSyncNotifierData(item),
    });
  } catch (error) {
    item.setField("title", title);
    ztoolkit.log("Could not update Slides attachment display title", error);
  }
}

async function publishSlideChange(
  identifier: ArtifactIdentifier,
  options: {
    expectedRevision: string;
    assets?: AssetWriteInput[];
    source?: ArtifactSource;
    feedbackIds?: string[];
  },
  change: (current: SlideDeck) => SlideDeck,
  assertAtCommit?: () => void,
  author?: "local" | "external",
  onValidated?: (revision: string) => void,
) {
  return safe(async () => {
    const expected = hashId(
      options.expectedRevision,
      "expected slides revision",
    );
    const item = await readSlidesItem(identifier);
    return withAttachmentWrite(
      item,
      async () => {
        function assertEditable() {
          if (!isSlidesAttachment(item))
            throw new ArtifactError(
              "ITEM_NOT_FOUND",
              "Slides attachment is unavailable",
            );
          requireEditable(item.libraryID);
        }
        assertEditable();
        const { current, directory, path, source } = await readCurrent(item);
        if (current.revision !== expected) throw conflict(current.revision);
        for (const asset of current.assets) await readAsset(directory, asset);
        const next = change(current.deck);
        const feedbackIds =
          options.feedbackIds === undefined
            ? []
            : parseSlideFeedbackIds(options.feedbackIds);
        await assertPublishedSlideFeedback(item, feedbackIds);
        const resources = await prepareResources(
          next,
          options.assets,
          current.assets,
        );
        const visualReview = visualReviewSlides(
          current,
          resources.deck,
          author,
        );
        const replaced =
          author === "local" &&
          (await isReplaceableEditorHead(
            item,
            directory,
            current,
            options.source,
          ))
            ? current
            : undefined;
        const parentRevision = replaced
          ? replaced.parentRevision
          : current.revision;
        const prune = await planRevisionPrune(
          item,
          directory,
          current,
          parentRevision,
          replaced?.revision,
        );
        const retiring = new Set([
          ...(replaced ? [replaced.revision] : []),
          ...(prune?.remove ?? []),
        ]);
        const revision = await buildRevision(
          resources.deck,
          resources.assets,
          options.source,
          parentRevision,
          feedbackIds,
          visualReview,
        );
        onValidated?.(current.revision);
        const staging = await IOUtils.createUniqueDirectory(
          directory,
          ".slides-update",
        );
        const pendingMain = PathUtils.join(staging, SLIDES_FILENAME);
        const revisions = PathUtils.join(directory, "revisions");
        const created: string[] = [];
        let originalRevisions: Set<string> | undefined;
        try {
          const content = serialized(mainContent(revision));
          await IOUtils.writeUTF8(pendingMain, content, { flush: true });
          assertAtCommit?.();
          await writeProtectedFile(
            path,
            content,
            { content: source },
            item,
            () => {
              assertEditable();
              // Zotero can replace the whole attachment while we prepare it.
              // The private staged main then disappears and cannot be moved.
              return IOUtils.move(pendingMain, path, { noOverwrite: false });
            },
            undefined,
            async () => {
              assertEditable();
              if (!(await IOUtils.exists(pendingMain)))
                throw conflict(expected);
              await assertPublishedSlideFeedback(item, feedbackIds);
              originalRevisions = new Set(await IOUtils.getChildren(revisions));
              assertEditable();
              await writeRevision(
                directory,
                revision,
                resources.prepared,
                created,
                retiring,
              );
              assertEditable();
              await readRevision(directory, revision.revision);
              for (const asset of revision.assets)
                await readAsset(directory, asset);
            },
            assertAtCommit,
          );
        } catch (error) {
          const latest = await readCurrent(item).catch(() => undefined);
          if (created.length && originalRevisions && latest?.source === source)
            await withdrawUnpublishedFiles({
              created,
              baseline: originalRevisions,
              staging,
              pendingMain,
              revisions,
              path,
              source,
            });
          if (latest && (error as { code?: string })?.code === "WRITE_CONFLICT")
            throw conflict(latest.current.revision);
          throw error;
        } finally {
          await removeOwnedPaths([staging], true);
        }
        if (retiring.size)
          await retireRevisions(
            item,
            directory,
            revision,
            replaced?.revision,
            prune,
          );
        await registerPublishedRevision(item, revision, assertAtCommit);
        notify(item.id);
        return publicSnapshot(item, revision);
      },
      undefined,
      { waitForSync: false },
    );
  });
}

async function* sourceRevisions(directory: string, current: SlidesRevision) {
  const start = await readHistoryStart(directory);
  const seen = new Set<string>();
  let revision = current;
  for (;;) {
    if (seen.has(revision.revision) || seen.size >= SLIDES_LIMITS.revisions)
      incomplete("Slide revision history is invalid");
    seen.add(revision.revision);
    yield revision;
    if (!revision.parentRevision || revision.revision === start) return;
    revision = await readRevision(directory, revision.parentRevision);
  }
}

async function revisionFromHistory(
  directory: string,
  current: SlidesRevision,
  requested: string,
) {
  for await (const revision of sourceRevisions(directory, current)) {
    if (revision.revision === requested) return revision;
  }
  throw new ArtifactError(
    "REVISION_NOT_FOUND",
    "Historical slide revision is unavailable",
  );
}

function readSourceRevision(itemID: number, revisionId: string) {
  return safe(async () => {
    const requested = hashId(revisionId, "historical slide revision");
    const item = await readSlidesItem(itemID);
    const { current, directory } = await readCurrent(item);
    return publicSnapshot(
      item,
      await revisionFromHistory(directory, current, requested),
    );
  });
}

async function restoreSlidesRevision(
  identifier: ArtifactIdentifier,
  options: RestoreSlidesRevisionOptions,
) {
  return safe(async () => {
    const args = record(
      options,
      ["revisionId", "expectedRevision"],
      "slides restore options",
    );
    const revisionId = hashId(args.revisionId, "historical slide revision");
    const expectedRevision = hashId(
      args.expectedRevision,
      "expected slide revision",
    );
    const item = await readSlidesItem(identifier);
    requireEditable(item.libraryID);
    const { current, directory } = await readCurrent(item);
    if (current.revision !== expectedRevision) throw conflict(current.revision);
    if (revisionId === expectedRevision) invalid("historical slide revision");

    const snapshot = await revisionFromHistory(directory, current, revisionId);
    const assets: AssetInput[] = [];
    for (const asset of snapshot.assets) {
      const { bytes } = await readAsset(directory, asset);
      assets.push({
        id: asset.id,
        mimeType: asset.mimeType,
        base64: encodeBase64(bytes),
      });
    }
    return publishSlideChange(
      item.id,
      {
        expectedRevision,
        assets,
        source: {
          agent: "human",
          sessionId: `restore-${randomID()}`,
          at: new Date().toISOString(),
        },
      },
      () => snapshot.deck,
    );
  });
}

const listeners = new Map<number, Set<() => void>>();

function subscribe(itemID: number, listener: () => void) {
  let subscribers = listeners.get(itemID);
  if (!subscribers) listeners.set(itemID, (subscribers = new Set()));
  const targets = subscribers;
  targets.add(listener);
  return () => {
    targets.delete(listener);
    if (!targets.size && listeners.get(itemID) === targets)
      listeners.delete(itemID);
  };
}

function notify(itemID: number) {
  for (const callback of listeners.get(itemID) ?? []) {
    try {
      callback();
    } catch (error) {
      ztoolkit.log("Slides listener failed", error);
    }
  }
}

function listSlides(options: { libraryID?: number } = {}) {
  return safe(async () => {
    record(options, ["libraryID"], "slides list options");
    const libraryID = positiveID(
      options.libraryID ?? Zotero.Libraries.userLibraryID,
      "slides library ID",
    );
    return (await Zotero.Items.getAll(libraryID))
      .filter(
        (item) =>
          isSlidesAttachment(item) &&
          item.attachmentLinkMode ===
            Zotero.Attachments.LINK_MODE_IMPORTED_FILE,
      )
      .map((item) => ({
        itemID: item.id,
        ref: itemRef(item),
        title: String(item.getField("title")),
        updatedAt: item.dateModified,
      }));
  });
}

async function getSlidesAsset(
  identifier: ArtifactIdentifier,
  relative: string,
  revision?: string,
) {
  return safe(async () => {
    const requested = parseSlideAssetPath(relative);
    const item = await readSlidesItem(identifier);
    const { snapshot, directory, verified } = await readViewRevision(
      item,
      revision,
    );
    if (!verified) {
      if (!slideImagePaths(snapshot.deck).includes(requested))
        throw new ArtifactError(
          "ASSET_NOT_FOUND",
          "The slide deck does not reference the requested image",
        );
      const { bytes, mimeType } = await readPortableSlideImage(
        directory,
        requested,
      );
      return {
        path: requested,
        mimeType,
        size: bytes.length,
        base64: encodeBase64(bytes),
      };
    }
    const descriptor = snapshot.assets.find(
      (asset) => slideAssetPath(asset) === requested,
    );
    if (!descriptor)
      throw new ArtifactError(
        "ASSET_NOT_FOUND",
        "The revision does not contain the requested slide image",
      );
    const { bytes } = await readAsset(directory, descriptor);
    return {
      path: requested,
      mimeType: descriptor.mimeType,
      size: descriptor.size,
      base64: encodeBase64(bytes),
    };
  });
}

/**
 * Reads a content-addressed image by its path alone, for an open editor whose
 * undo history uses an image from a revision a later save replaced or pruned.
 * The SHA-256 in the filename verifies the bytes. Not part of the public API.
 */
async function readStoredSlideImage(
  identifier: ArtifactIdentifier,
  relative: string,
) {
  return safe(async () => {
    const requested = parseSlideAssetPath(relative);
    const [, hash, extension] =
      /^assets\/([a-f0-9]{64})\.([a-z]+)$/.exec(requested) ?? [];
    const mimeType = (
      Object.keys(ASSET_TYPES) as (keyof typeof ASSET_TYPES)[]
    ).find((type) => ASSET_TYPES[type] === extension);
    const item = await readSlidesItem(identifier);
    const { directory } = await readCurrent(item);
    const size =
      hash && mimeType
        ? await IOUtils.stat(PathUtils.join(directory, requested)).then(
            (meta) => (meta.type === "regular" ? meta.size : undefined),
            () => undefined,
          )
        : undefined;
    if (
      !hash ||
      !mimeType ||
      size === undefined ||
      size > SLIDES_LIMITS.imageBytes
    )
      throw new ArtifactError(
        "ASSET_NOT_FOUND",
        "The slide image is no longer stored with this deck",
      );
    const { bytes } = await readAsset(directory, {
      id: hash,
      hash,
      mimeType,
      size,
    });
    return {
      path: requested,
      mimeType,
      size,
      base64: encodeBase64(bytes),
    };
  });
}

async function exportSlidesPackage(
  identifier: ArtifactIdentifier,
  parentDirectory: string,
  revision?: string,
) {
  return safe(async () => {
    const item = await readSlidesItem(identifier);
    const { current, directory } = await readCurrent(item);
    const snapshot =
      revision === undefined || revision === current.revision
        ? current
        : await readRevision(directory, revision);
    const assets = await Promise.all(
      snapshot.assets.map((asset) => readAsset(directory, asset)),
    );
    return {
      ...(await writeSlidePackage(
        parentDirectory,
        item.key,
        snapshot.deck,
        assets,
      )),
      revision: snapshot.revision,
    };
  });
}

async function importSlidesPackage(
  sourcePath: string,
  options: SlidePackageTarget = {},
) {
  return safe(async () => {
    record(options, ["libraryID", "parentItemID"], "slides import options");
    const input = await readSlidePackage(sourcePath);
    return createSlides({ ...options, ...input });
  });
}

async function listSourceRevisions(itemID: number) {
  const item = await readSlidesItem(itemID);
  const { current, directory } = await readCurrent(item);
  // The oldest entry keeps its parent when earlier revisions were pruned.
  const entries: Pick<
    SlidesRevision,
    "revision" | "source" | "createdAt" | "parentRevision"
  >[] = [];
  for await (const {
    revision,
    source,
    createdAt,
    parentRevision,
  } of sourceRevisions(directory, current)) {
    entries.push({ revision, source, createdAt, parentRevision });
  }
  return entries;
}

export const slidesService = {
  create: createSlides,
  read: getSnapshot,
  update: updateSlides,
  saveEdits,
  setStyle: setSlideStyle,
  list: listSlides,
  listSourceRevisions,
  readSourceRevision,
  restoreRevision: restoreSlidesRevision,
  getAsset: getSlidesAsset,
  readStoredImage: readStoredSlideImage,
  importPackage: importSlidesPackage,
  exportPackage: exportSlidesPackage,
  subscribe,
};
