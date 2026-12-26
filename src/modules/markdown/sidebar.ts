import { updateIndexedNote } from "./note-library";
import { ReaderNotes } from "./reader-notes";
/**
 * Markdown view inside the shared Scholar Sketch item-pane section.
 *
 * Each section body gets its own controller. The view shows the selected
 * item's `.md` attachments (list) plus an inline
 * editor, reusing the same chrome:// CodeMirror iframe, `SaveCoordinator`
 * and `persistMarkdownContent` write path as the main-window tabs.
 */
import { getString } from "../../utils/locale";
import { requestAttachmentSync } from "../attachment-sync";
import { createMarkdownEditor, type MarkdownEditorHandle } from "./editor";
import { SaveCoordinator } from "./save-coordinator";
import { persistMarkdownContent } from "./persist";
import {
  acquireDeletedImageAssets,
  type DeletedImageAssets,
} from "./images/deleted-assets";
import { isMarkdownAttachment } from "./detect";
import { createMarkdownAttachment } from "./create";
import { openMarkdownTab } from "./tab";
import { openMarkdownWindow } from "./window";
import { documentSyncRegistry } from "./document-sync";
import { registerRangeEditSurface } from "./collab-transaction";
import { stripFrontmatter } from "./frontmatter";
import {
  resolveImageAssetEntry,
  resolveImageAssets,
  writeImageAsset,
} from "./images/service";
import type { ImageAssetMap } from "./editor-protocol";
import {
  navigateDocumentLink,
  revealPdfAnnotationItem,
  searchDocumentLinks,
} from "./document-links";
import { mountNoteBacklinks } from "./backlinks";
import {
  createLinkPreviewController,
  type LinkPreviewController,
} from "./link-preview";
import { noteHeadingPosition, type PortableNote } from "./note-links";
import {
  iconBold,
  iconH1,
  iconItalic,
  iconLink,
  iconList,
  iconMore,
  iconOnlyButtonHtml,
  iconOpenInNew,
} from "./icons";
import {
  canReuseSidebarEditor,
  childAttachmentIDs,
  planSidebarVisibility,
  sidebarFocusAction,
  SidebarControllerRegistry,
  shouldUseSidebarFocusMode,
  type SidebarBodyState,
} from "./sidebar-state";

const AUTOSAVE_DELAY_MS = 1500;
const PENDING_RENDER_INTERVAL_MS = 100;
const PENDING_RENDER_MAX_RETRIES = 50;
let sidebarControllerSequence = 0;

const controllers = new SidebarControllerRegistry<
  _ZoteroTypes.MainWindow,
  HTMLElement,
  SidebarController
>();

/**
 * Sidebar editor sessions currently editing `itemID` (across windows).
 * Lets the public API treat sidebar edits like tab sessions: reads prefer the
 * live buffer and writes conflict on unsaved changes instead of silently
 * clobbering each other (see `api.ts` `currentContent` / `writeContent`).
 */
export function findSidebarSessions(
  itemID: number,
): Array<{ editor: MarkdownEditorHandle; save: SaveCoordinator }> {
  const out: Array<{ editor: MarkdownEditorHandle; save: SaveCoordinator }> =
    [];
  for (const controller of controllers.all()) {
    if (controller.currentItemID !== itemID) continue;
    const session = controller.getSession();
    if (session) out.push(session);
  }
  return out;
}

/** Save and close every sidebar editor for an attachment before removal. */
export async function closeSidebarSessions(itemID: number): Promise<number> {
  const matching = controllers
    .all()
    .filter((controller) => controller.currentItemID === itemID);
  const closed = await Promise.all(
    matching.map((controller) => controller.closeItemSession(itemID)),
  );
  return closed.filter(Boolean).length;
}

type ZoteroItemPaneElement = Element & { collapsed: boolean };
type ZoteroCollapsibleSectionElement = Element & {
  open: boolean;
  collapsible: boolean;
};

/** Keep sidebar drafts visible to the Markdown API while their view is hidden. */
export function createMarkdownSidebar(
  win: _ZoteroTypes.MainWindow,
  body: HTMLElement,
  reader = false,
) {
  const controller = new SidebarController(win, reader);
  controllers.bind(win, body, controller);
  return {
    render: controller.render.bind(controller),
    setActive: controller.setActive.bind(controller),
    destroy: () => {
      controllers.release(win, body);
      return controller.destroy();
    },
  };
}

async function readFileText(path: string): Promise<string> {
  const data = await Zotero.File.getContentsAsync(path);
  return typeof data === "string" ? data : String(data ?? "");
}

function collectMarkdownAttachmentIDs(item: Zotero.Item): number[] {
  return childAttachmentIDs(item).filter((id) => {
    const attachment = Zotero.Items.get(id);
    return isMarkdownAttachment(attachment);
  });
}

/** First non-empty line of the body (frontmatter stripped). */
function listSnippet(content: string): string {
  const { body } = stripFrontmatter(content);
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.replace(/^#{1,6}\s+/, "").trim();
    if (trimmed) return trimmed.slice(0, 80);
  }
  return "";
}

class SidebarController {
  private readonly win: _ZoteroTypes.MainWindow;
  private readonly controllerID = ++sidebarControllerSequence;
  private readonly root: HTMLElement;
  private readonly toolbar: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly editorHost: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly emptyText: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly retrySave: HTMLButtonElement;
  private readonly moreMenu: HTMLElement;
  private readonly moreButton: HTMLButtonElement;

  /** Item currently edited by this controller (null when idle). */
  get currentItemID(): number | null {
    return this.itemID;
  }

  /** Live editor + save coordinator when this controller is editing. */
  getSession(): { editor: MarkdownEditorHandle; save: SaveCoordinator } | null {
    return this.editor && this.save
      ? { editor: this.editor, save: this.save }
      : null;
  }

