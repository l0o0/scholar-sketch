import { canvasAssetReferences } from "../../../packages/whiteboard/src/model/asset-references";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import {
  assertMarkdownImportTarget,
  type MarkdownImportTarget,
} from "../markdown/transfer";
import { assertTransferContinues } from "../markdown/export-notes";
import {
  readWhiteboardAsset,
  readWhiteboardAssetFromDirectory,
} from "./asset-files";
import { readCanvasFile } from "./file-io";
import { assertPinsNotReclaimed, pinsByTarget } from "./api";
import { withArtifactPinGuards } from "./artifact-revision-pins";
import { whiteboardRegistry } from "./session-registry";

async function stageCanvasPackage(
  destination: string,
  filename: string,
  source: Awaited<ReturnType<typeof readCanvasFile>>,
  read: (path: string) => Promise<Uint8Array<ArrayBuffer>>,
) {
  if (source.issues.length)
    throw new Error("The canvas contains unreadable cards or connections");
  const paths = canvasAssetReferences(source.document);
  if (paths.length) {
    await IOUtils.makeDirectory(PathUtils.join(destination, "assets"), {
      ignoreExisting: false,
    });
    for (const path of paths) {
      const bytes = await read(path);
      await IOUtils.write(
        PathUtils.join(destination, ...path.split("/")),
        bytes,
        { mode: "create" },
      );
    }
  }
  const path = PathUtils.join(destination, filename);
  await IOUtils.writeUTF8(path, source.source, { mode: "create" });
  return path;
}

/** Publish the canvas and its referenced files together. Existing packages are never merged. */
export async function exportCanvasPackage(
  item: Zotero.Item,
  destinationDirectory: string,
) {
  const path = await item.getFilePathAsync();
  if (!path) throw new Error("Canvas file is unavailable");
  const session = whiteboardRegistry.findByItem(item.id);
  if (session) {
    if (session.transitioning || session.closing || !session.saveCoordinator)
      throw new Error("Canvas is changing views");
    await session.saveCoordinator.request({ force: true });
  }
  const filename = PathUtils.filename(path);
  const staging = await IOUtils.createUniqueDirectory(
    destinationDirectory,
    ".canvas-export",
  );
  let published = false;
  try {
    const source = await readCanvasFile(path);
    await stageCanvasPackage(staging, filename, source, (ref) =>
      readWhiteboardAsset(item, ref),
    );
    const folder = filename.replace(/\.canvas$/i, "") || "Canvas";
    const directory = PathUtils.join(
      destinationDirectory,
      folder + "-" + Zotero.Utilities.randomString(),
    );
    await IOUtils.move(staging, directory, { noOverwrite: true });
    published = true;
    return directory;
  } finally {
    if (!published) await IOUtils.remove(staging, { recursive: true });
  }
}

export async function importCanvasPackage(
  sourcePath: string,
  target: Pick<MarkdownImportTarget, "libraryID" | "parent" | "collectionID">,
  shouldContinue?: () => boolean,
) {
  assertMarkdownImportTarget(target);
  const root = PathUtils.parent(sourcePath);
  if (
    !root ||
    Zotero.File.pathToFile(sourcePath).isSymlink() ||
    (await IOUtils.stat(sourcePath)).type !== "regular"
  )
    throw new Error("Choose a regular .canvas file");
  const source = await readCanvasFile(sourcePath);
  const pins = [...pinsByTarget(source.document, target.libraryID).values()];
  return withArtifactPinGuards(
    pins.map(({ ref }) => ref),
    async () => {
      await assertPinsNotReclaimed(pins);
      const filename = PathUtils.filename(sourcePath);
      const staging = await IOUtils.createUniqueDirectory(
        Zotero.getTempDirectory().path,
        "canvas-import",
      );
      try {
        const file = await stageCanvasPackage(
          staging,
          filename,
          source,
          (ref) => readWhiteboardAssetFromDirectory(root, ref),
        );
        assertTransferContinues(shouldContinue);
        assertMarkdownImportTarget(target);
        const importSnapshot = Zotero.Attachments.importSnapshotFromFile;
        if (typeof importSnapshot !== "function")
          throw new Error("This Zotero host cannot import canvas packages");
        const item = await importSnapshot.call(Zotero.Attachments, {
          file,
          url: "",
          title: filename,
          contentType: "application/json",
          charset: "utf-8",
          parentItemID: target.parent?.id,
          libraryID: target.parent ? undefined : target.libraryID,
          singleFile: false,
          saveOptions: { skipSelect: true },
        });
        if (!item?.id)
          throw new Error("Canvas package import returned no item");
        try {
          await withAttachmentWrite(item, async () => {
            assertTransferContinues(shouldContinue);
            assertMarkdownImportTarget(target);
            item.attachmentLinkMode =
              Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
            if (!target.parent && target.collectionID)
              item.setCollections([target.collectionID]);
            await item.saveTx({ skipSelect: true });
            await markAttachmentForUpload(item, { packageChanged: true });
          });
          assertTransferContinues(shouldContinue);
        } catch (error) {
          await item.eraseTx();
          throw error;
        }
        return item;
      } finally {
        await IOUtils.remove(staging, { recursive: true });
      }
    },
  );
}
