import { decodeAttachmentDataUrl } from "../../../packages/whiteboard/src/model/file-attachment";
import { pluginDataDirectory } from "../data-directory";
import { preserveFileDraft, writeProtectedFile } from "../file-safety";
import {
  ARTIFACT_FILENAME,
  ARTIFACT_SCHEMA_VERSION,
  ASSET_TYPES,
  ArtifactError,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_STORED_ASSET_BYTES,
  array,
  assetMimeType,
  id,
  invalid,
  parseAssetFilename,
  parseFeedbackList,
  parseManifest,
  parseRef,
  parseRevision,
  parseSource,
  date,
  positiveID,
  record,
  unique,
  type ArtifactAsset,
  type ArtifactFeedback,
  type ArtifactIdentifier,
  type ArtifactManifest,
  type ArtifactRef,
  type AssetMimeType,
  type AssetInput,
  type StoredAsset,
  type StoredRevision,
} from "./schema";

export const ARTIFACT_MIME_TYPE =
  "application/vnd.scholar-sketch.artifact+json";

const jpegSOI = [0xff, 0xd8, 0xff];
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const assetByteLimit = 4 * Math.ceil(MAX_ASSET_BYTES / 3);
export const MAX_STAGED_JSON_BYTES = assetByteLimit + 4_096;

export function isArtifactAttachment(item: Zotero.Item): boolean {
  return (
    item.isAttachment() &&
    !item.deleted &&
    item.attachmentContentType === ARTIFACT_MIME_TYPE
  );
}

export async function readArtifactItem(
  identifier: ArtifactIdentifier,
): Promise<Zotero.Item> {
  const item =
    typeof identifier === "number"
      ? await Zotero.Items.getAsync(positiveID(identifier, "item ID"))
      : await itemForRef(parseRef(identifier));
  if (!item || item.deleted)
    throw new ArtifactError("ITEM_NOT_FOUND", "Artifact item is unavailable");
  if (
    !isArtifactAttachment(item) ||
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
  )
    throw new ArtifactError(
      "UNSUPPORTED_ATTACHMENT",
      "Expected an imported Scholar Sketch artifact attachment",
    );
  return item;
}

export function libraryRef(libraryID: number): ArtifactRef["library"] {
  if (libraryID === Zotero.Libraries.userLibraryID) return { type: "user" };
  const library = Zotero.Libraries.get(libraryID);
  if (!library || library.libraryType !== "group")
    throw new ArtifactError("INVALID_ARGUMENT", "Unsupported Zotero library");
  return {
    type: "group",
    groupID: Zotero.Groups.getGroupIDFromLibraryID(libraryID),
  };
}

export function itemRef(item: Zotero.Item): ArtifactRef {
  return { library: libraryRef(item.libraryID), key: item.key };
}

export async function itemForRef(ref: ArtifactRef) {
  const libraryID =
    ref.library.type === "user"
      ? Zotero.Libraries.userLibraryID
      : Zotero.Groups.get(ref.library.groupID)?.libraryID;
  return libraryID
    ? Zotero.Items.getByLibraryAndKeyAsync(libraryID, ref.key)
    : undefined;
}

export function requireEditable(libraryID: number): void {
  const library = Zotero.Libraries.get(libraryID);
  if (!library || !library.editable || !library.filesEditable)
    throw new ArtifactError(
      "READ_ONLY",
      "Library does not allow artifact writes",
    );
}

function incomplete(message: string): never {
  throw new ArtifactError("INCOMPLETE_PACKAGE", message, true);
}

export function serialized(value: unknown, max = MAX_JSON_BYTES): string {
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).byteLength > max)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Artifact JSON exceeds the size limit",
    );
  return json;
}

function cryptoProvider(): Crypto {
  return typeof crypto !== "undefined" ? crypto : Zotero.getMainWindow().crypto;
}

export function randomID(): string {
  return cryptoProvider().randomUUID();
}

