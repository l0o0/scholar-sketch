import type { DeletedImageAssets } from "../markdown/images/deleted-assets";
import { canvasAssetReferences } from "../../../packages/whiteboard/src/model/asset-references";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import {
  FileConflictError,
  preserveFileDraft,
  type FileRevision,
} from "../file-safety";
import {
  canMigrateCanvasAssets,
  hasEmbeddedCanvasAssets,
  withExternalizedCanvasAssets,
  writeExternalCanvasAssets,
} from "./asset-migration";
import {
  hasOpaqueCanvasNode,
  serializeCanvasDocument,
} from "../../../packages/whiteboard/src/model/canvas-file";
import { writeCanvasFile, type AtomicWriteUTF8 } from "./file-io";
import type { CanvasDocument } from "./snapshot";

/** Shared write path for Canvas editors and the closed-document API. */
export async function persistCanvasAttachment(
  item: Zotero.Item,
  document: CanvasDocument,
  options: {
    revision: FileRevision;
    writeUTF8?: AtomicWriteUTF8;
    migrateAssets?: boolean;
    waitForSync?: boolean;
    assertAtCommit?: () => void;
    deletedAssets?: DeletedImageAssets;
    canDeleteAssets?: () => boolean;
    mustMigrate?: boolean;
    onPersisted?: (document: CanvasDocument) => void;
  },
): Promise<string> {
  const preserveDraft = () =>
    preserveFileDraft(item, serializeCanvasDocument(document));
  try {
    return await withAttachmentWrite(
      item,
      async () => {
        // Sync or a native rename may have changed the path while we waited.
        const path = await item.getFilePathAsync();
        if (!path) throw new Error("Canvas file is unavailable");
        const write = (
          snapshot: CanvasDocument,
          recoveryContent?: () => string,
        ) =>
          writeCanvasFile(path, snapshot, {
            ...options,
            item,
            recoveryContent,
          });
        if (
          writeExternalCanvasAssets &&
          options.migrateAssets !== false &&
          hasEmbeddedCanvasAssets(document) &&
          canMigrateCanvasAssets(item)
        ) {
          // Avoid acquiring resources for an already stale API or open-time snapshot.
          if (
            String(await Zotero.File.getContentsAsync(path)) !==
            options.revision.content
          ) {
            await preserveDraft();
            throw new FileConflictError();
          }
          let converted: CanvasDocument;
          try {
            converted = await withExternalizedCanvasAssets(
              item,
              path,
              document,
              async (snapshot) => {
                // The upload gate stays held until the protected replacement completes.
                // A failure marking the package must happen before the canvas references it.
                await markAttachmentForUpload(item);
                // A failed transaction can roll back its newly imported resources.
                await write(snapshot, () => serializeCanvasDocument(document));
                return snapshot;
              },
            );
          } catch (error) {
            if (
              options.mustMigrate ||
              (error as { code?: string }).code !==
                "CANVAS_ASSET_PARENT_REQUIRED"
            )
              throw error;
            // Independent canvases can still be edited before they gain a regular parent.
            await write(document);
            await markAttachmentForUpload(item);
            converted = document;
          }
          options.onPersisted?.(converted);
          return path;
        }
        const deleted = options.deletedAssets;
        const references = deleted?.pending
          ? canvasAssetReferences(document)
          : undefined;
        if (references && deleted) {
          let restored = true;
          try {
            restored = await deleted.restore(references);
          } finally {
            if (restored)
              await markAttachmentForUpload(item, { packageChanged: true });
          }
        }
        const target = await write(document);
        await markAttachmentForUpload(item);
        // Unknown node formats can contain additional resource references.
        if (
          references &&
          deleted &&
          options.canDeleteAssets &&
          !document.nodes.some(
            (node) =>
              hasOpaqueCanvasNode(node) ||
              (node.kind === "pdf" && node.data.asset),
          )
        ) {
          let removed = true;
          try {
            removed = await deleted.remove(references, options.canDeleteAssets);
          } finally {
            if (removed)
              await markAttachmentForUpload(item, { packageChanged: true });
          }
        }
        options.onPersisted?.(document);
        return target;
      },
      preserveDraft,
      { waitForSync: options.waitForSync },
    );
  } catch (error) {
    if ((error as { code?: string })?.code === "ATTACHMENT_SYNC_CONFLICT") {
      await preserveDraft();
    }
    throw error;
  }
}
