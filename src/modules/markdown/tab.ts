import {
  recentDocumentKind,
  recentDocuments,
  rememberRecentDocument,
} from "../recent-documents";
import { MARKDOWN_COMMAND_ACTIONS } from "./markdown-command-shortcuts";
import { readMarkdownCommandShortcuts } from "./command-shortcut-preferences";
import { currentMarkdownStyle } from "./style-preferences";
import {
  insertSessionAnnotations,
  reportAnnotationInsertError,
} from "./annotation-insert-session";
import {
  cancelPaperExport,
  exportSessionPaper,
  insertPaperCitation,
  reportPaperError,
} from "./paper/session";
import {
  documentWorkspace,
  rememberDocument,
  forgetOpenDocument,
} from "../workspace-state";
import { showNoteSearch } from "./search";
import { showFileHistory } from "../file-history-ui";
import { createMarkdownEditor, resolveEditorTheme } from "./editor";
import {
  iconBold,
  iconCode,
  iconH1,
  iconH2,
  iconH3,
  iconItalic,
  iconImage,
  iconAnnotation,
  iconLive,
  iconList,
  iconLink,
  iconMore,
  iconOnlyButtonHtml,
  iconPanelLeft,
  iconPanelRight,
  iconRedo,
  iconSave,
  iconTable,
  iconTask,
  iconUndo,
} from "./icons";
import {
  mountResponsiveToolbar,
  type ResponsiveToolbar,
  type ToolbarCommand,
} from "./responsive-toolbar";
import { tableInsertTemplate } from "./insert-template";
import {
  EDITOR_MODE_OPTIONS,
  EXPORT_OPTIONS,
  submenuPosition,
  MORE_MENU_SECTIONS,
  modeLabel,
  moreMenuLabel,
  menuButtons,
  focusMenuEntry,
  type MoreMenuAction,
} from "./more-menu";
import { mountModeMenu, type ModeMenuController } from "./mode-menu";
import {
  mountToolbarVisibility,
  type ToolbarVisibilityController,
} from "./toolbar-visibility";
import { resolveMarkdownToolbarMode } from "./preferences";
import { moveMenuFocus } from "../../utils/menu-keyboard";
import {
  activePreviewOutlineID,
  hydratePreviewImages,
  mountPreviewHtml,
  applyPreviewStyle,
  disposePreviewMermaid,
  scrollPreviewToOutline,
  scrollPreviewToReference,
  scrollPreviewToFragment,
} from "./preview";
import {
  disposeMarkdownRenderer,
  AsyncRenderError,
  renderMarkdownAsync,
} from "./async-render";
import { isCurrentPreviewGeneration } from "./preview-render-state";
import {
  buildExportHtml,
  exportBasename,
  openPrintableDocument,
  saveHtmlFile,
} from "./export-document";
import { attachPrintableDocument } from "./export-pdf";
import {
  extractFirstHeadingTitle,
  frontmatterTitleChange,
} from "./frontmatter";
import {
  importExternalImages,
  resolveImageAssetEntry,
  resolveImageAssets,
  writeImageAsset,
} from "./images/service";
import { parseMarkdownImages } from "./images/model";
import {
  inspectImageAssets,
  repairImageAssets,
  type ImageAssetRepairReport,
} from "./images/repair";
import { openImageRepairDialog } from "./images/repair-dialog";
import { createMarkdownModalController, type DocumentModalData } from "./modal";
import { renameMarkdownAttachment } from "./rename";
import { markdownSettingsAbout, saveMarkdownSettings } from "./settings";
import {
  bindAttachmentSyncButton,
  requestAttachmentSync,
} from "../attachment-sync";
import { formatSavedStatus, formatStats } from "./status";
import { createStatusFeedback, type StatusTask } from "./status-feedback";
import { MARKDOWN_TAB_TYPE, resolveMarkdownTabTitle } from "./tabHooks";
import { SaveCoordinator } from "./save-coordinator";
import { persistMarkdownContent } from "./persist";
import { acquireDeletedImageAssets } from "./images/deleted-assets";
import {
  sessionRegistry,
  type OpenSession,
  type SessionSurface,
  type SessionView,
} from "./session-registry";
import { ensureDOMGlobals, getDOMDocument } from "../../utils/dom";
import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import type {
  EditorOutlineItem,
  EditorPaletteKind,
  EditorTheme,
} from "./editor-protocol";
import { mountOutlineSidebar } from "./outline-sidebar";
import { documentSyncRegistry } from "./document-sync";
import { registerRangeEditSurface } from "./collab-transaction";
import {
  navigateDocumentLink,
  revealPdfAnnotationItem,
  searchDocumentLinks,
} from "./document-links";
import { switchMarkdownSurface } from "./window";
import { mountNoteBacklinks } from "./backlinks";
import { mountDocumentSidebar } from "./document-sidebar";
import {
  createLinkPreviewController,
  type LinkPreviewController,
} from "./link-preview";
import { createLinkPreviewContentLoader } from "./link-preview-content";
import { hydrateNoteEmbeds } from "./note-embeds";
import { mountReadingSelectionPopup } from "./reading-selection-popup";
import {
  getReadingTranslationServices,
  translateReadingSelection,
} from "./reading-translation";
import { noteHeadingPosition, type PortableNote } from "./note-links";
import { invalidateNoteLibrary, updateIndexedNote } from "./note-library";
import { exportNoteLibrary } from "./export-notes";
import { bindFeatureUpdates } from "../feature-updates";
import {
  markdownHeadingShortcutLabel,
  DEFAULT_MARKDOWN_INSERT_SHORTCUTS,
  MARKDOWN_INSERT_COMMANDS,
  markdownShortcutLabel,
  markdownRedoShortcutLabel,
  isMacPlatform,
} from "./shortcut";
import { filterPaletteItems, showPalette } from "./palette";
import { readMarkdownInsertShortcuts } from "./insert-shortcut-preferences";

import { mountMarkdownAgentDraft } from "./agent-draft-view";
import { mountMarkdownReview } from "./review-sidebar";

const responsiveToolbars = new WeakMap<OpenSession, ResponsiveToolbar>();
const splitPreviews = new WeakMap<
  OpenSession,
  import("./split-preview").SplitPreview
>();
function closeSplitPreview(session: OpenSession) {
  const split = splitPreviews.get(session);
  if (!split) return;
  disposePreviewMermaid(split.element);
  split.dispose();
  splitPreviews.delete(session);
}

/** The read-only preview's click handling, shared with the side preview. */
const previewClicks = new WeakMap<
  OpenSession,
  (host: HTMLElement, event: Event) => void
>();
const modeMenus = new WeakMap<OpenSession, ModeMenuController>();
const linkPreviews = new WeakMap<OpenSession, LinkPreviewController>();
const moreMenuRunners = new WeakMap<
  OpenSession,
  {
    enabled(action: MoreMenuAction): boolean;
    run(action: MoreMenuAction): void;
  }
>();
// Each tab owns one loader (and its worker) for `![[note]]` embeds in preview.
const noteEmbedLoaders = new WeakMap<
  OpenSession,
  ReturnType<typeof createLinkPreviewContentLoader>
>();
const readingSelections = new WeakMap<
  OpenSession,
  { popup: ReturnType<typeof mountReadingSelectionPopup>; dispose(): void }
>();
const toolbarVisibilities = new WeakMap<
  OpenSession,
  ToolbarVisibilityController
>();
const tablePickerAnchors = new WeakMap<OpenSession, HTMLElement>();
const markdownReviews = new WeakMap<
  OpenSession,
  ReturnType<typeof mountMarkdownReview>
>();
const readOnlySessions = new WeakSet<OpenSession>();
const AUTOSAVE_MS = 800;
const TITLE_SYNC_MS = 1000;
const metaUpdateTimers = new WeakMap<OpenSession, number>();
const titleSaveOwners = new WeakMap<OpenSession, object>();
// Downloads must finish before an explicit cleanup can remove unused assets.
const imageOperations = new Map<number, { session: OpenSession }>();

export function getSessionByTabID(tabID: string) {
  return sessionRegistry.get(tabID);
}

export interface MarkdownEditorSurfaceOptions {
  sessionID: string;
  surface: SessionSurface;
  item: Zotero.Item;
  path: string;
  content: string;
  storageLabel: string;
  win: Window;
  container: HTMLElement;
  isActive: () => boolean;
  updateTitle: () => void;
}

export function mountMarkdownEditorSurface(
  options: MarkdownEditorSurfaceOptions,
): OpenSession {
  const previous = sessionRegistry.get(options.sessionID);
  if (previous) readingSelections.get(previous)?.popup.hide();
  const session: OpenSession = {
    tabID: options.sessionID,
    surface: options.surface,
    sourceID: `${options.surface}:${options.sessionID}`,
    itemID: options.item.id,
    path: options.path,
    fileRevision: { content: options.content },
    deletedImages: acquireDeletedImageAssets(options.item),
    mode: "live",
    previewRenderGeneration: 0,
    outlineItems: [],
    outlineActiveID: null,
    outlineExpanded: true,
    storageLabel: options.storageLabel,
    win: options.win,
    isActive: options.isActive,
    updateTitle: options.updateTitle,
    save: null as unknown as SaveCoordinator,
  };
  session.save = createSessionSave(session);
  sessionRegistry.register(session);
  rememberDocument(session.itemID, {
    kind: "markdown",
    surface: session.surface,
    open: true,
  });
  try {
    mountEditorUI(
      options.win,
      options.container,
      session,
      options.content,
      options.item,
    );
    const restored = documentWorkspace(session.itemID);
    void session.editor?.ready.then(async () => {
      if (session.closing) return;
      if (restored?.mode === "preview") {
        await showReadOnlyPreview(session);
        if (session.view)
          session.view.previewEl.scrollTop = restored.previewScroll ?? 0;
      } else if (restored?.mode === "source") setMode(session, "source");
    });
    options.updateTitle();
    if (session.view && session.editor) {
      session.unbindFeatureUpdates = bindFeatureUpdates({
        win: session.win,
        root: session.view.root,
        isActive: () => !session.closing && session.isActive(),
        ready: session.editor.ready,
      });
    }
    return session;
  } catch (error) {
    session.unbindBacklinks?.();
    session.unbindAttachmentSync?.();
    readingSelections.get(session)?.dispose();
    readingSelections.delete(session);
    markdownReviews.get(session)?.dispose();
    markdownReviews.delete(session);
    sessionRegistry.unregister(options.sessionID);
    void session.deletedImages?.release().catch((error) => ztoolkit.log(error));
    throw error;
  }
}

/**
 * Open (or focus) a Markdown editor tab for an attachment item.
 */
export async function openMarkdownTab(
  item: Zotero.Item,
  options: {
    win?: _ZoteroTypes.MainWindow;
    shouldOpen?: () => boolean;
    select?: boolean;
  } = {},
): Promise<string | null> {
  const win =
    options.win ||
    (Zotero.getMainWindow() as _ZoteroTypes.MainWindow | undefined);
  if (!win) {
    ztoolkit.log("No main window for Markdown tab");
    return null;
  }
  if (options.shouldOpen?.() === false) return null;

  ensureDOMGlobals(win);

  const existing = sessionRegistry.find(win, item.id, "tab");
  if (existing) {
    const tabInfo = win.Zotero_Tabs._getTab(existing.tabID);
    if (tabInfo?.tab) {
      ensureTabTitle(win, existing.tabID, item.id);
      if (options.select === false) return existing.tabID;
      try {
        win.Zotero_Tabs.select(existing.tabID);
      } catch (e) {
        ztoolkit.log("select existing markdown tab failed", e);
        ensureTabTitle(win, existing.tabID, item.id);
        win.Zotero_Tabs.select(existing.tabID);
      }
      void refreshMarkdownSessionOnFocus(existing);
      existing.editor?.focus();
      rememberRecentDocument(item.id);
      return existing.tabID;
    }
    sessionRegistry.unregister(existing.tabID);
  }

  const path = await item.getFilePathAsync();
  if (options.shouldOpen?.() === false) return null;
  if (!path) {
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: "Markdown file not found", type: "fail" })
      .show();
    return null;
  }

  let content: string;
  try {
    const raw = await Zotero.File.getContentsAsync(path);
    content = typeof raw === "string" ? raw : String(raw ?? "");
    ztoolkit.log("[Bamboo][EditorDebug] file-read", {
      itemID: item.id,
      path,
      rawType: typeof raw,
      contentLength: content.length,
    });
  } catch (e) {
    if (options.shouldOpen?.() === false) return null;
    ztoolkit.log("Failed to read markdown file", e);
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: "Failed to read markdown file", type: "fail" })
      .show();
    return null;
  }

  if (options.shouldOpen?.() === false) return null;
  const title = await resolveMarkdownTabTitle(item.id);
  if (options.shouldOpen?.() === false) return null;
  const storageLabel = item.isStoredFileAttachment?.()
    ? "stored"
    : item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_FILE
      ? "linked"
      : "file";

  const { id: tabID, container } = win.Zotero_Tabs.add({
    type: MARKDOWN_TAB_TYPE,
    title,
    data: { itemID: item.id },
    select: false,
    onClose: () => {
      void closeMarkdownSession(tabID, { flush: true });
    },
  });

  const host = container as unknown as HTMLElement;
  host.classList.add("zotero-markdown-tab-content");
  try {
    host.setAttribute("flex", "1");
  } catch {
    // ignore
  }

  try {
    mountMarkdownEditorSurface({
      sessionID: tabID,
      surface: "tab",
      item,
      path,
      content,
      storageLabel,
      win,
      container: host,
      isActive: () => win.Zotero_Tabs.selectedID === tabID,
      updateTitle: () => ensureTabTitle(win, tabID, item.id),
    });
  } catch (e) {
    ztoolkit.log("Failed to mount markdown editor", e);
    try {
      win.Zotero_Tabs.close(tabID);
    } catch {
      // ignore
    }
    sessionRegistry.unregister(tabID);
    throw e;
  }

  ensureTabTitle(win, tabID, item.id);
  if (options.select === false) return tabID;
  try {
    win.Zotero_Tabs.select(tabID);
  } catch (e) {
    ztoolkit.log("select markdown tab failed, repairing title", e);
    ensureTabTitle(win, tabID, item.id);
    win.Zotero_Tabs.select(tabID);
  }

  rememberRecentDocument(item.id);
  return tabID;
}

function ensureTabTitle(
  win: _ZoteroTypes.MainWindow,
  tabID: string,
  itemID: number,
) {
  const { tab } = win.Zotero_Tabs._getTab(tabID) || {};
  if (!tab) return;
  if (typeof tab.title !== "string") {
    tab.title = "Markdown";
  }
  void (async () => {
    try {
      const t = await resolveMarkdownTabTitle(itemID);
      const info = win.Zotero_Tabs._getTab(tabID);
      if (info?.tab) {
        info.tab.title = t;
        (win.Zotero_Tabs as any)._update?.();
      }
    } catch {
      // ignore
    }
  })();
}

function applyShellTheme(root: HTMLElement | undefined, theme: EditorTheme) {
  if (!root) return;
  root.classList.toggle("theme-dark", theme === "dark");
  root.classList.toggle("theme-light", theme === "light");
}

/**
 * Keep shell + iframe CM in sync when Zotero/OS color scheme changes.
 * Mirrors Zotero's own Ace/Monaco tools (matchMedia change listener).
 */
function bindSessionTheme(win: Window, session: OpenSession) {
  session.unbindTheme?.();

  const sync = () => {
    const theme = resolveEditorTheme(win);
    applyShellTheme(session.view?.root, theme);
    session.editor?.setTheme(theme);
  };

  let mql: MediaQueryList | null = null;
  const onMql = () => sync();
  try {
    mql = win.matchMedia?.("(prefers-color-scheme: dark)") || null;
    mql?.addEventListener?.("change", onMql);
  } catch {
    // ignore
  }

  let observer: MutationObserver | null = null;
  try {
    const rootEl = win.document?.documentElement;
    if (rootEl && typeof win.MutationObserver === "function") {
      let last = resolveEditorTheme(win);
      const obs = new win.MutationObserver(() => {
        const next = resolveEditorTheme(win);
        if (next !== last) {
          last = next;
          sync();
        }
      });
      obs.observe(rootEl, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "theme", "style"],
      });
      observer = obs;
    }
  } catch {
    // ignore
  }

  session.unbindTheme = () => {
    try {
      mql?.removeEventListener?.("change", onMql);
    } catch {
      // ignore
    }
    try {
      observer?.disconnect();
    } catch {
      // ignore
    }
  };
}

