import { isMarkdownAttachment } from "../detect";
import { getString } from "../../../utils/locale";

export function exportParent(itemID: number) {
  const item = Zotero.Items.get(itemID);
  if (
    !isMarkdownAttachment(item) ||
    item.deleted ||
    !item.isStoredFileAttachment()
  )
    return undefined;
  const parent = item.parentItem;
  if (
    !parent ||
    parent.deleted ||
    !parent.isRegularItem() ||
    !parent.isEditable()
  )
    return undefined;
  const library = Zotero.Libraries.get(parent.libraryID);
  return library && library.filesEditable ? parent : undefined;
}

export async function importPaperExport(
  itemID: number,
  parentID: number | undefined,
  file: string,
  contentType: string,
) {
  const parent = exportParent(itemID);
  if (!parent || parent.id !== parentID)
    throw new Error(getString("paper-export-parent-changed"));
  return Zotero.Attachments.importFromFile({
    parentItemID: parent.id,
    file,
    contentType,
  });
}
