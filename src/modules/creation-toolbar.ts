import {
  getSelectedCollections,
  getSelectedLibraryIDs,
} from "../compat/zotero-pane";
import { getString } from "../utils/locale";
import { createMarkdownAttachment } from "./markdown/create";
import { createManuscriptAttachment } from "./markdown/create-manuscript";
import { openMarkdownTab } from "./markdown/tab";
import { createWhiteboardAttachment } from "./whiteboard/create";
import { recentDocuments, recentDocumentKind } from "./recent-documents";
import { openSlidesView } from "./slides/view";
import { openWhiteboardTab } from "./whiteboard/tab";
import { isMarkdownAttachment } from "./markdown/detect";
import { exportSelectedNotes } from "./markdown/export-notes";
import { importMarkdownFile } from "./markdown/transfer";

const cleanups = new Map<Window, () => void>();

export function creationTarget(
  win: _ZoteroTypes.MainWindow,
  createsContainer = false,
) {
  const pane = win.ZoteroPane;
  const selected = pane?.getSelectedItems?.() ?? [];
  let parent: Zotero.Item | null = selected.length === 1 ? selected[0] : null;
  while (parent && !parent.isRegularItem()) parent = parent.parentItem || null;
  const libraryID =
    parent?.libraryID ??
    getSelectedLibraryIDs(pane)[0] ??
    Zotero.Libraries.userLibraryID;
  const library = Zotero.Libraries.get(libraryID);
  const collectionID =
    parent && !createsContainer
      ? undefined
      : getSelectedCollections(pane, true).find((id) => {
          if (!Number.isInteger(id) || id <= 0) return false;
          const collection = Zotero.Collections.get(id);
          return (
            collection &&
            collection.libraryID === libraryID &&
            !collection.deleted
          );
        });
  return {
    pane,
    parent,
    libraryID,
    collectionID: collectionID ?? null,
    editable: Boolean(
      pane &&
      library &&
      library.editable &&
      library.filesEditable &&
      !parent?.deleted &&
      (typeof pane.canEdit !== "function" || pane.canEdit()),
    ),
  };
}

interface ToolbarGroups {
  root: Element;
  whiteboard: Element;
  createSeparator: Element;
  transfer: Element;
  exportSeparator: Element;
}

/** Attach window-owned commands whenever the library recreates its native toolbar. */
export function watchCreationMenus(
  win: _ZoteroTypes.MainWindow,
  attach: (groups: ToolbarGroups | null) => (() => void) | void,
) {
  const doc = win.document;
  const ref = addon.data.config.addonRef;
  let host: Element | undefined;
  let current: Element | null | undefined;
  let detach: (() => void) | void;
  const observer = new win.MutationObserver(refresh);
  function refresh() {
    const toolbar = doc.getElementById("zotero-items-toolbar");
    const nextHost = toolbar ?? doc.documentElement;
    if (host !== nextHost) {
      observer.disconnect();
      observer.observe(nextHost, { childList: true, subtree: !toolbar });
      host = nextHost;
    }
    const root =
      doc.getElementById(ref + "-create-document")?.firstElementChild ?? null;
    if (current === root) return;
    detach?.();
    current = root;
    detach = attach(
      root
        ? {
            root,
            whiteboard: doc.getElementById(ref + "-create-whiteboard")!,
            createSeparator: doc.getElementById(ref + "-create-separator")!,
            transfer: doc.getElementById(ref + "-toolbar-transfer")!
              .firstElementChild!,
            exportSeparator: doc.getElementById(
              ref + "-markdown-transfer-separator",
            )!,
          }
        : null,
    );
  }
  refresh();
  return () => {
    observer.disconnect();
    detach?.();
  };
}

