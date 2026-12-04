import { getSelectedLibraryIDs } from "../../compat/zotero-pane";
import { getString } from "../../utils/locale";
import { watchCreationMenus } from "../creation-toolbar";
import { canvasApi } from "../whiteboard/api";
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
  if (active()) {
    const mainWindows = Zotero.getMainWindows();
    const owner =
      mainWindows.find((candidate) => candidate === win) ??
      mainWindows.find((candidate) => candidate === win.opener);
    await openSlidesView(result.itemID, { win: owner, shouldOpen: active });
  }
}

export function registerSlidesMenus(win: MainWindow) {
  unregisterSlidesMenus(win);
  const release = registerSlidesTabHooks(win);
  const doc = win.document;
  const detach = watchCreationMenus(win, (groups) => {
    const popup = groups?.root ?? doc.querySelector("#menu_ToolsPopup");
    if (!popup) return;
    let active = true;
    let busy = false;
    const alive = () => active && !win.closed && popup.isConnected;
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
      const parent = selected?.isRegularItem()
        ? selected
        : selected?.parentItem;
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
      if (
        event.target !== popup &&
        event.target !== groups?.create &&
        event.target !== groups?.transfer
      )
        return;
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
    for (const action of ["new", "import"] as const) {
      const entry = doc.createXULElement("menuitem");
      entry.id = `${addon.data.config.addonRef}-slides-${action}`;
      entry.setAttribute(
        "label",
        getString(
          groups && action === "new"
            ? "toolbar-create-slides"
            : `slides-${action}`,
        ),
      );
      if (action === "new") {
        entry.setAttribute("class", "menuitem-iconic");
        entry.setAttribute(
          "image",
          "chrome://zotero/skin/item-type/16/light/presentation.svg",
        );
      }
      entry.addEventListener("command", () => void run(action));
      elements.push(entry);
      if (!groups) popup.append(entry);
      else if (action === "new") groups.create.append(entry);
      else groups.transfer.insertBefore(entry, groups.exportSeparator);
    }
    popup.addEventListener("popupshowing", refresh);
    return () => {
      active = false;
      popup?.removeEventListener("popupshowing", refresh);
      elements.forEach((entry) => entry.remove());
    };
  });
  windows.set(win, () => {
    detach();
    release();
  });
}

export function unregisterSlidesMenus(win: Window) {
  windows.get(win)?.();
  windows.delete(win);
}