export async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(
    new Uint8Array(await cryptoProvider().subtle.digest("SHA-256", bytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function digestJSON(value: unknown): Promise<string> {
  return digest(new TextEncoder().encode(serialized(value)));
}

export function assertRaster(
  bytes: Uint8Array,
  mimeType: AssetMimeType | "image/gif",
): void {
  const match = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);
  if (
    (mimeType === "image/png" &&
      (!match(pngSignature) ||
        !match([0x49, 0x48, 0x44, 0x52], 12) ||
        bytes.length < 33)) ||
    (mimeType === "image/jpeg" && (!match(jpegSOI) || bytes.length < 4)) ||
    (mimeType === "image/gif" &&
      ((!match([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) &&
        !match([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) ||
        bytes.length < 13)) ||
    (mimeType === "image/webp" &&
      (!match([0x52, 0x49, 0x46, 0x46]) ||
        !match([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38], 8) ||
        bytes.length < 20))
  )
    invalid("bitmap file signature");
}

export interface PreparedAsset {
  descriptor: StoredAsset;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Created inside the host after workspace authorization, never from JSON. */
export class StagedAssetInput {
  constructor(
    readonly descriptor: StoredAsset,
    private readonly path: string,
  ) {}

  async load(): Promise<PreparedAsset> {
    const bytes = new Uint8Array(
      await readBounded(this.path, this.descriptor.size),
    );
    if (
      bytes.length !== this.descriptor.size ||
      (await digest(bytes)) !== this.descriptor.hash
    )
      incomplete("Workspace import changed before commit");
    return { descriptor: this.descriptor, bytes };
  }
}

export type AssetWriteInput = AssetInput | StagedAssetInput;

export async function prepareAsset(value: unknown): Promise<PreparedAsset> {
  if (value instanceof StagedAssetInput) return value.load();
  const input = record(
    value,
    ["id", "mimeType", "base64", "filename"],
    "asset",
  );
  const assetID = id(input.id, "asset ID");
  const mimeType = assetMimeType(input.mimeType);
  const filename = parseAssetFilename(input.filename);
  if (typeof input.base64 !== "string") invalid("asset bytes");
  if (input.base64.length > assetByteLimit)
    throw new ArtifactError("LIMIT_EXCEEDED", "Asset exceeds the size limit");
  const decoded = decodeAttachmentDataUrl(
    `data:${mimeType};base64,${input.base64}`,
    MAX_ASSET_BYTES,
  );
  if (!decoded?.length) invalid("asset bytes");
  const bytes = new Uint8Array(decoded);
  assertRaster(bytes, mimeType);
  return {
    descriptor: {
      id: assetID,
      mimeType,
      size: bytes.length,
      filename,
      hash: await digest(bytes),
    },
    bytes,
  };
}

export function base64AssetSize(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, (base64.length / 4) * 3 - padding);
}

export async function prepareAssets(value: unknown): Promise<PreparedAsset[]> {
  const assets = array(value, "assets", MAX_ASSETS);
  let total = 0;
  for (const entry of assets) {
    if (entry instanceof StagedAssetInput) {
      total += entry.descriptor.size;
      continue;
    }
    const { base64 } = record(
      entry,
      ["id", "mimeType", "base64", "filename"],
      "asset",
    );
    if (typeof base64 !== "string") invalid("asset bytes");
    total += base64AssetSize(base64);
  }
  if (total > MAX_PACKAGE_BYTES)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Artifact exceeds the resource limit",
    );
  const prepared: PreparedAsset[] = [];
  for (const input of assets) prepared.push(await prepareAsset(input));
  return unique(prepared, (asset) => asset.descriptor.id, "duplicate asset ID");
}

export function publicAsset({
  id,
  size,
  filename,
  mimeType,
}: StoredAsset): ArtifactAsset {
  return { id, size, filename, mimeType };
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let begin = 0; begin < bytes.length; begin += 0x4000)
    binary += String.fromCharCode(...bytes.subarray(begin, begin + 0x4000));
  return btoa(binary);
}

export function encodeAsset({ bytes, descriptor }: PreparedAsset) {
  return { ...publicAsset(descriptor), base64: encodeBase64(bytes) };
}

export function localPath(...segments: string[]) {
  return PathUtils.join(pluginDataDirectory(), "artifacts", ...segments);
}

function checkLink(path: string): void {
  if (Zotero.File.pathToFile(path).isSymlink())
    incomplete("Artifact cannot use symbolic links");
}

export async function checkDirectory(path: string): Promise<void> {
  if (!(await IOUtils.exists(path)))
    incomplete("Artifact directory is unavailable");
  checkLink(path);
  if ((await IOUtils.stat(path)).type !== "directory")
    incomplete("Artifact directory is unavailable");
}

async function regularFile(path: string, max: number): Promise<void> {
  if (!(await IOUtils.exists(path))) incomplete("Artifact file is unavailable");
  checkLink(path);
  const info = await IOUtils.stat(path);
  if (info.type !== "regular")
    incomplete("Artifact resource is not a regular file");
  if (typeof info.size !== "number" || info.size > max)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Artifact file exceeds the size limit",
    );
}

export async function readBounded(path: string, max: number) {
  await regularFile(path, max);
  const bytes = await IOUtils.read(path, { maxBytes: max + 1 });
  if (bytes.byteLength > max)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Artifact file exceeds the size limit",
    );
  return new Uint8Array(bytes);
}

export async function readJSON(path: string, max = MAX_JSON_BYTES) {
  const bytes = await readBounded(path, max);
  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(source);
    return { value, source };
  } catch {
    incomplete("Artifact file contains invalid JSON");
  }
}

