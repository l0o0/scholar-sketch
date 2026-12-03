import {
  artifactReceipt,
  artifactThreadIds,
  feedbackResolutionGuard,
} from "../mcp/feedback-receipts";
import { createWhiteboardSourceGateway } from "../whiteboard/source-file-open";
import {
  withAttachmentWrite,
  markAttachmentForUpload,
} from "../attachment-sync";
import * as storage from "./repository";
import {
  beginArtifactSave,
  guardArtifactEditLifetime,
  changedExcerpt,
  discardOldArtifactEdits,
  discardArtifactEditsAtRevision,
  MAX_EDIT_TEXT,
  updateArtifactEdit,
  type ArtifactSaveActivity,
} from "./edit-activity";
import {
  readArtifactPins,
  withArtifactPinGuard,
} from "../whiteboard/artifact-revision-pins";
import {
  ARTIFACT_RECOMMENDED_KEEP,
  buildReclaimPlan,
  commitArtifactReclaim,
  listArtifactBackups,
  listPendingArtifactReclaims,
  parseReclaimIDs,
  restoreArtifactBackup,
  type ConfirmReclaimOptions,
  type ReclaimOptions,
} from "./reclaim";
export { ARTIFACT_RECOMMENDED_KEEP };
import {
  ARTIFACT_SCHEMA_VERSION,
  ArtifactError,
  MAX_ASSETS,
  MAX_FEEDBACK,
  MAX_PACKAGE_BYTES,
  MAX_REVISIONS,
  array,
  date,
  feedbackKind,
  hashId,
  id,
  invalid,
  parseAnchor,
  parseBody,
  parseKind,
  parseRef,
  parseSource,
  positiveID,
  record,
  text,
  unique,
  type ArtifactAnchor,
  type ArtifactBody,
  type ArtifactAsset,
  type ArtifactCitation,
  type ArtifactFeedback,
  type ArtifactIdentifier,
  type ArtifactKind,
  type ArtifactManifest,
  type ArtifactRef,
  type ArtifactRevision,
  type ArtifactRevisionInfo,
  type ArtifactSource,
  type ArtifactSummary,
  type AssetInput,
  type StoredAsset,
  type StoredRevision,
} from "./schema";

export interface CreateArtifactOptions {
  title: string;
  kind: ArtifactKind;
  content: unknown;
  source: ArtifactSource;
  assets?: storage.AssetWriteInput[];
  idempotencyKey?: string;
  libraryID?: number;
  parentItemID?: number;
}

export interface RestoreArtifactRevisionOptions {
  revisionId: string;
  expectedRevision: string;
}

export interface AddRevisionOptions {
  expectedRevision: string;
  content: unknown;
  source: ArtifactSource;
  assets?: storage.AssetWriteInput[];
  /** Retain these current resources or promote resources created by putAsset. */
  assetIds?: string[];
}

export interface PreviewRevisionOptions {
  expectedRevision: string;
  source: ArtifactSource;
  sequence: number;
  text: string | null;
  blockId?: string;
}

export interface SaveDraftOptions {
  feedbackId?: string;
  baseRevision: string;
  anchor: ArtifactAnchor;
  kind: ArtifactFeedback["kind"];
  message: string;
  quote?: string;
  parentFeedbackId?: string;
}

export interface ReplyOptions {
  expectedRevision: string;
  message: string;
  source: ArtifactSource;
  suggestedRevision?: string;
}

export interface ListArtifactsOptions {
  libraryID?: number;
  parentItemID?: number;
}

type Snapshot = Awaited<ReturnType<typeof load>>;
type SummaryListener = (summary: ArtifactSummary) => void;

const listeners = new Set<SummaryListener>();
type PreviewRead = { ref: ArtifactRef; observed?: string };
const pendingPreviewReads = new Set<PreviewRead>();
const localWriters = new Map<string, Promise<unknown>>();
const now = () => new Date().toISOString();

export async function artifactOperation<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    const code =
      typeof error === "object" && error && "code" in error
        ? error.code
        : undefined;
    if (
      code === "WRITE_CONFLICT" ||
      code === "ATTACHMENT_SYNC_CONFLICT" ||
      code === "ATTACHMENT_SYNC_BUSY"
    )
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "Artifact changed or is waiting for Zotero sync",
        true,
      );
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
    throw new ArtifactError(
      "OPERATION_FAILED",
      "Artifact operation failed",
      true,
    );
  }
}

async function load(ref: ArtifactIdentifier) {
  const item = await storage.readArtifactItem(ref);
  return await loadItem(item);
}

async function loadItem(item: Zotero.Item) {
  // Library-key lookup can return an item before its title fields are loaded.
  await item.loadDataType("itemData");
  const location = await storage.attachmentLocation(item);
  return {
    item,
    ref: storage.itemRef(item),
    ...location,
    ...(await storage.readManifest(location.path)),
  };
}

function trimPreview(value: string): string {
  return value.trim().replace(/\s+/gu, " ").slice(0, 200);
}

export function projectRevision(
  revision: Pick<StoredRevision, "kind" | "content">,
) {
  if (revision.kind === "report" && "blocks" in revision.content) {
    const block = revision.content.blocks.find(
      (entry) => entry.type === "markdown",
    );
    const table = revision.content.blocks.find(
      (entry) => entry.type === "table",
    );
    return {
      preview: trimPreview(
        block?.markdown ??
          table?.columns.map((column) => column.label).join(" · ") ??
          "",
      ),
      sourceCount: revision.content.sources?.length ?? 0,
    };
  }
  return {
    preview: trimPreview(
      "caption" in revision.content ? (revision.content.caption ?? "") : "",
    ),
    sourceCount: 0,
  };
}

function summary(
  snapshot: Snapshot,
  revision: StoredRevision,
  feedback: readonly ArtifactFeedback[],
): ArtifactSummary {
  return {
    ref: snapshot.ref,
    itemID: snapshot.item.id,
    title: String(snapshot.item.getField("title")) || snapshot.manifest.title,
    kind: snapshot.manifest.kind,
    currentRevision: snapshot.manifest.currentRevision,
    revisionCount: snapshot.manifest.revisions.length,
    updatedAt: revision.createdAt,
    ...projectRevision(revision),
    unresolvedCount: feedback.filter(
      (entry) => entry.state === "submitted" || entry.state === "replied",
    ).length,
  };
}

function observePreviewRevision(ref: ArtifactRef, revision: string) {
  for (const read of pendingPreviewReads) {
    if (sameRef(read.ref, ref)) read.observed = revision;
  }
}

