import { getString } from "../../utils/locale";
import { isSlidesAttachment } from "./detect";
import { openSlidesView } from "./view";

export async function openSlidesAttachment(
  item: Zotero.Item,
): Promise<boolean> {
  if (!isSlidesAttachment(item)) return false;
  if (item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE) {
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: getString("slides-linked"), type: "default" })
      .show();
    return false;
  }
  try {
    await openSlidesView(item.id);
  } catch (error) {
    ztoolkit.log("Opening slide deck failed", error);
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: getString("slides-open-error"), type: "fail" })
      .show();
  }
  return true;
}
