import {
  canvasMarkdownAssets,
  replaceCanvasMarkdownAsset,
} from "../model/asset-references";
import type { CanvasDocument } from "../model/document";
import {
  encodeBase64,
  inferAttachmentContentType,
} from "../model/file-attachment";
import type { CanvasAssetReader } from "./canvas-assets";

/** Build self-contained SVG/Markdown input without modifying the live canvas or its undo history. */
export async function embedCanvasExportAssets(
  document: CanvasDocument,
  read: CanvasAssetReader,
) {
  const resolved = new Map<string, string>();
  async function dataURL(
    path: string,
    mime = inferAttachmentContentType(path),
    mode: "file" | "image" = "file",
  ) {
    const key = mode + ":" + mime + ":" + path;
    if (resolved.has(key)) return resolved.get(key)!;
    const bytes = await read(path, mode);
    if (!bytes || bytes === true)
      throw new Error("Canvas export resource is unavailable");
    const data = `data:${mime};base64,${encodeBase64(bytes)}`;
    resolved.set(key, data);
    return data;
  }

  const result: CanvasDocument = { ...document, nodes: [] };
  for (const node of document.nodes) {
    if (node.kind === "attachment" || node.kind === "pdf") {
      const data = { ...node.data };
      if (data.fileAsset)
        data.fileData = await dataURL(data.fileAsset, data.contentType);
      if (data.thumbnailAsset)
        data.image = await dataURL(data.thumbnailAsset, undefined, "image");
      result.nodes.push({ ...node, data });
    } else if (node.kind === "note") {
      const attachments = [];
      for (const file of node.attachments ?? []) {
        attachments.push(
          file.fileAsset
            ? {
                ...file,
                fileData: await dataURL(file.fileAsset, file.contentType),
              }
            : file,
        );
      }
      let content = node.content;
      for (const ref of canvasMarkdownAssets(content).reverse()) {
        const mime = inferAttachmentContentType(ref.path);
        if (!mime.startsWith("image/")) continue;
        content = replaceCanvasMarkdownAsset(
          content,
          ref,
          await dataURL(ref.path, mime, "image"),
        );
      }
      result.nodes.push({
        ...node,
        content,
        ...(node.attachments ? { attachments } : {}),
      });
    } else result.nodes.push(node);
  }
  return result;
}