function publish(value: ArtifactSummary) {
  observePreviewRevision(value.ref, value.currentRevision);
  discardOldArtifactEdits(value.ref, value.currentRevision);
  for (const listener of [...listeners]) {
    try {
      listener(value);
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
  return value;
}

function subscribe(listener: SummaryListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function sameRef(a: ArtifactRef, b: ArtifactRef) {
  return (
    a.key === b.key &&
    a.library.type === b.library.type &&
    (a.library.type === "user" ||
      (b.library.type === "group" && a.library.groupID === b.library.groupID))
  );
}

async function readFeedback(snapshot: Snapshot) {
  const result = await storage.readFeedback(snapshot.directory);
  if (
    result.feedback.some(
      (entry) =>
        !sameRef(entry.target, snapshot.ref) ||
        !snapshot.manifest.revisions.includes(entry.baseRevision),
    )
  )
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Artifact feedback targets another revision",
      true,
    );
  return result;
}

async function currentSummary(snapshot: Snapshot) {
  const { revision } = await storage.readRevision(
    snapshot.directory,
    snapshot.manifest,
  );
  const { feedback } = await readFeedback(snapshot);
  return summary(snapshot, revision, feedback);
}

function expected(snapshot: Snapshot, value: unknown) {
  if (hashId(value, "expected revision") !== snapshot.manifest.currentRevision)
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Artifact has a newer revision",
      true,
      snapshot.manifest.currentRevision,
    );
}

async function makeRevision(
  kind: ArtifactKind,
  content: unknown,
  source: ArtifactSource,
  assets: StoredAsset[],
  createdAt: string,
): Promise<StoredRevision> {
  const body = {
    ...parseBody(kind, content, assets),
    createdAt,
    source,
    assets,
  };
  return { ...body, revisionId: await storage.digestJSON(body) };
}

interface CreationEntry {
  fingerprint: string;
  attachmentKey: string;
  createdAt: string;
  parentKey?: string;
  state: "pending" | "done";
}

function parseCreationEntry(value: unknown): CreationEntry {
  const input = record(
    value,
    ["fingerprint", "attachmentKey", "parentKey", "createdAt", "state"],
    "creation record",
  );
  if (input.state !== "pending" && input.state !== "done")
    invalid("creation state");
  const key = (value: unknown) =>
    parseRef({ library: { type: "user" }, key: value }).key;
  return {
    fingerprint: hashId(input.fingerprint, "creation fingerprint"),
    attachmentKey: key(input.attachmentKey),
    parentKey: input.parentKey === undefined ? undefined : key(input.parentKey),
    createdAt: date(input.createdAt, "creation timestamp"),
    state: input.state,
  };
}

async function withLocalWrite<T>(
  address: string | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  if (address === undefined) return await operation();
  const previous = localWriters.get(address) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(operation);
  localWriters.set(address, run);
  try {
    return await run;
  } finally {
    if (localWriters.get(address) === run) localWriters.delete(address);
  }
}

async function create(
  options: CreateArtifactOptions,
  assertAtCommit?: () => void,
  preparedAssets?: storage.PreparedAsset[],
): Promise<ArtifactSummary> {
  const input = record(
    options,
    [
      "title",
      "kind",
      "content",
      "source",
      "assets",
      "idempotencyKey",
      "libraryID",
      "parentItemID",
    ],
    "creation options",
  );
  const title = text(input.title, "title", 300).trim();
  const kind = parseKind(input.kind);
  const source = parseSource(input.source);
  const prepared =
    preparedAssets ?? (await storage.prepareAssets(input.assets ?? []));
  const assets = prepared
    .map((asset) => asset.descriptor)
    .sort((a, b) => a.id.localeCompare(b.id));
  const body = parseBody(kind, input.content, assets);
  const parentItemID =
    input.parentItemID === undefined
      ? undefined
      : positiveID(input.parentItemID, "parent item ID");
  const parentItem =
    parentItemID === undefined
      ? undefined
      : (await Zotero.Items.getAsync(parentItemID)) || undefined;
  if (
    parentItemID !== undefined &&
    (!parentItem || parentItem.deleted || !parentItem.isRegularItem())
  )
    invalid("parent item");
  const libraryID =
    input.libraryID === undefined
      ? (parentItem?.libraryID ?? Zotero.Libraries.userLibraryID)
      : positiveID(input.libraryID, "library ID");
  const library = storage.libraryRef(libraryID);
  if (parentItem && parentItem.libraryID !== libraryID)
    invalid("parent library");

  const key =
    input.idempotencyKey === undefined
      ? undefined
      : text(input.idempotencyKey, "idempotency key", 200);
  const path =
    key === undefined
      ? undefined
      : storage.localPath("create", `${await storage.digestJSON(key)}.json`);
  const fingerprint = await storage.digestJSON({
    title,
    ...body,
    source,
    assets,
    library,
    parentKey: parentItem?.key,
  });

  return await withLocalWrite(path, async () => {
    const saved = path ? await storage.tryReadJSON(path) : undefined;
    let operation = saved ? parseCreationEntry(saved.value) : undefined;
    if (operation && operation.fingerprint !== fingerprint)
      throw new ArtifactError(
        "IDEMPOTENCY_CONFLICT",
        "Idempotency key was used with different parameters",
      );
    if (operation) {
      const ref = { library, key: operation.attachmentKey };
      const item = await storage.itemForRef(ref);
      if (item || operation.state === "done") {
        const result = await currentSummary(await load(ref));
        assertAtCommit?.();
        if (operation.state === "pending" && path)
          await storage.writeJSON(path, { ...operation, state: "done" });
        return result;
      }
    }
    storage.requireEditable(libraryID);

    if (!operation) {
      operation = {
        fingerprint,
        attachmentKey: await storage.reserveItemKey(libraryID),
        parentKey: parentItem
          ? undefined
          : Zotero.Utilities.generateObjectKey(),
        createdAt: now(),
        state: "pending",
      };
      if (path) {
        await storage.makeDirectory(PathUtils.parent(path)!);
        await storage.writeJSON(path, operation);
      }
    }
    const revision = await makeRevision(
      kind,
      body.content,
      source,
      assets,
      operation.createdAt,
    );
    const manifest: ArtifactManifest = {
      schemaVersion: ARTIFACT_SCHEMA_VERSION,
      title,
      kind,
      currentRevision: revision.revisionId,
      revisions: [revision.revisionId],
    };
    const item = await storage.createArtifactItem(
      { libraryID, parentItem, ...operation },
      manifest,
      revision,
      prepared,
      assertAtCommit,
    );
    if (path) await storage.writeJSON(path, { ...operation, state: "done" });
    const snapshot = await loadItem(item);
    return publish(summary(snapshot, revision, []));
  });
}

async function list(options: ListArtifactsOptions = {}) {
  const input = record(options, ["libraryID", "parentItemID"], "list options");
  const libraryID =
    input.libraryID === undefined
      ? Zotero.Libraries.userLibraryID
      : positiveID(input.libraryID, "library ID");
  const parentItemID =
    input.parentItemID === undefined
      ? undefined
      : positiveID(input.parentItemID, "parent item ID");
  const items = (await Zotero.Items.getAll(libraryID)).filter(
    (item) =>
      storage.isArtifactAttachment(item) &&
      item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE &&
      (parentItemID === undefined || item.parentItemID === parentItemID),
  );
  const results: ArtifactSummary[] = [];
  for (const item of items) {
    try {
      results.push(await currentSummary(await loadItem(item)));
    } catch (error) {
      // One not-yet-downloaded or damaged package cannot hide the remaining artifacts.
      if (
        !(error instanceof ArtifactError) ||
        (error.code !== "INCOMPLETE_PACKAGE" && error.code !== "LIMIT_EXCEEDED")
      )
        throw error;
    }
  }
  return results.sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  );
}

