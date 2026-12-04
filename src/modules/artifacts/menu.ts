import { getSelectedLibraryIDs } from "../../compat/zotero-pane";
import { artifactString as label } from "./i18n";
import { openArtifactAttachment } from "./open";
import { importArtifactPackage } from "./package";
import {
  isArtifactAttachment,
  isSupportedArtifactAttachment,
} from "./repository";
import { artifactService } from "./service";
import {
  notifyArtifact,
  openArtifactView,
  registerArtifactTabHooks,
} from "./view";

type MainWindow = _ZoteroTypes.MainWindow;
const cleanups = new Map<Window, () => void>();

export async function pickArtifactPackage(
  win: Window,
  options: Parameters<typeof importArtifactPackage>[1] = {},
  shouldImport = () => !win.closed,
) {
  const path = await new ztoolkit.FilePicker(
    label("import"),
    "open",
    [[label("manifest"), "*.json"]],
    undefined,
    win,
  ).open();
  if (!path || !shouldImport()) return undefined;
  return importArtifactPackage(path, options);
}

async function listResearchDocuments(libraryID: number, pending: boolean) {
  const { slidesService } = await import("../slides/service");
  const { slidesReview } = await import("../slides/review");
  const [artifacts, decks] = await Promise.all([
    artifactService.list({ libraryID }),
    slidesService.list({ libraryID }),
  ]);
  const entries = artifacts
    .filter((item) => !pending || item.unresolvedCount > 0)
    .map((item) => ({
      kind: "artifact" as "artifact" | "slides",
      itemID: item.itemID,
      title: item.title,
      updatedAt: item.updatedAt,
    }));
  for (const deck of decks) {
    if (pending) {
      try {
        const review = await slidesReview.list(deck.itemID);
        if (!review.threads.some((thread) => !thread.resolved)) continue;
      } catch (error) {
        ztoolkit.log("Slide review unavailable in pending menu", error);
        continue;
      }
    }
    entries.push({
      kind: "slides",
      itemID: deck.itemID,
      title: deck.title,
      updatedAt: deck.updatedAt,
    });
  }
  return entries
    .sort((a, b) =>
      b.updatedAt
        .replace(" ", "T")
        .localeCompare(a.updatedAt.replace(" ", "T")),
    )
    .slice(0, 12);
}

