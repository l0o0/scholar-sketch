import { readWhiteboardAsset } from "./asset-files";
import { withCanvasImportBatch } from "./asset-migration";
import { isWhiteboardAttachment } from "./detect";

let copied: { token: string; itemID: number; paths: Set<string> } | undefined;

/** Clipboard data selects a previously copied set; it never supplies a source filesystem path. */
export function rememberCopiedCanvasAssets(
  itemID: number,
  token: string,
  paths: string[],
) {
  copied = { itemID, token, paths: new Set(paths) };
}

export async function copySelectionAssets(
  targetID: number,
  token: string,
  paths: string[],
  current: () => boolean,
  accept: () => Promise<boolean> = async () => true,
) {
  const source = copied;
  if (
    !source ||
    source.token !== token ||
    paths.some((path) => !source.paths.has(path)) ||
    !current()
  )
    return false;
  const [origin, target] = await Promise.all([
    Zotero.Items.getAsync(source.itemID),
    Zotero.Items.getAsync(targetID),
  ]);
  if (
    !isWhiteboardAttachment(origin) ||
    !isWhiteboardAttachment(target) ||
    origin.deleted ||
    target.deleted ||
    !current()
  )
    return false;
  if (source.itemID === targetID) {
    for (const path of new Set(paths)) await readWhiteboardAsset(origin, path);
    return current() && accept();
  }
  return withCanvasImportBatch(
    target,
    (stage) =>
      stage(async (store) => {
        for (const path of new Set(paths)) {
          const bytes = await readWhiteboardAsset(origin, path);
          await store.copyAsset(path, bytes);
        }
      }),
    async () => current() && accept(),
  );
}