async function get(ref: ArtifactIdentifier) {
  return await currentSummary(await load(ref));
}

async function getRevision(
  ref: ArtifactIdentifier,
  revisionId?: string,
): Promise<ArtifactRevision> {
  const snapshot = await load(ref);
  const selected =
    revisionId === undefined ? undefined : hashId(revisionId, "revision ID");
  const { revision, issues } = await storage.readRevision(
    snapshot.directory,
    snapshot.manifest,
    selected,
  );
  return {
    ...revision,
    assets: revision.assets.map(storage.publicAsset),
    issues,
  };
}

async function listRevisions(
  ref: ArtifactIdentifier,
): Promise<ArtifactRevisionInfo[]> {
  const snapshot = await load(ref);
  const history: ArtifactRevisionInfo[] = [];
  for (const revisionId of [...snapshot.manifest.revisions].reverse()) {
    try {
      history.push(
        await storage.readRevisionInfo(
          snapshot.directory,
          snapshot.manifest.kind,
          revisionId,
        ),
      );
    } catch (error) {
      if (!(error instanceof ArtifactError)) throw error;
      Zotero.logError(error);
    }
  }
  return history;
}

const stagedRetentionMs = 7 * 24 * 60 * 60 * 1000;

function stagedDirectory(item: Zotero.Item) {
  return storage.localPath("staged", String(item.libraryID), item.key);
}

function stagedPath(item: Zotero.Item, assetId: string) {
  return PathUtils.join(stagedDirectory(item), `${assetId}.json`);
}

async function stagedAsset(item: Zotero.Item, assetId: string) {
  const file = await storage.tryReadJSON(
    stagedPath(item, assetId),
    storage.MAX_STAGED_JSON_BYTES,
  );
  if (!file)
    throw new ArtifactError(
      "ASSET_NOT_FOUND",
      "Artifact resource is unavailable",
    );
  const prepared = await storage.prepareAsset(file.value);
  if (prepared.descriptor.id !== assetId) invalid("staged resource identity");
  return prepared;
}

async function putAsset(
  ref: ArtifactIdentifier,
  options: Omit<AssetInput, "id">,
): Promise<ArtifactAsset> {
  const input = record(options, ["mimeType", "base64", "filename"], "asset");
  const prepared = await storage.prepareAsset({ ...input, id: "asset" });
  const assetId = await storage.digestJSON({
    hash: prepared.descriptor.hash,
    mimeType: prepared.descriptor.mimeType,
    filename: prepared.descriptor.filename,
  });
  prepared.descriptor.id = assetId;
  const item = await storage.readArtifactItem(ref);
  storage.requireEditable(item.libraryID);

  return await withAttachmentWrite(item, async () => {
    const directory = stagedDirectory(item);
    await storage.makeDirectory(directory);
    const path = stagedPath(item, assetId);
    let size = 0;
    let count = 0;
    const cutoff = Date.now() - stagedRetentionMs;
    for (const entry of await IOUtils.getChildren(directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(PathUtils.filename(entry))) continue;
      const info = await IOUtils.stat(entry);
      if (
        entry !== path &&
        info.lastModified !== undefined &&
        info.lastModified < cutoff
      ) {
        await IOUtils.remove(entry);
        continue;
      }
      if (entry === path) {
        const existing = await stagedAsset(item, assetId);
        if (existing.descriptor.hash !== prepared.descriptor.hash)
          invalid("staged resource checksum");
        await IOUtils.setModificationTime(path, Date.now());
        return storage.publicAsset(prepared.descriptor);
      }
      count++;
      size += info.size ?? 0;
    }
    const json = storage.serialized(
      { ...input, id: assetId },
      storage.MAX_STAGED_JSON_BYTES,
    );
    const maxStagedPackageBytes =
      Math.ceil(MAX_PACKAGE_BYTES / 3) * 4 + MAX_ASSETS * 4096;
    if (
      count >= MAX_ASSETS ||
      size + new TextEncoder().encode(json).byteLength > maxStagedPackageBytes
    )
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Staged artifact resources exceed the limit",
      );
    await storage.writeJSON(
      path,
      { ...input, id: assetId },
      storage.MAX_STAGED_JSON_BYTES,
    );
    return storage.publicAsset(prepared.descriptor);
  });
}

async function loadAsset(
  ref: ArtifactIdentifier,
  assetId: string,
  revisionId?: string,
) {
  const snapshot = await load(ref);
  id(assetId, "asset ID");
  const selected =
    revisionId === undefined ? undefined : hashId(revisionId, "revision ID");
  const { revision } = await storage.readRevision(
    snapshot.directory,
    snapshot.manifest,
    selected,
  );
  const entry = revision.assets.find((asset) => asset.id === assetId);
  if (entry) return await storage.readAsset(snapshot.directory, entry);
  if (revisionId === undefined && /^[a-f0-9]{64}$/.test(assetId))
    return await stagedAsset(snapshot.item, assetId);
  throw new ArtifactError(
    "ASSET_NOT_FOUND",
    "Artifact resource is not part of this revision",
  );
}

async function getAsset(
  ref: ArtifactIdentifier,
  assetId: string,
  revisionId?: string,
) {
  return storage.encodeAsset(await loadAsset(ref, assetId, revisionId));
}

async function exportAsset(
  ref: ArtifactIdentifier,
  assetId: string,
  destinationPath: string,
  revisionId?: string,
  replace = false,
) {
  const { bytes } = await loadAsset(ref, assetId, revisionId);
  if (replace)
    await IOUtils.write(destinationPath, bytes, {
      tmpPath: PathUtils.join(
        PathUtils.parent(destinationPath)!,
        `.artifact-export-${storage.randomID()}.tmp`,
      ),
      flush: true,
    });
  else await storage.writeExclusive(destinationPath, bytes);
}

async function markPublishedPackage(item: Zotero.Item) {
  try {
    await markAttachmentForUpload(item, { packageChanged: true });
  } catch (error) {
    // The committed package is usable. The attachment write gate retries
    // upload registration independently of the expected revision.
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  }
}

