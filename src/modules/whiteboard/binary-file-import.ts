import {
  inferAttachmentContentType,
  MAX_ATTACHMENT_BYTES,
} from "../../../packages/whiteboard/src/model/file-attachment";
import type { CanvasFileImportInput, CanvasFileImportResult } from "./protocol";
import {
  withCanvasImportBatch,
  type CanvasResourceStore,
} from "./asset-migration";

const chunkBytes = 4 * 1024 * 1024;

/** Only the structured-cloned File can supply a native path. A pasted Blob has none. */
async function stageFile(
  stage: <R>(write: (store: CanvasResourceStore) => Promise<R>) => Promise<R>,
  item: Zotero.Item,
  file: File,
  thumbnail: Blob | undefined,
  current: () => boolean,
): Promise<CanvasFileImportResult> {
  if (!current()) return { error: "failed" };
  let temporary: string | undefined;
  try {
    // Read native WebIDL slots in the receiving realm. An expando or ordinary
    // object with a "path" field is never a source of filesystem authority.
    const FileCtor = Zotero.getMainWindow().File;
    const title: string = Object.getOwnPropertyDescriptor(
      FileCtor.prototype,
      "name",
    )!.get!.call(file);
    if (!title || title.length > 512) return { error: "failed" };
    const path: string | undefined = Object.getOwnPropertyDescriptor(
      FileCtor.prototype,
      "mozFullPath",
    )?.get?.call(file);
    const contentType = inferAttachmentContentType(title, file.type);
    let input:
      { path: string; size: number } | { bytes: Uint8Array<ArrayBuffer> };
    if (path) input = { path, size: file.size };
    else if (file.size <= MAX_ATTACHMENT_BYTES)
      input = { bytes: new Uint8Array(await file.arrayBuffer()) };
    else {
      temporary = await IOUtils.createUniqueFile(
        PathUtils.tempDir,
        "scholar-sketch-canvas-import",
      );
      for (let offset = 0; offset < file.size; offset += chunkBytes) {
        if (!current()) return { error: "failed" };
        const chunk = await file
          .slice(offset, offset + chunkBytes)
          .arrayBuffer();
        await IOUtils.write(temporary, new Uint8Array(chunk), {
          mode: "append",
        });
      }
      input = { path: temporary, size: file.size };
    }
    return await stage(async (store) => {
      if (!current()) throw new Error("Canvas session closed");
      const original = await store.file({ title, contentType, ...input });
      let thumbnailAsset: string | undefined;
      if (
        original.fileAsset &&
        thumbnail &&
        thumbnail.size <= 256 * 1024 &&
        (thumbnail.type === "image/webp" || thumbnail.type === "image/png")
      )
        thumbnailAsset = await store.thumbnail({
          title,
          contentType: thumbnail.type,
          bytes: new Uint8Array(await thumbnail.arrayBuffer()),
        });
      if (!current()) throw new Error("Canvas session closed");
      return { ...original, ...(thumbnailAsset ? { thumbnailAsset } : {}) };
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "CANVAS_ASSET_PARENT_REQUIRED")
      return { error: "parent-required" };
    ztoolkit.log("Could not import canvas file", item.id, error);
    return { error: "failed" };
  } finally {
    if (temporary) await IOUtils.remove(temporary, { ignoreAbsent: true });
  }
}

export async function importWhiteboardBinaryFiles(
  item: Zotero.Item,
  files: CanvasFileImportInput[],
  current: () => boolean,
  accept: (results: CanvasFileImportResult[]) => Promise<boolean>,
) {
  if (!current()) return;
  await withCanvasImportBatch(
    item,
    async (stage) => {
      const results: CanvasFileImportResult[] = [];
      for (const { file, thumbnail } of files)
        results.push(await stageFile(stage, item, file, thumbnail, current));
      return results;
    },
    (results) => (current() ? accept(results) : Promise.resolve(false)),
  );
}