export async function tryReadJSON(path: string, max = MAX_JSON_BYTES) {
  if (!(await IOUtils.exists(path))) return;
  return await readJSON(path, max);
}

export function writeJSON(path: string, value: unknown, max = MAX_JSON_BYTES) {
  return writeText(path, serialized(value, max));
}

function temporaryPath(path: string) {
  return PathUtils.join(
    PathUtils.parent(path)!,
    `.${PathUtils.filename(path)}.${randomID()}.tmp`,
  );
}

function writeText(path: string, value: string) {
  return IOUtils.writeUTF8(path, value, {
    tmpPath: temporaryPath(path),
    flush: true,
  });
}

export async function writeExclusive(
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
  beforeMove?: () => Promise<void>,
  assertAtMove?: () => void,
) {
  const temporary = await IOUtils.createUniqueFile(
    PathUtils.parent(path)!,
    ".artifact-write",
  );
  try {
    await IOUtils.write(temporary, bytes, { mode: "overwrite", flush: true });
    if (beforeMove) await beforeMove();
    assertAtMove?.();
    await IOUtils.move(temporary, path, { noOverwrite: true });
  } finally {
    await removeOwnedPaths([temporary]);
  }
}

export async function makeDirectory(path: string) {
  await IOUtils.makeDirectory(path, {
    createAncestors: true,
    ignoreExisting: true,
  });
  await checkDirectory(path);
}

export async function attachmentLocation(item: Zotero.Item) {
  const directory = Zotero.Attachments.getStorageDirectory(item).path;
  const path = await item.getFilePathAsync();
  if (!path || PathUtils.parent(path) !== directory)
    incomplete("Artifact attachment is unavailable or outside Zotero storage");
  await checkDirectory(directory);
  return { directory, path };
}

export async function readManifest(path: string): Promise<{
  manifest: ArtifactManifest;
  source: string;
}> {
  const { value, source } = await readJSON(path);
  if (
    value &&
    typeof value === "object" &&
    "kind" in value &&
    value.kind === "report"
  )
    throw new ArtifactError(
      "UNSUPPORTED_ATTACHMENT",
      "Report artifacts are no longer supported",
    );
  try {
    return { manifest: parseManifest(value), source };
  } catch {
    incomplete("Artifact manifest is invalid or unsupported");
  }
}

/** Discovery checks the manifest because older formats share the same attachment MIME type. */
export async function isSupportedArtifactAttachment(
  item: Zotero.Item,
): Promise<boolean> {
  if (
    !isArtifactAttachment(item) ||
    item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE
  )
    return false;
  try {
    const { path } = await attachmentLocation(item);
    await readManifest(path);
    return true;
  } catch (error) {
    if (isUnavailableArtifact(error)) return false;
    throw error;
  }
}

