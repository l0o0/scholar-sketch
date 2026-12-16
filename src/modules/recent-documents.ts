import { config } from "../../package.json";
import { isMarkdownAttachment } from "./markdown/detect";
import { isSlidesAttachment } from "./slides/detect";
import { isWhiteboardAttachment } from "./whiteboard/detect";
import type { WorkspaceDocument } from "./workspace-state";

const pref = `${config.prefsPrefix}.recentDocuments`;
const legacyPref = "extensions.zotero.zoteromarkdown.recentWhiteboards";
const limit = 8;

function recentIDs(): number[] {
  const raw =
    Zotero.Prefs.get(pref, true) ?? Zotero.Prefs.get(legacyPref, true);
  if (typeof raw !== "string") return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((id): id is number => Number.isSafeInteger(id) && id > 0),
    ),
  ].slice(0, limit);
}

export function rememberRecentDocument(itemID: number) {
  try {
    const ids = recentIDs();
    if (ids[0] === itemID) return;
    Zotero.Prefs.set(
      pref,
      JSON.stringify(
        [itemID, ...ids.filter((id) => id !== itemID)].slice(0, limit),
      ),
      true,
    );
  } catch (error) {
    ztoolkit.log("Could not update recent documents", error);
  }
}

export interface RecentDocument {
  item: Zotero.Item;
  kind: WorkspaceDocument["kind"];
}

export async function recentDocumentKind(
  item: Zotero.Item | false | undefined,
): Promise<RecentDocument["kind"] | undefined> {
  if (!item || item.deleted) return undefined;
  if (item.parentItemID) {
    const parent = await Zotero.Items.getAsync(item.parentItemID);
    if (!parent || parent.deleted) return undefined;
  }
  if (isSlidesAttachment(item)) {
    return item.attachmentLinkMode ===
      Zotero.Attachments.LINK_MODE_IMPORTED_FILE
      ? "slides"
      : undefined;
  }
  if (isWhiteboardAttachment(item)) return "canvas";
  if (isMarkdownAttachment(item)) return "markdown";
  return undefined;
}

export async function recentDocuments(): Promise<RecentDocument[]> {
  const ids = recentIDs();
  if (!ids.length) return [];
  // getAsync may return cached items before those still being loaded.
  const items = await Zotero.Items.getAsync(ids);
  const byID = new Map(items.map((item) => [item.id, item]));
  const entries: RecentDocument[] = [];
  for (const id of ids) {
    const item = byID.get(id);
    const kind = await recentDocumentKind(item);
    if (item && kind) entries.push({ item, kind });
  }
  await Zotero.Items.loadDataTypes(
    entries.map(({ item }) => item),
    ["itemData"],
  );
  return entries;
}