async function previewRevision(
  ref: ArtifactIdentifier,
  options: PreviewRevisionOptions,
  assertAtCommit?: () => void,
  owner?: string,
) {
  const input = record(
    options,
    ["expectedRevision", "source", "sequence", "text", "blockId"],
    "edit preview",
  );
  const base = hashId(input.expectedRevision, "expected revision");
  const source = parseSource(input.source);
  const sequence = positiveID(input.sequence, "edit sequence");
  const excerpt =
    input.text === null
      ? null
      : text(input.text, "edit excerpt", MAX_EDIT_TEXT, true);
  const blockId =
    input.blockId === undefined ? undefined : id(input.blockId, "block ID");
  const assertLifetime = guardArtifactEditLifetime();
  const item = await storage.readArtifactItem(ref);
  const target = storage.itemRef(item);
  // Other preview requests can observe a synced manifest without a local
  // publication. An old, delayed file read must not withdraw their new base.
  const read: PreviewRead = { ref: target };
  pendingPreviewReads.add(read);
  try {
    const snapshot = await loadItem(item);
    let current = snapshot.manifest.currentRevision;
    if (read.observed && read.observed !== current) {
      read.observed = undefined;
      current = (await storage.readManifest(snapshot.path)).manifest
        .currentRevision;
      if (read.observed && read.observed !== current)
        throw new ArtifactError(
          "WRITE_CONFLICT",
          "Artifact changed during edit preview",
          true,
        );
    }
    assertAtCommit?.();
    assertLifetime();
    observePreviewRevision(target, current);
    if (current !== base) {
      discardArtifactEditsAtRevision(target, base);
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "Artifact has a newer revision",
        true,
        current,
      );
    }
    if (excerpt !== null) storage.requireEditable(item.libraryID);
    return updateArtifactEdit(
      target,
      owner,
      source,
      base,
      sequence,
      excerpt,
      blockId,
    );
  } finally {
    pendingPreviewReads.delete(read);
  }
}

async function addRevision(
  ref: ArtifactIdentifier,
  options: AddRevisionOptions,
  assertAtCommit?: () => void,
  activeSave?: ArtifactSaveActivity,
) {
  const input = record(
    options,
    ["expectedRevision", "content", "source", "assets", "assetIds"],
    "revision options",
  );
  const base = hashId(input.expectedRevision, "expected revision");
  const source = parseSource(input.source);
  const assertLifetime = guardArtifactEditLifetime();
  const item = await storage.readArtifactItem(ref);
  assertLifetime();
  const activity =
    activeSave ?? beginArtifactSave(storage.itemRef(item), base, source);
  try {
    assertAtCommit?.();
    storage.requireEditable(item.libraryID);
    return await writeRevision(
      item,
      input,
      base,
      source,
      activity,
      assertAtCommit,
    );
  } finally {
    if (!activeSave) activity.finish();
  }
}

async function writeRevision(
  item: Zotero.Item,
  input: Record<string, unknown>,
  base: string,
  source: ArtifactSource,
  activity: ArtifactSaveActivity,
  assertAtCommit?: () => void,
) {
  const supplied = await storage.prepareAssets(input.assets ?? []);
  const assetIds =
    input.assetIds === undefined
      ? undefined
      : unique(
          array(input.assetIds, "retained assets", MAX_ASSETS).map((entry) =>
            id(entry, "asset ID"),
          ),
          (value) => value,
          "duplicate asset ID",
        );
  return await withAttachmentWrite(item, async () => {
    const snapshot = await loadItem(item);
    expected(snapshot, base);
    const { revision: previous, issues } = await storage.readRevision(
      snapshot.directory,
      snapshot.manifest,
    );
    if (issues.length)
      throw new ArtifactError(
        "INCOMPLETE_PACKAGE",
        "Current revision has damaged blocks",
        true,
      );
    const { feedback } = await readFeedback(snapshot);
    if (snapshot.manifest.revisions.length >= MAX_REVISIONS)
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Artifact revision history is full",
      );

    const retained = new Map(previous.assets.map((asset) => [asset.id, asset]));
    const assets = new Map<string, StoredAsset>();
    const prepared = new Map(
      supplied.map((asset) => [asset.descriptor.id, asset]),
    );
    const promoted: string[] = [];
    for (const assetId of assetIds ?? retained.keys()) {
      if (prepared.has(assetId)) continue;
      const existing = retained.get(assetId);
      if (existing) {
        assets.set(assetId, existing);
      } else {
        const asset = await stagedAsset(item, assetId);
        prepared.set(assetId, asset);
        promoted.push(stagedPath(item, assetId));
      }
    }
    for (const asset of prepared.values())
      assets.set(asset.descriptor.id, asset.descriptor);
    const descriptors = [...assets.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    if (
      descriptors.length > MAX_ASSETS ||
      descriptors.reduce((size, entry) => size + entry.size, 0) >
        MAX_PACKAGE_BYTES
    )
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Artifact revision exceeds the resource limit",
      );
    const revision = await makeRevision(
      snapshot.manifest.kind,
      input.content,
      source,
      descriptors,
      now(),
    );
    activity.update(() => changedExcerpt(previous, revision));
    // Validate the package used as the caller's base before publishing a replacement.
    for (const descriptor of previous.assets)
      await storage.readAsset(snapshot.directory, descriptor);
    if (
      storage.serialized({
        content: revision.content,
        source: revision.source,
        assets: revision.assets,
      }) ===
      storage.serialized({
        content: previous.content,
        source: previous.source,
        assets: previous.assets,
      })
    ) {
      assertAtCommit?.();
      return summary(snapshot, previous, feedback);
    }

    const value = await publishRevision(
      snapshot,
      revision,
      [...prepared.values()],
      feedback,
      assertAtCommit,
    );
    await storage.removeOwnedPaths(promoted);
    return value;
  });
}