export function registerArtifactMenus(win: MainWindow) {
  unregisterArtifactMenus(win);
  const doc = win.document;
  const ref = addon.data.config.addonRef;
  const release: Array<() => void> = [registerArtifactTabHooks(win)];
  let disposed = false;
  const alive = () => !disposed && !win.closed;
  const selected = () => {
    const items = win.ZoteroPane?.getSelectedItems?.() ?? [];
    return items.length === 1 ? items[0] : undefined;
  };
  const selectedArtifact = () => {
    const item = selected();
    return item && isArtifactAttachment(item) ? item : undefined;
  };
  const librarySelection = () =>
    getSelectedLibraryIDs(win.ZoteroPane)[0] ?? Zotero.Libraries.userLibraryID;
  const menuItem = (text: Parameters<typeof label>[0], action?: () => void) => {
    const item = doc.createXULElement("menuitem") as XUL.MenuItem;
    item.setAttribute("label", label(text));
    if (action) item.addEventListener("command", action);
    else item.setAttribute("disabled", "true");
    return item;
  };
  const target = () => {
    const item = selected();
    const candidate = item?.isRegularItem() ? item : item?.parentItem;
    const parent =
      candidate?.isRegularItem() && !candidate.deleted ? candidate : undefined;
    const libraryID = parent?.libraryID ?? librarySelection();
    return { libraryID, parentItemID: parent?.id };
  };
  const canImport = (libraryID: number) => {
    const library = Zotero.Libraries.get(libraryID);
    return Boolean(library && library.editable && library.filesEditable);
  };
  let importing = false;
  const startImport = async () => {
    if (!alive() || importing) return;
    const selection = target();
    if (!canImport(selection.libraryID)) return;
    importing = true;
    try {
      const saved = await pickArtifactPackage(win, selection, alive);
      if (!saved || !alive()) return;
      try {
        await openArtifactView(saved.ref, { win, shouldOpen: alive });
      } catch (error) {
        ztoolkit.log("Opening imported artifact failed", error);
        if (alive()) notifyArtifact("imported-open-failed");
      }
    } catch (error) {
      ztoolkit.log("Importing artifact failed", error);
      if (alive()) notifyArtifact("import-failed");
    } finally {
      importing = false;
    }
  };

  const itemPopup = doc.querySelector("#zotero-itemmenu");
  if (itemPopup) {
    const open = menuItem("open", () => {
      const item = selectedArtifact();
      if (item && alive()) void openArtifactAttachment(item, win, alive);
    });
    open.id = `${ref}-item-artifact-open`;
    let generation = 0;
    const show = (event: Event) => {
      if (event.target !== itemPopup) return;
      const request = ++generation;
      const item = selectedArtifact();
      open.hidden = true;
      if (!item) return;
      void isSupportedArtifactAttachment(item)
        .then((supported) => {
          if (
            alive() &&
            request === generation &&
            selectedArtifact()?.id === item.id
          )
            open.hidden = !supported;
        })
        .catch((error) =>
          ztoolkit.log("Checking selected artifact failed", error),
        );
    };
    open.hidden = true;
    itemPopup.append(open);
    itemPopup.addEventListener("popupshowing", show);
    release.push(() => {
      itemPopup.removeEventListener("popupshowing", show);
      open.remove();
    });
  }

  const toolbarPopup = doc
    .getElementById(`${ref}-create-document`)
    ?.querySelector("menupopup");
  const toolsPopup = doc.querySelector("#menu_ToolsPopup");
  const menuHost = toolbarPopup ?? toolsPopup;
  if (menuHost) {
    const separator = doc.createXULElement("menuseparator");
    const importItem = menuItem("import", () => {
      void startImport();
    });
    importItem.id = `${ref}-import-artifact`;
    const showImport = (event: Event) => {
      if (event.target !== menuHost) return;
      if (canImport(target().libraryID) && !importing)
        importItem.removeAttribute("disabled");
      else importItem.setAttribute("disabled", "true");
    };
    menuHost.addEventListener("popupshowing", showImport);
    menuHost.append(separator, importItem);
    release.push(() => {
      menuHost.removeEventListener("popupshowing", showImport);
      separator.remove();
      importItem.remove();
    });
    for (const filter of ["recent", "pending"] as const) {
      const menu = doc.createXULElement("menu");
      menu.setAttribute("label", label(filter));
      const popup = doc.createXULElement("menupopup");
      menu.append(popup);
      menuHost.append(menu);
      let generation = 0;
      const hide = (event: Event) => {
        if (event.target === popup) generation++;
      };
      const show = (event: Event) => {
        if (event.target !== popup || !alive()) return;
        const request = ++generation;
        popup.replaceChildren(menuItem("loading"));
        const libraryID = librarySelection();
        void listResearchDocuments(libraryID, filter === "pending")
          .then((items) => {
            if (!alive() || generation !== request) return;
            popup.replaceChildren();
            for (const item of items) {
              const entry = doc.createXULElement("menuitem");
              entry.setAttribute("label", item.title);
              entry.addEventListener("command", () => {
                if (!alive()) return;
                const open =
                  item.kind === "slides"
                    ? import("../slides/view").then(({ openSlidesView }) =>
                        openSlidesView(item.itemID, { win, shouldOpen: alive }),
                      )
                    : openArtifactView(item.itemID, { win, shouldOpen: alive });
                void open.catch((error) => {
                  ztoolkit.log("Opening artifact menu entry failed", error);
                  if (alive()) notifyArtifact("open-failed");
                });
              });
              popup.append(entry);
            }
            if (!items.length) popup.append(menuItem("empty"));
          })
          .catch((error) => {
            ztoolkit.log("Listing artifacts failed", error);
            if (alive() && generation === request)
              popup.replaceChildren(menuItem("list-failed"));
          });
      };
      popup.addEventListener("popupshowing", show);
      popup.addEventListener("popuphidden", hide);
      release.push(() => {
        popup.removeEventListener("popupshowing", show);
        popup.removeEventListener("popuphidden", hide);
        menu.remove();
      });
    }
  }

  cleanups.set(win, () => {
    disposed = true;
    release.forEach((dispose) => dispose());
  });
}

export function unregisterArtifactMenus(win: Window) {
  cleanups.get(win)?.();
  cleanups.delete(win);
}