function bindSessionDocumentSync(session: OpenSession) {
  session.unbindDocumentSync?.();
  const editor = session.editor;
  if (!editor) return;

  const sourceID = session.sourceID;
  session.documentSyncSourceID = sourceID;
  const unregister = documentSyncRegistry.register({
    sourceID,
    itemID: session.itemID,
    hasLocalWork: () =>
      session.save.dirty ||
      session.save.writing ||
      session.save.rangeEditReserved,
    isComposing: () => editor.isComposing(),
    flush: async () => {
      await requestSave(session, { force: true });
    },
    getCurrentValue: () => editor.getValue(),
    readPersisted: async () => {
      const raw = await Zotero.File.getContentsAsync(session.path);
      const value = typeof raw === "string" ? raw : String(raw ?? "");
      const item = Zotero.Items.get(session.itemID);
      if (item) updateIndexedNote(item, value);
      return value;
    },
    applyPersisted: (value) => applyPersistedToSession(session, value),
  });

  const unregisterRangeEdit = registerRangeEditSurface(session.itemID, {
    sourceID,
    editor,
    save: session.save,
    diskBase: () => session.fileRevision?.content,
    adopt(disk, dirty) {
      session.fileRevision = { content: disk };
      session.save.adoptRangeEdit(dirty);
      session.agentDraft?.refreshProtection();
      documentSyncRegistry.markSaved(sourceID);
      session.updateTitle();
      if (session.mode === "preview") void showReadOnlyPreview(session);
      else void refreshImageAssets(session);
    },
  });

  const editorHost = session.view?.editorHost;
  const onEditorFocus = () => {
    void refreshMarkdownSessionOnFocus(session);
  };
  const onWindowFocus = () => {
    void refreshMarkdownSessionOnFocus(session);
  };
  editorHost?.addEventListener("focusin", onEditorFocus);
  session.win.addEventListener("focus", onWindowFocus);

  session.unbindDocumentSync = () => {
    editorHost?.removeEventListener("focusin", onEditorFocus);
    session.win.removeEventListener("focus", onWindowFocus);
    unregisterRangeEdit();
    unregister();
    if (session.documentSyncSourceID === sourceID) {
      session.documentSyncSourceID = undefined;
    }
  };
}

export function refreshMarkdownSessionOnFocus(
  session: OpenSession,
): Promise<void> {
  if (
    session.closing ||
    !session.editor ||
    !session.documentSyncSourceID ||
    !session.isActive()
  ) {
    return Promise.resolve();
  }
  if (session.documentSyncRefresh) return session.documentSyncRefresh;

  const refresh = documentSyncRegistry
    .refreshOnFocus(session.documentSyncSourceID)
    .then((result) => {
      if (result === "blocked-peer-dirty") {
        ztoolkit.log("Markdown focus refresh blocked by unsaved peer", {
          itemID: session.itemID,
          sourceID: session.documentSyncSourceID,
        });
      }
      // Sync can download only image sidecars while the Markdown stays the
      // same. Retry deferred image recovery when this editor regains focus.
      if (
        result === "unchanged" &&
        session.editor &&
        canAutomaticallyRepairImages(session, session.editor.getValue())
      )
        void refreshImageAssets(session);
    })
    .catch((error) => {
      ztoolkit.log("Markdown focus refresh failed", error);
    })
    .finally(() => {
      if (session.documentSyncRefresh === refresh) {
        session.documentSyncRefresh = undefined;
      }
    });
  session.documentSyncRefresh = refresh;
  return refresh;
}

function applyPersistedToSession(session: OpenSession, value: string) {
  const editor = session.editor;
  if (
    !editor ||
    session.save.dirty ||
    session.save.writing ||
    session.save.rangeEditReserved
  )
    return;
  session.fileRevision = { content: value };
  if (editor.getValue() === value) return;

  readingSelections.get(session)?.popup.hide();
  editor.setValue(value);
  session.save.adoptPersistedSnapshot();
  updateMeta(session);
  updateSaveStatus(session);
  session.updateTitle();
  if (session.mode === "preview") {
    void showReadOnlyPreview(session);
  } else {
    void refreshImageAssets(session);
  }
}

