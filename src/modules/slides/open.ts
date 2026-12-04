import { PatchHelper } from "zotero-plugin-toolkit";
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
    return true;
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

let patch: PatchHelper | undefined;

export function registerSlidesFileOpenInterceptor() {
  if (patch) return;
  patch = new PatchHelper();
  patch.setData({
    target: Zotero.FileHandlers,
    funcSign: "open",
    enabled: true,
    patcher: (original) => {
      return async function patchedOpen(
        this: typeof Zotero.FileHandlers,
        item: Zotero.Item,
        params?: unknown,
      ) {
        if (await openSlidesAttachment(item)) return true;
        return original.apply(this, [item, params] as never);
      } as typeof Zotero.FileHandlers.open;
    },
  });
  patch.enable();
}

export function unregisterSlidesFileOpenInterceptor() {
  patch?.disable();
  patch = undefined;
}