async function publishRevision(
  snapshot: Snapshot,
  revision: StoredRevision,
  prepared: storage.PreparedAsset[],
  feedback: ArtifactFeedback[],
  assertAtCommit?: () => void,
) {
  const { item } = snapshot;
  const manifest: ArtifactManifest = {
    ...snapshot.manifest,
    currentRevision: revision.revisionId,
    revisions: [...snapshot.manifest.revisions, revision.revisionId],
  };
  const created: string[] = [];
  const stage = await IOUtils.createUniqueDirectory(
    snapshot.directory,
    ".artifact-revision",
  );
  const marker = Zotero.File.pathToFile(stage);
  const ownsPackage = () => marker.exists();
  const assertOwner = () => {
    if (!ownsPackage())
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "The artifact package was replaced",
        true,
      );
  };
  const checkPublication = () => {
    assertOwner();
    storage.requireEditable(item.libraryID);
    assertAtCommit?.();
  };
  try {
    checkPublication();
    await storage.writeRevisionPackage(
      snapshot.directory,
      revision,
      prepared,
      created,
      undefined,
      assertOwner,
    );
    checkPublication();
    await storage.writeManifest(
      snapshot.path,
      item,
      manifest,
      snapshot.source,
      checkPublication,
    );
  } catch (error) {
    if (!ownsPackage())
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "The artifact package was replaced",
        true,
      );
    // A protected write can succeed and still report an I/O error. Retain files
    // if the visible manifest already references the revision or is unreadable.
    try {
      const saved = await storage.readManifest(snapshot.path);
      if (ownsPackage() && saved.source === storage.serialized(manifest)) {
        await markPublishedPackage(item);
        return publish(summary({ ...snapshot, manifest }, revision, feedback));
      }
      if (ownsPackage() && saved.source === snapshot.source) {
        for (const [index, path] of created.reverse().entries())
          await IOUtils.move(path, PathUtils.join(stage, `rollback-${index}`), {
            noOverwrite: true,
          });
      }
    } catch (readError) {
      Zotero.logError(
        readError instanceof Error ? readError : new Error(String(readError)),
      );
    }
    throw error;
  } finally {
    if (ownsPackage()) await storage.removeOwnedPaths([stage], true);
  }
  await markPublishedPackage(item);
  return publish(summary({ ...snapshot, manifest }, revision, feedback));
}

async function restoreRevision(
  ref: ArtifactIdentifier,
  options: RestoreArtifactRevisionOptions,
) {
  const args = record(
    options,
    ["revisionId", "expectedRevision"],
    "revision restore options",
  );
  const revisionId = hashId(args.revisionId, "historical revision");
  const expectedRevision = hashId(args.expectedRevision, "expected revision");
  const item = await storage.readArtifactItem(ref);
  storage.requireEditable(item.libraryID);
  const { id: itemID, libraryID, key } = item;
  const checkTarget = () => {
    const current = Zotero.Items.get(itemID);
    if (
      !current ||
      current.deleted ||
      current.libraryID !== libraryID ||
      current.key !== key ||
      Zotero.Items.getIDFromLibraryAndKey(libraryID, key) !== itemID
    )
      throw new ArtifactError("ITEM_NOT_FOUND", "Artifact item is unavailable");
    if (
      !storage.isArtifactAttachment(current) ||
      current.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
    )
      throw new ArtifactError(
        "UNSUPPORTED_ATTACHMENT",
        "Expected an imported Scholar Sketch artifact attachment",
      );
    storage.requireEditable(libraryID);
    if (!current.isEditable())
      throw new ArtifactError(
        "READ_ONLY",
        "Artifact attachment is not editable",
      );
  };
  return withArtifactPinGuard(storage.itemRef(item), async () => {
    return withAttachmentWrite(item, async () => {
      const snapshot = await loadItem(item);
      expected(snapshot, expectedRevision);
      if (revisionId === expectedRevision) invalid("historical revision");
      if (snapshot.manifest.revisions.length >= MAX_REVISIONS)
        throw new ArtifactError(
          "LIMIT_EXCEEDED",
          "Artifact revision history is full",
        );

      const { revision, issues } = await storage.readRevision(
        snapshot.directory,
        snapshot.manifest,
        revisionId,
      );
      if (issues.length)
        throw new ArtifactError(
          "INCOMPLETE_PACKAGE",
          "Historical revision has damaged blocks",
          true,
        );
      const { feedback } = await readFeedback(snapshot);
      const restored = await makeRevision(
        snapshot.manifest.kind,
        revision.content,
        {
          agent: "human",
          sessionId: `restore-${storage.randomID()}`,
          at: now(),
        },
        revision.assets,
        now(),
      );
      // Existing content-addressed files are verified by writeRevisionPackage.
      return publishRevision(snapshot, restored, [], feedback, checkTarget);
    });
  });
}

export function assertArtifactAnchor(
  anchor: ArtifactAnchor,
  revision: ArtifactBody,
) {
  if (anchor.type === "artifact") return;
  if (anchor.type === "region" && revision.kind === "image" && !anchor.blockId)
    return;
  if (revision.kind !== "report") invalid("anchor target");
  const target = revision.content.blocks.find(
    (block) => block.id === anchor.blockId,
  );
  if (!target) invalid("anchor block");
  if (
    anchor.type === "row" &&
    (target.type !== "table" ||
      !target.rows.some((row) => row.id === anchor.rowId))
  )
    invalid("anchor row");
  if (
    anchor.type === "point" &&
    (target.type !== "chart" ||
      !target.points.some(({ id }) => id === anchor.pointId))
  )
    invalid("anchor chart point");
  if (anchor.type === "region" && target.type !== "image")
    invalid("anchor image");
}

function findFeedback(
  feedback: readonly ArtifactFeedback[],
  feedbackId: string,
) {
  id(feedbackId, "feedback ID");
  const index = feedback.findIndex((entry) => entry.feedbackId === feedbackId);
  if (index < 0)
    throw new ArtifactError("FEEDBACK_NOT_FOUND", "Feedback is unavailable");
  return { entry: feedback[index], index };
}

async function mutateFeedback(
  ref: ArtifactIdentifier,
  update: (
    snapshot: Snapshot,
    feedback: ArtifactFeedback[],
  ) => Promise<ArtifactFeedback>,
  afterCommit?: (
    snapshot: Snapshot,
    updated: ArtifactFeedback,
  ) => Promise<void>,
  assertAtCommit?: () => void,
) {
  const item = await storage.readArtifactItem(ref);
  storage.requireEditable(item.libraryID);
  return await withAttachmentWrite(item, async () => {
    const snapshot = await loadItem(item);
    const { feedback, source } = await readFeedback(snapshot);
    const { revision } = await storage.readRevision(
      snapshot.directory,
      snapshot.manifest,
    );
    const before = storage.serialized(feedback);
    const updated = await update(snapshot, feedback);
    if (feedback.length > MAX_FEEDBACK)
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Artifact review exceeds the feedback limit",
      );
    if (before !== storage.serialized(feedback)) {
      await storage.writeFeedback(
        snapshot.directory,
        item,
        feedback,
        source,
        () => {
          storage.requireEditable(item.libraryID);
          assertAtCommit?.();
        },
      );
      await markPublishedPackage(item);
      publish(summary(snapshot, revision, feedback));
    }
    if (afterCommit) await afterCommit(snapshot, updated);
    return updated;
  });
}

async function listSubmittedFeedback(
  ref: ArtifactIdentifier,
): Promise<ArtifactFeedback[]> {
  return (await readFeedback(await load(ref))).feedback;
}