function mountEditorUI(
  win: Window,
  container: HTMLElement,
  session: OpenSession,
  content: string,
  item: Zotero.Item,
) {
  ztoolkit.log("[Bamboo][EditorDebug] tab-mount-start", {
    tabID: session.tabID,
    itemID: session.itemID,
    docLength: content.length,
  });
  ensureDOMGlobals(win);
  const doc = getDOMDocument(win);
  const dark = resolveEditorTheme(win) === "dark";

  const root = ztoolkit.UI.createElement(doc, "div", {
    namespace: "html",
    styles: {
      position: "absolute",
      top: "0",
      left: "0",
      right: "0",
      bottom: "0",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
    },
    classList: [
      "zotero-markdown-root",
      "mode-live",
      ...(dark ? ["theme-dark"] : ["theme-light"]),
    ],
    children: [
      {
        tag: "div",
        namespace: "html",
        classList: ["zotero-markdown-toolbar"],
        attributes: { "data-toolbar-layout": "compact" },
        children: [
          {
            tag: "div",
            namespace: "html",
            classList: ["zotero-markdown-toolbar-inner"],
            children: [
              {
                tag: "button",
                namespace: "html",
                classList: [
                  "zotero-markdown-btn",
                  "zotero-markdown-outline-toggle",
                ],
                properties: {
                  type: "button",
                  innerHTML: iconOnlyButtonHtml(iconPanelLeft()),
                },
                attributes: {
                  "data-action": "outline-toggle",
                  title: getString("markdown-outline-toggle"),
                  "aria-label": getString("markdown-outline-toggle"),
                  "aria-expanded": "true",
                },
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-sep"],
              },
              {
                tag: "button",
                namespace: "html",
                classList: ["zotero-markdown-btn", "zotero-markdown-btn-save"],
                properties: {
                  type: "button",
                  innerHTML: iconOnlyButtonHtml(iconSave()),
                },
                attributes: {
                  "data-action": "save",
                  title: getString("tab-save-title"),
                  "aria-label": getString("tab-save"),
                },
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-sep"],
              },
              ...[
                [
                  "undo",
                  iconUndo(),
                  getString("tab-undo"),
                  getString("tab-undo-title"),
                ],
                [
                  "redo",
                  iconRedo(),
                  getString("tab-redo"),
                  getString("tab-redo-title", {
                    args: {
                      shortcut: markdownRedoShortcutLabel(
                        win.navigator.platform,
                      ),
                    },
                  }),
                ],
              ].map(([action, icon, label, title]) => ({
                tag: "button",
                namespace: "html",
                classList: ["zotero-markdown-btn", "zmd-toolbar-icon-btn"],
                properties: {
                  type: "button",
                  innerHTML: iconOnlyButtonHtml(icon),
                },
                attributes: {
                  "data-action": action,
                  title,
                  "aria-label": label,
                },
              })),
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-sep"],
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-fmt"],
                children: [
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconBold()),
                    },
                    attributes: {
                      "data-action": "bold",
                      title: getString("tab-bold-title"),
                      "aria-label": getString("tab-bold"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconItalic()),
                    },
                    attributes: {
                      "data-action": "italic",
                      title: getString("tab-italic-title"),
                      "aria-label": getString("tab-italic"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconH1()),
                    },
                    attributes: {
                      "data-action": "h1",
                      title: getString("tab-h1-title", {
                        args: {
                          shortcut: markdownHeadingShortcutLabel(
                            1,
                            win.navigator.platform,
                          ),
                        },
                      }),
                      "aria-label": getString("tab-h1"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconH2()),
                    },
                    attributes: {
                      "data-action": "h2",
                      title: getString("tab-h2-title", {
                        args: {
                          shortcut: markdownHeadingShortcutLabel(
                            2,
                            win.navigator.platform,
                          ),
                        },
                      }),
                      "aria-label": getString("tab-h2"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconH3()),
                    },
                    attributes: {
                      "data-action": "h3",
                      title: getString("tab-h3-title", {
                        args: {
                          shortcut: markdownHeadingShortcutLabel(
                            3,
                            win.navigator.platform,
                          ),
                        },
                      }),
                      "aria-label": getString("tab-h3"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconList()),
                    },
                    attributes: {
                      "data-action": "list",
                      title: getString("tab-list"),
                      "aria-label": getString("tab-list"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconLink()),
                    },
                    attributes: {
                      "data-action": "link",
                      title: getString("tab-link-title"),
                      "aria-label": getString("tab-link"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconImage()),
                    },
                    attributes: {
                      "data-action": "image",
                      title: getString("tab-image-title", {
                        args: {
                          shortcut: markdownShortcutLabel(
                            DEFAULT_MARKDOWN_INSERT_SHORTCUTS.image,
                            win.navigator.platform,
                          ),
                        },
                      }),
                      "aria-label": getString("tab-image"),
                      "data-shortcut": markdownShortcutLabel(
                        DEFAULT_MARKDOWN_INSERT_SHORTCUTS.image,
                        win.navigator.platform,
                      ),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconAnnotation()),
                    },
                    attributes: {
                      "data-action": "annotation",
                      title: getString("markdown-insert-annotation-title", {
                        args: {
                          shortcut: markdownShortcutLabel(
                            DEFAULT_MARKDOWN_INSERT_SHORTCUTS.annotation,
                            win.navigator.platform,
                          ),
                        },
                      }),
                      "aria-label": getString("markdown-insert-annotation"),
                      "data-shortcut": markdownShortcutLabel(
                        DEFAULT_MARKDOWN_INSERT_SHORTCUTS.annotation,
                        win.navigator.platform,
                      ),
                    },
                  },
                  {
                    tag: "div",
                    namespace: "html",
                    classList: ["zotero-markdown-table-control"],
                    children: [
                      {
                        tag: "button",
                        namespace: "html",
                        classList: ["zotero-markdown-btn"],
                        properties: {
                          type: "button",
                          innerHTML: iconOnlyButtonHtml(iconTable()),
                        },
                        attributes: {
                          "data-action": "table",
                          "data-shortcut": markdownShortcutLabel(
                            DEFAULT_MARKDOWN_INSERT_SHORTCUTS.table,
                            win.navigator.platform,
                          ),
                          title: getString("tab-table"),
                          "aria-label": getString("tab-table"),
                          "aria-haspopup": "true",
                          "aria-expanded": "false",
                        },
                      },
                      {
                        tag: "div",
                        namespace: "html",
                        classList: ["zotero-markdown-table-picker"],
                        attributes: { hidden: "true" },
                        children: [
                          {
                            tag: "div",
                            namespace: "html",
                            classList: ["zotero-markdown-table-grid"],
                            children: Array.from({ length: 64 }, (_, index) => {
                              const row = Math.floor(index / 8) + 1;
                              const column = (index % 8) + 1;
                              return {
                                tag: "button",
                                namespace: "html",
                                classList: ["zotero-markdown-table-cell"],
                                properties: { type: "button" },
                                attributes: {
                                  "data-table-rows": String(row),
                                  "data-table-columns": String(column),
                                  tabindex:
                                    row === 3 && column === 3 ? "0" : "-1",
                                  "aria-label": getString(
                                    "tab-table-size-option",
                                    {
                                      args: { columns: column, rows: row },
                                    },
                                  ),
                                },
                              };
                            }),
                          },
                          {
                            tag: "div",
                            namespace: "html",
                            classList: ["zotero-markdown-table-size"],
                            properties: { innerText: "3 × 3" },
                          },
                        ],
                      },
                    ],
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconTask()),
                    },
                    attributes: {
                      "data-action": "task",
                      "data-shortcut": markdownShortcutLabel(
                        DEFAULT_MARKDOWN_INSERT_SHORTCUTS.task,
                        win.navigator.platform,
                      ),
                      title: getString("tab-task"),
                      "aria-label": getString("tab-task"),
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconCode()),
                    },
                    attributes: {
                      "data-action": "code",
                      "data-shortcut": markdownShortcutLabel(
                        DEFAULT_MARKDOWN_INSERT_SHORTCUTS.code,
                        win.navigator.platform,
                      ),
                      title: getString("tab-code"),
                      "aria-label": getString("tab-code"),
                    },
                  },
                ],
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-toolbar-actions"],
                children: [
                  {
                    tag: "button",
                    namespace: "html",
                    classList: [
                      "zotero-markdown-btn",
                      "zotero-markdown-mode-toggle",
                    ],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconLive()),
                    },
                    attributes: {
                      "data-action": "mode-toggle",
                      title: getString("tab-mode-live"),
                      "aria-label": getString("tab-mode-live"),
                      "aria-haspopup": "menu",
                      "aria-expanded": "false",
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: [
                      "zotero-markdown-btn",
                      "zotero-markdown-backlinks-toggle",
                    ],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconPanelRight()),
                    },
                    attributes: {
                      title: getString("note-backlinks-toggle"),
                      "aria-label": getString("note-backlinks-toggle"),
                      "aria-expanded": "true",
                    },
                  },
                  {
                    tag: "button",
                    namespace: "html",
                    classList: ["zotero-markdown-btn", "zotero-markdown-more"],
                    properties: {
                      type: "button",
                      innerHTML: iconOnlyButtonHtml(iconMore()),
                    },
                    attributes: {
                      "data-action": "more",
                      "aria-haspopup": "true",
                      "aria-expanded": "false",
                      title: getString("tab-more"),
                      "aria-label": getString("tab-more"),
                    },
                  },
                ],
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-more-menu"],
                attributes: { hidden: "true" },
              },
            ],
          },
        ],
      },
      {
        tag: "div",
        namespace: "html",
        classList: ["zotero-markdown-body"],
        children: [
          {
            tag: "nav",
            namespace: "html",
            classList: ["zotero-markdown-outline-sidebar"],
            attributes: {
              "aria-label": getString("markdown-outline-title"),
            },
            children: [
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-sidebar-title"],
                properties: { innerText: getString("markdown-outline-title") },
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-outline-list"],
                attributes: { role: "tree" },
              },
            ],
          },
          {
            tag: "div",
            namespace: "html",
            classList: ["zotero-markdown-workspace"],
            children: [
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-editor-host"],
              },
              {
                tag: "div",
                namespace: "html",
                classList: ["zotero-markdown-preview-host"],
              },
            ],
          },
          {
            tag: "aside",
            namespace: "html",
            classList: ["zotero-markdown-backlinks-sidebar"],
            attributes: {
              id: `${session.tabID}-sidebar`,
              "aria-label": getString("markdown-document-sidebar"),
            },
          },
        ],
      },
      {
        tag: "div",
        namespace: "html",
        classList: ["zotero-markdown-statusbar"],
        children: [
          {
            tag: "span",
            namespace: "html",
            classList: ["zotero-markdown-meta"],
            properties: { innerText: "" },
          },
          {
            tag: "button",
            namespace: "html",
            classList: ["zotero-markdown-toolbar-restore"],
            properties: {
              type: "button",
              textContent: getString("markdown-toolbar-show"),
            },
            attributes: { "data-action": "show-toolbar", hidden: "true" },
          },
          {
            tag: "span",
            namespace: "html",
            classList: ["zotero-markdown-save-status", "is-saved"],
            properties: { innerText: "" },
          },
        ],
      },
    ],
  }) as HTMLDivElement;

  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
  container.appendChild(root);
  const toolbar = root.querySelector(".zotero-markdown-toolbar");
  if (toolbar) {
    root.querySelector(".zotero-markdown-workspace")?.prepend(toolbar);
  }
  const ownerWindow = root.ownerDocument.defaultView;
  const toolbarInner = root.querySelector(".zotero-markdown-toolbar-inner");
  ztoolkit.log("[Bamboo][EditorDebug] tab-root-mounted", {
    tabID: session.tabID,
    hasEditorHost: !!root.querySelector(".zotero-markdown-editor-host"),
    hasToolbar: !!root.querySelector(".zotero-markdown-toolbar"),
    toolbarButtonCount: toolbar?.querySelectorAll("button").length ?? 0,
    toolbarInnerChildCount: toolbarInner?.children.length ?? 0,
    childCount: root.children.length,
    toolbarDisplay:
      toolbar && ownerWindow
        ? ownerWindow.getComputedStyle?.(toolbar)?.display || "unknown"
        : "missing",
  });

  root.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement | null;
    const tableCell = t?.closest?.(
      "[data-table-rows][data-table-columns]",
    ) as HTMLElement | null;
    if (tableCell && root.contains(tableCell)) {
      if (
        session.mode === "preview" ||
        readOnlySessions.has(session) ||
        session.editor?.isComposing()
      )
        return;
      const rows = Number(tableCell.dataset.tableRows);
      const columns = Number(tableCell.dataset.tableColumns);
      const template = tableInsertTemplate(rows, columns);
      session.editor?.insertText(
        template.text,
        template.selectionFrom,
        template.selectionTo,
      );
      session.closeTablePicker?.();
      return;
    }
    const btn = t?.closest?.("[data-action]") as HTMLElement | null;
    if (!btn || !root.contains(btn)) return;
    const action = btn.getAttribute("data-action");
    if (action === "preview-back") setMode(session, "live");
    else if (action === "show-toolbar") {
      const mode = resolveMarkdownToolbarMode(
        getPref("markdownToolbarMode"),
        getPref("markdownToolbarVisible"),
      );
      if (mode === "auto") toolbarVisibilities.get(session)?.reveal();
      else {
        setPref("markdownToolbarMode", "always");
        applyMarkdownToolbarPreferences();
      }
    } else if (action === "preview-retry") void showReadOnlyPreview(session);
    else if (isToolbarCommand(action))
      executeToolbarCommand(session, action, btn);
    else if (action === "more") {
      toggleMoreMenu(session);
    }
  });

  const view: SessionView = {
    root,
    outlineSidebarEl: root.querySelector(
      ".zotero-markdown-outline-sidebar",
    ) as HTMLElement,
    outlineListEl: root.querySelector(
      ".zotero-markdown-outline-list",
    ) as HTMLElement,
    outlineToggleEl: root.querySelector(
      ".zotero-markdown-outline-toggle",
    ) as HTMLButtonElement,
    backlinksSidebarEl: root.querySelector(
      ".zotero-markdown-backlinks-sidebar",
    ) as HTMLElement,
    backlinksToggleEl: root.querySelector(
      ".zotero-markdown-backlinks-toggle",
    ) as HTMLButtonElement,
    workspaceEl: root.querySelector(
      ".zotero-markdown-workspace",
    ) as HTMLElement,
    editorHost: root.querySelector(
      ".zotero-markdown-editor-host",
    ) as HTMLElement,
    previewEl: root.querySelector(
      ".zotero-markdown-preview-host",
    ) as HTMLElement,
    metaEl: root.querySelector(".zotero-markdown-meta") as HTMLElement,
    saveStatusEl: root.querySelector(
      ".zotero-markdown-save-status",
    ) as HTMLElement,
  };
  session.view = view;
  const syncButton = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "button",
  ) as HTMLButtonElement;
  view.saveStatusEl.after(syncButton);
  const stopWatchingSync = bindAttachmentSyncButton(syncButton, item, {
    onSynced: () => void markdownReviews.get(session)?.refresh(),
  });
  session.unbindAttachmentSync = () => {
    stopWatchingSync();
    requestAttachmentSync(item);
  };
  session.statusFeedback = createStatusFeedback(view.saveStatusEl, {
    labels: {
      details: getString("status-details"),
      close: getString("status-details-close"),
      dismiss: getString("status-details-dismiss"),
    },
  });
  session.outlineSidebar = mountOutlineSidebar({
    root,
    sidebar: view.outlineSidebarEl,
    list: view.outlineListEl,
    toolbarToggle: view.outlineToggleEl,
    emptyLabel: getString("markdown-outline-empty"),
    onLayoutChange: () => session.editor?.view.requestMeasure(),
    getExpanded: () => session.outlineExpanded !== false,
    onExpandedChange: (expanded) => {
      setOutlineExpanded(session, expanded);
    },
    onNavigate: (outlineItem) => {
      navigateToOutlineItem(session, outlineItem);
    },
  });
  session.outlineSidebar.update([], null);
  const onNavigateNote = (
    note: PortableNote,
    heading?: string,
    position?: number,
  ) => {
    if (note.key !== item.key || note.libraryID !== item.libraryID)
      return false;
    const from =
      position ??
      (heading
        ? noteHeadingPosition(session.editor?.getValue() ?? content, heading)
        : 0);
    if (from === null) throw new Error(getString("note-heading-missing"));
    revealMarkdownSessionPosition(session, from);
    return true;
  };
  const navigateLink = (href: string) =>
    navigateDocumentLink(item, win, href, { onNavigateNote });
  const linkPreview = createLinkPreviewController({
    root,
    currentItem: item,
    win,
    onShowItem: revealPdfAnnotationItem,
    onOpen: (href, sourceItemID) => {
      const source = sourceItemID ? Zotero.Items.get(sourceItemID) : item;
      if (source) navigateDocumentLink(source, win, href, { onNavigateNote });
    },
    isActive: () =>
      !session.closing &&
      session.isActive() &&
      !readingSelections.get(session)?.popup.isOpen(),
  });
  linkPreviews.set(session, linkPreview);
  linkPreview.bindLinks(root);
  noteEmbedLoaders.set(session, createLinkPreviewContentLoader());
  // The editor iframe sends Mod-O/Mod-P itself; this covers host focus such
  // as read-only preview and the toolbar.
  root.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    const accel = isMacPlatform(win.navigator.platform)
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();
    if (!accel || event.shiftKey || (key !== "o" && key !== "p")) return;
    event.preventDefault();
    event.stopPropagation();
    openSessionPalette(session, key === "o" ? "switcher" : "commands");
  });
  const sidebar = mountDocumentSidebar(
    root,
    view.backlinksSidebarEl,
    view.backlinksToggleEl,
    () => session.editor?.view.requestMeasure(),
    () => markdownReviews.get(session)?.shown(),
  );
  session.unbindBacklinks = sidebar.dispose;
  const unbindReferences = mountNoteBacklinks(
    sidebar.referencesPanel,
    item,
    win,
    {
      onNavigateNote,
      referenceNavigation: {
        bind: linkPreview.bindReference,
        content: () => session.editor?.getValue() ?? content,
        reveal(position, reference) {
          if (
            session.mode === "preview" &&
            scrollPreviewToReference(view.previewEl, reference)
          )
            return;
          revealMarkdownSessionPosition(session, position);
        },
      },
      tabbed: true,
    },
  );
  session.unbindBacklinks = () => {
    unbindReferences();
    sidebar.dispose();
  };
  const review = mountMarkdownReview({
    item,
    sourceID: session.sourceID,
    initialContent: content,
    panel: sidebar.reviewPanel,
    tab: sidebar.reviewTab,
    open: sidebar.openReview,
    statusBar: root.querySelector<HTMLElement>(".zotero-markdown-statusbar")!,
    preview: view.previewEl,
    editor: () => session.editor,
    reveal: (position) => revealMarkdownSessionPosition(session, position),
    save: () => session.save.request(),
    openReference: navigateLink,
    isCurrent: () => sessionRegistry.get(session.tabID) === session,
    isClosing: () => !!session.closing,
  });
  markdownReviews.set(session, review);
  const readingSelection = mountReadingSelectionPopup({
    root: view.previewEl,
    isActive: (source) =>
      !session.closing &&
      sessionRegistry.get(session.tabID) === session &&
      (source === "preview"
        ? session.mode === "preview"
        : session.mode !== "preview") &&
      session.isActive(),
    translate: translateReadingSelection,
    getServices: getReadingTranslationServices,
    onShow: () => linkPreview.hide(),
    comment: review.editable
      ? {
          label: getString("markdown-review-add-comment"),
          open: review.openComment,
        }
      : undefined,
    labels: {
      translate: getString("selection-translate-action"),
      loading: getString("selection-translate-loading"),
      retry: getString("selection-translate-retry"),
      unavailable: getString("selection-translate-unavailable"),
      failed: getString("selection-translate-failed"),
      close: getString("selection-translate-close"),
      region: getString("selection-translate-title"),
      services: getString("selection-translate-services"),
      defaultService: getString("selection-translate-default-service"),
      servicesUnavailable: getString(
        "selection-translate-services-unavailable",
      ),
      servicesFailed: getString("selection-translate-services-failed"),
      servicesEmpty: getString("selection-translate-services-empty"),
    },
  });
  let readingSelectionObserver: string | undefined;
  readingSelections.set(session, {
    popup: readingSelection,
    dispose: () => {
      try {
        if (readingSelectionObserver !== undefined)
          Zotero.Notifier.unregisterObserver(readingSelectionObserver);
      } finally {
        readingSelection.dispose();
      }
    },
  });
  if (session.surface === "tab") {
    readingSelectionObserver = Zotero.Notifier.registerObserver(
      {
        notify: (event, type) => {
          if (event === "select" && type === "tab" && !session.isActive())
            readingSelection.hide();
        },
      },
      ["tab"],
      "sketch-reading-selection",
    );
  }
  session.modal = createMarkdownModalController(
    win.document,
    {
      onRename: (filename) => renameSessionAttachment(session, filename),
      onReveal: () => revealSessionFolder(session),
      onSettings: (settings) =>
        saveMarkdownSettings(settings, session.win.navigator.platform),
      onClose: () => {
        if (toolbar?.hasAttribute("hidden"))
          root
            .querySelector<HTMLButtonElement>('[data-action="show-toolbar"]')!
            .focus();
      },
    },
    { mount: root, about: markdownSettingsAbout() },
  );
  // A tag opens the library note search for that tag.
  const searchTag = (target: Element | null) => {
    const tag = target
      ?.closest?.("[data-zmd-tag]")
      ?.getAttribute("data-zmd-tag");
    if (!tag) return false;
    void showNoteSearch(session.win, item, `#${tag}`).catch((error) =>
      session.win.alert(String(error)),
    );
    return true;
  };
  const handlePreviewClick = (host: HTMLElement, event: Event) => {
    const target = event.target as Element | null;
    if (searchTag(target)) {
      event.preventDefault();
      return;
    }
    const anchor = target?.closest?.("a");
    const wiki = target?.closest?.("[data-zmd-wikilink]");
    const href =
      anchor?.getAttribute("href") ||
      (wiki?.getAttribute("data-zmd-wikilink")
        ? `[[${wiki.getAttribute("data-zmd-wikilink") || ""}]]`
        : null);
    if (!href) return;
    event.preventDefault();
    if (!scrollPreviewToFragment(host, href)) navigateLink(href);
  };
  previewClicks.set(session, handlePreviewClick);
  view.previewEl.addEventListener("click", (event) =>
    handlePreviewClick(view.previewEl, event),
  );
  view.previewEl.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    const target = event.target as Element | null;
    if ((key === "Enter" || key === " ") && searchTag(target)) {
      event.preventDefault();
      return;
    }
    if (key !== "Enter") return;
    const wiki = target?.closest?.("[data-zmd-wikilink]");
    const name = wiki?.getAttribute("data-zmd-wikilink");
    if (!name) return;
    event.preventDefault();
    navigateLink(`[[${name}]]`);
  });
  const readOnly = !item.isEditable();
  if (readOnly) readOnlySessions.add(session);
  bindTablePicker(session);
  mountMoreMenu(session);
  modeMenus.set(
    session,
    mountModeMenu({
      root,
      button: root.querySelector<HTMLButtonElement>(
        ".zotero-markdown-mode-toggle",
      )!,
      mode: session.mode,
      labels: {
        live: modeLabel("live"),
        source: modeLabel("source"),
        preview: modeLabel("preview"),
      },
      menuLabel: getString("more-mode"),
      onSelect: (mode) => setMode(session, mode),
      isComposing: () => !!session.editor?.isComposing(),
      closeOtherMenus: () => {
        closeToolbarMoreMenu(session);
        session.closeTablePicker?.();
        responsiveToolbars.get(session)?.close();
      },
    }),
  );
  responsiveToolbars.set(
    session,
    mountResponsiveToolbar({
      root,
      workspace: view.workspaceEl,
      onTopInsetChange: (top) => session.editor?.setTopInset(top),
      labels: {
        heading: getString("tab-toolbar-heading"),
        format: getString("tab-toolbar-format"),
        insert: getString("tab-toolbar-insert"),
      },
      isComposing: () => !!session.editor?.isComposing(),
      onCommand: (command, anchor) =>
        executeToolbarCommand(session, command, anchor),
      closeOtherMenus: () => {
        closeToolbarMoreMenu(session);
        session.closeTablePicker?.();
        modeMenus.get(session)?.close();
      },
    }),
  );

  applyModeVisibility(session, "live");

  session.editor = createMarkdownEditor(view.editorHost, {
    libraryID: item.libraryID,
    doc: content ?? "",
    topInset:
      Number.parseFloat(
        view.workspaceEl.style.getPropertyValue("--zmd-toolbar-inset"),
      ) || 0,
    viewState: documentWorkspace(session.itemID)?.view,
    onViewState: (view) => rememberDocument(session.itemID, { view }),
    readOnly,
    win,
    channel: `${session.tabID}:${session.itemID}`,
    onOutline: (items, activeID) => {
      session.outlineItems = [...items];
      session.outlineActiveID = activeID;
      session.outlineSidebar?.update(items, activeID);
    },
    onOutlineActive: (activeID) => {
      session.outlineActiveID = activeID;
      session.outlineSidebar?.setActive(activeID);
    },
    onAgentInputProtection: (active) => session.agentDraft?.selection(active),
    onCompositionChange: (active) => {
      if (active) {
        session.agentDraft?.contentChanged();
        pauseDocumentTimers(session);
        cancelMetaUpdate(session);
      } else if (!session.closing) {
        session.agentDraft?.refreshProtection();
        scheduleMetaUpdate(session);
        if (session.titleSyncPending) scheduleTitleSync(session);
        if (session.save.dirty) scheduleAutosave(session);
      }
    },
    onSuggestionAction: review.suggestionAction,
    onDocumentReplace: (value) => {
      session.agentDraft?.contentChanged(false);
      review.replaced(value);
      splitPreviews.get(session)?.schedule();
    },
    onChange: (value, deletedImages, changes, reserved) => {
      session.agentDraft?.contentChanged(!reserved);
      review.edited(value, changes);
      linkPreview.hide();
      splitPreviews.get(session)?.schedule();
      if (deletedImages?.length) session.deletedImages?.record(deletedImages);
      const appliedTitleSync = !!session.applyingTitleSync;
      session.applyingTitleSync = false;
      session.save.markChanged();
      if (session.documentSyncSourceID) {
        documentSyncRegistry.markEdited(session.documentSyncSourceID);
      }
      setStatus(session, "dirty", getString("status-unsaved"));
      scheduleMetaUpdate(session);
      scheduleImageAssetRefresh(session);
      if (appliedTitleSync) {
        const force = !!session.pendingExplicitSave;
        session.pendingExplicitSave = false;
        const saveAlreadyRequested = titleSaveOwners.delete(session);
        if (!session.closing && !saveAlreadyRequested)
          void requestSave(session, { force });
      } else {
        scheduleTitleSync(session);
        scheduleAutosave(session);
      }
      if (session.pendingImageSave) {
        session.pendingImageSave = false;
        void requestSave(session);
      }
    },
    onSave: () => {
      if (!session.editor?.isComposing() && session.titleSyncPending) {
        session.pendingExplicitSave = true;
        flushTitleSync(session);
      } else {
        void requestSave(session, { force: true });
      }
    },
    onPalette: (kind) => openSessionPalette(session, kind),
    onInsertAnnotations: () => openSessionAnnotationInsert(session),
    onInsertTable: () => executeToolbarCommand(session, "table"),
    onPasteImage: ({ bytes, mimeType }) =>
      insertImageBytes(session, new Uint8Array(bytes), mimeType),
    onResolveAsset: (reference) => {
      const item = Zotero.Items.get(session.itemID);
      if (!item)
        return Promise.resolve({ error: getString("error-attachment-gone") });
      const markdown = session.editor?.getValue() ?? content;
      return resolveImageAssetEntry(item, reference, {
        markdown,
        shouldProceed: () => canAutomaticallyRepairImages(session, markdown),
      });
    },
    onLinkSearch: (query, filter) =>
      searchDocumentLinks(item, query, false, {
        filter,
        win,
        currentContent: session.editor?.getValue() ?? content,
      }),
    onOpenLink: navigateLink,
    onLinkHover: (target) => linkPreview.show(target),
    onPaperCitations: review.setPaperCitations,
    onTextSelection: (selection) => {
      session.textSelection = selection;
      readingSelection.showEditorSelection(selection);
    },
  });
  ztoolkit.log("[Bamboo][EditorDebug] tab-editor-created", {
    tabID: session.tabID,
  });
  // Default iframe mode is live (init.mode)
  session.editor.setMode("live");
  session.agentDraft = mountMarkdownAgentDraft(
    session.itemID,
    session.editor,
    view.previewEl,
    view.saveStatusEl,
    {
      before: root.querySelector<HTMLElement>(".zotero-markdown-body")!,
      isDirty: () => session.save.dirty,
      openQuestion: review.openAgentQuestion,
    },
  );
  void session.editor.ready.then(review.refresh);
  toolbarVisibilities.set(
    session,
    mountToolbarVisibility({
      root,
      workspace: view.workspaceEl,
      toolbar: root.querySelector<HTMLElement>(".zotero-markdown-toolbar")!,
      iframe: view.editorHost.querySelector<HTMLIFrameElement>("iframe")!,
    }),
  );
  applyToolbarPreference(session);
  bindSessionDocumentSync(session);
  void refreshImageAssets(session);

  bindSessionTheme(win, session);
  updateMeta(session);
  updateSaveStatus(session);

  const measure = () => {
    session.editor?.view.requestMeasure();
    if (session.mode === "live" || session.mode === "source") {
      session.editor?.focus();
    }
  };
  win.requestAnimationFrame(measure);
  win.setTimeout(measure, 50);
  win.setTimeout(measure, 200);
}

