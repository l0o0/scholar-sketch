import { decodeAttachmentDataUrl } from "../../../packages/whiteboard/src/model/file-attachment";
import {
  ASSET_TYPES,
  ArtifactError,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  array,
  assetMimeType,
  id,
  invalid,
  parseAssetFilename,
  record,
  unique,
  type ArtifactRef,
  type AssetMimeType,
  type AssetInput,
  type StoredAsset,
} from "./schema";

const jpegSOI = [0xff, 0xd8, 0xff];
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const assetByteLimit = 4 * Math.ceil(MAX_ASSET_BYTES / 3);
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
      "Library does not allow attachment writes",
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
      "Package JSON exceeds the size limit",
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
      "Package exceeds the resource limit",
    );
  const prepared: PreparedAsset[] = [];
  for (const input of assets) prepared.push(await prepareAsset(input));
  return unique(prepared, (asset) => asset.descriptor.id, "duplicate asset ID");
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let begin = 0; begin < bytes.length; begin += 0x4000)
    binary += String.fromCharCode(...bytes.subarray(begin, begin + 0x4000));
  return btoa(binary);
}

function checkLink(path: string): void {
  if (Zotero.File.pathToFile(path).isSymlink())
    incomplete("Package cannot use symbolic links");
}

export async function checkDirectory(path: string): Promise<void> {
  if (!(await IOUtils.exists(path)))
    incomplete("Package directory is unavailable");
  checkLink(path);
  if ((await IOUtils.stat(path)).type !== "directory")
    incomplete("Package directory is unavailable");
}

async function regularFile(path: string, max: number): Promise<void> {
  if (!(await IOUtils.exists(path))) incomplete("Package file is unavailable");
  checkLink(path);
  const info = await IOUtils.stat(path);
  if (info.type !== "regular")
    incomplete("Package resource is not a regular file");
  if (typeof info.size !== "number" || info.size > max)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Package file exceeds the size limit",
    );
}

export async function readBounded(path: string, max: number) {
  await regularFile(path, max);
  const bytes = await IOUtils.read(path, { maxBytes: max + 1 });
  if (bytes.byteLength > max)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Package file exceeds the size limit",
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
    incomplete("Package file contains invalid JSON");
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
    ".scholar-sketch-write",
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
    incomplete("Stored attachment is unavailable or outside Zotero storage");
  await checkDirectory(directory);
  return { directory, path };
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
    incomplete("Package resource does not match its revision");
  assertRaster(bytes, descriptor.mimeType);
  return { descriptor, bytes };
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

export async function removeOwnedPaths(
  paths: readonly string[],
  recursive = false,
) {
  for (const path of paths) {
    try {
      await IOUtils.remove(path, { ignoreAbsent: true, recursive });
    } catch (error) {
      ztoolkit.log("Package temporary file cleanup failed", error);
    }
  }
}