async function exportFeedback(
  ref: ArtifactIdentifier,
  revisionId: string,
  destinationPath: string,
) {
  const snapshot = await load(ref);
  const revision = hashId(revisionId, "revision ID");
  if (!snapshot.manifest.revisions.includes(revision))
    throw new ArtifactError(
      "REVISION_NOT_FOUND",
      "Artifact revision is unavailable",
    );
  const { feedback } = await readFeedback(snapshot);
  const document = {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    target: snapshot.ref,
    revisionId: revision,
    feedback: feedback.filter((entry) => entry.baseRevision === revision),
  };
  try {
    await storage.writeExclusive(
      destinationPath,
      new TextEncoder().encode(JSON.stringify(document, null, 2) + "\n"),
    );
  } catch (error) {
    if (await IOUtils.exists(destinationPath))
      throw new ArtifactError(
        "DESTINATION_EXISTS",
        "A feedback export already exists at the destination",
      );
    throw error;
  }
}

async function readDrafts(
  snapshot: Snapshot,
  path = storage.draftsPath(snapshot.item),
) {
  const drafts = await storage.readDrafts(path);
  if (drafts.some((draft) => !sameRef(draft.target, snapshot.ref)))
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Artifact draft targets another attachment",
      true,
    );
  return drafts;
}

async function listFeedback(
  ref: ArtifactIdentifier,
): Promise<ArtifactFeedback[]> {
  const snapshot = await load(ref);
  const { feedback } = await readFeedback(snapshot);
  const submitted = new Set(feedback.map((entry) => entry.feedbackId));
  const drafts = await readDrafts(snapshot);
  // A completed submission wins even when the device could not remove the original draft.
  return [
    ...feedback,
    ...drafts.filter((entry) => !submitted.has(entry.feedbackId)),
  ];
}

function draftWriteKey(item: Zotero.Item) {
  return `artifact-drafts/${item.libraryID}/${item.key}`;
}

async function reclamationProtection(snapshot: Snapshot) {
  const pins = await readArtifactPins(snapshot.ref);
  if (!pins.complete)
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Some whiteboard revision references could not be verified",
      true,
      snapshot.manifest.currentRevision,
    );
  const { feedback, source } = await readFeedback(snapshot);
  const reviewed = new Set(
    feedback.flatMap((entry) => [
      entry.baseRevision,
      ...entry.replies.flatMap((reply) =>
        reply.suggestedRevision ? [reply.suggestedRevision] : [],
      ),
    ]),
  );
  const draftsRoot = storage.localPath("drafts");
  if (await IOUtils.exists(draftsRoot)) {
    for (const account of await IOUtils.getChildren(draftsRoot)) {
      if (!/^(?:local|[1-9]\d*)$/.test(PathUtils.filename(account))) continue;
      if (Zotero.File.pathToFile(account).isSymlink())
        throw new ArtifactError(
          "INCOMPLETE_PACKAGE",
          "Artifact draft account storage is invalid",
          true,
        );
      const path = PathUtils.join(
        account,
        String(snapshot.item.libraryID),
        snapshot.item.key,
        "feedback.json",
      );
      for (const draft of await readDrafts(snapshot, path))
        reviewed.add(draft.baseRevision);
    }
  }
  const revisions = [...reviewed].sort();
  return {
    pinned: pins.revisionIds,
    reviewed: revisions,
    stamp: await storage.digestJSON({
      feedback: source ?? null,
      pins: pins.stamp,
      drafts: revisions,
    }),
  };
}

async function planReclaim(ref: ArtifactIdentifier, options: ReclaimOptions) {
  const input = record(options, ["revisionIds"], "artifact reclaim options");
  const requested = parseReclaimIDs(input.revisionIds);
  const snapshot = await load(ref);
  storage.requireEditable(snapshot.item.libraryID);
  return (
    await buildReclaimPlan(
      snapshot,
      requested,
      await reclamationProtection(snapshot),
    )
  ).preview;
}

async function commitReclaim(
  ref: ArtifactIdentifier,
  options: ConfirmReclaimOptions,
) {
  const input = record(
    options,
    ["revisionIds", "planId"],
    "artifact reclaim confirmation",
  );
  const requested = parseReclaimIDs(input.revisionIds);
  const planId = hashId(input.planId, "artifact reclaim plan ID");
  const item = await storage.readArtifactItem(ref);
  return withArtifactPinGuard(storage.itemRef(item), () =>
    withLocalWrite(draftWriteKey(item), () =>
      withAttachmentWrite(
        item,
        async () => {
          storage.requireEditable(item.libraryID);
          const snapshot = await loadItem(item);
          const result = await commitArtifactReclaim(
            snapshot,
            requested,
            planId,
            () => reclamationProtection(snapshot),
          );
          publish(await currentSummary(await loadItem(item)));
          return result;
        },
        undefined,
        { waitForSync: false },
      ),
    ),
  );
}

async function restoreReclaimed(ref: ArtifactIdentifier, revisionId: string) {
  const revision = hashId(revisionId, "reclaimed revision ID");
  const item = await storage.readArtifactItem(ref);
  return withAttachmentWrite(
    item,
    async () => {
      storage.requireEditable(item.libraryID);
      const snapshot = await loadItem(item);
      const manifest = await restoreArtifactBackup(snapshot, revision);
      return publish(await currentSummary({ ...snapshot, manifest }));
    },
    undefined,
    { waitForSync: false },
  );
}

async function saveDraft(ref: ArtifactIdentifier, options: SaveDraftOptions) {
  const input = record(
    options,
    [
      "feedbackId",
      "baseRevision",
      "anchor",
      "kind",
      "message",
      "quote",
      "parentFeedbackId",
    ],
    "draft options",
  );
  const baseRevision = hashId(input.baseRevision, "base revision");
  const anchor = parseAnchor(input.anchor);
  const kind = feedbackKind(input.kind);
  const message = text(input.message, "feedback message", 10_000, true);
  const quote =
    input.quote === undefined
      ? undefined
      : text(input.quote, "feedback quote", 4_000, true);
  const feedbackId =
    input.feedbackId === undefined
      ? undefined
      : id(input.feedbackId, "feedback ID");
  const parentFeedbackId =
    input.parentFeedbackId === undefined
      ? undefined
      : id(input.parentFeedbackId, "parent feedback ID");

  const item = await storage.readArtifactItem(ref);
  const path = storage.draftsPath(item);
  return await withLocalWrite(draftWriteKey(item), async () => {
    const snapshot = await loadItem(item);
    const { feedback } = await readFeedback(snapshot);
    const drafts = await readDrafts(snapshot, path);
    if (feedbackId && feedback.some((entry) => entry.feedbackId === feedbackId))
      throw new ArtifactError(
        "INVALID_STATE",
        "Published feedback cannot be edited",
      );
    const { revision } = await storage.readRevision(
      snapshot.directory,
      snapshot.manifest,
      baseRevision,
    );
    assertArtifactAnchor(anchor, revision);
    if (parentFeedbackId) {
      const { entry } = findFeedback(feedback, parentFeedbackId);
      if (
        entry.state === "draft" ||
        entry.parentFeedbackId ||
        entry.baseRevision !== baseRevision ||
        storage.serialized(entry.anchor) !== storage.serialized(anchor)
      )
        throw new ArtifactError(
          "INVALID_STATE",
          "Cannot append feedback to this thread",
        );
    }
    const updated: ArtifactFeedback = {
      feedbackId: feedbackId ?? storage.randomID(),
      target: snapshot.ref,
      baseRevision,
      anchor,
      kind,
      message,
      quote,
      source: { agent: "human", sessionId: "local-review", at: now() },
      parentFeedbackId,
      state: "draft",
      replies: [],
    };
    if (feedbackId) {
      const { entry, index } = findFeedback(drafts, feedbackId);
      if (
        entry.baseRevision !== baseRevision ||
        entry.parentFeedbackId !== parentFeedbackId
      )
        throw new ArtifactError(
          "INVALID_STATE",
          "Only the original draft may be edited",
        );
      drafts[index] = updated;
    } else {
      if (drafts.length >= MAX_FEEDBACK)
        throw new ArtifactError(
          "LIMIT_EXCEEDED",
          "Artifact exceeds the private draft limit",
        );
      drafts.push(updated);
    }
    await storage.writeDrafts(path, drafts);
    return updated;
  });
}

