import { registerFileHistoryMenu } from "../file-history-ui";
import { creationTarget, watchCreationMenus } from "../creation-toolbar";
import { getString } from "../../utils/locale";
import {
  getSelectedCollections,
  getSelectedLibraryIDs,
} from "../../compat/zotero-pane";
import { createWhiteboardFromCollection } from "./create";
import { importCanvasPackage, exportCanvasPackage } from "./canvas-package";
import { pickCanvasFile } from "./file-io";
import { isWhiteboardAttachment } from "./detect";
import { createExampleWhiteboard } from "./tutorial";
import { openWhiteboardTab, openWhiteboardWindow } from "./tab";

const itemCleanups = new Map<Window, () => void>();

function icon() {
  return `chrome://${addon.data.config.addonRef}/content/icons/favicon.png`;
}

export function registerWhiteboardMenus(win: _ZoteroTypes.MainWindow) {
  unregisterWhiteboardMenus(win);
  const doc = win.document;
  const itemPopup = doc.querySelector("#zotero-itemmenu") as HTMLElement | null;

  const cleanups: Array<() => void> = [];
  let disposed = false;
  const shouldOpen = () => !disposed && !win.closed;
  const reportError = (error: unknown) => {
    ztoolkit.log("Whiteboard menu command failed", error);
    if (shouldOpen())
      new ztoolkit.ProgressWindow(addon.data.config.addonName)
        .createLine({ text: getString("whiteboard-open-failed"), type: "fail" })
        .show();
  };
  const openCanvas = async (item: Zotero.Item, canOpen = shouldOpen) => {
    if (!canOpen()) return;
    await openWhiteboardTab(item, { win, shouldOpen: canOpen });
  };

  const help = doc.querySelector("#menu_HelpPopup");
  if (help) {
    const example = doc.createXULElement("menuitem") as HTMLElement;
    example.id = `${addon.data.config.addonRef}-help-example-whiteboard`;
    example.setAttribute(
      "label",
      getString("menuitem-create-example-whiteboard"),
    );
    example.setAttribute("class", "menuitem-iconic");
    example.style.listStyleImage = `url(${icon()})`;
    example.addEventListener("command", async () => {
      if (example.getAttribute("disabled") === "true") return;
      example.setAttribute("disabled", "true");
      try {
        await createExampleWhiteboard();
      } catch (error) {
        ztoolkit.log("Create example whiteboard failed", error);
      } finally {
        example.removeAttribute("disabled");
      }
    });
    help.appendChild(example);
    cleanups.push(() => example.remove());
  }

  cleanups.push(
    watchCreationMenus(win, (groups) => {
      if (!groups) return;
      let attached = true;
      const shouldOpenFromToolbar = () =>
        attached && shouldOpen() && groups.root.isConnected;
      const fromCollection = doc.createXULElement("menuitem") as HTMLElement;
      fromCollection.id = `${addon.data.config.addonRef}-toolbar-whiteboard-collection`;
      fromCollection.setAttribute(
        "label",
        getString("menuitem-new-whiteboard-from-collection"),
      );
      fromCollection.setAttribute("class", "menuitem-iconic");
      fromCollection.style.listStyleImage = `url(${icon()})`;
      let creatingCollection = false;
      const refreshCollection = () => {
        const pane = win.ZoteroPane;
        const libraryID = getSelectedLibraryIDs(pane)[0];
        const library = libraryID && Zotero.Libraries.get(libraryID);
        const collectionID = getSelectedCollections(pane, true).find((id) => {
          if (!Number.isInteger(id) || id <= 0) return false;
          const collection = Zotero.Collections.get(id);
          return (
            collection &&
            !collection.deleted &&
            collection.libraryID === libraryID
          );
        });
        if (
          shouldOpenFromToolbar() &&
          !creatingCollection &&
          collectionID &&
          library &&
          library.editable &&
          library.filesEditable &&
          (typeof pane?.canEdit !== "function" || pane.canEdit())
        )
          fromCollection.removeAttribute("disabled");
        else fromCollection.setAttribute("disabled", "true");
      };
      const onCollection = () => {
        if (!shouldOpenFromToolbar() || creatingCollection) return;
        refreshCollection();
        if (fromCollection.getAttribute("disabled") === "true") return;
        creatingCollection = true;
        refreshCollection();
        void createWhiteboardFromCollection({
          win,
          shouldOpen: shouldOpenFromToolbar,
        })
          .catch(reportError)
          .finally(() => {
            creatingCollection = false;
            if (shouldOpen()) refreshCollection();
          });
      };
      fromCollection.addEventListener("command", onCollection);

      const importItem = doc.createXULElement("menuitem") as HTMLElement;
      importItem.id = `${addon.data.config.addonRef}-toolbar-whiteboard-import`;
      importItem.setAttribute("label", getString("whiteboard-import-package"));
      let importing = false;
      const onImport = async () => {
        if (!shouldOpenFromToolbar() || importing) return;
        try {
          const target = creationTarget(win);
          if (!target.editable) return;
          importing = true;
          const path = await pickCanvasFile("open", win);
          if (!path || !shouldOpenFromToolbar()) return;
          const item = await importCanvasPackage(
            path,
            target,
            shouldOpenFromToolbar,
          );
          if (shouldOpenFromToolbar())
            await openCanvas(item, shouldOpenFromToolbar);
        } catch (error) {
          ztoolkit.log("Canvas package import failed", error);
          if (shouldOpen())
            new ztoolkit.ProgressWindow(addon.data.config.addonName)
              .createLine({
                text:
                  getString("whiteboard-file-import-failed") +
                  " · " +
                  (error instanceof Error ? error.message : String(error)),
                type: "fail",
              })
              .show();
        } finally {
          importing = false;
        }
      };
      importItem.addEventListener("command", onImport);
      const onCreationShowing = (event: Event) => {
        if (
          event.target !== groups.root &&
          event.target !== groups.create &&
          event.target !== groups.transfer
        )
          return;
        refreshCollection();
        if (!importing && creationTarget(win).editable)
          importItem.removeAttribute("disabled");
        else importItem.setAttribute("disabled", "true");
      };
      groups.create.append(fromCollection);
      groups.transfer.insertBefore(importItem, groups.exportSeparator);
      groups.root.addEventListener("popupshowing", onCreationShowing);
      refreshCollection();
      return () => {
        attached = false;
        groups.root.removeEventListener("popupshowing", onCreationShowing);
        fromCollection.removeEventListener("command", onCollection);
        fromCollection.remove();
        importItem.removeEventListener("command", onImport);
        importItem.remove();
      };
    }),
  );

  if (itemPopup) {
    cleanups.push(
      registerFileHistoryMenu(win, itemPopup, isWhiteboardAttachment),
    );
    const openItem = doc.createXULElement("menuitem") as HTMLElement;
    openItem.id = `${addon.data.config.addonRef}-item-open-canvas`;
    openItem.setAttribute("label", getString("menuitem-open-whiteboard"));
    openItem.setAttribute("class", "menuitem-iconic");
    openItem.style.listStyleImage = `url(${icon()})`;
    const windowItem = doc.createXULElement("menuitem") as HTMLElement;
    windowItem.id = `${addon.data.config.addonRef}-item-open-canvas-window`;
    windowItem.setAttribute("label", getString("more-open-window"));
    const onOpenWindow = () => {
      const selected = win.ZoteroPane?.getSelectedItems?.() || [];
      if (selected.length !== 1 || !isWhiteboardAttachment(selected[0])) return;
      void openWhiteboardWindow(selected[0], { win }).catch((error) => {
        ztoolkit.log("Failed to open standalone Canvas window", error);
        new ztoolkit.ProgressWindow(addon.data.config.addonName)
          .createLine({
            text: getString("whiteboard-open-failed"),
            type: "fail",
          })
          .show();
      });
    };
    const onOpen = () => {
      const selected = win.ZoteroPane?.getSelectedItems?.() || [];
      const canvas = selected.find(isWhiteboardAttachment);
      if (canvas) void openCanvas(canvas).catch(reportError);
    };
    const exportItem = doc.createXULElement("menuitem") as HTMLElement;
    exportItem.id = `${addon.data.config.addonRef}-item-export-canvas`;
    exportItem.setAttribute("label", getString("whiteboard-export-package"));
    const onExport = async () => {
      const selected = win.ZoteroPane?.getSelectedItems?.() || [];
      if (selected.length !== 1 || !isWhiteboardAttachment(selected[0])) return;
      try {
        const parent = await new ztoolkit.FilePicker(
          getString("whiteboard-export-package"),
          "folder",
          [],
          undefined,
          win,
        ).open();
        if (!parent || !shouldOpen()) return;
        const path = await exportCanvasPackage(selected[0], parent);
        if (shouldOpen())
          new ztoolkit.ProgressWindow(addon.data.config.addonName)
            .createLine({
              text:
                getString("whiteboard-exported") +
                " · " +
                PathUtils.filename(path),
              type: "success",
            })
            .show();
      } catch (error) {
        ztoolkit.log("Canvas package export failed", error);
        if (shouldOpen())
          new ztoolkit.ProgressWindow(addon.data.config.addonName)
            .createLine({
              text: getString("whiteboard-export-failed"),
              type: "fail",
            })
            .show();
      }
    };
    exportItem.addEventListener("command", onExport);
    const onShowing = () => {
      const selected = win.ZoteroPane?.getSelectedItems?.() || [];
      openItem.hidden = !(
        selected.length === 1 && isWhiteboardAttachment(selected[0])
      );
      windowItem.hidden = openItem.hidden;
      exportItem.hidden = openItem.hidden;
    };
    openItem.addEventListener("command", onOpen);
    windowItem.addEventListener("command", onOpenWindow);
    itemPopup.addEventListener("popupshowing", onShowing);
    itemPopup.append(openItem, windowItem, exportItem);
    cleanups.push(() => {
      itemPopup.removeEventListener("popupshowing", onShowing);
      windowItem.removeEventListener("command", onOpenWindow);
      windowItem.remove();
      openItem.remove();
      exportItem.removeEventListener("command", onExport);
      exportItem.remove();
    });
  }

  itemCleanups.set(win, () => {
    disposed = true;
    for (const cleanup of cleanups) cleanup();
  });
}

export function unregisterWhiteboardMenus(win: Window) {
  itemCleanups.get(win)?.();
  itemCleanups.delete(win);
}