function applyToolbarPreference(session: OpenSession) {
  const root = session.view?.root;
  if (!root) return;
  const toolbar = root.querySelector<HTMLElement>(".zotero-markdown-toolbar")!;
  const bindings = {
    ...readMarkdownInsertShortcuts(),
    ...readMarkdownCommandShortcuts(session.win.navigator.platform),
  };
  for (const command of [
    ...MARKDOWN_INSERT_COMMANDS,
    ...MARKDOWN_COMMAND_ACTIONS,
  ]) {
    const button = toolbar.querySelector<HTMLButtonElement>(
      `[data-action="${command}"]`,
    );
    if (!button) continue;
    const shortcut = markdownShortcutLabel(
      bindings[command],
      session.win.navigator.platform,
    );
    const label = button.getAttribute("aria-label")!;
    button.dataset.shortcut = shortcut;
    button.title = shortcut
      ? getString("markdown-insert-shortcut-title", {
          args: { action: label, shortcut },
        })
      : label;
  }
  responsiveToolbars.get(session)?.close();
  const restore = root.querySelector<HTMLButtonElement>(
    '[data-action="show-toolbar"]',
  )!;
  const mode = resolveMarkdownToolbarMode(
    getPref("markdownToolbarMode"),
    getPref("markdownToolbarVisible"),
  );
  if (mode === "hidden") {
    closeToolbarMoreMenu(session);
    session.closeTablePicker?.();
    modeMenus.get(session)?.close();
    responsiveToolbars.get(session)?.close();
  }
  const active = root.ownerDocument.activeElement;
  toolbar.hidden = mode === "hidden";
  toolbarVisibilities.get(session)?.setMode(mode);
  responsiveToolbars.get(session)?.refresh();
  restore.hidden = mode === "always";
  restore.textContent = getString(
    mode === "auto" ? "markdown-toolbar-reveal" : "markdown-toolbar-show",
  );
  if (mode === "hidden" && active && toolbar.contains(active)) restore.focus();
  else if (mode === "always" && active === restore)
    root.querySelector<HTMLButtonElement>('[data-action="more"]')!.focus();
  session.editor?.view.requestMeasure();
}

/** Tab and standalone-window toolbars share the same local preference. */
export function applyMarkdownToolbarPreferences() {
  for (const session of sessionRegistry.all()) applyToolbarPreference(session);
}

function setOutlineExpanded(session: OpenSession, expanded: boolean) {
  session.outlineExpanded = expanded;
  session.outlineSidebar?.setExpanded(expanded);
  session.win.requestAnimationFrame(() => {
    session.editor?.view.requestMeasure();
  });
}

function navigateToOutlineItem(session: OpenSession, item: EditorOutlineItem) {
  session.outlineActiveID = item.id;
  session.outlineSidebar?.setActive(item.id);
  if (session.mode === "preview" && session.view?.previewEl) {
    scrollPreviewToOutline(session.view.previewEl, item.id);
    return;
  }
  session.editor?.revealPosition(item.from);
}

/** Reveal a link destination in the visible surface, including preview tabs. */
export function revealMarkdownSessionPosition(
  session: OpenSession,
  position: number,
): void {
  const heading = session.outlineItems?.find(
    (entry) => entry.from === position,
  );
  if (session.mode === "preview" && heading)
    navigateToOutlineItem(session, heading);
  else {
    if (session.mode === "preview") setMode(session, "live");
    session.editor?.revealPosition(position);
  }
}

function applyModeVisibility(
  session: OpenSession,
  mode: "live" | "source" | "preview",
) {
  linkPreviews.get(session)?.hide();
  readingSelections.get(session)?.popup.hide();
  if (mode !== "preview") {
    session.unbindPreviewOutline?.();
    session.unbindPreviewOutline = undefined;
    if (session.view?.previewEl) disposePreviewMermaid(session.view.previewEl);
  }
  const root = session.view?.root;
  const editorHost = session.view?.editorHost;
  const previewEl = session.view?.previewEl;

  const readOnly = readOnlySessions.has(session);
  responsiveToolbars
    .get(session)
    ?.updateMode(mode === "preview" || readOnly, !readOnly);
  if (root) {
    for (const entry of root.querySelectorAll<HTMLButtonElement>(
      '[data-menu-action="redo"], [data-menu-action="save"], [data-menu-action="insert-citation"]',
    ))
      entry.disabled =
        readOnly || (mode === "preview" && entry.dataset.menuAction !== "save");
    root.classList.toggle("mode-live", mode === "live");
    root.classList.toggle("mode-source", mode === "source");
    root.classList.toggle("mode-preview", mode === "preview");
    root.classList.toggle("mode-edit", mode === "live" || mode === "source");
  }

  if (editorHost) {
    editorHost.style.display =
      mode === "live" || mode === "source" ? "flex" : "none";
  }
  if (previewEl) {
    previewEl.style.display = mode === "preview" ? "block" : "none";
  }
}

function bindPreviewOutlineTracking(session: OpenSession): void {
  session.unbindPreviewOutline?.();
  const host = session.view?.previewEl;
  if (!host) return;
  let frame: number | null = null;
  let viewSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let previewScroll = host.scrollTop;

  const publish = () => {
    frame = null;
    if (session.closing || session.mode !== "preview" || !host.isConnected) {
      return;
    }
    const headings = Array.from(
      host.querySelectorAll<HTMLElement>("[data-zmd-outline-id]"),
    ).flatMap((heading) => {
      const id = heading.dataset.zmdOutlineId;
      return id ? [{ id, top: heading.getBoundingClientRect().top }] : [];
    });
    previewScroll = host.scrollTop;
    clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(
      () => rememberDocument(session.itemID, { previewScroll }),
      200,
    );
    const rect = host.getBoundingClientRect();
    const atBottom =
      host.scrollTop + host.clientHeight >= host.scrollHeight - 2;
    const activeID = atBottom
      ? (headings.at(-1)?.id ?? null)
      : activePreviewOutlineID(headings, rect.top + rect.height * 0.5);
    if (activeID === session.outlineActiveID) return;
    session.outlineActiveID = activeID;
    session.outlineSidebar?.setActive(activeID);
  };
  const schedule = () => {
    if (frame != null) return;
    frame = session.win.requestAnimationFrame(publish);
  };
  host.addEventListener("scroll", schedule, { passive: true });
  session.unbindPreviewOutline = () => {
    host.removeEventListener("scroll", schedule);
    if (viewSaveTimer !== undefined) {
      clearTimeout(viewSaveTimer);
      rememberDocument(session.itemID, { previewScroll });
    }
    if (frame != null) session.win.cancelAnimationFrame(frame);
    frame = null;
  };
  schedule();
}

function isToolbarCommand(action: string | null): action is ToolbarCommand {
  return [
    "save",
    "undo",
    "redo",
    "bold",
    "italic",
    "h1",
    "h2",
    "h3",
    "list",
    "task",
    "code",
    "link",
    "table",
    "image",
    "annotation",
  ].includes(action || "");
}

function executeToolbarCommand(
  session: OpenSession,
  action: ToolbarCommand,
  anchor?: HTMLElement,
) {
  if (action !== "save" && session.editor?.isComposing()) return;
  if (
    readOnlySessions.has(session) ||
    (session.mode === "preview" && action !== "save")
  )
    return;
  if (action === "save") void requestSave(session, { force: true });
  else if (action === "undo" || action === "redo")
    session.editor?.command(action);
  else if (action === "bold") session.editor?.wrapSelection("**");
  else if (action === "italic") session.editor?.wrapSelection("*");
  else if (action === "h1") session.editor?.prefixLine("# ");
  else if (action === "h2") session.editor?.prefixLine("## ");
  else if (action === "h3") session.editor?.prefixLine("### ");
  else if (action === "list") session.editor?.prefixLine("- ");
  else if (action === "task") session.editor?.prefixLine("- [ ] ");
  else if (action === "code") session.editor?.wrapSelection("`");
  else if (action === "link") session.editor?.wrapSelection("[", "](url)");
  else if (action === "table") toggleTablePicker(session, anchor);
  else if (action === "image") void chooseAndInsertImage(session);
  else if (action === "annotation") openSessionAnnotationInsert(session);
}

function openSessionAnnotationInsert(session: OpenSession): void {
  void insertSessionAnnotations(
    session,
    () => !readOnlySessions.has(session) && session.mode !== "preview",
  ).catch(reportAnnotationInsertError);
}

function closeToolbarMoreMenu(session: OpenSession) {
  const root = session.view?.root;
  const menu = root?.querySelector<HTMLElement>(".zotero-markdown-more-menu");
  if (menu) menu.hidden = true;
  root
    ?.querySelector('[data-action="more"]')
    ?.setAttribute("aria-expanded", "false");
  for (const panel of root?.querySelectorAll<HTMLElement>(
    ".zotero-markdown-export-submenu",
  ) || [])
    panel.hidden = true;
  for (const trigger of menu?.querySelectorAll('[aria-haspopup="menu"]') || [])
    trigger.setAttribute("aria-expanded", "false");
}