async function submitFeedback(ref: ArtifactIdentifier, feedbackId: string) {
  id(feedbackId, "feedback ID");
  const item = await storage.readArtifactItem(ref);
  const path = storage.draftsPath(item);
  return await withLocalWrite(draftWriteKey(item), () =>
    mutateFeedback(
      ref,
      async (snapshot, feedback) => {
        const submitted = feedback.find(
          (entry) => entry.feedbackId === feedbackId,
        );
        if (submitted) return submitted;
        const { entry } = findFeedback(
          await readDrafts(snapshot, path),
          feedbackId,
        );
        if (!snapshot.manifest.revisions.includes(entry.baseRevision))
          throw new ArtifactError(
            "REVISION_NOT_FOUND",
            "Draft revision is no longer available",
          );
        if (entry.parentFeedbackId) {
          const { entry: parent } = findFeedback(
            feedback,
            entry.parentFeedbackId,
          );
          if (
            parent.state === "resolved" ||
            parent.parentFeedbackId ||
            parent.baseRevision !== entry.baseRevision ||
            storage.serialized(parent.anchor) !==
              storage.serialized(entry.anchor)
          )
            throw new ArtifactError(
              "INVALID_STATE",
              "Cannot append feedback to this thread",
            );
        }
        text(entry.message, "feedback message", 10_000);
        const updated: ArtifactFeedback = {
          ...entry,
          state: "submitted",
          submittedAt: now(),
          publicationId: storage.randomID(),
        };
        feedback.push(updated);
        return updated;
      },
      async (snapshot) => {
        try {
          const drafts = await readDrafts(snapshot, path);
          const remaining = drafts.filter(
            (entry) => entry.feedbackId !== feedbackId,
          );
          if (remaining.length !== drafts.length)
            await storage.writeDrafts(path, remaining);
        } catch (error) {
          // The submission is already committed. A retry may remove the local draft.
          Zotero.logError(
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
    ),
  );
}

async function resolveFeedback(ref: ArtifactIdentifier, feedbackId: string) {
  let assertResolution: (() => void) | undefined;
  return await mutateFeedback(
    ref,
    async (snapshot, feedback) => {
      const { entry, index } = findFeedback(feedback, feedbackId);
      if (entry.state === "resolved") return entry;
      const rootId = artifactThreadIds(feedback);
      const threadId = rootId(entry);
      assertResolution = await feedbackResolutionGuard(
        { kind: "artifact", ref: snapshot.ref },
        feedback
          .filter(
            (message) =>
              message.source.agent === "human" && rootId(message) === threadId,
          )
          .map((message) => artifactReceipt(threadId, message)),
      );
      const updated: ArtifactFeedback = { ...entry, state: "resolved" };
      feedback[index] = updated;
      return updated;
    },
    undefined,
    () => assertResolution?.(),
  );
}

async function reply(
  ref: ArtifactIdentifier,
  feedbackId: string,
  options: ReplyOptions,
  receipt?: {
    verify(entry: ArtifactFeedback, threadId: string): Promise<void>;
    assertAtCommit?: () => void;
  },
) {
  const input = record(
    options,
    ["expectedRevision", "message", "source", "suggestedRevision"],
    "reply options",
  );
  const message = text(input.message, "reply message", 10_000);
  const source = parseSource(input.source);
  const suggestedRevision =
    input.suggestedRevision === undefined
      ? undefined
      : hashId(input.suggestedRevision, "suggested revision");
  return await mutateFeedback(
    ref,
    async (snapshot, feedback) => {
      expected(snapshot, input.expectedRevision);
      const { entry, index } = findFeedback(feedback, feedbackId);
      if (entry.state === "resolved")
        throw new ArtifactError(
          "INVALID_STATE",
          "Feedback is already resolved",
        );
      if (receipt)
        await receipt.verify(entry, artifactThreadIds(feedback)(entry));
      if (
        suggestedRevision &&
        !snapshot.manifest.revisions.includes(suggestedRevision)
      )
        throw new ArtifactError(
          "REVISION_NOT_FOUND",
          "Suggested revision is unavailable",
        );
      if (entry.replies.length >= MAX_FEEDBACK)
        throw new ArtifactError(
          "LIMIT_EXCEEDED",
          "Feedback exceeds the reply limit",
        );
      const updated: ArtifactFeedback = {
        ...entry,
        state: "replied",
        replies: [
          ...entry.replies,
          { message, source, suggestedRevision, at: now() },
        ],
      };
      feedback[index] = updated;
      return updated;
    },
    undefined,
    receipt?.assertAtCommit,
  );
}

async function citationItem(citation: ArtifactCitation, artifact: ArtifactRef) {
  // In a shared group, "user" would refer to each viewer's own library.
  if (artifact.library.type === "group" && citation.ref.library.type === "user")
    return;
  const item = await storage.itemForRef(citation.ref);
  return item && !item.deleted ? item : undefined;
}

async function resolveCitation(
  citation: ArtifactCitation,
  artifact: ArtifactRef,
) {
  return !!(await citationItem(citation, artifact));
}

async function openCitation(
  citation: ArtifactCitation,
  artifact: ArtifactRef,
): Promise<void> {
  const item = await citationItem(citation, artifact);
  if (!item)
    throw new ArtifactError("ITEM_NOT_FOUND", "Source item is unavailable");
  const gateway = createWhiteboardSourceGateway();
  const { library, key } = citation.ref;
  if (item.isRegularItem()) {
    await gateway.open({
      kind: "literature",
      source: { library, itemKey: key },
    });
    return;
  }
  if (item.isNote()) {
    if (item.parentItemID) await Zotero.Items.getAsync(item.parentItemID);
    await item.loadDataType("note");
    await gateway.open({ kind: "note", source: { library, noteKey: key } });
    return;
  }
  if (item.isAnnotation()) {
    const attachment =
      item.parentItemID && (await Zotero.Items.getAsync(item.parentItemID));
    if (!attachment || attachment.deleted)
      throw new ArtifactError(
        "ITEM_NOT_FOUND",
        "Source attachment is unavailable",
      );
    if (attachment.parentItemID)
      await Zotero.Items.getAsync(attachment.parentItemID);
    await item.loadAllData();
    await attachment.loadDataType("itemData");
    await gateway.open({
      kind: "quote",
      source: { library, annotationKey: key, attachmentKey: attachment.key },
    });
    return;
  }
  if (item.isPDFAttachment() && citation.pageIndex !== undefined) {
    await Zotero.Reader.open(item.id, {
      pageIndex: citation.pageIndex,
    });
    return;
  }
  // Source navigation must never execute arbitrary attachment formats.
  await Zotero.getMainWindow().ZoteroPane.selectItem(item.id);
}

export const artifactService = {
  create: (options: CreateArtifactOptions, assertAtCommit?: () => void) =>
    artifactOperation(() => create(options, assertAtCommit)),
  list: (options?: ListArtifactsOptions) =>
    artifactOperation(() => list(options)),
  get: (ref: ArtifactIdentifier) => artifactOperation(() => get(ref)),
  hasRevision: (ref: ArtifactIdentifier, revisionId: string) =>
    artifactOperation(async () =>
      (await load(ref)).manifest.revisions.includes(
        hashId(revisionId, "revision ID"),
      ),
    ),
  getRevision: (ref: ArtifactIdentifier, revisionId?: string) =>
    artifactOperation(() => getRevision(ref, revisionId)),
  listRevisions: (ref: ArtifactIdentifier) =>
    artifactOperation(() => listRevisions(ref)),
  planReclaim: (ref: ArtifactIdentifier, options: ReclaimOptions) =>
    artifactOperation(() => planReclaim(ref, options)),
  commitReclaim: (ref: ArtifactIdentifier, options: ConfirmReclaimOptions) =>
    artifactOperation(() => commitReclaim(ref, options)),
  listPendingReclaims: (ref: ArtifactIdentifier) =>
    artifactOperation(async () => listPendingArtifactReclaims(await load(ref))),
  listReclaimed: (ref: ArtifactIdentifier) =>
    artifactOperation(async () => listArtifactBackups(await load(ref))),
  restoreReclaimed: (ref: ArtifactIdentifier, revisionId: string) =>
    artifactOperation(() => restoreReclaimed(ref, revisionId)),
  previewRevision: (
    ref: ArtifactIdentifier,
    options: PreviewRevisionOptions,
    assertAtCommit?: () => void,
    owner?: string,
  ) =>
    artifactOperation(() =>
      previewRevision(ref, options, assertAtCommit, owner),
    ),
  addRevision: (
    ref: ArtifactIdentifier,
    options: AddRevisionOptions,
    assertAtCommit?: () => void,
    activeSave?: ArtifactSaveActivity,
  ) =>
    artifactOperation(() =>
      addRevision(ref, options, assertAtCommit, activeSave),
    ),
  restoreRevision: (
    ref: ArtifactIdentifier,
    options: RestoreArtifactRevisionOptions,
  ) => artifactOperation(() => restoreRevision(ref, options)),
  putAsset: (ref: ArtifactIdentifier, options: Omit<AssetInput, "id">) =>
    artifactOperation(() => putAsset(ref, options)),
  readPackageRevision: (ref: ArtifactIdentifier, revisionId?: string) =>
    artifactOperation(async () => {
      const snapshot = await load(ref);
      const { revision, issues } = await storage.readRevision(
        snapshot.directory,
        snapshot.manifest,
        revisionId === undefined
          ? undefined
          : hashId(revisionId, "revision ID"),
      );
      if (issues.length)
        throw new ArtifactError(
          "INCOMPLETE_PACKAGE",
          "Cannot export a damaged revision",
        );
      return {
        title: String(
          snapshot.item.getField("title") || snapshot.manifest.title,
        ),
        key: snapshot.ref.key,
        revision,
        readAsset: (descriptor: StoredAsset) =>
          storage.readAsset(snapshot.directory, descriptor),
      };
    }),
  createFromPackage: (
    options: Omit<CreateArtifactOptions, "assets">,
    assets: storage.PreparedAsset[],
  ) => artifactOperation(() => create(options, undefined, assets)),
  getAsset: (ref: ArtifactIdentifier, assetId: string, revisionId?: string) =>
    artifactOperation(() => getAsset(ref, assetId, revisionId)),
  exportAsset: (
    ref: ArtifactIdentifier,
    assetId: string,
    target: string,
    revisionId?: string,
    replace?: boolean,
  ) =>
    artifactOperation(() =>
      exportAsset(ref, assetId, target, revisionId, replace),
    ),
  listFeedback: (ref: ArtifactIdentifier) =>
    artifactOperation(() => listFeedback(ref)),
  listSubmittedFeedback: (ref: ArtifactIdentifier) =>
    artifactOperation(() => listSubmittedFeedback(ref)),
  readFeedbackSnapshot: (ref: ArtifactIdentifier) =>
    artifactOperation(async () => {
      const snapshot = await load(ref);
      const { feedback } = await readFeedback(snapshot);
      return { revision: snapshot.manifest.currentRevision, feedback };
    }),
  replyToAcknowledgedFeedback: (
    ref: ArtifactIdentifier,
    feedbackId: string,
    options: ReplyOptions,
    receipt: NonNullable<Parameters<typeof reply>[3]>,
  ) => artifactOperation(() => reply(ref, feedbackId, options, receipt)),
  exportFeedback: (
    ref: ArtifactIdentifier,
    revisionId: string,
    destinationPath: string,
  ) =>
    artifactOperation(() => exportFeedback(ref, revisionId, destinationPath)),
  saveDraft: (ref: ArtifactIdentifier, options: SaveDraftOptions) =>
    artifactOperation(() => saveDraft(ref, options)),
  submitFeedback: (ref: ArtifactIdentifier, feedbackId: string) =>
    artifactOperation(() => submitFeedback(ref, feedbackId)),
  resolveFeedback: (ref: ArtifactIdentifier, feedbackId: string) =>
    artifactOperation(() => resolveFeedback(ref, feedbackId)),
  reply: (ref: ArtifactIdentifier, feedbackId: string, options: ReplyOptions) =>
    artifactOperation(() => reply(ref, feedbackId, options)),
  subscribe,
  resolveCitation,
  openCitation: (citation: ArtifactCitation, artifact: ArtifactRef) =>
    artifactOperation(() => openCitation(citation, artifact)),
};