  async closeItemSession(itemID: number): Promise<boolean> {
    if (this.itemID !== itemID) return false;
    this.renderSeq++;
    if (this.autosaveTimer != null) {
      this.win.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    await this.flush();
    if (this.itemID === itemID) {
      await this.destroyEditor();
      this.reader?.returnToList();
    }
    return true;
  }

  private active = true;
  private editor: MarkdownEditorHandle | null = null;
  private save: SaveCoordinator | null = null;
  private item: Zotero.Item | null = null;
  private itemID: number | null = null;
  private editable = true;
  private autosaveTimer: number | null = null;
  private documentSyncSourceID: string | null = null;
  private documentSyncRefresh: Promise<void> | null = null;
  private unbindDocumentSync: (() => void) | null = null;
  private unbindBacklinks: (() => void) | null = null;
  private linkPreview: LinkPreviewController | null = null;
  private setSummary: ((summary: string) => void) | null = null;
  private lastSummary: ((summary: string) => void) | null = null;
  private pendingBody: HTMLElement | null = null;
  private pendingItem: Zotero.Item | null = null;
  private pendingEditable = true;
  private pendingTimer: number | null = null;
  private pendingRetries = 0;
  private destroyed = false;
  private attachmentIDs: number[] = [];
  private focusContainer: HTMLElement | null = null;
  private focusShell: HTMLElement | null = null;
  private focusSection: Element | null = null;
  private focusCollapsible: ZoteroCollapsibleSectionElement | null = null;
  private focusSidenav: Element | null = null;
  private focusPaneID: string | null = null;
  private focusItemID: number | null = null;
  private focusSuppressed = false;
  private focusWasOpen = true;
  private focusWasCollapsible = true;
  /** Monotonic render sequence; invalidates in-flight async renders. */
  private renderSeq = 0;
  private fileRevision = { content: "" };
  private deletedImages: DeletedImageAssets | null = null;

  private readonly reader?: ReaderNotes;

  constructor(win: _ZoteroTypes.MainWindow, reader: boolean) {
    this.win = win;
    const doc = win.document;

    this.root = doc.createElement("div");
    this.root.className = "zmd-sidebar";

    this.toolbar = doc.createElement("div");
    this.toolbar.className = "zmd-sidebar-toolbar";
    this.toolbar.hidden = true;
    this.toolbar.setAttribute("role", "toolbar");
    this.toolbar.setAttribute("aria-label", "Markdown formatting");

    const toolbarButton = (
      action: string,
      label: string,
      icon: string,
      editorAction = false,
    ) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "zmd-sidebar-toolbar-button";
      button.dataset.action = action;
      if (editorAction) button.dataset.editorAction = "true";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.innerHTML = iconOnlyButtonHtml(icon);
      return button;
    };

    const formatButtons = [
      toolbarButton("bold", getString("sidebar-bold"), iconBold(), true),
      toolbarButton("italic", getString("sidebar-italic"), iconItalic(), true),
      toolbarButton("h1", getString("sidebar-h1"), iconH1(), true),
      toolbarButton("list", getString("sidebar-list"), iconList(), true),
      toolbarButton("link", getString("sidebar-link"), iconLink(), true),
    ];
    const spacer = doc.createElement("span");
    spacer.className = "zmd-sidebar-toolbar-spacer";
    const moreButton = toolbarButton(
      "more",
      getString("sidebar-more"),
      iconMore(),
    );
    this.moreButton = moreButton;
    moreButton.setAttribute("aria-expanded", "false");

    this.moreMenu = doc.createElement("div");
    this.moreMenu.className = "zmd-sidebar-more-menu";
    this.moreMenu.hidden = true;
    this.moreMenu.setAttribute("role", "menu");
    const menuItem = (action: string, label: string, icon: string) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "zmd-sidebar-more-menu-item";
      button.dataset.sidebarMenuAction = action;
      button.setAttribute("role", "menuitem");
      button.innerHTML = `${iconOnlyButtonHtml(icon)}<span>${label}</span>`;
      return button;
    };
    this.moreMenu.append(
      menuItem("open-tab", getString("sidebar-open-tab"), iconOpenInNew()),
      menuItem(
        "open-window",
        getString("sidebar-open-window"),
        iconOpenInNew(),
      ),
    );
    this.toolbar.append(...formatButtons, spacer, moreButton, this.moreMenu);

    this.listEl = doc.createElement("div");
    this.listEl.className = "zmd-sidebar-list";

    this.editorHost = doc.createElement("div");
    this.editorHost.className = "zmd-sidebar-editor-host";

    this.emptyEl = doc.createElement("div");
    this.emptyEl.className = "zmd-sidebar-empty";
    this.emptyText = doc.createElement("p");
    const emptyButton = doc.createElement("button");
    emptyButton.type = "button";
    emptyButton.className = "zmd-sidebar-action";
    emptyButton.textContent = getString("sidebar-new-md");

    this.hintEl = doc.createElement("div");
    this.hintEl.className = "zmd-sidebar-hint";
    const hintText = doc.createElement("p");
    hintText.setAttribute("role", "status");
    hintText.textContent = getString("sidebar-switch-save-failed");
    this.retrySave = doc.createElement("button");
    this.retrySave.type = "button";
    this.retrySave.className = "zmd-sidebar-action";
    this.retrySave.dataset.action = "retry-save";
    this.retrySave.textContent = getString("sidebar-retry-save");

    this.emptyEl.append(this.emptyText, emptyButton);
    this.hintEl.append(hintText, this.retrySave);
    this.root.append(
      this.toolbar,
      this.listEl,
      this.editorHost,
      this.emptyEl,
      this.hintEl,
    );