export function mountMoreMenu(session: OpenSession) {
  const root = session.view?.root;
  if (!root) return;
  const menu = root.querySelector(".zotero-markdown-more-menu") as HTMLElement;
  if (!menu) return;

  session.closeMoreMenu?.();
  menu.replaceChildren();
  menu.setAttribute("role", "menu");
  for (const action of ["save", "redo"] as const) {
    const button = menu.ownerDocument.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.setAttribute("role", "menuitem");
    button.className =
      "zotero-markdown-more-menu-item zotero-markdown-compact-action";
    button.dataset.menuAction = action;
    button.textContent = getString(action === "save" ? "tab-save" : "tab-redo");
    menu.append(button);
  }
  const compactSeparator = menu.ownerDocument.createElement("div");
  compactSeparator.className =
    "zotero-markdown-more-menu-separator zotero-markdown-compact-action";
  menu.append(compactSeparator);
  MORE_MENU_SECTIONS.forEach((section, index) => {
    if (index > 0) {
      const separator = menu.ownerDocument.createElement("div");
      separator.className = "zotero-markdown-more-menu-separator";
      menu.appendChild(separator);
    }
    for (const item of section) {
      const button = menu.ownerDocument.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.setAttribute("role", "menuitem");
      button.className = "zotero-markdown-more-menu-item";
      button.dataset.menuAction = item.action;
      if (item.action === "insert-citation")
        button.disabled =
          readOnlySessions.has(session) || session.mode === "preview";
      // A deck is created in the note's library, so it needs write access.
      if (item.action === "create-slides")
        button.disabled = readOnlySessions.has(session);
      button.append(
        item.action === "open-window" && session.surface === "window"
          ? getString("more-open-tab")
          : moreMenuLabel(item.action),
      );
      const configuredShortcut =
        item.action === "find"
          ? markdownShortcutLabel(
              readMarkdownCommandShortcuts(session.win.navigator.platform).find,
              session.win.navigator.platform,
            )
          : item.shortcut;
      if (configuredShortcut) {
        const shortcut = menu.ownerDocument.createElement("span");
        shortcut.className = "zotero-markdown-more-menu-shortcut";
        shortcut.textContent = configuredShortcut;
        button.appendChild(shortcut);
      }
      if (item.submenu) {
        const chevron = menu.ownerDocument.createElement("span");
        chevron.className = "zotero-markdown-more-menu-chevron";
        chevron.textContent = "›";
        button.appendChild(chevron);
      }
      if (item.submenu) {
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-haspopup", "menu");
      }
      menu.appendChild(button);
      if (item.action === "export") {
        const panel = menu.ownerDocument.createElement("div");
        panel.className = "zotero-markdown-export-submenu";
        panel.hidden = true;
        panel.setAttribute("role", "menu");
        for (const option of EXPORT_OPTIONS) {
          const entry = menu.ownerDocument.createElement("button");
          entry.type = "button";
          entry.tabIndex = -1;
          entry.className = "zotero-markdown-more-menu-item";
          entry.dataset.menuAction = option.action;
          entry.textContent =
            option.action === "export-docx"
              ? moreMenuLabel(option.action)
              : option.label;
          entry.setAttribute("role", "menuitem");
          panel.append(entry);
        }
        menu.append(panel);
      }
    }
  });

  const exportMenu = menu.querySelector<HTMLElement>(
    ".zotero-markdown-export-submenu",
  );
  const exportButton = menu.querySelector<HTMLElement>(
    '[data-menu-action="export"]',
  );
  const collapseExportMenu = () => {
    if (exportMenu) exportMenu.hidden = true;
    exportButton?.setAttribute("aria-expanded", "false");
  };
  const openSubmenu = () => {
    const panel = exportMenu;
    const trigger = exportButton;
    if (!panel || !trigger) return;
    const opening = panel.hidden;
    collapseExportMenu();
    if (!opening) {
      focusMenuEntry(menu, trigger as HTMLButtonElement);
      return;
    }
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const bounds = root.getBoundingClientRect();
    panel.style.maxHeight = `${Math.max(32, bounds.height - 8)}px`;
    panel.style.maxWidth = `${Math.max(32, bounds.width - 8)}px`;
    const rect = panel.getBoundingClientRect();
    const position = submenuPosition(
      menu.getBoundingClientRect(),
      rect.width,
      rect.height,
      bounds,
    );
    position.top = submenuPosition(
      trigger.getBoundingClientRect(),
      rect.width,
      rect.height,
      bounds,
    ).top;
    panel.style.left = `${position.left}px`;
    panel.style.top = `${position.top}px`;
    for (const button of menuButtons(menu)) button.tabIndex = -1;
    focusMenuEntry(panel);
  };
  const close = () => {
    menu.hidden = true;
    root
      .querySelector('[data-action="more"]')
      ?.setAttribute("aria-expanded", "false");
    collapseExportMenu();
  };
  const onMenuClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const action = target
      ?.closest?.("[data-menu-action]")
      ?.getAttribute("data-menu-action") as MoreMenuAction | null;
    if (action) runMenuAction(action);
  };
  // The command palette runs the same entries; a disabled entry stays
  // unavailable there too.
  moreMenuRunners.set(session, {
    enabled: (action) =>
      !menu.querySelector<HTMLButtonElement>(`[data-menu-action="${action}"]`)
        ?.disabled,
    run: (action) => runMenuAction(action),
  });
  const runMenuAction = (action: MoreMenuAction) => {
    if (action === "save" || action === "redo") {
      executeToolbarCommand(session, action);
      close();
      return;
    }
    if (action === "open-window") {
      close();
      void switchMarkdownSurface(session).catch((error) => {
        ztoolkit.log("Failed to switch Markdown window", error);
        new ztoolkit.ProgressWindow(addon.data.config.addonName)
          .createLine({ text: getString("error-open-window"), type: "fail" })
          .show();
      });
      return;
    }
    if (action === "export") {
      openSubmenu();
      return;
    }
    if (action === "find") {
      session.editor?.command("find");
      close();
      return;
    }
    if (action === "properties") {
      close();
      const editor = session.editor;
      const item = Zotero.Items.get(session.itemID);
      if (editor && item)
        void import("./properties-panel").then(({ showPropertiesPanel }) =>
          showPropertiesPanel(session.win, {
            getValue: editor.getValue,
            applyIfUnchanged: editor.applyIfUnchanged,
            readOnly: !item.isEditable(),
          }),
        );
      return;
    }
    if (action === "tags") {
      close();
      const item = Zotero.Items.get(session.itemID);
      if (item)
        void import("./properties-panel")
          .then(({ showTagPane }) =>
            showTagPane(session.win, item, (query) => {
              void showNoteSearch(session.win, item, query).catch((error) =>
                session.win.alert(String(error)),
              );
            }),
          )
          .catch((error) => session.win.alert(String(error)));
      return;
    }
    if (action === "split-preview") {
      close();
      if (splitPreviews.has(session)) {
        closeSplitPreview(session);
        return;
      }
      const host = session.view?.editorHost;
      const editor = session.editor;
      if (!host || !editor) return;
      if (session.mode === "preview") setMode(session, "live");
      void import("./split-preview").then(({ createSplitPreview }) => {
        if (
          splitPreviews.has(session) ||
          session.closing ||
          sessionRegistry.get(session.tabID) !== session ||
          session.editor !== editor
        )
          return;
        const split = createSplitPreview(host, {
          label: getString("split-preview-label"),
          read: () => editor.getValue(),
          click: (pane, event) => previewClicks.get(session)?.(pane, event),
          render: (source) => renderMarkdownAsync({ source }),
          showError: (pane, error) => {
            disposePreviewMermaid(pane);
            pane.textContent = previewRenderErrorMessage(error);
          },
          mount: (pane, rendered, source) => {
            mountPreviewHtml(pane, rendered, []);
            const page = pane.firstElementChild;
            applyPreviewStyle(
              pane,
              currentMarkdownStyle(),
              resolveEditorTheme(session.win),
            );
            const item = Zotero.Items.get(session.itemID);
            if (item)
              void resolveImageAssets(item, source, () => false)
                .then((assets) => {
                  if (pane.isConnected && pane.firstElementChild === page)
                    hydratePreviewImages(pane, assets);
                })
                .catch((error) =>
                  ztoolkit.log("Side preview images failed", error),
                );
          },
        });
        splitPreviews.set(session, split);
        void split.refresh();
      });
      return;
    }
    if (action === "insert-template") {
      close();
      const editor = session.editor;
      const item = Zotero.Items.get(session.itemID);
      if (editor && item && item.isEditable())
        void import("./template-actions")
          .then(({ showTemplatePicker }) =>
            showTemplatePicker(session.win, item.libraryID, {
              editor,
              title: item.getDisplayTitle(),
            }),
          )
          .catch((error) => session.win.alert(String(error)));
      return;
    }
    if (action === "graph") {
      close();
      const item = Zotero.Items.get(session.itemID);
      if (item)
        void Promise.all([
          import("./graph-view"),
          import("./note-library"),
          import("./note-links"),
          import("./document-links"),
        ])
          .then(
            ([
              { showNoteGraph },
              { readLibraryNotes },
              { formatNoteLink },
              { openDocumentLink },
            ]) =>
              showNoteGraph(session.win, item, {
                notes: () => readLibraryNotes(item.libraryID),
                open: async (note) =>
                  (
                    await openDocumentLink(formatNoteLink(note), {
                      currentItem: item,
                      win: session.win,
                    })
                  ).status === "opened",
              }),
          )
          .catch((error) => session.win.alert(String(error)));
      return;
    }
    if (action === "search-library") {
      close();
      const item = Zotero.Items.get(session.itemID);
      if (item)
        void showNoteSearch(session.win, item).catch((error) =>
          session.win.alert(String(error)),
        );
      return;
    }
    if (action === "history") {
      close();
      const item = Zotero.Items.get(session.itemID);
      if (item)
        void showFileHistory(session.win, item).catch((error) => {
          ztoolkit.log("Failed to open history", error);
          session.win.alert(String(error));
        });
      return;
    }
    if (action === "document-info") {
      void openDocumentInfoModal(session);
      close();
      return;
    }
    if (action === "rename") {
      void openRenameModal(session);
      close();
      return;
    }
    if (action === "show-in-folder") {
      void revealSessionFolder(session);
      close();
      return;
    }
    if (action === "import-external-images") {
      void importExternalImagesInSession(session);
      close();
      return;
    }
    if (action === "cleanup-images") {
      void cleanupImagesInSession(session);
      close();
      return;
    }
    if (action === "repair-images") {
      close();
      openSessionImageRepair(session);
      return;
    }
    if (action === "insert-citation") {
      close();
      void insertPaperCitation(
        session,
        () => !readOnlySessions.has(session) && session.mode !== "preview",
      ).catch(reportPaperError);
      return;
    }
    if (action === "export-docx") {
      close();
      void exportSessionPaper(session)
        .then((path) => {
          if (path && !session.closing)
            setStatus(session, "info", getString("paper-export-complete"));
        })
        .catch(reportPaperError);
      return;
    }
    if (action === "agent-task") {
      close();
      const item = Zotero.Items.get(session.itemID);
      if (item)
        void import("../agent-runner/host").then(({ openAgentTask }) => {
          if (!session.closing) openAgentTask(session.win, item);
        });
      return;
    }
    if (action === "create-slides") {
      close();
      void createSessionSlides(session);
      return;
    }
    if (action === "export-html") {
      void exportSessionHtml(session);
      close();
      return;
    }
    if (action === "export-pdf") {
      void exportSessionPdf(session);
      close();
      return;
    }
    if (action === "export-obsidian" || action === "export-markdown") {
      void exportSessionNotes(
        session,
        action === "export-obsidian" ? "wiki" : "markdown",
      );
      close();
      return;
    }
    if (action === "settings" || action === "shortcuts") {
      close();
      root.querySelector<HTMLButtonElement>('[data-action="more"]')?.focus();
      session.modal?.open(
        "settings",
        undefined,
        action === "shortcuts" ? "shortcuts" : undefined,
      );
      return;
    }
    showUnavailableAction(action);
    close();
  };
  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (
      !menu.hidden &&
      target &&
      !menu.contains(target) &&
      !(target as Element).closest?.('[data-action="more"]')
    ) {
      close();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (menu.hidden || event.isComposing || event.keyCode === 229) return;
    const active = menu.ownerDocument.activeElement as HTMLElement | null;
    const panel = exportMenu && !exportMenu.hidden ? exportMenu : null;
    if (!active || !menu.contains(active)) return;
    if ((event.key === "Escape" || event.key === "ArrowLeft") && panel) {
      event.preventDefault();
      event.stopPropagation();
      collapseExportMenu();
      focusMenuEntry(menu, exportButton as HTMLButtonElement);
    } else if (event.key === "ArrowRight" && active === exportButton) {
      event.preventDefault();
      if (panel) focusMenuEntry(panel);
      else openSubmenu();
    } else if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
      root.querySelector<HTMLElement>('[data-action="more"]')?.focus();
    } else {
      moveMenuFocus(
        event,
        menuButtons(panel && panel.contains(active) ? panel : menu),
      );
    }
  };
  const onResize = () => {
    const focused =
      !menu.hidden && menu.contains(menu.ownerDocument.activeElement);
    close();
    if (focused)
      root.querySelector<HTMLElement>('[data-action="more"]')?.focus();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (
      event.relatedTarget !== root.querySelector('[data-action="more"]') &&
      !menu.contains(event.relatedTarget as Node | null)
    )
      close();
  };
  root.ownerDocument.defaultView?.addEventListener("resize", onResize);
  root.ownerDocument.defaultView?.addEventListener("blur", close);
  menu.addEventListener("click", onMenuClick);
  menu.addEventListener("focusout", onFocusOut);
  root.ownerDocument.addEventListener("pointerdown", onPointerDown);
  root.ownerDocument.addEventListener("keydown", onKeyDown);
  session.closeMoreMenu = () => {
    close();
    root.ownerDocument.defaultView?.removeEventListener("resize", onResize);
    menu.removeEventListener("click", onMenuClick);
    menu.removeEventListener("focusout", onFocusOut);
    root.ownerDocument.defaultView?.removeEventListener("blur", close);
    root.ownerDocument.removeEventListener("pointerdown", onPointerDown);
    root.ownerDocument.removeEventListener("keydown", onKeyDown);
  };
}

export function toggleMoreMenu(session: OpenSession) {
  const menu = session.view?.root?.querySelector(
    ".zotero-markdown-more-menu",
  ) as HTMLElement | undefined;
  if (!menu) return;
  session.closeTablePicker?.();
  responsiveToolbars.get(session)?.close();
  modeMenus.get(session)?.close();
  const opening = menu.hidden;
  menu.hidden = !opening;
  session.view?.root
    .querySelector('[data-action="more"]')
    ?.setAttribute("aria-expanded", String(opening));
  for (const panel of menu.querySelectorAll<HTMLElement>(
    ".zotero-markdown-export-submenu",
  ))
    panel.hidden = true;
  for (const trigger of menu.querySelectorAll<HTMLElement>(
    '[aria-haspopup="menu"]',
  ))
    trigger.setAttribute("aria-expanded", "false");
  if (opening) focusMenuEntry(menu);
}

function updateTablePickerSelection(
  picker: HTMLElement,
  rows: number,
  columns: number,
) {
  for (const cell of picker.querySelectorAll<HTMLElement>(
    ".zotero-markdown-table-cell",
  )) {
    cell.classList.toggle(
      "is-selected",
      Number(cell.dataset.tableRows) <= rows &&
        Number(cell.dataset.tableColumns) <= columns,
    );
    cell.tabIndex =
      Number(cell.dataset.tableRows) === rows &&
      Number(cell.dataset.tableColumns) === columns
        ? 0
        : -1;
  }
  const label = picker.querySelector<HTMLElement>(
    ".zotero-markdown-table-size",
  );
  if (label) label.textContent = `${columns} × ${rows}`;
}

export function bindTablePicker(session: OpenSession) {
  const root = session.view?.root;
  const picker = root?.querySelector<HTMLElement>(
    ".zotero-markdown-table-picker",
  );
  const trigger = root?.querySelector<HTMLElement>('[data-action="table"]');
  if (!root || !picker || !trigger) return;
  session.unbindTablePicker?.();
  // Keyboard insertion remains available when the toolbar is hidden.
  root.append(picker);
  updateTablePickerSelection(picker, 3, 3);

  const close = () => {
    picker.hidden = true;
    (tablePickerAnchors.get(session) || trigger).setAttribute(
      "aria-expanded",
      "false",
    );
    tablePickerAnchors.delete(session);
  };
  const onCellHighlight = (event: Event) => {
    const cell = (event.target as Element | null)?.closest?.(
      "[data-table-rows][data-table-columns]",
    ) as HTMLElement | null;
    if (!cell || !picker.contains(cell)) return;
    updateTablePickerSelection(
      picker,
      Number(cell.dataset.tableRows),
      Number(cell.dataset.tableColumns),
    );
  };
  const onPointerDown = (event: PointerEvent) => {
    if (
      !picker.hidden &&
      !picker.contains(event.target as Node) &&
      !(tablePickerAnchors.get(session) || trigger).contains(
        event.target as Node,
      )
    ) {
      close();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      picker.hidden ||
      event.isComposing ||
      event.keyCode === 229 ||
      session.editor?.isComposing()
    )
      return;
    const active = picker.ownerDocument.activeElement as HTMLElement | null;
    if (!active || !picker.contains(active)) return;
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      const anchor = tablePickerAnchors.get(session) || trigger;
      close();
      if (root.querySelector<HTMLElement>(".zotero-markdown-toolbar")?.hidden)
        session.editor?.focus();
      else anchor.focus();
      return;
    }
    let row = Number(active.dataset.tableRows);
    let column = Number(active.dataset.tableColumns);
    if (!row || !column) return;
    if (event.key === "ArrowUp") row = Math.max(1, row - 1);
    else if (event.key === "ArrowDown") row = Math.min(8, row + 1);
    else if (event.key === "ArrowLeft") column = Math.max(1, column - 1);
    else if (event.key === "ArrowRight") column = Math.min(8, column + 1);
    else if (event.key === "Home") {
      column = 1;
      if (event.ctrlKey || event.metaKey) row = 1;
    } else if (event.key === "End") {
      column = 8;
      if (event.ctrlKey || event.metaKey) row = 8;
    } else return;
    event.preventDefault();
    picker
      .querySelector<HTMLElement>(
        `[data-table-rows="${row}"][data-table-columns="${column}"]`,
      )
      ?.focus();
  };
  const onFocusOut = (event: FocusEvent) => {
    if (
      event.relatedTarget !== (tablePickerAnchors.get(session) || trigger) &&
      !picker.contains(event.relatedTarget as Node | null)
    )
      close();
  };
  picker.addEventListener("pointerover", onCellHighlight);
  picker.addEventListener("focusin", onCellHighlight);
  picker.addEventListener("focusout", onFocusOut);
  root.ownerDocument.defaultView?.addEventListener("blur", close);
  root.ownerDocument.addEventListener("pointerdown", onPointerDown);
  root.ownerDocument.addEventListener("keydown", onKeyDown);
  session.closeTablePicker = () => {
    close();
  };
  session.unbindTablePicker = () => {
    close();
    picker.removeEventListener("pointerover", onCellHighlight);
    picker.removeEventListener("focusin", onCellHighlight);
    picker.removeEventListener("focusout", onFocusOut);
    root.ownerDocument.defaultView?.removeEventListener("blur", close);
    root.ownerDocument.removeEventListener("pointerdown", onPointerDown);
    root.ownerDocument.removeEventListener("keydown", onKeyDown);
  };
}

export function toggleTablePicker(session: OpenSession, anchor?: HTMLElement) {
  const root = session.view?.root;
  const picker = root?.querySelector<HTMLElement>(
    ".zotero-markdown-table-picker",
  );
  const group = root?.querySelector<HTMLElement>(
    '[data-toolbar-group="insert"]',
  );
  const groupStyle = group ? session.win.getComputedStyle(group) : null;
  const trigger =
    anchor ||
    (groupStyle && groupStyle.display !== "none"
      ? group
      : root?.querySelector<HTMLElement>('[data-action="table"]'));
  if (!root || !picker || !trigger) return;
  const opening = picker.hidden;
  closeToolbarMoreMenu(session);
  responsiveToolbars.get(session)?.close();
  modeMenus.get(session)?.close();
  if (!opening) {
    session.closeTablePicker?.();
    return;
  }
  tablePickerAnchors.set(session, trigger);
  picker.hidden = false;
  const bounds = root.getBoundingClientRect();
  const hiddenToolbar = root.querySelector<HTMLElement>(
    ".zotero-markdown-toolbar",
  )?.hidden;
  const anchorRect = hiddenToolbar
    ? { left: bounds.left + 8, bottom: bounds.top + 8 }
    : trigger.getBoundingClientRect();
  picker.style.maxWidth = `${Math.max(32, bounds.width - 16)}px`;
  picker.style.maxHeight = `${Math.max(32, bounds.bottom - anchorRect.bottom - 16)}px`;
  const rect = picker.getBoundingClientRect();
  picker.style.left = `${Math.max(bounds.left + 8, Math.min(anchorRect.left, bounds.right - rect.width - 8))}px`;
  picker.style.top = `${anchorRect.bottom + 8}px`;
  trigger.setAttribute("aria-expanded", "true");
  picker.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
}

