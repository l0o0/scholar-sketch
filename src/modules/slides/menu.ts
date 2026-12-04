import { getSelectedLibraryIDs } from "../../compat/zotero-pane";
import { getString } from "../../utils/locale";
import { canvasApi } from "../whiteboard/api";
import { registerFileHistoryMenu } from "../file-history-ui";
import { isSlidesAttachment } from "./detect";
import { deckFromOutline } from "./outline";
import { slidesService } from "./service";
import { openSlidesView, registerSlidesTabHooks } from "./view";

type MainWindow = _ZoteroTypes.MainWindow;
const windows = new Map<Window, () => void>();

function askTitle(win: Window, initial: string) {
  return win.prompt(getString("slides-title"), initial)?.trim() || undefined;
}

function reportFailure(error: unknown) {
  ztoolkit.log("Creating or opening slides failed", error);
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({ text: getString("slides-action-error"), type: "fail" })
    .show();
}

export async function createSlidesFromCanvas(
  canvas: Zotero.Item,
  win: Window,
  active: () => boolean,
) {
  const outline = await canvasApi.outline(canvas.id);
  if (!active()) return;
  const title = askTitle(win, outline.title.replace(/\.canvas$/i, ""));
  if (!title || !active()) return;
  const deck = deckFromOutline(title, outline.markdown);
  const result = await slidesService.create({
    deck,
    libraryID: canvas.libraryID,
    ...(canvas.parentItem?.itemType === "presentation"
      ? { parentItemID: canvas.parentItem.id }
      : {}),
  });
  if (active()) await openSlidesView(result.itemID, { shouldOpen: active });
}

export function registerSlidesMenus(win: MainWindow) {
  unregisterSlidesMenus(win);
  const release = registerSlidesTabHooks(win);
  const doc = win.document;
  const itemPopup = doc.querySelector<HTMLElement>("#zotero-itemmenu");
  const releaseHistory =
    itemPopup && registerFileHistoryMenu(win, itemPopup, isSlidesAttachment);
  const popup =
    doc
      .getElementById(`${addon.data.config.addonRef}-create-document`)
      ?.querySelector("menupopup") ?? doc.querySelector("#menu_ToolsPopup");
  let active = true;
  let busy = false;
  const alive = () => active && !win.closed;
  const elements: Element[] = [];
  const run = async (action: "new" | "import") => {
    if (!alive() || busy) return;
    const libraryID =
      getSelectedLibraryIDs(win.ZoteroPane)[0] ??
      Zotero.Libraries.userLibraryID;
    const library = Zotero.Libraries.get(libraryID);
    if (!library || !library.editable || !library.filesEditable) return;
    const items = win.ZoteroPane?.getSelectedItems?.() ?? [];
    const selected = items.length === 1 ? items[0] : undefined;
    const parent = selected?.isRegularItem() ? selected : selected?.parentItem;
    const opts = {
      libraryID,
      ...(parent &&
      parent.itemType === "presentation" &&
      parent.libraryID === libraryID &&
      !parent.deleted
        ? { parentItemID: parent.id }
        : {}),
    };
    busy = true;
    try {
      let result;
      if (action === "import") {
        const path = await new ztoolkit.FilePicker(
          getString("slides-import"),
          "open",
          [[getString("slides-file"), "*.slides.json;*.json"]],
          undefined,
          win,
        ).open();
        if (!path || !alive()) return;
        result = await slidesService.importPackage(path, opts);
      } else {
        const title = askTitle(win, "");
        if (!title || !alive()) return;
        result = await slidesService.create({
          ...opts,
          deck: deckFromOutline(title, ""),
        });
      }
      if (alive())
        await openSlidesView(result.itemID, { win, shouldOpen: alive });
    } catch (error) {
      if (alive()) reportFailure(error);
    } finally {
      busy = false;
    }
  };
  const refresh = (event: Event) => {
    if (event.target !== popup) return;
    const library = Zotero.Libraries.get(
      getSelectedLibraryIDs(win.ZoteroPane)[0] ??
        Zotero.Libraries.userLibraryID,
    );
    for (const entry of elements) {
      if (library && library.editable && library.filesEditable && !busy)
        entry.removeAttribute("disabled");
      else entry.setAttribute("disabled", "true");
    }
  };
  if (popup) {
    for (const action of ["new", "import"] as const) {
      const entry = doc.createXULElement("menuitem");
      entry.id = `${addon.data.config.addonRef}-slides-${action}`;
      entry.setAttribute("label", getString(`slides-${action}`));
      entry.addEventListener("command", () => void run(action));
      elements.push(entry);
      popup.append(entry);
    }
    popup.addEventListener("popupshowing", refresh);
  }
  windows.set(win, () => {
    active = false;
    releaseHistory?.();
    popup?.removeEventListener("popupshowing", refresh);
    elements.forEach((entry) => entry.remove());
    release();
  });
}

export function unregisterSlidesMenus(win: Window) {
  windows.get(win)?.();
  windows.delete(win);
}