    this.toolbar.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      const button = target?.closest?.("[data-action]") as HTMLElement | null;
      const action = button?.dataset.action;
      if (!action || !this.toolbar.contains(button)) return;
      if (action === "bold") {
        this.editor?.wrapSelection("**");
      } else if (action === "italic") {
        this.editor?.wrapSelection("*");
      } else if (action === "h1") {
        this.editor?.prefixLine("# ");
      } else if (action === "list") {
        this.editor?.prefixLine("- ");
      } else if (action === "link") {
        this.editor?.wrapSelection("[", "](url)");
      } else if (action === "more") {
        const opening = this.moreMenu.hidden;
        if (opening) this.openMoreMenu();
        else this.closeMoreMenu();
      }
      if (action !== "more") this.editor?.focus();
    });

    this.moreMenu.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      const item = target?.closest?.(
        "[data-sidebar-menu-action]",
      ) as HTMLElement | null;
      const action = item?.dataset.sidebarMenuAction;
      if (!action) return;
      this.closeMoreMenu();
      if (action === "open-tab" || action === "open-window") {
        void this.openInView(action === "open-tab" ? "tab" : "window").catch(
          (error) => this.showSidebarOpenError(error),
        );
      }
    });
    doc.addEventListener("pointerdown", this.onDocumentPointerDown);
    doc.addEventListener("keydown", this.onDocumentKeyDown);

    emptyButton.addEventListener("click", () => void this.createNew());
    if (reader) {
      this.root.classList.add("zmd-reader-notes");
      this.editorHost.hidden = this.emptyEl.hidden = this.hintEl.hidden = true;
      this.reader = new ReaderNotes(
        win,
        this.root,
        async (note, file) => {
          this.setEditable(this.reader!.canEdit(note));
          await this.openEditor(note, ++this.renderSeq, file);
          this.toolbar.hidden = !this.editor;
        },
        async () => {
          this.editorHost.inert = true;
          try {
            await this.flush();
            await this.destroyEditor();
          } finally {
            this.editorHost.inert = false;
          }
        },
      );
    }
  }

  setActive(active: boolean): void {
    if (this.active && !active) this.requestSavedFileSync();
    this.active = active;
    if (active) return;
    this.reader?.pause();
    this.linkPreview?.hide();
    this.cancelPendingRender();
    this.pendingBody = null;
    this.closeMoreMenu();
    this.clearFocusMode();
    this.unbindFocusSidenav();
  }

  /**
   * Render the section into the CURRENT body element provided by Zotero.
   * Follows the ItemPaneManager contract: the UI is (re)attached on every
   * render so it survives section re-initialization / body replacement.
   */
  render(
    body: HTMLElement,
    item: Zotero.Item | null,
    editable: boolean,
    setSummary?: (summary: string) => void,
    source?: string,
  ): void {
    if (this.destroyed || !this.active) return;
    if (setSummary) {
      this.lastSummary = setSummary;
      this.bindSummary(setSummary);
    }

    // The owner body is unique to this pane (main or reader context). Never
    // fall back to another pane in the same window while waiting for attachment.
    const target = body;
    if (!target.isConnected) {
      ztoolkit.log("sidebar render deferred (body not connected)", {
        source: source ?? "render",
        itemID: item?.id ?? null,
      });
      this.pendingBody = body;
      this.pendingItem = item;
      this.pendingEditable = editable;
      this.schedulePendingRender();
      return;
    }
    this.cancelPendingRender();

    if (this.root.parentElement !== target) {
      if (this.root.parentElement) this.root.remove();
      target.appendChild(this.root);
    }
    this.applyFocusMode(target, item);
    ztoolkit.log("sidebar render", {
      source: source ?? "render",
      itemID: item?.id ?? null,
      attached: this.root.isConnected,
    });
    if (this.reader && item) {
      this.item = item;
      this.reader.setContext(item, editable);
      const note = this.itemID && Zotero.Items.get(this.itemID);
      if (note) this.setEditable(this.reader.canEdit(note));
      if (this.focusSection) this.reader.show();
      return;
    }
    this.setItem(item, editable);
  }

  private schedulePendingRender(): void {
    if (this.pendingTimer != null) return;
    if (this.pendingRetries >= PENDING_RENDER_MAX_RETRIES) {
      ztoolkit.log(
        "sidebar render deferred too long; giving up (next hook re-triggers)",
      );
      this.pendingBody = null;
      return;
    }
    this.pendingRetries++;
    this.pendingTimer = this.win.setTimeout(() => {
      this.pendingTimer = null;
      if (this.destroyed) return;
      const body = this.pendingBody;
      this.pendingBody = null;
      if (body) this.render(body, this.pendingItem, this.pendingEditable);
    }, PENDING_RENDER_INTERVAL_MS) as unknown as number;
  }

  private cancelPendingRender(): void {
    if (this.pendingTimer != null) {
      this.win.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingRetries = 0;
  }

  private setEditable(editable: boolean) {
    this.editable = editable;
    for (const button of this.toolbar.querySelectorAll<HTMLButtonElement>(
      "[data-editor-action]",
    )) {
      button.disabled = !editable;
    }
    this.editor?.setReadOnly?.(!editable);
  }

  setItem(item: Zotero.Item | null, editable: boolean): void {
    this.linkPreview?.hide();
    // Bump the render sequence so any in-flight async openEditor for a
    // previously selected item aborts (rapid item-tree navigation).
    const seq = ++this.renderSeq;
    this.setEditable(editable);
    this.item = item;

    if (!item) {
      this.requestSavedFileSync();
      this.showEmpty(getString("sidebar-empty-no-item"));
      return;
    }
    if (isMarkdownAttachment(item)) {
      this.attachmentIDs = [];
      void this.openEditor(item, seq);
      return;
    }
    const ids = collectMarkdownAttachmentIDs(item);
    this.attachmentIDs = ids;
    if (!ids.length) {
      this.requestSavedFileSync();
      this.showEmpty(getString("sidebar-empty"));
      return;
    }
    this.renderList(ids, seq);
    const keep =
      this.selectedItemID && ids.includes(this.selectedItemID)
        ? this.selectedItemID
        : ids[0];
    const target = Zotero.Items.get(keep);
    if (target) void this.openEditor(target, seq);
  }

  /**
   * Tear down the controller. Returns a promise that resolves once any
   * pending editor flush has been written to disk, so window teardown can
   * `await` it instead of losing unsaved changes.
   */
  destroy(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    this.linkPreview?.dispose();
    this.linkPreview = null;
    this.destroyed = true;
    this.reader?.destroy();
    this.renderSeq++;
    this.cancelPendingRender();
    this.clearFocusMode();
    this.unbindFocusSidenav();
    this.setSummary = null;
    this.lastSummary = null;
    if (this.autosaveTimer != null) {
      this.win.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    const editor = this.editor;
    const save = this.save;
    const editedItem =
      this.itemID == null ? undefined : Zotero.Items.get(this.itemID);
    const deletedImages = this.deletedImages;
    this.deletedImages = null;
    const unbindDocumentSync = this.unbindDocumentSync;
    this.unbindDocumentSync = null;
    this.save = null;
    this.win.document.removeEventListener(
      "pointerdown",
      this.onDocumentPointerDown,
    );
    this.win.document.removeEventListener("keydown", this.onDocumentKeyDown);
    this.root.remove();
    this.moreMenu.remove();
    this.unbindBacklinks?.();
    this.unbindBacklinks = null;
    return (async () => {
      if (editor && save) {
        try {
          await save.request({ force: true });
          if (editedItem) requestAttachmentSync(editedItem);
        } catch (error) {
          ztoolkit.log("Sidebar flush on destroy failed", error);
        } finally {
          unbindDocumentSync?.();
          editor.destroy();
          await deletedImages
            ?.release(save.dirty || !!save.lastError)
            .catch((error) => {
              ztoolkit.log("Failed to release deleted image cache", error);
            });
        }
      } else {
        unbindDocumentSync?.();
      }
    })();
  }

  /** Bind the section header summary setter from the pane hooks. */
  bindSummary(setSummary: (summary: string) => void): void {
    this.setSummary = setSummary;
    this.lastSummary = setSummary;
    this.updateSummary();
  }

  private get selectedItemID(): number | null {
    return this.itemID;
  }

  private hasParentAttachmentList(): boolean {
    return (
      !!this.item &&
      !isMarkdownAttachment(this.item) &&
      this.attachmentIDs.length > 0
    );
  }

  private setEditorVisible(visible: boolean): void {
    this.editorHost.hidden = !visible;
    if (!visible) this.linkPreview?.hide();
    // Empty/loading views may retain the previous draft, but its references
    // belong to that editor and must follow its visibility.
    const references = this.root.querySelector<HTMLElement>(".zmd-backlinks");
    if (references) references.hidden = !visible;
  }

  private applyBodyState(state: SidebarBodyState): void {
    const visibility = planSidebarVisibility(
      state,
      this.hasParentAttachmentList(),
    );
    this.listEl.hidden = !visibility.list;
    this.setEditorVisible(visibility.editor);
    this.hintEl.hidden = !visibility.hint;
    if (!visibility.hint) this.retrySave.onclick = null;
    this.emptyEl.hidden = !visibility.empty;
  }

  private beginLoading(): void {
    this.listEl.hidden = !this.hasParentAttachmentList();
    this.setEditorVisible(false);
    this.hintEl.hidden = true;
    this.retrySave.onclick = null;
    this.emptyEl.hidden = true;
  }

  private showEditor(): void {
    this.applyBodyState("editor");
  }

  private showEmpty(message: string): void {
    this.emptyText.textContent = message;
    this.applyBodyState("empty");
    this.setSummary?.("");
  }

  private async createNew(): Promise<void> {
    const parent = this.item && !this.item.isAttachment() ? this.item : null;
    const created = await createMarkdownAttachment(parent, {
      open: false,
      silent: true,
    });
    if (created) this.setItem(created, this.editable);
  }

  private async openInView(surface: "tab" | "window"): Promise<void> {
    const item = this.itemID != null ? Zotero.Items.get(this.itemID) : null;
    if (!item) return;
    const editor = this.editor;
    try {
      await this.flush();
    } catch (error) {
      this.showSidebarOpenError(error, getString("sidebar-save-failed"));
      return;
    }
    if (this.destroyed || !this.active || this.editor !== editor) return;
    if (surface === "tab") await openMarkdownTab(item, { win: this.win });
    else await openMarkdownWindow(item, { opener: this.win });
  }

  private openMoreMenu(): void {
    this.moreMenu.hidden = false;
    this.moreButton.setAttribute("aria-expanded", "true");
    this.moreMenu.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
  }

  private closeMoreMenu(): void {
    this.moreMenu.hidden = true;
    this.moreButton.setAttribute("aria-expanded", "false");
  }

  private readonly onDocumentPointerDown = (event: Event): void => {
    const target = event.target as Node | null;
    if (!this.moreMenu.hidden && target && !this.toolbar.contains(target)) {
      this.closeMoreMenu();
    }
  };

  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !this.moreMenu.hidden) {
      event.preventDefault();
      this.closeMoreMenu();
      this.moreButton.focus();
    }
  };

  private showSidebarOpenError(
    error: unknown,
    text = getString("error-open-window"),
  ): void {
    ztoolkit.log("Failed to open Markdown editor from sidebar", error);
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text, type: "fail" })
      .show();
  }

  private renderList(
    ids: number[],
    seq: number,
    activeItemID = this.selectedItemID,
  ): void {
    this.listEl.replaceChildren();
    for (const id of ids) {
      const item = Zotero.Items.get(id);
      if (!item) continue;
      const card = this.win.document.createElement("button");
      card.type = "button";
      card.className = "zmd-sidebar-list-item";
      if (id === activeItemID) card.classList.add("is-active");

      const title = this.win.document.createElement("strong");
      // `getDisplayTitle` may return a Promise in some builds; only use it
      // when it is already a string, otherwise fall back to the filename.
      const fieldTitle = String(item.getField("title") || "");
      const display = item.getDisplayTitle?.();
      const displayTitle =
        display && typeof (display as { then?: unknown }).then !== "function"
          ? String(display)
          : "";
      title.textContent =
        fieldTitle ||
        displayTitle ||
        String(item.attachmentFilename || "") ||
        "Markdown";
      const meta = this.win.document.createElement("span");
      const date = item.dateModified
        ? new Date(item.dateModified).toLocaleDateString()
        : "";
      meta.textContent = date;
      card.append(title, meta);
      card.addEventListener("click", () => {
        const nextSeq = ++this.renderSeq;
        this.renderList(this.attachmentIDs, nextSeq, item.id);
        void this.openEditor(item, nextSeq);
      });
      this.listEl.appendChild(card);

      // Async snippet fill (abort if the list was re-rendered meanwhile)
      void (async () => {
        try {
          const path = await item.getFilePathAsync();
          if (seq !== this.renderSeq || !path) return;
          const content = await readFileText(path);
          if (seq !== this.renderSeq) return;
          const snippet = listSnippet(content);
          if (snippet && card.isConnected) {
            const el = this.win.document.createElement("span");
            el.className = "zmd-sidebar-list-snippet";
            el.textContent = snippet;
            card.appendChild(el);
          }
        } catch {
          // ignore
        }
      })();
    }
    this.listEl.hidden = false;
  }

  private async openEditor(
    item: Zotero.Item | null,
    seq: number,
    loaded?: { path: string; content: string },
  ): Promise<void> {
    if (this.destroyed || !this.active || !item || seq !== this.renderSeq)
      return;
    if (canReuseSidebarEditor(!!this.editor, this.itemID, item.id)) {
      this.editor?.setReadOnly?.(!this.editable);
      this.showEditor();
      this.updateSummary();
      void this.refreshFromDocumentSync();
      return;
    }

    this.beginLoading();

    // Flush and tear down the previous editor before switching documents.
    if (this.editor) {
      try {
        await this.flush();
      } catch (error) {
        ztoolkit.log(
          "Cannot switch the Markdown sidebar after a save failure",
          error,
        );
        if (seq !== this.renderSeq || this.destroyed || !this.active) return;
        if (this.hasParentAttachmentList())
          this.renderList(this.attachmentIDs, seq);
        this.retrySave.onclick = () => {
          void this.openEditor(item, seq);
        };
        this.applyBodyState("hint");
        this.setSummary?.(getString("sidebar-save-failed"));
        return;
      }
      if (seq !== this.renderSeq || this.destroyed || !this.active) return;
      await this.destroyEditor();
    }
    if (seq !== this.renderSeq || this.destroyed || !this.active) return;

    const path = loaded?.path ?? (await item.getFilePathAsync());
    if (seq !== this.renderSeq || this.destroyed || !this.active) return;
    if (!path) {
      this.showEmpty(getString("sidebar-empty"));
      return;
    }
    const content = loaded?.content ?? (await readFileText(path));
    if (seq !== this.renderSeq || this.destroyed || !this.active) return;

    this.fileRevision = { content };
    const fileRevision = this.fileRevision;
    const deletedImages = acquireDeletedImageAssets(item);
    this.deletedImages = deletedImages;
    this.itemID = item.id;
    if (this.hasParentAttachmentList())
      this.renderList(this.attachmentIDs, seq);
    const sourceID = `sidebar:${this.controllerID}:${item.id}`;
    this.documentSyncSourceID = sourceID;
    this.showEditor();
    if (!this.editorHost.isConnected) {
      // The section body was detached between render and editor creation —
      // re-attach so the iframe actually loads (a detached iframe can lose
      // its load and never post "ready").
      ztoolkit.log("sidebar editor host detached; re-attaching root", {
        itemID: item.id,
      });
      if (this.root.parentElement)
        this.root.parentElement.appendChild(this.root);
    }

    // The editor can outlive many renders (including visits to the whiteboard
    // view). Link callbacks belong to that editor, not its initial open request.
    const ownsEditor = () =>
      !this.destroyed &&
      this.active &&
      this.editor === editor &&
      this.itemID === item.id;
    const onNavigateNote = (
      note: PortableNote,
      heading?: string,
      position?: number,
    ) => {
      if (
        !ownsEditor() ||
        note.key !== item.key ||
        note.libraryID !== item.libraryID
      )
        return false;
      const from =
        position ??
        (heading
          ? noteHeadingPosition(this.editor?.getValue() ?? content, heading)
          : 0);
      if (from === null) throw new Error(getString("note-heading-missing"));
      this.editor?.revealPosition(from);
      return true;
    };
    const linkPreview = createLinkPreviewController({
      root: this.root,
      currentItem: item,
      win: this.win,
      onShowItem: revealPdfAnnotationItem,
      isActive: () => ownsEditor() && !this.editorHost.hidden,
      onOpen: (href, sourceItemID) => {
        const source = sourceItemID ? Zotero.Items.get(sourceItemID) : item;
        if (ownsEditor() && source)
          navigateDocumentLink(source, this.win, href, { onNavigateNote });
      },
    });
    this.linkPreview = linkPreview;
    linkPreview.bindLinks(this.root);
    const editor = createMarkdownEditor(this.editorHost, {
      libraryID: item.libraryID,
      channel: `pane-${item.id}`,
      surface: "sidebar",
      doc: content,
      readOnly: !this.editable,
      onChange: (_value, sources) => {
        linkPreview.hide();
        if (sources?.length) deletedImages.record(sources);
        this.save?.markChanged();
        documentSyncRegistry.markEdited(sourceID);
        this.scheduleAutosave();
      },
      onCompositionChange: (active) => {
        if (active) {
          if (this.autosaveTimer != null) {
            this.win.clearTimeout(this.autosaveTimer);
            this.autosaveTimer = null;
          }
        } else if (this.save?.dirty) {
          this.scheduleAutosave();
        }
      },
      onSave: () => this.requestSave(true),
      onResolveAsset: (reference) => {
        const current = Zotero.Items.get(this.itemID ?? -1);
        const markdown = this.editor?.getValue() ?? content;
        return current
          ? resolveImageAssetEntry(current, reference, {
              markdown,
              shouldProceed: () =>
                this.canAutomaticallyRepairImages(current, markdown),
            })
          : Promise.resolve({ error: getString("sidebar-attachment-gone") });
      },
      onLinkSearch: async (query, filter) => {
        // Retained hidden views and replaced editors cannot handle navigation.
        if (!ownsEditor()) return [];
        return searchDocumentLinks(item, query, false, {
          filter,
          win: this.win,
          currentContent: this.editor?.getValue() ?? content,
        });
      },
      onOpenLink: (href) => {
        if (!ownsEditor()) return;
        navigateDocumentLink(item, this.win, href, { onNavigateNote });
      },
      onLinkHover: (target) => linkPreview.show(target),
      onPasteImage: ({ bytes, mimeType }) =>
        this.insertImage(new Uint8Array(bytes), mimeType),
    });
    this.editor = editor;
    editor.setMode("live");
    const assertReaderWritable = () => {
      if (!this.reader?.canEdit(item))
        throw new Error(getString("note-convert-unavailable"));
    };
    const save: SaveCoordinator = new SaveCoordinator({
      canAutosave: () => !editor.isComposing(),
      getSnapshot: async () => ({
        rev: save.currentRev,
        value: await editor.requestSnapshot(),
      }),
      write: async (value, request) => {
        // A forced snapshot protects late input. Merely returning to the
        // reader list must not rename or queue upload of an unchanged note.
        if (this.reader) {
          if (
            !save.dirty &&
            !request.cleanupImages &&
            !deletedImages.pending &&
            // CodeMirror snapshots use LF. Keep the raw disk base for conflict checks.
            (value === fileRevision.content ||
              value === fileRevision.content.replace(/\r\n?/g, "\n"))
          )
            return;
          assertReaderWritable();
        }
        await persistMarkdownContent(item, value, {
          validateReplacement: this.reader ? assertReaderWritable : undefined,
          revision: fileRevision,
          deletedImages,
          canDeleteImages: () =>
            !editor.isComposing() &&
            editor.getValue() === value &&
            !documentSyncRegistry.hasLocalWork(item.id, sourceID),
          cleanupImages: request.cleanupImages,
          syncTitle: true,
          syncFile: true,
        });
        documentSyncRegistry.markSaved(sourceID);
        if (!this.active || (!this.reader && this.item?.id !== item.id))
          requestAttachmentSync(item);
      },
      onStateChange: () => this.updateSummary(),
    });
    this.save = save;
    this.unbindBacklinks?.();
    // The compact reader editor must not trigger a library-wide backlink scan.
    if (!this.reader)
      this.unbindBacklinks = mountNoteBacklinks(this.root, item, this.win, {
        referenceNavigation: {
          bind: linkPreview.bindReference,
          content: () => editor.getValue(),
          reveal: (position) => editor.revealPosition(position),
        },
        onNavigateNote,
      });
    this.bindDocumentSync(sourceID, item, path, editor, save);
    this.updateSummary();
    void this.refreshImages(item, content);
  }

  private async destroyEditor(): Promise<void> {
    this.linkPreview?.dispose();
    this.linkPreview = null;
    this.unbindBacklinks?.();
    this.unbindBacklinks = null;
    if (this.autosaveTimer != null) {
      this.win.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.unbindDocumentSync?.();
    this.unbindDocumentSync = null;
    this.documentSyncSourceID = null;
    this.documentSyncRefresh = null;
    this.editor?.destroy();
    const deletedImages = this.deletedImages;
    const saveFailed = !!this.save?.dirty || !!this.save?.lastError;
    this.deletedImages = null;
    this.editor = null;
    this.save = null;
    this.itemID = null;
    if (this.reader) {
      this.toolbar.hidden = true;
      this.setSummary?.("");
    }
    this.setEditorVisible(false);
    await deletedImages?.release(saveFailed).catch((error) => {
      ztoolkit.log("Failed to release deleted image cache", error);
    });
  }

  private bindDocumentSync(
    sourceID: string,
    item: Zotero.Item,
    path: string,
    editor: MarkdownEditorHandle,
    save: SaveCoordinator,
  ): void {
    this.unbindDocumentSync?.();
    const unregister = documentSyncRegistry.register({
      sourceID,
      itemID: item.id,
      hasLocalWork: () => save.dirty || save.writing || save.rangeEditReserved,
      isComposing: () => editor.isComposing(),
      flush: async () => {
        await save.request({ force: true });
      },
      getCurrentValue: () => editor.getValue(),
      readPersisted: async () => {
        const value = await readFileText(path);
        updateIndexedNote(item, value);
        return value;
      },
      applyPersisted: (value) => {
        if (
          this.destroyed ||
          this.itemID !== item.id ||
          this.editor !== editor ||
          this.save !== save ||
          save.dirty ||
          save.writing ||
          save.rangeEditReserved ||
          editor.getValue() === value
        ) {
          return;
        }
        this.fileRevision.content = value;
        editor.setValue(value);
        save.adoptPersistedSnapshot();
        this.updateSummary();
        void this.refreshImages(item, value);
      },
    });

    const unregisterRangeEdit = registerRangeEditSurface(item.id, {
      sourceID,
      editor,
      save,
      diskBase: () => this.fileRevision.content,
      adopt: (disk, dirty) => {
        this.fileRevision.content = disk;
        save.adoptRangeEdit(dirty);
        documentSyncRegistry.markSaved(sourceID);
        this.updateSummary();
        void this.refreshImages(item, editor.getValue());
      },
    });

    const onFocus = () => {
      void this.refreshFromDocumentSync();
    };
    this.editorHost.addEventListener("focusin", onFocus);
    this.win.addEventListener("focus", onFocus);
    this.unbindDocumentSync = () => {
      this.editorHost.removeEventListener("focusin", onFocus);
      this.win.removeEventListener("focus", onFocus);
      unregisterRangeEdit();
      unregister();
      if (this.documentSyncSourceID === sourceID) {
        this.documentSyncSourceID = null;
      }
    };
  }

  private refreshFromDocumentSync(): Promise<void> {
    const sourceID = this.documentSyncSourceID;
    if (
      this.destroyed ||
      !sourceID ||
      !this.editor ||
      this.editorHost.hidden ||
      !this.root.isConnected ||
      this.focusSuppressed
    ) {
      return Promise.resolve();
    }
    if (this.documentSyncRefresh) return this.documentSyncRefresh;

    const refresh = documentSyncRegistry
      .refreshOnFocus(sourceID)
      .then((result) => {
        if (result === "blocked-peer-dirty") {
          ztoolkit.log("Sidebar refresh blocked by unsaved peer", {
            itemID: this.itemID,
            sourceID,
          });
        }
        const note = this.itemID && Zotero.Items.get(this.itemID);
        if (
          result === "unchanged" &&
          note &&
          this.editor &&
          this.canAutomaticallyRepairImages(note, this.editor.getValue())
        )
          void this.refreshImages(note, this.editor.getValue());
      })
      .catch((error) => {
        ztoolkit.log("Sidebar focus refresh failed", error);
      })
      .finally(() => {
        if (this.documentSyncRefresh === refresh) {
          this.documentSyncRefresh = null;
        }
      });
    this.documentSyncRefresh = refresh;
    return refresh;
  }

  private scheduleAutosave(): void {
    if (this.autosaveTimer != null) {
      this.win.clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    if (this.editor?.isComposing()) return;
    this.autosaveTimer = this.win.setTimeout(() => {
      this.autosaveTimer = null;
      if (this.save?.dirty) {
        this.requestSave(false);
      }
    }, AUTOSAVE_DELAY_MS) as unknown as number;
  }

  private requestSave(force: boolean): void {
    if (!this.save) return;
    if (!force && this.editor?.isComposing()) return;
    void this.save.request({ force }).catch((error) => {
      ztoolkit.log("Sidebar save failed", error);
      this.updateSummary();
    });
  }

  private async flush(): Promise<void> {
    if (!this.save || this.itemID == null) return;
    const item = Zotero.Items.get(this.itemID);
    await this.save.request({ force: true });
    if (item) requestAttachmentSync(item);
  }

  private requestSavedFileSync(): void {
    // A hidden, retained editor still owns its draft and normal save queue.
    if (this.itemID != null)
      requestAttachmentSync(Zotero.Items.get(this.itemID));
  }

  private updateSummary(): void {
    if (!this.setSummary) return;
    const save = this.save;
    if (!save) {
      this.setSummary("");
      return;
    }
    if (save.lastError) this.setSummary(getString("sidebar-save-failed"));
    else if (save.dirty) this.setSummary(getString("sidebar-unsaved"));
    else this.setSummary(getString("sidebar-saved"));
  }

  private async refreshImages(
    item: Zotero.Item,
    source: string,
  ): Promise<void> {
    try {
      const editor = this.editor;
      const assets = await resolveImageAssets(item, source, () =>
        this.canAutomaticallyRepairImages(item, source),
      );
      if (
        this.destroyed ||
        this.itemID !== item.id ||
        this.editor !== editor ||
        this.editor?.getValue() !== source
      )
        return;
      this.editor?.setImageAssets(assets);
    } catch (error) {
      ztoolkit.log("Sidebar image refresh failed", error);
    }
  }

  private canAutomaticallyRepairImages(
    item: Zotero.Item,
    source: string,
  ): boolean {
    return (
      !this.destroyed &&
      (!this.reader || this.reader.canEdit(item)) &&
      this.itemID === item.id &&
      !!this.editor &&
      this.editor.getValue() === source &&
      !this.editor.isComposing() &&
      !!this.save &&
      !this.save.dirty &&
      !this.save.writing &&
      !documentSyncRegistry.hasLocalWork(item.id)
    );
  }

  private async insertImage(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<void> {
    const seq = this.renderSeq;
    const itemID = this.itemID;
    const editor = this.editor;
    if (!editor || itemID == null) return;
    const isCurrent = () =>
      this.editor === editor &&
      seq === this.renderSeq &&
      this.itemID === itemID &&
      !this.destroyed &&
      !this.editorHost.hidden &&
      this.editable &&
      !editor.isComposing();
    if (!isCurrent()) return;
    try {
      const item = Zotero.Items.get(itemID);
      if (!item) throw new Error(getString("sidebar-attachment-gone"));
      if (!item.isEditable()) return;
      const reference = await writeImageAsset(item, bytes, mimeType);
      // The user may have switched items while the asset was being written;
      // never insert into a document that is no longer the one we saved to.
      if (!isCurrent() || !item.isEditable()) return;
      editor.insertText(`![](${reference})`, 2, 2);
      const asset = await resolveImageAssetEntry(item, reference);
      if (!isCurrent()) return;
      // Single-asset push: merge so already-loaded images stay resolved.
      editor.setImageAssets({ [reference]: asset } as ImageAssetMap, false);
    } catch (error) {
      ztoolkit.log("Sidebar image insert failed", error);
      if (!isCurrent()) return;
      new ztoolkit.ProgressWindow(addon.data.config.addonName)
        .createLine({
          text: error instanceof Error ? error.message : String(error),
          type: "fail",
        })
        .show();
    }
  }

  private applyFocusMode(body: HTMLElement, item: Zotero.Item | null): void {
    const enabled =
      !!this.reader ||
      shouldUseSidebarFocusMode(!!item && isMarkdownAttachment(item));
    if (!enabled) {
      this.clearFocusMode();
      this.unbindFocusSidenav();
      this.focusItemID = null;
      this.focusSuppressed = false;
      return;
    }

    if (this.focusItemID !== item?.id) {
      this.focusItemID = item?.id ?? null;
      this.focusSuppressed = !!this.reader;
    }

    const sectionCandidate = body.closest("item-pane-custom-section");
    const containerCandidate = sectionCandidate?.parentElement;
    if (
      !(sectionCandidate instanceof this.win.Element) ||
      !(containerCandidate instanceof this.win.HTMLElement)
    ) {
      return;
    }
    const section = sectionCandidate as Element;
    const container = containerCandidate as HTMLElement;
    const shellCandidate = container.parentElement;
    this.bindFocusSidenav(section);
    if (this.focusSuppressed) {
      this.clearFocusMode();
      return;
    }
    if (this.focusContainer === container && this.focusSection === section) {
      container.scrollTop = 0;
      return;
    }

    this.clearFocusMode();
    const collapsible = section.querySelector(
      "collapsible-section",
    ) as ZoteroCollapsibleSectionElement | null;
    this.focusContainer = container;
    this.focusShell =
      shellCandidate instanceof this.win.HTMLElement
        ? (shellCandidate as HTMLElement)
        : null;
    this.focusSection = section;
    this.focusCollapsible = collapsible;
    if (collapsible) {
      this.focusWasOpen = collapsible.open;
      this.focusWasCollapsible = collapsible.collapsible;
      collapsible.open = true;
      collapsible.collapsible = false;
    }

    const itemPane = section.closest(
      "item-pane",
    ) as ZoteroItemPaneElement | null;
    if (itemPane) itemPane.collapsed = false;
    container.style.removeProperty("--min-scroll-height");
    container.scrollTop = 0;
    container.classList.add("zmd-sidebar-focus-mode");
    this.focusShell?.classList.add("zmd-sidebar-focus-shell");
    section.classList.add("zmd-sidebar-focus-section");
    this.toolbar.hidden = !!this.reader && !this.editor;
  }

  private readonly handleSidenavClick = (event: Event): void => {
    const target = event.target;
    if (!target || !(target instanceof this.win.Element)) return;
    if (this.reader) {
      const details = this.root.closest("item-details");
      if (
        !details ||
        (this.focusSidenav as Element & { container?: Element })?.container !==
          details
      )
        return;
    }
    const targetElement = target as Element;
    const button = targetElement.closest(".btn[data-pane]") as
      (Element & { dataset: DOMStringMap }) | null;
    const action = sidebarFocusAction(
      button?.dataset.pane ?? null,
      this.focusPaneID,
    );
    if (action === "release") {
      this.reader?.pause();
      this.focusSuppressed = true;
      this.clearFocusMode();
      return;
    }
    if (action === "focus") {
      this.focusSuppressed = false;
      this.reader?.show();
      const body = this.root.parentElement;
      if (body && this.item) this.applyFocusMode(body, this.item);
    }
  };

  private bindFocusSidenav(section: Element): void {
    const paneID = section.getAttribute("data-pane");
    const paneHost = section.closest("item-pane, context-pane");
    const details = section.closest<Element & { sidenav?: Element }>(
      "item-details",
    );
    const sidenav =
      details?.sidenav ?? paneHost?.querySelector("item-pane-sidenav") ?? null;
    if (sidenav === this.focusSidenav) {
      this.focusPaneID = paneID;
      return;
    }
    this.unbindFocusSidenav();
    const target = sidenav;
    if (!target || !(target instanceof this.win.Element)) return;
    const targetElement = target as Element;
    this.focusSidenav = targetElement;
    this.focusPaneID = paneID;
    targetElement.addEventListener("click", this.handleSidenavClick, true);
  }

  private unbindFocusSidenav(): void {
    this.focusSidenav?.removeEventListener(
      "click",
      this.handleSidenavClick,
      true,
    );
    this.focusSidenav = null;
    this.focusPaneID = null;
  }

  private clearFocusMode(): void {
    this.focusContainer?.classList.remove("zmd-sidebar-focus-mode");
    this.focusShell?.classList.remove("zmd-sidebar-focus-shell");
    this.focusSection?.classList.remove("zmd-sidebar-focus-section");
    if (this.focusCollapsible) {
      this.focusCollapsible.collapsible = this.focusWasCollapsible;
      this.focusCollapsible.open = this.focusWasOpen;
    }
    this.focusContainer = null;
    this.focusShell = null;
    this.focusSection = null;
    this.focusCollapsible = null;
    this.toolbar.hidden = true;
  }
}