function showUnavailableAction(action: MoreMenuAction) {
  // Some menu actions are still planned; show a localized placeholder.
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({
      text: getString("more-unavailable", {
        args: { label: moreMenuLabel(action) },
      }),
      type: "default",
    })
    .show();
}

async function buildDocumentModalData(
  session: OpenSession,
): Promise<DocumentModalData> {
  const item = Zotero.Items.get(session.itemID);
  const source = session.editor?.getValue() || "";
  if (!item) throw new Error(getString("error-attachment-gone"));
  const size = await IOUtils.stat(session.path)
    .then((info) => info.size ?? null)
    .catch(() => null);
  return {
    title: String(
      item.attachmentFilename || item.getDisplayTitle() || "Note.md",
    ),
    path: session.path,
    size,
    imageCount: parseMarkdownImages(source).length,
    created: item.dateAdded || null,
    modified: item.dateModified || null,
    storageLabel: session.storageLabel,
  };
}

async function openDocumentInfoModal(session: OpenSession) {
  try {
    session.modal?.open("document-info", await buildDocumentModalData(session));
  } catch (error) {
    showModalError(error);
  }
}

async function openRenameModal(session: OpenSession) {
  try {
    session.modal?.open("rename", await buildDocumentModalData(session));
  } catch (error) {
    showModalError(error);
  }
}

async function renameSessionAttachment(session: OpenSession, filename: string) {
  const item = Zotero.Items.get(session.itemID);
  if (!item) throw new Error(getString("error-attachment-gone"));
  // Links are resolved against the library as it was before the rename.
  const { readLibraryNotes } = await import("./note-library");
  const notesBefore = await readLibraryNotes(item.libraryID).catch(
    (error: unknown) => {
      ztoolkit.log("Cannot index notes before rename", error);
      return null;
    },
  );
  const before = notesBefore?.find((note) => note.key === item.key);
  const result = await renameMarkdownAttachment(item, filename);
  if (result === false) throw new Error(getString("error-rename-missing"));
  if (result === -1) throw new Error(getString("error-rename-exists"));
  if (result === -2) throw new Error(getString("error-rename-failed"));
  invalidateNoteLibrary(item.libraryID);
  if (notesBefore && before)
    void updateLinksAfterRename(item, notesBefore, before).catch((error) =>
      ztoolkit.log("Updating links after rename failed", error),
    );
  const newPath = (await item.getFilePathAsync()) || session.path;
  for (const openSession of sessionRegistry.all()) {
    if (openSession.itemID === session.itemID) openSession.path = newPath;
  }
  for (const openSession of sessionRegistry.all()) {
    if (openSession.itemID === session.itemID) openSession.updateTitle();
  }
}

async function updateLinksAfterRename(
  item: Zotero.Item,
  notes: import("./note-links").NoteDocument[],
  before: import("./note-links").NoteDocument,
) {
  const [{ rewriteRenamedLinks }, { markdownApi }, { noteMetadata }] =
    await Promise.all([
      import("./link-rewrite"),
      import("./api"),
      import("./note-library"),
    ]);
  // Describe the renamed note exactly as the library index will, so the
  // new links resolve the same way (the title without its extension).
  const metadata = noteMetadata(item);
  if (!metadata) return;
  const after = { ...before, ...metadata };
  if (
    after.title.trim() === before.title.trim() &&
    after.filename === before.filename
  )
    return;
  const result = await rewriteRenamedLinks(notes, before, after, {
    itemID: (note) =>
      Zotero.Items.getIDFromLibraryAndKey(note.libraryID, note.key) ||
      undefined,
    read: async (itemID) => (await markdownApi.read(itemID)).content,
    write: async (itemID, content, expected) => {
      await markdownApi.update(itemID, {
        content,
        expectedRevision: expected,
        force: true,
      });
    },
  });
  invalidateNoteLibrary(item.libraryID);
  if (!result.notes && !result.failed && !result.skipped) return;
  const progress = new ztoolkit.ProgressWindow(addon.data.config.addonName);
  if (result.notes)
    progress.createLine({
      text: getString("rename-links-updated", {
        args: { links: result.links, notes: result.notes },
      }),
      type: "success",
    });
  if (result.failed)
    progress.createLine({
      text: getString("rename-links-failed", {
        args: { count: result.failed },
      }),
      type: "fail",
    });
  if (result.skipped)
    progress.createLine({
      text: getString("rename-links-kept", {
        args: { count: result.skipped },
      }),
      type: "fail",
    });
  progress.show();
}

async function revealSessionFolder(session: OpenSession) {
  if (typeof Zotero.File?.reveal === "function") {
    await Zotero.File.reveal(session.path);
    return;
  }
  const parent = PathUtils.parent(session.path);
  if (!parent) throw new Error(getString("error-attachment-directory"));
  Zotero.launchURL(`file://${encodeURI(parent)}`);
}

function showModalError(error: unknown) {
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({
      text: error instanceof Error ? error.message : String(error),
      type: "fail",
    })
    .show();
}

function beginSessionImageOperation(session: OpenSession, text: string) {
  if (session.closing) return;
  const previous = imageOperations.get(session.itemID);
  if (previous) {
    if (previous.session !== session) {
      const message = getString("status-image-operation-busy");
      session.statusFeedback?.begin(message).warn(message);
    }
    return;
  }
  if (session.editor?.isComposing()) {
    const message = getString("status-image-operation-composing");
    session.statusFeedback?.begin(message).warn(message);
    return;
  }
  const owner = { session };
  imageOperations.set(session.itemID, owner);
  return {
    feedback: session.statusFeedback?.begin(text),
    isCurrent: () =>
      !session.closing &&
      sessionRegistry.get(session.tabID) === session &&
      imageOperations.get(session.itemID) === owner,
    release: () => {
      if (imageOperations.get(session.itemID) === owner)
        imageOperations.delete(session.itemID);
    },
  };
}

async function importExternalImagesInSession(session: OpenSession) {
  const task = beginSessionImageOperation(
    session,
    getString("status-images-downloading"),
  );
  if (!task) return;
  try {
    const item = Zotero.Items.get(session.itemID);
    const editor = session.editor;
    if (!item || !editor) throw new Error(getString("error-attachment-gone"));
    if (!item.isEditable()) throw new Error(getString("error-read-only-image"));
    await flushMarkdownItems([session.itemID]);
    if (!task.isCurrent()) return;
    const source = await editor.requestSnapshot();
    const unchanged = () =>
      task.isCurrent() && !editor.isComposing() && editor.getValue() === source;
    const result = await importExternalImages(item, source, {
      createAbortController: () => new session.win.AbortController(),
      shouldContinue: unchanged,
      onProgress: ({ completed, total }) => {
        if (total)
          task.feedback?.update(
            getString("status-images-download-progress", {
              args: { completed, total },
            }),
          );
      },
    });
    if (!task.isCurrent()) return;
    if (result.cancelled || !unchanged()) {
      task.feedback?.warn(getString("status-images-document-changed"));
      return;
    }
    if (!result.total) {
      task.feedback?.succeed(getString("status-no-external-images"));
      return;
    }
    const incomplete = result.failed + result.skipped;
    if (!result.imported) {
      task.feedback?.fail(getString("status-images-download-failed"));
      return;
    }
    // The iframe checks again in the same transaction that replaces links,
    // so typing after the snapshot cannot be overwritten by an old download.
    if (!(await editor.applyIfUnchanged(source, result.markdown))) {
      task.feedback?.warn(getString("status-images-links-unconfirmed"));
      return;
    }
    session.pendingImageSave = false;
    // Do not use requestSave here: it catches write errors for toolbar saves.
    // A failed write must never become a successful download notification.
    await session.save.request();
    await refreshImageAssets(session);
    if (session.save.dirty) {
      task.feedback?.warn(getString("status-images-downloaded-unsaved"));
    } else if (incomplete) {
      task.feedback?.warn(
        getString("status-images-download-partial", {
          args: { count: result.imported, failed: incomplete },
        }),
      );
    } else {
      task.feedback?.succeed(
        getString("status-imported-images", {
          args: { count: result.imported },
        }),
      );
    }
  } catch (error) {
    ztoolkit.log("Markdown image download failed", error);
    task.feedback?.fail(getString("status-images-download-failed"));
  } finally {
    task.release();
  }
}

async function cleanupImagesInSession(session: OpenSession) {
  const task = beginSessionImageOperation(
    session,
    getString("status-images-cleaning"),
  );
  if (!task) return;
  try {
    // Flush all views before checking the on-disk revision and deleting files.
    // A different editor may still have a draft referencing one of the images.
    await flushMarkdownItems([session.itemID]);
    if (!task.isCurrent()) return;
    const item = Zotero.Items.get(session.itemID);
    if (!item || !item.isEditable())
      throw new Error(getString("error-read-only-image"));
    await session.save.request({ force: true, cleanupImages: true });
    task.feedback?.succeed(getString("status-image-cleanup-complete"));
  } catch (error) {
    ztoolkit.log("Markdown image cleanup failed", error);
    if ((error as { code?: string })?.code === "IMAGE_CLEANUP_STALE") {
      if (session.save.lastError === error) session.save.lastError = null;
      updateSaveStatus(session);
      task.feedback?.warn(getString("status-images-cleanup-changed"));
    } else {
      task.feedback?.fail(getString("status-images-cleanup-failed"));
    }
  } finally {
    task.release();
  }
}

function showImageRepairStatus(
  feedback: StatusTask | undefined,
  report: ImageAssetRepairReport,
) {
  const unresolved =
    report.missing + report.conflicts + report.failed + report.repairable;
  if (unresolved || report.retainedOriginals) {
    feedback?.warn(
      report.repaired
        ? getString("status-images-repair-incomplete", {
            args: { count: report.repaired },
          })
        : getString("status-images-need-attention"),
    );
  } else if (report.repaired) {
    feedback?.succeed(
      getString("status-images-repaired", { args: { count: report.repaired } }),
    );
  } else {
    feedback?.succeed(
      getString("status-images-checked", { args: { count: report.checked } }),
    );
  }
}

function openSessionImageRepair(session: OpenSession) {
  const root = session.view?.root;
  if (!root || session.closing) return;
  session.closeImageRepair?.();
  let active = true;
  let activeTask: ReturnType<typeof beginSessionImageOperation>;
  const assertOpen = () => {
    if (
      !active ||
      session.closing ||
      sessionRegistry.get(session.tabID) !== session
    )
      throw new Error(getString("image-repair-session-closed"));
  };
  const savedDocument = async () => {
    assertOpen();
    const item = Zotero.Items.get(session.itemID);
    if (!item) throw new Error(getString("error-attachment-gone"));
    const path = await item.getFilePathAsync();
    if (!path) throw new Error(getString("image-repair-file-missing"));
    const markdown = String(await Zotero.File.getContentsAsync(path));
    assertOpen();
    return { item, markdown };
  };
  const run = async (repair: boolean) => {
    assertOpen();
    const task = beginSessionImageOperation(
      session,
      getString(repair ? "status-images-repairing" : "status-images-checking"),
    );
    if (!task)
      throw new Error(
        getString(
          session.editor?.isComposing()
            ? "status-image-operation-composing"
            : "status-image-operation-busy",
        ),
      );
    activeTask = task;
    try {
      // Checking remains read-only. Repair first coordinates every open draft.
      if (repair) await flushMarkdownItems([session.itemID]);
      const { item, markdown } = await savedDocument();
      const report = repair
        ? await repairImageAssets(item, markdown)
        : await inspectImageAssets(item, markdown);
      if (repair) await refreshRepairedImageAssets(item);
      if (active) showImageRepairStatus(task.feedback, report);
      return report;
    } catch (error) {
      if (active)
        task.feedback?.fail(
          getString(
            repair
              ? "status-images-repair-failed"
              : "status-images-check-failed",
          ),
        );
      throw error;
    } finally {
      task.release();
      if (activeTask === task) activeTask = undefined;
    }
  };
  const dialog = openImageRepairDialog({
    document: root.ownerDocument,
    mount: root,
    labels: {
      title: getString("more-repair-images"),
      description: getString("image-repair-description"),
      inspecting: getString("image-repair-inspecting"),
      repairing: getString("image-repair-repairing"),
      inspect: getString("image-repair-inspect"),
      repair: getString("image-repair-repair"),
      close: getString("image-repair-close"),
      readOnly: getString("image-repair-read-only"),
      syncHint: getString("image-repair-sync-hint"),
      noImages: getString("image-repair-no-images"),
      candidates: getString("image-repair-candidates"),
      unresolved: getString("image-repair-unresolved"),
      source: getString("image-repair-source"),
      target: getString("image-repair-target"),
      statuses: {
        healthy: getString("image-repair-healthy"),
        repairable: getString("image-repair-repairable"),
        repaired: getString("image-repair-repaired"),
        missing: getString("image-repair-missing"),
        conflict: getString("image-repair-conflict"),
        failed: getString("image-repair-failed"),
      },
      summary: (report) =>
        getString("image-repair-summary", {
          args: {
            checked: report.checked,
            healthy: report.healthy,
            repairable: report.repairable,
            repaired: report.repaired,
            missing: report.missing,
            conflicts: report.conflicts,
            failed: report.failed,
          },
        }),
      retained: (count) =>
        getString("image-repair-retained", { args: { count } }),
      skipped: (count) =>
        getString("image-repair-skipped", { args: { count } }),
    },
    inspect: () => run(false),
    repair: () => run(true),
    onClose: () => {
      active = false;
      activeTask?.feedback?.cancel();
      if (session.closeImageRepair === dialog.destroy)
        session.closeImageRepair = undefined;
    },
  });
  session.closeImageRepair = dialog.destroy;
}

async function refreshRepairedImageAssets(item: Zotero.Item) {
  const { findSidebarSessions } = await import("./sidebar");
  await Promise.all([
    ...sessionRegistry
      .all()
      .filter((peer) => peer.itemID === item.id && !peer.closing)
      .map(refreshImageAssets),
    ...findSidebarSessions(item.id).map(async ({ editor }) => {
      if (!editor) return;
      try {
        const source = editor.getValue();
        const assets = await resolveImageAssets(item, source);
        if (
          findSidebarSessions(item.id).some((peer) => peer.editor === editor) &&
          editor.getValue() === source
        )
          editor.setImageAssets(assets);
      } catch (error) {
        ztoolkit.log("Failed to refresh repaired sidebar images", error);
      }
    }),
  ]);
}

function updateModeToggle(session: OpenSession) {
  modeMenus.get(session)?.sync(session.mode);
}

