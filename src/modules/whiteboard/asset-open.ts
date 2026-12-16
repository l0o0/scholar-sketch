import {
  canMigrateCanvasAssets,
  hasEmbeddedCanvasAssets,
  writeExternalCanvasAssets,
} from "./asset-migration";
import { readCanvasFile } from "./file-io";
import { persistCanvasAttachment } from "./persist";

/** API reads and transfers from a live editor use readCanvasFile directly. */
export async function readCanvasForOpen(
  item: Zotero.Item,
  path: string,
  onDeferred: (error: unknown) => void,
): ReturnType<typeof readCanvasFile> {
  const original = await readCanvasFile(path);
  if (
    !writeExternalCanvasAssets ||
    original.issues.length ||
    !hasEmbeddedCanvasAssets(original.document) ||
    !canMigrateCanvasAssets(item)
  )
    return original;
  const revision = { content: original.source };
  let document = original.document;
  try {
    await persistCanvasAttachment(item, document, {
      revision,
      mustMigrate: true,
      onPersisted: (persisted) => {
        document = persisted;
      },
    });
    return { ...original, document, source: revision.content };
  } catch (error) {
    onDeferred(error);
    // A sync or external edit may have won while materializing the resources.
    // The attachment on disk owns both the editor snapshot and its save baseline.
    return readCanvasFile((await item.getFilePathAsync()) || path);
  }
}
