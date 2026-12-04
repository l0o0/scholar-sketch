import {
  acquireDeletedImageAssets,
  getDeletedImageAssetPath,
} from "../markdown/images/deleted-assets";
import { digest, readBounded } from "../research-package/repository";
import {
  inferAttachmentContentType,
  isSafeSvgSource,
  isWhiteboardAssetPath,
  MAX_ATTACHMENT_BYTES,
} from "../../../packages/whiteboard/src/model/file-attachment";
import type { CanvasAssetReadMode, CanvasAssetReadResult } from "./protocol";

async function assetPath(
  root: string,
  reference: string,
  restoreDirectory = false,
) {
  if (!isWhiteboardAssetPath(reference))
    throw new Error("Invalid canvas asset path");
  const directory = PathUtils.join(root, "assets");
  if (Zotero.File.pathToFile(root).isSymlink())
    throw new Error("Canvas resource directory is a symbolic link");
  const exists = await IOUtils.exists(directory);
  if (!exists && restoreDirectory) {
    // Sync may have removed the entire assets directory while the undo copy was retained.
    await IOUtils.makeDirectory(directory, { ignoreExisting: true });
  }
  if (
    (exists || restoreDirectory) &&
    Zotero.File.pathToFile(directory).isSymlink()
  )
    throw new Error("Canvas resource directory is a symbolic link");
  return PathUtils.join(directory, reference.slice("assets/".length));
}

export async function readWhiteboardAssetFromDirectory(
  root: string,
  reference: string,
): Promise<Uint8Array<ArrayBuffer>> {
  return readVerified(await assetPath(root, reference), reference);
}

async function readVerified(path: string, reference: string) {
  const bytes = await readBounded(path, MAX_ATTACHMENT_BYTES);
  if (
    reference.slice("assets/f-".length, "assets/f-".length + 64) !==
    (await digest(bytes))
  )
    throw new Error("Canvas asset content differs from its stored digest");
  return bytes;
}

function storedCanvasDirectory(item: Zotero.Item) {
  if (!item.isStoredFileAttachment())
    throw new Error("Canvas has no stored asset directory");
  return Zotero.Attachments.getStorageDirectory(item).path;
}

export function acquireDeletedCanvasAssets(item: Zotero.Item) {
  return acquireDeletedImageAssets(item, async (reference, source) => {
    // readVerified checks the source leaf. On undo the destination leaf is absent;
    // the shared restore copies with noOverwrite and never follows an existing leaf.
    await assetPath(storedCanvasDirectory(item), reference, true);
    await readVerified(source, reference);
  });
}

async function storedAssetPath(item: Zotero.Item, reference: string) {
  const path = await assetPath(storedCanvasDirectory(item), reference);
  const backup = getDeletedImageAssetPath(item, reference);
  return backup && !(await IOUtils.exists(path)) ? backup : path;
}

export async function readWhiteboardAsset(
  item: Zotero.Item,
  reference: string,
) {
  return readVerified(await storedAssetPath(item, reference), reference);
}

export async function readWhiteboardSurfaceAsset(
  item: Zotero.Item,
  reference: string,
  mode: CanvasAssetReadMode,
): Promise<CanvasAssetReadResult> {
  const path = await storedAssetPath(item, reference);
  if (mode === "exists") {
    if (Zotero.File.pathToFile(path).isSymlink()) return null;
    const stat = await IOUtils.stat(path);
    return stat.type === "regular" &&
      typeof stat.size === "number" &&
      stat.size <= MAX_ATTACHMENT_BYTES
      ? true
      : null;
  }
  const bytes = await readVerified(path, reference);
  if (mode === "image") {
    const mime = inferAttachmentContentType(reference);
    if (!mime.startsWith("image/")) return null;
    if (
      mime === "image/svg+xml" &&
      !isSafeSvgSource(new TextDecoder().decode(bytes))
    )
      return null;
  }
  return bytes;
}