/** Quick switcher (Mod-O) and command palette (Mod-P) for a Markdown tab. */
function openSessionPalette(session: OpenSession, kind: EditorPaletteKind) {
  const item = Zotero.Items.get(session.itemID);
  if (!item || session.closing) return;
  const win = session.win;
  if (kind === "commands") {
    const runner = moreMenuRunners.get(session);
    const actions = [
      ...MORE_MENU_SECTIONS.flat().map((entry) => entry.action),
      ...EXPORT_OPTIONS.map((option) => option.action),
    ].filter(
      (action): action is MoreMenuAction =>
        action !== "export" && !!runner?.enabled(action as MoreMenuAction),
    );
    const commands = [
      ...EDITOR_MODE_OPTIONS.filter(({ mode }) => mode !== session.mode).map(
        ({ mode }) => ({
          id: `mode:${mode}`,
          label: modeLabel(mode),
          detail: getString("palette-mode"),
        }),
      ),
      {
        id: "switcher",
        label: getString("palette-switcher-title"),
        detail: isMacPlatform(win.navigator.platform) ? "⌘O" : "Ctrl+O",
      },
      ...actions.map((action) => {
        const option = EXPORT_OPTIONS.find((entry) => entry.action === action);
        return {
          id: `menu:${action}`,
          label: option
            ? `${getString("more-export")}: ${option.action === "export-docx" ? moreMenuLabel(option.action) : option.label}`
            : moreMenuLabel(action),
        };
      }),
    ];
    showPalette(win, {
      title: getString("palette-commands-title"),
      placeholder: getString("palette-commands-placeholder"),
      empty: getString("palette-empty"),
      items: (query) => filterPaletteItems(commands, query),
      choose: ({ id }) => {
        if (session.closing) return;
        if (id === "switcher") openSessionPalette(session, "switcher");
        else if (id.startsWith("mode:"))
          setMode(session, id.slice(5) as "live" | "source" | "preview");
        else runner?.run(id.slice(5) as MoreMenuAction);
      },
    });
    return;
  }
  const targets = new Map<string, () => void>();
  showPalette(win, {
    title: getString("palette-switcher-title"),
    placeholder: getString("palette-switcher-placeholder"),
    empty: getString("palette-empty"),
    items: async (query) => {
      targets.clear();
      if (!query.trim()) {
        const recent = (await recentDocuments()).filter(
          (entry) => entry.item.id !== item.id,
        );
        return recent.map(({ item: target, kind: targetKind }) => {
          const id = `recent:${target.id}`;
          targets.set(id, () => void openRecentFromPalette(target.id));
          return {
            id,
            label: target.getDisplayTitle(),
            detail: getString(
              targetKind === "markdown"
                ? "palette-kind-markdown"
                : targetKind === "canvas"
                  ? "palette-kind-canvas"
                  : "palette-kind-slides",
            ),
          };
        });
      }
      const candidates = await searchDocumentLinks(item, query, false, {
        filter: "notes-attachments",
        win,
      });
      return candidates
        .filter(
          (candidate) =>
            candidate.kind === "markdown" || candidate.kind === "canvas",
        )
        .map((candidate, index) => {
          const id = `link:${index}`;
          targets.set(id, () =>
            navigateDocumentLink(item, win, candidate.href),
          );
          return {
            id,
            label: candidate.heading
              ? `${candidate.title} › ${candidate.heading}`
              : candidate.title,
            detail: candidate.kindLabel,
          };
        });
    },
    choose: ({ id }) => targets.get(id)?.(),
  });
}

// Tabs open in the main window, also from a standalone note window.
async function openRecentFromPalette(itemID: number) {
  try {
    const target = await Zotero.Items.getAsync(itemID);
    const kind = await recentDocumentKind(target);
    if (!target || !kind) return;
    if (kind === "markdown") await openMarkdownTab(target);
    else if (kind === "canvas") {
      const { openWhiteboardTab } = await import("../whiteboard/tab");
      await openWhiteboardTab(target);
    } else {
      const { openSlidesView } = await import("../slides/view");
      await openSlidesView(target.id);
    }
  } catch (error) {
    ztoolkit.log("Cannot open document from switcher", error);
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: getString("whiteboard-open-failed"), type: "fail" })
      .show();
  }
}

function setMode(session: OpenSession, mode: "live" | "source" | "preview") {
  if (mode === "preview") {
    void showReadOnlyPreview(session);
    return;
  }
  session.previewRenderGeneration = (session.previewRenderGeneration ?? 0) + 1;
  session.mode = mode;
  markdownReviews.get(session)?.showPreview(null);
  session.agentDraft?.showPreview(null);
  rememberDocument(session.itemID, { mode });
  applyModeVisibility(session, mode);
  updateModeToggle(session);
  session.editor?.setMode(mode);
  if (mode === "live") {
    void refreshImageAssets(session);
  }
  setStatus(
    session,
    session.save.dirty ? "dirty" : "saved",
    session.save.dirty
      ? getString("status-unsaved")
      : getString("status-ready"),
  );
  updateMeta(session);
  session.win.requestAnimationFrame(() => {
    session.editor?.focus();
    session.editor?.view.requestMeasure();
  });
}

async function showReadOnlyPreview(session: OpenSession) {
  readingSelections.get(session)?.popup.hide();
  session.unbindPreviewOutline?.();
  session.unbindPreviewOutline = undefined;
  if (session.view?.previewEl) disposePreviewMermaid(session.view.previewEl);
  const generation = (session.previewRenderGeneration ?? 0) + 1;
  session.previewRenderGeneration = generation;
  session.mode = "preview";
  rememberDocument(session.itemID, { mode: "preview" });
  applyModeVisibility(session, "preview");
  updateModeToggle(session);
  const source =
    (await session.editor?.requestSnapshot()) ??
    session.editor?.getValue() ??
    "";
  if (!session.view?.previewEl) return;
  try {
    const rendered = await renderMarkdownAsync({
      source,
      reviewSourceLines: true,
    });
    if (
      !isCurrentPreviewGeneration(
        generation,
        session.previewRenderGeneration ?? 0,
      ) ||
      session.mode !== "preview" ||
      !session.view.previewEl.isConnected
    ) {
      return;
    }
    readingSelections.get(session)?.popup.hide();
    mountPreviewHtml(
      session.view.previewEl,
      rendered,
      session.outlineItems || [],
    );
    markdownReviews.get(session)?.showPreview(source);
    session.agentDraft?.showPreview(source);
    applyPreviewStyle(
      session.view.previewEl,
      currentMarkdownStyle(),
      resolveEditorTheme(session.win),
    );
    bindPreviewOutlineTracking(session);
    void hydrateSessionPreviewImages(session, source);
    void hydrateSessionNoteEmbeds(session, generation);
    setStatus(session, "saved", getString("status-preview"));
  } catch (e) {
    ztoolkit.log("Preview render error", e);
    if (session.mode === "preview") {
      const host = session.view.previewEl;
      readingSelections.get(session)?.popup.hide();
      host.replaceChildren();
      const errorBox = host.ownerDocument.createElement("div");
      errorBox.className = "zotero-markdown-preview-error-state";
      const message = host.ownerDocument.createElement("p");
      message.textContent = previewRenderErrorMessage(e);
      const retry = host.ownerDocument.createElement("button");
      retry.type = "button";
      retry.dataset.action = "preview-retry";
      retry.textContent = getString("preview-retry");
      errorBox.append(message, retry);
      host.appendChild(errorBox);
      setStatus(session, "saved", getString("status-preview"));
    }
  }
  updateMeta(session);
}

function previewRenderErrorMessage(error: unknown): string {
  if (error instanceof AsyncRenderError) {
    if (error.code === "DOCUMENT_TOO_LARGE") {
      return getString("error-preview-too-large");
    }
    if (error.code === "WORKER_RENDER_TIMEOUT") {
      return getString("error-preview-timeout");
    }
    if (error.code === "WORKER_UNAVAILABLE") {
      return getString("error-preview-worker-unavailable");
    }
    return getString("error-preview-worker-failed");
  }
  return getString("error-preview-worker-failed");
}

async function renderedExportHtml(session: OpenSession) {
  const source =
    (await session.editor?.requestSnapshot()) ??
    session.editor?.getValue() ??
    "";
  const item = Zotero.Items.get(session.itemID);
  const assets = item ? await resolveImageAssets(item, source) : {};
  return {
    source,
    html: await buildExportHtml({
      source,
      assets,
      theme: resolveEditorTheme(session.win),
      document: session.win.document,
      style: currentMarkdownStyle(),
    }),
  };
}

async function createSessionSlides(session: OpenSession) {
  const current = () =>
    !session.closing && sessionRegistry.get(session.tabID) === session;
  try {
    // Use the visible draft, including edits that are not saved yet.
    const source =
      (await session.editor?.requestSnapshot()) ??
      session.editor?.getValue() ??
      "";
    const item = Zotero.Items.get(session.itemID);
    if (!item || !current()) return;
    const { createSlidesFromMarkdown } =
      await import("../slides/create-from-note");
    await createSlidesFromMarkdown(item, source, session.win, current);
  } catch (error) {
    ztoolkit.log("Creating slides from Markdown failed", error);
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({ text: getString("slides-action-error"), type: "fail" })
      .show();
  }
}

async function exportSessionHtml(session: OpenSession) {
  try {
    const { source, html } = await renderedExportHtml(session);
    const path = await saveHtmlFile(session.win, html, exportBasename(source));
    if (path) setStatus(session, "info", getString("status-exported-html"));
  } catch (error) {
    showImageError(error);
  }
}

async function exportSessionPdf(session: OpenSession) {
  try {
    const { exportParent } = await import("./paper/attachment");
    const parent = exportParent(session.itemID);
    const current = () =>
      !session.closing && sessionRegistry.get(session.tabID) === session;
    let attach = false;
    if (parent) {
      const { prompt } = ztoolkit.getGlobal("Services") as typeof Services;
      const choice = prompt.confirmEx(
        session.win as Window & mozIDOMWindowProxy,
        getString("more-export-pdf"),
        String(parent.getField("title")),
        prompt.BUTTON_POS_0! * prompt.BUTTON_TITLE_IS_STRING! +
          prompt.BUTTON_POS_1! * prompt.BUTTON_TITLE_CANCEL! +
          prompt.BUTTON_POS_2! * prompt.BUTTON_TITLE_IS_STRING!,
        getString("paper-pdf-print"),
        "",
        getString("paper-pdf-attach"),
        "",
        { value: false },
      );
      if (choice === 1) return;
      attach = choice === 2;
    }
    if (!current()) return;
    const { source, html } = await renderedExportHtml(session);
    if (!current()) return;
    const filename = exportBasename(source);
    if (attach && parent) {
      await attachPrintableDocument(
        session.win,
        html,
        filename,
        session.itemID,
        parent.id,
        current,
      );
      if (current())
        setStatus(session, "info", getString("paper-pdf-attached"));
      return;
    }
    if (!openPrintableDocument(session.win, html, filename)) {
      throw new Error(getString("error-print-window"));
    }
    setStatus(session, "info", getString("status-print-pdf"));
  } catch (error) {
    showImageError(error);
  }
}

/** Save only the requested notes, refusing competing drafts or active IME. */
export async function flushMarkdownItems(itemIDs: readonly number[]) {
  const { findSidebarSessions } = await import("./sidebar");
  for (const itemID of new Set(itemIDs)) {
    const peers = [
      ...sessionRegistry
        .all()
        .filter((peer) => peer.itemID === itemID && peer.editor),
      ...findSidebarSessions(itemID),
    ];
    const composing = () => peers.some((peer) => peer.editor?.isComposing());
    if (composing()) throw new Error(getString("note-export-composing"));
    // Snapshot table cell edits before testing dirty state. A clean stale
    // surface must never overwrite a draft in another tab/window/sidebar.
    for (const peer of peers) await peer.editor?.requestSnapshot();
    if (composing()) throw new Error(getString("note-export-composing"));
    const dirty = peers.filter((peer) => peer.save.dirty || peer.save.writing);
    if (dirty.length > 1) throw new Error(getString("note-export-conflict"));
    if (dirty[0]) await dirty[0].save.request();
    if (composing() || peers.some((peer) => peer.save.dirty))
      throw new Error(getString("note-export-conflict"));
  }
}

async function exportSessionNotes(
  session: OpenSession,
  format: "wiki" | "markdown",
) {
  try {
    const item = Zotero.Items.get(session.itemID);
    if (!item) throw new Error(getString("error-attachment-gone"));
    await flushMarkdownItems(
      (await Zotero.Items.getAll(item.libraryID)).map((note) => note.id),
    );
    const result = await exportNoteLibrary(session.win, item.libraryID, format);
    if (result)
      setStatus(
        session,
        "info",
        getString("note-export-complete", {
          args: {
            count: result.notes,
            warnings: result.warnings.length,
            directory: result.directory,
          },
        }),
      );
  } catch (error) {
    showImageError(error);
  }
}

function showImageError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  ztoolkit.log("Markdown image operation failed", error);
  new ztoolkit.ProgressWindow(addon.data.config.addonName)
    .createLine({ text: message, type: "fail" })
    .show();
}

function chooseAndInsertImage(session: OpenSession) {
  const item = Zotero.Items.get(session.itemID);
  if (!item || !item.isStoredFileAttachment?.()) {
    showImageError(new Error(getString("error-stored-image-only")));
    return;
  }
  session.editor?.importImage();
}

async function insertImageBytes(
  session: OpenSession,
  bytes: Uint8Array,
  mimeType: string,
) {
  const editor = session.editor;
  if (!editor) return;
  const isCurrent = () =>
    session.editor === editor &&
    sessionRegistry.get(session.tabID) === session &&
    !session.closing &&
    !readOnlySessions.has(session) &&
    !editor.isComposing();
  if (!isCurrent()) return;
  try {
    const item = Zotero.Items.get(session.itemID);
    if (!item) throw new Error(getString("error-attachment-gone"));
    if (!item.isEditable()) return;
    const reference = await writeImageAsset(item, bytes, mimeType);
    if (!isCurrent() || !item.isEditable()) return;
    session.pendingImageSave = true;
    editor.insertText(`![](${reference})`, 2, 2);
    const asset = await resolveImageAssetEntry(item, reference);
    if (!isCurrent()) return;
    // Single-asset push: merge so already-loaded images stay resolved.
    editor.setImageAssets({ [reference]: asset }, false);
  } catch (error) {
    if (!isCurrent()) return;
    session.pendingImageSave = false;
    showImageError(error);
  }
}

function scheduleImageAssetRefresh(session: OpenSession) {
  if (session.mode !== "preview") return;
  if (session.imageRefreshTimer)
    session.win.clearTimeout(session.imageRefreshTimer);
  session.imageRefreshTimer = session.win.setTimeout(() => {
    void refreshImageAssets(session);
  }, 250) as unknown as number;
}

async function refreshImageAssets(session: OpenSession) {
  const item = Zotero.Items.get(session.itemID);
  if (!item || !session.editor) {
    Zotero.debug(
      `[Bamboo][ImageDebug] asset-refresh-skipped ${JSON.stringify({
        hasItem: !!item,
        hasEditor: !!session.editor,
        mode: session.mode,
      })}`,
    );
    return;
  }
  Zotero.debug(
    `[Bamboo][ImageDebug] asset-refresh-start ${JSON.stringify({
      mode: session.mode,
      itemID: session.itemID,
    })}`,
  );
  try {
    const source = session.editor.getValue();
    const assets = await resolveImageAssets(item, source, () =>
      canAutomaticallyRepairImages(session, source),
    );
    if (
      sessionRegistry.get(session.tabID) !== session ||
      session.closing ||
      session.editor.getValue() !== source
    ) {
      Zotero.debug("[Bamboo][ImageDebug] asset-refresh-stale-session");
      return;
    }
    const summary = Object.fromEntries(
      Object.entries(assets).map(([reference, asset]) => [
        reference,
        asset.error ? `error: ${asset.error}` : "ready",
      ]),
    );
    Zotero.debug(
      `[Bamboo][ImageDebug] asset-refresh-complete ${JSON.stringify({
        mode: session.mode,
        assets: summary,
      })}`,
    );
    session.editor.setImageAssets(assets);
    if (session.mode === "preview" && session.view?.previewEl) {
      hydratePreviewImages(session.view.previewEl, assets);
    }
  } catch (error) {
    Zotero.debug(`[Bamboo][ImageDebug] asset-refresh-error ${String(error)}`);
    ztoolkit.log("Failed to refresh markdown image assets", error);
  }
}

async function hydrateSessionNoteEmbeds(
  session: OpenSession,
  generation: number,
) {
  const loader = noteEmbedLoaders.get(session);
  const item = Zotero.Items.get(session.itemID);
  const host = session.view?.previewEl;
  if (!loader || !item || !host) return;
  try {
    await hydrateNoteEmbeds(
      host,
      {
        load: (href, context) => loader.load(href, context),
        loadWhiteboard: async (name, context) => {
          const { loadWhiteboardEmbed } = await import("./whiteboard-embed");
          return loadWhiteboardEmbed(name, context);
        },
      },
      { currentItem: item, win: session.win },
      () =>
        !session.closing &&
        session.mode === "preview" &&
        isCurrentPreviewGeneration(
          generation,
          session.previewRenderGeneration ?? 0,
        ),
    );
  } catch (error) {
    // Embeds keep their links when loading fails; the preview stays usable.
    ztoolkit.log("Note embed failed", error);
  }
}

