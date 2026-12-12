import { getString } from "../../utils/locale";
import { readWhiteboardAsset } from "./asset-files";
import {
  type DecodedEmbeddedFile,
  decodeEmbeddedFileData,
  embeddedFileNodeRaw,
  MAX_ATTACHMENT_BYTES,
  requiresExplicitSave,
  safeEmbeddedFilename,
} from "./embedded-file";
import type { WhiteboardSession } from "./session-registry";
import { createWhiteboardSourceGateway } from "./source-file-open";
import { toast } from "./toast";

function embeddedFilePath(data: {
  title: string;
  contentType: string;
}): string {
  const token = (() => {
    try {
      return crypto.randomUUID();
    } catch {
      return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  })();
  return PathUtils.join(
    Zotero.getTempDirectory().path,
    "bamboo-whiteboard-embedded",
    `${token}-${safeEmbeddedFilename(data.title, data.contentType, {
      forOpen: true,
    })}`,
  );
}

export async function openEmbeddedFile(
  session: WhiteboardSession,
  nodeId: string,
  attachmentId?: string,
) {
  if (session.transitioning || session.closing) return;
  const editor = session.editor;
  if (!editor) throw new Error(getString("whiteboard-file-unavailable"));
  const shot = await editor.requestSnapshot();
  // The snapshot is asynchronous; discard it if this surface was replaced or closed.
  if (session.editor !== editor || session.transitioning || session.closing)
    return;
  const raw = embeddedFileNodeRaw(shot.snapshot, nodeId, attachmentId);
  if (!raw) throw new Error(getString("whiteboard-file-unavailable"));
  if (raw.source) {
    await createWhiteboardSourceGateway(session.win).open({
      kind: "attachment",
      source: raw.source,
    });
    return;
  }
  if (
    raw.size !== undefined &&
    (raw.size > MAX_ATTACHMENT_BYTES || raw.size < 0)
  )
    throw new Error(getString("whiteboard-file-too-large"));
  let data: DecodedEmbeddedFile | null;
  if (raw.fileAsset && raw.contentType) {
    try {
      const item = Zotero.Items.get(session.itemID);
      if (!item) throw new Error(getString("whiteboard-file-unavailable"));
      const bytes = await readWhiteboardAsset(item, raw.fileAsset);
      if (raw.size !== undefined && raw.size !== bytes.length)
        throw new Error("Canvas asset size differs");
      data = {
        bytes,
        size: bytes.length,
        title: raw.title,
        contentType: raw.contentType,
      };
    } catch {
      throw new Error(getString("whiteboard-file-unavailable"));
    }
    if (session.editor !== editor || session.transitioning || session.closing)
      return;
  } else {
    data = decodeEmbeddedFileData(raw);
  }
  if (!data) throw new Error(getString("whiteboard-file-unavailable"));

  if (requiresExplicitSave(data.title, data.contentType)) {
    const filename = safeEmbeddedFilename(data.title, data.contentType);
    const picked = await new ztoolkit.FilePicker(
      getString("whiteboard-file-open"),
      "save",
      [[getString("whiteboard-file-generic"), "*.*"]],
      filename,
      session.win,
    ).open();
    if (
      !picked ||
      session.editor !== editor ||
      session.transitioning ||
      session.closing
    )
      return;
    await IOUtils.write(picked, data.bytes);
    toast(getString("whiteboard-file-open"), "success");
    return;
  }

  const path = embeddedFilePath(data);
  const directory = PathUtils.parent(path);
  if (!directory) throw new Error(getString("whiteboard-file-unavailable"));
  await IOUtils.makeDirectory(directory, {
    ignoreExisting: true,
    createAncestors: true,
  });
  await IOUtils.write(path, data.bytes);
  if (session.editor !== editor || session.transitioning || session.closing)
    return;
  const launchFile = (
    Zotero as unknown as {
      launchFile?: (filePath: string) => unknown;
    }
  ).launchFile;
  if (typeof launchFile !== "function") {
    throw new Error(getString("whiteboard-file-unavailable"));
  }
  await launchFile(path);
}