/** A native menu button owned by each main window, including secondary windows. */
export function registerCreationToolbar(win: _ZoteroTypes.MainWindow): void {
  unregisterCreationToolbar(win);
  const doc = win.document;
  const toolbar = doc.getElementById("zotero-items-toolbar");
  const anchor = doc.getElementById("zotero-tb-note-add");
  if (!toolbar || anchor?.parentElement !== toolbar) {
    ztoolkit.log(
      "Missing library toolbar; Scholar Sketch creation button not registered",
    );
    return;
  }

  const ref = addon.data.config.addonRef;
  const icons = `chrome://${ref}/content/icons/`;
  const button = doc.createXULElement(
    "toolbarbutton",
  ) as XULToolBarButtonElement;
  button.id = `${ref}-create-document`;
  button.setAttribute("class", "zotero-tb-button");
  button.setAttribute("type", "menu");
  button.setAttribute("wantdropmarker", "true");
  button.setAttribute("tabindex", "-1");
  button.setAttribute("aria-label", getString("toolbar-create-document"));
  button.setAttribute("tooltiptext", getString("toolbar-create-document"));
  button.setAttribute("image", `${icons}scholar-sketch-toolbar.svg`);
  const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
  style.id = `${ref}-create-document-style`;
  style.textContent = `
    #${button.id} .toolbarbutton-icon {
      width: 20px;
      height: 20px;
      list-style-image: url("${icons}scholar-sketch-toolbar.svg");
    }
    #${button.id} .menu-iconic-icon {
      width: 16px;
      height: 16px;
    }
  `;
  const popup = doc.createXULElement("menupopup") as XUL.MenuPopup;
  function submenu(id: "toolbar-transfer" | "toolbar-recent") {
    const group = doc.createXULElement("menu");
    group.id = `${ref}-${id}`;
    group.setAttribute("label", getString(id));
    const entries = doc.createXULElement("menupopup") as XUL.MenuPopup;
    group.append(entries);
    popup.append(group);
    return entries;
  }
  const markdown = doc.createXULElement("menuitem") as XUL.MenuItem;
  markdown.id = `${ref}-create-markdown`;
  markdown.setAttribute("label", getString("toolbar-create-markdown"));
  markdown.setAttribute("class", "menuitem-iconic");
  markdown.setAttribute("image", `${icons}attachment-markdown.svg`);
  const daily = doc.createXULElement("menuitem") as XUL.MenuItem;
  daily.id = `${ref}-create-daily`;
  daily.setAttribute("label", getString("toolbar-daily-note"));
  daily.setAttribute("class", "menuitem-iconic");
  daily.setAttribute("image", `${icons}attachment-markdown.svg`);
  const manuscript = doc.createXULElement("menuitem") as XUL.MenuItem;
  manuscript.id = `${ref}-create-manuscript`;
  manuscript.setAttribute("label", getString("toolbar-create-manuscript"));
  manuscript.setAttribute("class", "menuitem-iconic");
  manuscript.setAttribute("image", `${icons}attachment-markdown.svg`);
  const whiteboard = doc.createXULElement("menuitem") as XUL.MenuItem;
  whiteboard.id = `${ref}-create-whiteboard`;
  whiteboard.setAttribute("label", getString("menuitem-new-whiteboard"));
  whiteboard.setAttribute("class", "menuitem-iconic");
  whiteboard.setAttribute("image", `${icons}attachment-canvas.svg`);
  const createSeparator = doc.createXULElement("menuseparator");
  createSeparator.id = `${ref}-create-separator`;
  popup.append(markdown, daily, manuscript, whiteboard, createSeparator);
  const transferPopup = submenu("toolbar-transfer");
  const recentPopup = submenu("toolbar-recent");
  const transferSeparator = doc.createXULElement("menuseparator");
  transferSeparator.id = `${ref}-markdown-transfer-separator`;
  const importMarkdown = doc.createXULElement("menuitem") as XUL.MenuItem;
  importMarkdown.id = `${ref}-import-markdown`;
  importMarkdown.setAttribute("label", getString("toolbar-import-markdown"));
  const exportMarkdown = doc.createXULElement("menuitem") as XUL.MenuItem;
  exportMarkdown.id = `${ref}-export-markdown`;
  exportMarkdown.setAttribute("label", getString("toolbar-export-markdown"));
  transferPopup.append(importMarkdown, transferSeparator, exportMarkdown);
  button.append(popup);

  let disposed = false;
  let busy = false;
  const refresh = () => {
    let editable = false;
    try {
      editable = !disposed && !busy && creationTarget(win).editable;
    } catch (error) {
      ztoolkit.log("Cannot resolve document creation target", error);
    }
    for (const item of [
      markdown,
      daily,
      manuscript,
      whiteboard,
      importMarkdown,
    ]) {
      if (editable) item.removeAttribute("disabled");
      else item.setAttribute("disabled", "true");
    }
    const selected = win.ZoteroPane?.getSelectedItems?.() ?? [];
    if (
      !disposed &&
      !busy &&
      selected.length &&
      selected.every(isMarkdownAttachment)
    )
      exportMarkdown.removeAttribute("disabled");
    else exportMarkdown.setAttribute("disabled", "true");
  };

  const create = async (
    kind: "markdown" | "daily" | "manuscript" | "whiteboard",
  ) => {
    if (disposed || busy || win.closed) return;
    let created = false;
    try {
      // Capture the owning window's target before any asynchronous file work.
      const target = creationTarget(win, kind === "manuscript");
      if (!target.editable) {
        refresh();
        return;
      }
      busy = true;
      refresh();
      let item: Zotero.Item | null;
      if (kind === "daily") {
        const { readLibraryNotes } = await import("./markdown/note-library");
        const { dailyNote } = await import("./markdown/template-actions");
        const result = await dailyNote(target.libraryID, new Date(), {
          notes: (libraryID) => readLibraryNotes(libraryID),
          find: (note) =>
            Zotero.Items.getByLibraryAndKey(note.libraryID, note.key),
          create: (title, initialContent) =>
            createMarkdownAttachment(null, {
              open: false,
              silent: true,
              title,
              initialContent,
              libraryID: target.libraryID,
              collectionID: target.collectionID,
              win,
            }),
        });
        item = result?.item ?? null;
      } else if (kind === "manuscript") {
        const title = getString("markdown-manuscript-untitled");
        item = await createManuscriptAttachment({
          title,
          content: `# ${title}\n\n`,
          libraryID: target.libraryID,
          collectionID: target.collectionID ?? undefined,
        });
      } else if (kind === "markdown") {
        item = await createMarkdownAttachment(target.parent, {
          open: false,
          silent: true,
          libraryID: target.libraryID,
          collectionID: target.collectionID,
          win,
        });
      } else {
        item = await createWhiteboardAttachment(target.parent, {
          select: false,
          reportError: false,
          libraryID: target.libraryID,
          collections: target.parent
            ? undefined
            : target.collectionID === null
              ? []
              : [target.collectionID],
        });
      }
      if (!item) throw new Error("No attachment was created");
      created = true;
      if (disposed || win.closed) return;
      try {
        await target.pane.selectItem(item.id);
      } catch (error) {
        ztoolkit.log("Selecting the new document failed", error);
      }
      if (disposed || win.closed) return;
      const options = { win, shouldOpen: () => !disposed && !win.closed };
      const tab =
        kind === "whiteboard"
          ? await openWhiteboardTab(item, options)
          : await openMarkdownTab(item, options);
      if (disposed || win.closed) return;
      if (!tab) throw new Error("The document editor did not open");
    } catch (error) {
      ztoolkit.log("Scholar Sketch document creation failed", error);
      if (!disposed && !win.closed) {
        new ztoolkit.ProgressWindow(addon.data.config.addonName)
          .createLine({
            text: getString(
              created ? "toolbar-created-open-failed" : "toolbar-create-failed",
            ),
            type: "fail",
          })
          .show();
      }
    } finally {
      busy = false;
      if (!disposed) refresh();
    }
  };
  const onMarkdown = () => void create("markdown");
  const onDaily = () => void create("daily");
  const onManuscript = () => void create("manuscript");
  const onWhiteboard = () => void create("whiteboard");
  const transfer = async (kind: "import" | "export") => {
    if (disposed || busy || win.closed) return;
    const shouldContinue = () => !disposed && !win.closed;
    try {
      const target = creationTarget(win);
      const selected = [...(win.ZoteroPane?.getSelectedItems?.() ?? [])];
      if (kind === "import" && !target.editable) return;
      if (
        kind === "export" &&
        (!selected.length || !selected.every(isMarkdownAttachment))
      )
        return;
      busy = true;
      refresh();
      if (kind === "import") {
        const item = await importMarkdownFile(win, target, { shouldContinue });
        if (!item || !shouldContinue()) return;
        await target.pane.selectItem(item.id);
        if (!shouldContinue()) return;
        await openMarkdownTab(item, { win, shouldOpen: shouldContinue });
        if (shouldContinue())
          new ztoolkit.ProgressWindow(addon.data.config.addonName)
            .createLine({
              text: getString("markdown-import-complete"),
              type: "success",
            })
            .show();
      } else {
        const result = await exportSelectedNotes(win, selected, "markdown", {
          shouldContinue,
        });
        if (result && shouldContinue())
          new ztoolkit.ProgressWindow(addon.data.config.addonName)
            .createLine({
              text: getString("note-export-complete", {
                args: {
                  count: result.notes,
                  directory: result.directory,
                  warnings: result.warnings.length,
                },
              }),
              type: "success",
            })
            .show();
      }
    } catch (error) {
      ztoolkit.log("Scholar Sketch Markdown transfer failed", error);
      if (shouldContinue())
        new ztoolkit.ProgressWindow(addon.data.config.addonName)
          .createLine({
            text: `${getString("markdown-transfer-failed")}: ${error instanceof Error ? error.message : String(error)}`,
            type: "fail",
          })
          .show();
    } finally {
      busy = false;
      if (!disposed && !win.closed) refresh();
    }
  };
  const onImport = () => void transfer("import");
  const onExport = () => void transfer("export");
  const canOpenRecent = () => !disposed && !win.closed && button.isConnected;
  const recentIcons = {
    markdown: icons + "attachment-markdown.svg",
    canvas: icons + "attachment-canvas.svg",
    slides: "chrome://zotero/skin/item-type/16/light/presentation.svg",
  };
  function placeholder(label: string) {
    const row = doc.createXULElement("menuitem");
    row.setAttribute("label", label);
    row.setAttribute("disabled", "true");
    return row;
  }
  recentPopup.append(placeholder(getString("toolbar-recent-loading")));
  let recentSignature: string | undefined;
  let recentRequest = 0;
  function refreshRecent() {
    const request = ++recentRequest;
    void recentDocuments()
      .then((entries) => {
        if (request !== recentRequest || !canOpenRecent()) return;
        const rows = entries.map(({ item, kind }) => ({
          id: item.id,
          kind,
          label: item.getField("title") || item.attachmentFilename,
        }));
        const signature = JSON.stringify(rows);
        if (signature === recentSignature) return;
        const nodes = rows.map(({ id, kind, label }) => {
          const row = doc.createXULElement("menuitem");
          row.setAttribute("label", label);
          row.setAttribute("tooltiptext", label);
          row.setAttribute("crop", "end");
          row.setAttribute("class", "menuitem-iconic");
          row.setAttribute("image", recentIcons[kind]);
          row.setAttribute("data-recent-id", String(id));
          row.setAttribute("data-recent-kind", kind);
          return row;
        });
        recentPopup.replaceChildren(
          ...(nodes.length
            ? nodes
            : [placeholder(getString("toolbar-recent-empty"))]),
        );
        recentSignature = signature;
      })
      .catch((error) => {
        if (request !== recentRequest || !canOpenRecent()) return;
        ztoolkit.log("Cannot read recent documents", error);
        if (recentSignature === undefined)
          recentPopup.replaceChildren(
            placeholder(getString("toolbar-recent-unavailable")),
          );
      });
  }
  async function openRecent(event: Event) {
    const row = event.target as Element;
    const id = row.getAttribute("data-recent-id");
    if (!canOpenRecent() || !id) return;
    try {
      const item = await Zotero.Items.getAsync(Number(id));
      const kind = await recentDocumentKind(item);
      if (!canOpenRecent()) return;
      if (!item || !kind || kind !== row.getAttribute("data-recent-kind")) {
        refreshRecent();
        return;
      }
      const options = { win, shouldOpen: canOpenRecent };
      if (kind === "markdown") await openMarkdownTab(item, options);
      else if (kind === "canvas") await openWhiteboardTab(item, options);
      else await openSlidesView(item.id, options);
    } catch (error) {
      ztoolkit.log("Cannot open recent document", error);
      if (canOpenRecent())
        new ztoolkit.ProgressWindow(addon.data.config.addonName)
          .createLine({
            text: getString("whiteboard-open-failed"),
            type: "fail",
          })
          .show();
    }
  }
  const onShowing = (event: Event) => {
    if (event.target === popup || event.target === transferPopup) refresh();
    if (event.target === popup || event.target === recentPopup) refreshRecent();
  };

  // Zotero's toolbar arrow navigation is an explicit map of built-in IDs.
  // Extend just the edge beside our button, leaving native menu keys alone.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = Zotero.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const previous = Zotero.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let target: HTMLElement | XULToolBarButtonElement | null = null;
    if (event.target === anchor && event.key === next && !event.shiftKey) {
      target = button;
    } else if (event.target === button && !button.open) {
      if (event.key === previous) target = anchor;
      else if (event.key === "Tab") {
        target = event.shiftKey
          ? anchor
          : doc.getElementById("zotero-tb-search");
      }
    }
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    target.focus();
  };
  const onUnload = (event: Event) => {
    if (event.target === win || event.target === doc)
      unregisterCreationToolbar(win);
  };

  markdown.addEventListener("command", onMarkdown);
  daily.addEventListener("command", onDaily);
  manuscript.addEventListener("command", onManuscript);
  whiteboard.addEventListener("command", onWhiteboard);
  importMarkdown.addEventListener("command", onImport);
  exportMarkdown.addEventListener("command", onExport);
  recentPopup.addEventListener("command", openRecent);
  popup.addEventListener("popupshowing", onShowing);
  toolbar.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("unload", onUnload);
  doc.documentElement.append(style);
  anchor.after(button);
  refreshRecent();
  refresh();
  cleanups.set(win, () => {
    disposed = true;
    markdown.removeEventListener("command", onMarkdown);
    daily.removeEventListener("command", onDaily);
    manuscript.removeEventListener("command", onManuscript);
    whiteboard.removeEventListener("command", onWhiteboard);
    importMarkdown.removeEventListener("command", onImport);
    exportMarkdown.removeEventListener("command", onExport);
    recentPopup.removeEventListener("command", openRecent);
    popup.removeEventListener("popupshowing", onShowing);
    toolbar.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("unload", onUnload);
    button.remove();
    style.remove();
  });
}

export function unregisterCreationToolbar(win: Window): void {
  cleanups.get(win)?.();
  cleanups.delete(win);
}

export function unregisterAllCreationToolbars(): void {
  for (const win of cleanups.keys()) unregisterCreationToolbar(win);
}