export function isUnavailableArtifact(error: unknown): boolean {
  return (
    error instanceof ArtifactError &&
    (error.code === "UNSUPPORTED_ATTACHMENT" ||
      error.code === "INCOMPLETE_PACKAGE" ||
      error.code === "LIMIT_EXCEEDED")
  );
}

export function revisionPath(directory: string, revisionId: string) {
  return PathUtils.join(directory, "revisions", `${revisionId}.json`);
}

export async function readRevisionInfo(
  directory: string,
  kind: ArtifactManifest["kind"],
  revisionId: string,
) {
  await checkDirectory(PathUtils.join(directory, "revisions"));
  const { value } = await readJSON(revisionPath(directory, revisionId));
  const entry = record(
    value,
    ["revisionId", "createdAt", "kind", "source", "assets", "content"],
    "revision metadata",
  );
  if (entry.revisionId !== revisionId || entry.kind !== kind)
    incomplete("Artifact revision does not match its manifest");
  return {
    revisionId,
    createdAt: date(entry.createdAt, "revision date"),
    source: parseSource(entry.source),
  };
}

export async function readRevision(
  directory: string,
  manifest: ArtifactManifest,
  revisionId = manifest.currentRevision,
) {
  if (!manifest.revisions.includes(revisionId))
    throw new ArtifactError(
      "REVISION_NOT_FOUND",
      "Artifact revision is unavailable",
    );
  await checkDirectory(PathUtils.join(directory, "revisions"));
  const { value, source } = await readJSON(revisionPath(directory, revisionId));
  let revision: StoredRevision;
  try {
    revision = parseRevision(value);
  } catch {
    incomplete("Artifact revision is invalid or unsupported");
  }
  if (revision.revisionId !== revisionId || revision.kind !== manifest.kind)
    incomplete("Artifact revision does not match its manifest");
  const { revisionId: storedID, ...body } = revision;
  if (storedID !== (await digestJSON(body)))
    incomplete("Artifact revision contents have changed");
  return { revision, source };
}

function storageName(asset: StoredAsset) {
  return `${asset.hash}.${ASSET_TYPES[asset.mimeType].extension}`;
}

function packageAssetDirectory(directory: string, asset: StoredAsset) {
  return PathUtils.join(
    directory,
    ASSET_TYPES[asset.mimeType].preview === "image" ? "assets" : "files",
  );
}

export function assetRelativePath(asset: StoredAsset): string {
  const folder =
    ASSET_TYPES[asset.mimeType].preview === "image" ? "assets" : "files";
  return `${folder}/${storageName(asset)}`;
}

export async function readAsset(
  directory: string,
  descriptor: StoredAsset,
): Promise<PreparedAsset> {
  const parent = packageAssetDirectory(directory, descriptor);
  await checkDirectory(parent);
  const path = PathUtils.join(parent, storageName(descriptor));
  const bytes = await readBounded(path, descriptor.size);
  if (
    bytes.byteLength !== descriptor.size ||
    (await digest(bytes)) !== descriptor.hash
  )
    incomplete("Artifact resource does not match its revision");
  assertRaster(bytes, descriptor.mimeType);
  return { descriptor, bytes };
}

async function storedAssetSize(directory: string): Promise<number> {
  let size = 0;
  for (const name of ["assets", "files"]) {
    const folder = PathUtils.join(directory, name);
    if (!(await IOUtils.exists(folder))) continue;
    await checkDirectory(folder);
    for (const path of await IOUtils.getChildren(folder)) {
      if (!/^[a-f0-9]{64}\.[a-z0-9]+$/.test(PathUtils.filename(path))) continue;
      const info = await IOUtils.stat(path);
      if (info.type === "regular" && typeof info.size === "number")
        size += info.size;
    }
  }
  return size;
}

