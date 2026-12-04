import { PatchHelper } from "zotero-plugin-toolkit";
import { openSlidesAttachment } from "../slides/open";
import { ArtifactError } from "./schema";
import { isArtifactAttachment } from "./repository";
import { notifyArtifact, openArtifactView } from "./view";

let patch: PatchHelper | undefined;

export async function openArtifactAttachment(
  item: Zotero.Item,
  win?: _ZoteroTypes.MainWindow,
  shouldOpen = () => !win?.closed,
): Promise<boolean> {
  if (!isArtifactAttachment(item)) return false;
  if (!shouldOpen()) return true;
  if (item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_IMPORTED_FILE) {
    notifyArtifact("linked");
    return true;
  }
  try {
    await openArtifactView(item.id, { win, shouldOpen });
  } catch (error) {
    if (
      error instanceof ArtifactError &&
      error.code === "UNSUPPORTED_ATTACHMENT"
    ) {
      if (shouldOpen()) notifyArtifact("unsupported");
      return true;
    }
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
    if (shouldOpen()) notifyArtifact("open-failed");
  }
  // Once recognized, use the artifact reader or its error state. Sending the
  // manifest to a system handler would bypass the artifact presentation rules.
  return true;
}

export function registerArtifactFileOpenInterceptor() {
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
        if (await openArtifactAttachment(item)) return true;
        return original.apply(this, [item, params] as never);
      } as typeof Zotero.FileHandlers.open;
    },
  });
  patch.enable();
}

export function unregisterArtifactFileOpenInterceptor() {
  patch?.disable();
  patch = undefined;
}