async function hydrateSessionPreviewImages(
  session: OpenSession,
  source: string,
) {
  const item = Zotero.Items.get(session.itemID);
  if (!item || !session.view?.previewEl) return;
  const assets = await resolveImageAssets(item, source, () =>
    canAutomaticallyRepairImages(session, source),
  );
  if (
    session.mode !== "preview" ||
    !session.view.previewEl ||
    session.closing ||
    sessionRegistry.get(session.tabID) !== session ||
    session.editor?.getValue() !== source
  )
    return;
  hydratePreviewImages(session.view.previewEl, assets);
  session.editor?.setImageAssets(assets);
}

function canAutomaticallyRepairImages(session: OpenSession, source: string) {
  return (
    !session.closing &&
    sessionRegistry.get(session.tabID) === session &&
    !!session.editor &&
    session.editor.getValue() === source &&
    !session.editor.isComposing() &&
    !session.save.dirty &&
    !session.save.writing &&
    !documentSyncRegistry.hasLocalWork(session.itemID)
  );
}

function scheduleAutosave(session: OpenSession) {
  if (session.autosaveTimer) {
    session.win.clearTimeout(session.autosaveTimer);
    session.autosaveTimer = undefined;
  }
  if (session.editor?.isComposing()) return;
  session.autosaveTimer = session.win.setTimeout(() => {
    session.autosaveTimer = undefined;
    if (session.titleSyncPending) flushTitleSync(session);
    else void requestSave(session);
  }, AUTOSAVE_MS) as unknown as number;
}

function scheduleTitleSync(session: OpenSession) {
  pauseDocumentTimers(session);
  session.titleSyncPending = true;
  if (session.editor?.isComposing()) return;
  session.titleSyncTimer = session.win.setTimeout(() => {
    session.titleSyncTimer = undefined;
    applyTitleSync(session);
  }, TITLE_SYNC_MS) as unknown as number;
}

function pauseDocumentTimers(session: OpenSession) {
  if (session.autosaveTimer) {
    session.win.clearTimeout(session.autosaveTimer);
    session.autosaveTimer = undefined;
  }
  if (session.titleSyncTimer) {
    session.win.clearTimeout(session.titleSyncTimer);
    session.titleSyncTimer = undefined;
    session.titleSyncPending = true;
  }
}

function flushTitleSync(
  session: OpenSession,
  options: { save?: boolean } = {},
) {
  if (session.titleSyncTimer) {
    session.win.clearTimeout(session.titleSyncTimer);
    session.titleSyncTimer = undefined;
  }
  applyTitleSync(session, options);
}

function applyTitleSync(
  session: OpenSession,
  options: { save?: boolean } = {},
) {
  if (session.editor?.isComposing()) {
    session.titleSyncPending = true;
    return;
  }
  session.titleSyncPending = false;
  const value = session.editor?.getValue();
  if (value === undefined) return;
  const headingTitle = extractFirstHeadingTitle(value);
  const change = headingTitle
    ? frontmatterTitleChange(value, headingTitle)
    : null;
  if (!change) {
    const force = !!session.pendingExplicitSave;
    session.pendingExplicitSave = false;
    if (options.save !== false) void requestSave(session, { force });
    return;
  }
  session.applyingTitleSync = true;
  if (options.save === false) titleSaveOwners.set(session, {});
  session.editor?.replaceRange(change.from, change.to, change.insert);
}

/** Queue the title edit before the snapshot on the same iframe channel. */
function prepareSessionSave(session: OpenSession) {
  // Forced save/close/sync may snapshot the current draft, but must never
  // dispatch a title replacement into an active native composition.
  if (session.save.rangeEditReserved || session.editor?.isComposing()) return;
  if (session.titleSyncPending) flushTitleSync(session, { save: false });
  if (session.applyingTitleSync && !titleSaveOwners.has(session))
    titleSaveOwners.set(session, {});
}

function releaseTitleSaveOwner(
  session: OpenSession,
  owner: object | undefined,
) {
  if (titleSaveOwners.get(session) === owner) titleSaveOwners.delete(session);
}

function createSessionSave(session: OpenSession) {
  return new SaveCoordinator({
    canAutosave: () => !session.editor?.isComposing(),
    getSnapshot: async () => {
      prepareSessionSave(session);
      const value =
        (await session.editor?.requestSnapshot()) ??
        session.editor?.getValue() ??
        "";
      // Include the title-change echo received while awaiting this snapshot.
      return { rev: session.save.currentRev, value };
    },
    write: async (value, request) => {
      const owner = titleSaveOwners.get(session);
      try {
        await persistSession(session, value, request);
      } finally {
        // A timed-out snapshot may finish before the title echo arrives.
        releaseTitleSaveOwner(session, owner);
      }
    },
    onStateChange: () => updateSaveStatus(session),
  });
}

function requestSave(
  session: OpenSession,
  opts: { force?: boolean; cleanupImages?: boolean } = {},
) {
  const force = !!opts.force || !!session.pendingExplicitSave;
  if (!force && session.editor?.isComposing()) return Promise.resolve();
  session.pendingExplicitSave = false;
  prepareSessionSave(session);
  const owner = titleSaveOwners.get(session);
  return session.save
    .request({ ...opts, force })
    .catch((error) => {
      ztoolkit.log("Failed to save markdown", error);
      setStatus(session, "error", getString("status-save-failed"));
    })
    .finally(() => releaseTitleSaveOwner(session, owner));
}

async function persistSession(
  session: OpenSession,
  value: string,
  opts: { force: boolean; cleanupImages: boolean },
) {
  const item = Zotero.Items.get(session.itemID);
  if (!item) throw new Error("Item gone");
  const { path, titleChanged } = await persistMarkdownContent(item, value, {
    deletedImages: session.deletedImages,
    canDeleteImages: () =>
      !session.editor?.isComposing() &&
      session.editor?.getValue() === value &&
      !documentSyncRegistry.hasLocalWork(
        session.itemID,
        session.documentSyncSourceID,
      ),
    cleanupImages: opts.cleanupImages,
    canCleanupImages: () =>
      !session.closing &&
      !session.editor?.isComposing() &&
      session.editor?.getValue() === value &&
      !documentSyncRegistry.hasLocalWork(
        session.itemID,
        session.documentSyncSourceID,
      ),
    revision: session.fileRevision,
    syncFile: true,
    syncTitle: true,
  });
  if (session.documentSyncSourceID) {
    documentSyncRegistry.markSaved(session.documentSyncSourceID);
  }
  session.path = path;
  if (titleChanged) {
    for (const openSession of sessionRegistry.all()) {
      if (openSession.itemID === session.itemID) openSession.updateTitle();
    }
  }
  session.savedAt = new Date();
  setStatus(
    session,
    "saved",
    opts.force ? getString("status-saved") : getString("status-auto-saved"),
  );
  updateMeta(session);
}

export type SaveStatusKind = "saved" | "dirty" | "saving" | "error" | "info";

/**
 * Set the status-bar text with an explicit state kind. The kind drives the
 * CSS state classes — never string-matching the (possibly localized) text,
 * which would break as soon as translations are wired in.
 */
function setStatus(session: OpenSession, kind: SaveStatusKind, text: string) {
  session.agentDraft?.refreshProtection();
  if (kind === "info") session.statusFeedback?.begin(text).succeed(text);
  else session.statusFeedback?.setSave(kind, text);
}

function updateMeta(session: OpenSession) {
  cancelMetaUpdate(session);
  if (!session.view?.metaEl) return;
  const stats = session.editor?.getStats() || {
    chars: 0,
    lines: 0,
    words: 0,
  };
  session.view.metaEl.textContent = formatStats(stats);
}

function cancelMetaUpdate(session: OpenSession) {
  const timer = metaUpdateTimers.get(session);
  if (timer !== undefined) session.win.clearTimeout(timer);
  metaUpdateTimers.delete(session);
}

function scheduleMetaUpdate(session: OpenSession) {
  cancelMetaUpdate(session);
  if (session.editor?.isComposing()) return;
  const timer = session.win.setTimeout(() => {
    metaUpdateTimers.delete(session);
    if (
      sessionRegistry.get(session.tabID) === session &&
      !session.closing &&
      !session.editor?.isComposing()
    )
      updateMeta(session);
  }, 120) as unknown as number;
  metaUpdateTimers.set(session, timer);
}

function updateSaveStatus(session: OpenSession) {
  if (session.save.lastError) {
    setStatus(session, "error", getString("status-save-failed"));
  } else if (session.save.writing) {
    setStatus(session, "saving", getString("status-saving"));
  } else if (session.save.dirty) {
    setStatus(session, "dirty", getString("status-unsaved-changes"));
  } else if (session.savedAt) {
    setStatus(session, "saved", formatSavedStatus(session.savedAt));
  } else {
    setStatus(session, "saved", getString("status-autosave-on"));
  }
}

export async function closeMarkdownSession(
  tabID: string,
  opts: { flush?: boolean; throwOnSaveError?: boolean } = {},
) {
  const session = sessionRegistry.get(tabID);
  if (!session) return;
  if (session.closing) {
    await session.closePromise;
    return;
  }

  session.closing = true;
  readingSelections.get(session)?.popup.hide();
  cancelPaperExport(session);
  session.closeAnnotationInsert?.();
  session.closePromise = (async () => {
    try {
      const reviewFlush = markdownReviews.get(session)?.flush(!!opts.flush);
      if (reviewFlush) await reviewFlush;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : getString("markdown-review-save-failed");
      setStatus(session, "error", message);
      if (opts.throwOnSaveError) throw error;
      ztoolkit.log(
        "Saving Markdown review draft during session teardown failed",
        error,
      );
    }
    if (opts.flush) {
      // The same iframe channel applies this replace before the final snapshot.
      prepareSessionSave(session);
      if (opts.throwOnSaveError) {
        try {
          await session.save.request({ force: true });
        } catch (error) {
          setStatus(session, "error", getString("status-save-failed"));
          throw error;
        }
      } else {
        await requestSave(session, { force: true });
      }
    }

    // Keep the complete editor surface alive until the final save succeeds.
    // A standalone window remains usable when a close save is rejected.
    session.closeMoreMenu?.();
    session.closeImageRepair?.();
    session.unbindFeatureUpdates?.();
    session.modal?.destroy();
    session.unbindTablePicker?.();
    toolbarVisibilities.get(session)?.destroy();
    toolbarVisibilities.delete(session);
    modeMenus.get(session)?.destroy();
    modeMenus.delete(session);
    responsiveToolbars.get(session)?.destroy();
    responsiveToolbars.delete(session);
    if (session.autosaveTimer) {
      session.win.clearTimeout(session.autosaveTimer);
    }
    if (session.titleSyncTimer) {
      session.win.clearTimeout(session.titleSyncTimer);
      session.titleSyncTimer = undefined;
    }
    if (session.imageRefreshTimer) {
      session.win.clearTimeout(session.imageRefreshTimer);
      session.imageRefreshTimer = undefined;
    }
    cancelMetaUpdate(session);

    try {
      session.unbindTheme?.();
    } catch {
      // ignore
    }
    try {
      session.unbindDocumentSync?.();
    } catch {
      // ignore
    }
    session.outlineSidebar?.destroy();
    session.unbindBacklinks?.();
    session.unbindPreviewOutline?.();
    linkPreviews.get(session)?.dispose();
    linkPreviews.delete(session);
    closeSplitPreview(session);
    previewClicks.delete(session);
    noteEmbedLoaders.get(session)?.dispose();
    noteEmbedLoaders.delete(session);
    readingSelections.get(session)?.dispose();
    readingSelections.delete(session);
    markdownReviews.get(session)?.dispose();
    markdownReviews.delete(session);
    if (session.view?.previewEl) disposePreviewMermaid(session.view.previewEl);
    session.editor?.destroy();
    await session.deletedImages
      ?.release(session.save.dirty || !!session.save.lastError)
      .catch((error) => {
        // Recovery-cache cleanup must not reopen an already destroyed editor.
        ztoolkit.log("Failed to release deleted image cache", error);
      });
    session.unbindAttachmentSync?.();
    sessionRegistry.unregister(tabID);
    if (!sessionRegistry.all().some((other) => other.itemID === session.itemID))
      forgetOpenDocument(session.itemID);
  })();
  try {
    await session.closePromise;
  } catch (error) {
    session.closing = false;
    session.closePromise = undefined;
    markdownReviews.get(session)?.resumeAfterCloseFailure();
    throw error;
  }
}

type NativeTabClose = (
  ids?: string | string[],
  options?: {
    skipHistory?: boolean;
    skipWindowClose?: boolean;
    skipFocus?: boolean;
  },
) => void;

const nativeTabCloseGuards = new WeakMap<Window, () => void>();

/** Zotero calls onClose only after removing the tab and doesn't await it. */
export function registerMarkdownTabCloseGuard(
  win: _ZoteroTypes.MainWindow,
  otherTabSave?: (win: Window, id: string) => (() => Promise<void>) | undefined,
) {
  if (nativeTabCloseGuards.has(win)) return;

  const tabs = win.Zotero_Tabs;
  const original = tabs.close;
  const close: NativeTabClose = (ids, options) =>
    Reflect.apply(original, tabs, [ids, options]);
  const pending = new Set<string>();
  let active = true;

  const guarded: NativeTabClose = (ids, options) => {
    // Zotero's closeAll during window teardown cannot wait for a save.
    if (!active || (options?.skipHistory && options.skipWindowClose)) {
      return close(ids, options);
    }

    const requested = Array.isArray(ids) ? ids : [ids || tabs.selectedID];
    const available = requested.filter((id) => !pending.has(id));
    const saves = new Map<string, () => Promise<unknown>>();
    for (const id of available) {
      const session = sessionRegistry.get(id);
      if (session?.win === win && session.surface === "tab")
        saves.set(id, () => closeMarkdownTab(id));
      else {
        const save = otherTabSave?.(win, id);
        if (save) saves.set(id, save);
      }
    }

    if (!saves.size) {
      if (available.length === requested.length) close(ids, options);
      else if (available.length) close(available, options);
      return;
    }

    // Keep a multi-tab close in a single native call so undo and focus work
    // as usual. Only the tabs whose final save failed remain open.
    available.forEach((id) => pending.add(id));
    const saveResults = [...saves].map(async ([id, save]) => {
      try {
        await save();
        return true;
      } catch (error) {
        ztoolkit.log("Failed to close document tab", id, error);
        return false;
      }
    });
    void Promise.all(saveResults)
      .then((saved) => {
        if (!active || win.closed) return;
        const failed = new Set(
          [...saves.keys()].filter((_, index) => !saved[index]),
        );
        const ready = available.filter(
          (id) => !failed.has(id) && tabs._getTab(id)?.tab,
        );
        if (ready.length) close(ready, options);
      })
      .catch((error) => ztoolkit.log("Native tab close failed", error))
      .finally(() => available.forEach((id) => pending.delete(id)));
  };

  tabs.close = guarded;
  nativeTabCloseGuards.set(win, () => {
    active = false;
    if (tabs.close === guarded) tabs.close = original;
  });
}

export function unregisterMarkdownTabCloseGuard(win: Window) {
  nativeTabCloseGuards.get(win)?.();
  nativeTabCloseGuards.delete(win);
}

/** Close (and flush) an open Markdown tab by its tabID. */
export async function closeMarkdownTab(tabID: string): Promise<boolean> {
  const session = sessionRegistry.get(tabID);
  if (!session) return false;
  if (session.surface !== "tab") return false;
  await closeMarkdownSession(tabID, { flush: true, throwOnSaveError: true });
  return true;
}

export async function flushSessionsForWindow(win: Window) {
  await Promise.all(
    sessionRegistry
      .sessionsForWindow(win)
      .map((session) => closeMarkdownSession(session.tabID, { flush: true })),
  );
}

export async function flushAllSessions() {
  await Promise.all(
    sessionRegistry
      .all()
      .map((session) => closeMarkdownSession(session.tabID, { flush: true })),
  );
}