export async function writeRevisionPackage(
  directory: string,
  revision: StoredRevision,
  prepared: readonly PreparedAsset[],
  createdPaths: string[] = [],
  revisionBytes?: Uint8Array<ArrayBuffer>,
  assertAtMove?: () => void,
) {
  const byID = new Map(prepared.map((asset) => [asset.descriptor.id, asset]));
  let storedSize = await storedAssetSize(directory);
  for (const descriptor of revision.assets) {
    const { bytes } =
      byID.get(descriptor.id) ?? (await readAsset(directory, descriptor));
    const parent = packageAssetDirectory(directory, descriptor);
    const path = PathUtils.join(parent, storageName(descriptor));
    await makeDirectory(parent);
    if (await IOUtils.exists(path)) {
      // A content hash is an integrity promise even when another revision shares the file.
      if (byID.has(descriptor.id)) await readAsset(directory, descriptor);
    } else {
      storedSize += bytes.byteLength;
      if (storedSize > MAX_STORED_ASSET_BYTES)
        throw new ArtifactError(
          "LIMIT_EXCEEDED",
          "Artifact attachments exceed the stored resource limit",
        );
      await writeExclusive(path, bytes, undefined, assertAtMove);
      createdPaths.push(path);
    }
  }
  await makeDirectory(PathUtils.join(directory, "revisions"));
  const path = revisionPath(directory, revision.revisionId);
  if (await IOUtils.exists(path)) {
    const { value } = await readJSON(path);
    if (serialized(parseRevision(value)) !== serialized(revision))
      incomplete("Existing revision does not match its identifier");
  } else {
    await writeExclusive(
      path,
      revisionBytes ?? new TextEncoder().encode(serialized(revision)),
      undefined,
      assertAtMove,
    );
    createdPaths.push(path);
  }
}

export async function writeManifest(
  path: string,
  item: Zotero.Item,
  manifest: ArtifactManifest,
  expected: string,
  assertAtCommit?: () => void,
) {
  const content = serialized(manifest);
  if (!assertAtCommit) {
    await writeProtectedFile(
      path,
      content,
      { content: expected },
      item,
      (value) => writeText(path, value),
    );
    return;
  }
  const staging = await IOUtils.createUniqueDirectory(
    PathUtils.parent(path)!,
    ".artifact-update",
  );
  const pending = PathUtils.join(staging, ARTIFACT_FILENAME);
  try {
    await IOUtils.writeUTF8(pending, content, { flush: true });
    await writeProtectedFile(
      path,
      content,
      { content: expected },
      item,
      () => IOUtils.move(pending, path, { noOverwrite: false }),
      undefined,
      undefined,
      assertAtCommit,
    );
  } finally {
    await removeOwnedPaths([staging], true);
  }
}

function feedbackPath(directory: string) {
  return PathUtils.join(directory, "review", "feedback.json");
}

export async function readFeedback(directory: string): Promise<{
  feedback: ArtifactFeedback[];
  source?: string;
}> {
  const parent = PathUtils.join(directory, "review");
  if (!(await IOUtils.exists(parent))) return { feedback: [] };
  await checkDirectory(parent);
  const file = await tryReadJSON(feedbackPath(directory));
  if (!file) return { feedback: [] };
  try {
    return {
      feedback: parseFeedbackList(file.value).filter(
        (entry) => entry.state !== "draft",
      ),
      source: file.source,
    };
  } catch {
    incomplete("Artifact review history is invalid");
  }
}

export function draftsPath(item: Zotero.Item) {
  return localPath(
    "drafts",
    String(Zotero.Users.getCurrentUserID() || "local"),
    String(item.libraryID),
    item.key,
    "feedback.json",
  );
}

export async function readDrafts(path: string): Promise<ArtifactFeedback[]> {
  const file = await tryReadJSON(path);
  if (!file) return [];
  const entries = parseFeedbackList(file.value);
  if (entries.some((entry) => entry.state !== "draft"))
    incomplete("Artifact draft storage contains published review");
  return entries;
}

export async function writeDrafts(path: string, drafts: ArtifactFeedback[]) {
  await makeDirectory(PathUtils.parent(path)!);
  await writeJSON(path, {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    feedback: drafts,
  });
}

export async function writeFeedback(
  directory: string,
  item: Zotero.Item,
  feedback: ArtifactFeedback[],
  expected?: string,
  assertAtCommit?: () => void,
) {
  const path = feedbackPath(directory);
  const content = serialized({
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    feedback,
  });
  const identity = { libraryID: item.libraryID, key: `${item.key}-review` };
  await makeDirectory(PathUtils.join(directory, "review"));
  if (expected === undefined) {
    await writeExclusive(
      path,
      new TextEncoder().encode(content),
      undefined,
      assertAtCommit,
    );
  } else {
    await writeProtectedFile(
      path,
      content,
      { content: expected },
      identity,
      (value) => {
        assertAtCommit?.();
        return writeText(path, value);
      },
    );
  }
  try {
    await preserveFileDraft(identity, content);
  } catch (error) {
    ztoolkit.log("Could not archive committed artifact feedback", error);
  }
}

export async function reserveItemKey(libraryID: number): Promise<string> {
  let key: string;
  do {
    key = Zotero.Utilities.generateObjectKey();
  } while (
    Zotero.Items.getIDFromLibraryAndKey(libraryID, key) ||
    (await IOUtils.exists(
      Zotero.Attachments.getStorageDirectoryByLibraryAndKey(libraryID, key)
        .path,
    ))
  );
  return key;
}

const saveOptions = {
  skipSelect: true,
};

export interface CreateItemTarget {
  libraryID: number;
  attachmentKey: string;
  parentItem?: Zotero.Item;
}

export async function createArtifactItem(
  target: CreateItemTarget,
  manifest: ArtifactManifest,
  revision: StoredRevision,
  assets: readonly PreparedAsset[],
  assertAtCommit?: () => void,
): Promise<Zotero.Item> {
  const { libraryID, attachmentKey, parentItem } = target;
  const dest = Zotero.Attachments.getStorageDirectoryByLibraryAndKey(
    libraryID,
    attachmentKey,
  ).path;
  const item = new Zotero.Item("attachment");
  item.libraryID = libraryID;
  item.key = attachmentKey;
  let createdDirectory = false;
  if (await IOUtils.exists(dest)) {
    // A prior crash can leave a complete package before the item transaction.
    await checkDirectory(dest);
    const saved = await readManifest(PathUtils.join(dest, ARTIFACT_FILENAME));
    if (serialized(saved.manifest) !== serialized(manifest))
      incomplete("An existing package occupies the reserved attachment");
    await readRevision(dest, manifest);
    for (const asset of revision.assets) await readAsset(dest, asset);
  } else {
    const staging = await IOUtils.createUniqueDirectory(
      PathUtils.parent(dest)!,
      ".artifact-staging",
    );
    try {
      await writeRevisionPackage(staging, revision, assets);
      await writeJSON(PathUtils.join(staging, ARTIFACT_FILENAME), manifest);
      await IOUtils.move(staging, dest, { noOverwrite: true });
      createdDirectory = true;
    } finally {
      await removeOwnedPaths([staging], true);
    }
  }

  try {
    await Zotero.DB.executeTransaction(async () => {
      requireEditable(libraryID);
      // Zotero treats an explicitly keyed object as identifiable. Loading
      // a missing row initializes its data types for a native insert.
      await item.loadPrimaryData(false);
      if (item.id)
        throw new ArtifactError(
          "IDEMPOTENCY_CONFLICT",
          "Reserved attachment key already exists",
        );
      if (parentItem && (parentItem.deleted || !parentItem.isEditable()))
        throw new ArtifactError(
          "READ_ONLY",
          "Artifact parent is unavailable or read-only",
        );
      if (parentItem) item.parentID = parentItem.id;
      item.attachmentLinkMode = Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
      item.attachmentContentType = ARTIFACT_MIME_TYPE;
      item.attachmentFilename = ARTIFACT_FILENAME;
      item.attachmentCharset = "utf-8";
      item.setField("title", manifest.title);
      assertAtCommit?.();
      await item.save(saveOptions);
      assertAtCommit?.();
    });
  } catch (error) {
    if (
      createdDirectory &&
      !Zotero.Items.getIDFromLibraryAndKey(libraryID, attachmentKey)
    )
      await removeOwnedPaths([dest], true);
    throw error;
  }
  return item;
}

export async function removeOwnedPaths(
  paths: readonly string[],
  recursive = false,
) {
  for (const path of paths) {
    try {
      await IOUtils.remove(path, { ignoreAbsent: true, recursive });
    } catch (error) {
      ztoolkit.log("Artifact temporary file cleanup failed", error);
    }
  }
}
