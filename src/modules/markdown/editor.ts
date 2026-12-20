import type {
  EditorAgentDraft,
  EditorAgentRange,
  EditorDocChange,
  EditorNoteEdit,
  EditorPaletteKind,
  EditorReviewRange,
} from "./editor-protocol";
import { readMarkdownCommandShortcuts } from "./command-shortcut-preferences";
import { currentMarkdownStyle } from "./style-preferences";
import { applyPreviewStyle } from "./preview";
import { attachMarkdownIframeDrop } from "./iframe-drop";
import {
  attachMarkdownPdfSelectionTransfer,
  insertPdfQuotation,
} from "./pdf-selection-transfer";
import { pdfSelectionTransferMarkdown } from "../pdf-selection";
import {
  DEFAULT_TABLE_LABELS,
  type EditorTableLabels,
} from "../../editor/table-labels";
import { normalizeTheme, resolveSlashSearchLanguage } from "./preferences";
import type { DocumentViewState } from "./editor-view-state";
/**
 * Parent-side markdown editor: mounts a chrome:// iframe that runs
 * CodeMirror 6 in a stable Web document, and bridges via postMessage.
 */
import { getPref } from "../../utils/prefs";
import { readMarkdownInsertShortcuts } from "./insert-shortcut-preferences";
import { ensureDOMGlobals } from "../../utils/dom";
import { getString } from "../../utils/locale";
import {
  EDITOR_MESSAGE_SOURCE,
  EDITOR_PROTOCOL_VERSION,
  applyDocChanges,
  toEditorText,
  computeStats,
  type EditorLinkCandidate,
  type EditorLinkFilter,
  type EditorTextSelection,
  type LinkHoverTarget,
  isEditorLinkIcon,
  type EditorMode,
  type EditorOutlineItem,
  type EditorSurface,
  type ImageAssetMap,
  type EditorStats,
  type EditorTheme,
  type EditorToParentMessage,
  type EditorSuggestionAction,
  type EditorSuggestionRange,
  isEditorProtocolMessageForChannel,
  type ParentToEditorMessage,
} from "./editor-protocol";

import { watchPaperCitations } from "./paper/citation-monitor";
import type { ManuscriptCitation } from "./paper/citations";

export type { EditorMode };

const preferenceRefreshers = new Set<() => void>();

export function applyMarkdownEditorPreferences() {
  for (const refresh of preferenceRefreshers) refresh();
}

export interface EditorRangeReservation {
  value: string;
  commit(change: EditorDocChange, undo: boolean): Promise<boolean>;
  release(): void;
}

export interface MarkdownEditorHandle {
  ready: Promise<void>;
  view: {
    requestMeasure: () => void;
    focus: () => void;
    contentDOM: HTMLElement;
    scrollDOM: HTMLElement;
  };
  getValue: () => string;
  isComposing: () => boolean;
  requestSnapshot: () => Promise<string>;
  setValue: (value: string) => void;
  /** Apply an asynchronous result only if the live editable buffer still matches. */
  applyIfUnchanged: (
    expected: string,
    value: string | EditorNoteEdit,
  ) => Promise<boolean>;
  reserveRangeEdit: () => Promise<EditorRangeReservation | null>;
  replaceRange: (from: number, to: number, insert: string) => void;
  focus: () => void;
  destroy: () => void;
  getStats: () => EditorStats;
  command: (command: "undo" | "redo" | "find") => void;
  insertText: (
    text: string,
    selectionFrom?: number,
    selectionTo?: number,
  ) => void;
  /** Insert a PDF quotation as one block transaction at the live selection. */
  insertPdfQuotation: (markdown: string, expectedValue: string) => boolean;
  /** Open a local image picker owned by this editor and reuse its image writer. */
  importImage: () => void;
  wrapSelection: (before: string, after?: string) => void;
  prefixLine: (prefix: string) => void;
  revealPosition: (position: number) => void;
  showAgentRange: (range: EditorAgentRange | null) => void;
  setAgentDraft: (draft: EditorAgentDraft | null) => void;
  setReviewRanges: (ranges: EditorReviewRange[]) => void;
  setSuggestionRanges: (ranges: EditorSuggestionRange[]) => void;
  /** Push light/dark to the iframe CM theme (also auto-synced from OS/Zotero). */
  setTheme: (theme: EditorTheme) => void;
  /** Reserve viewport space covered by the host's floating toolbar. */
  setTopInset: (topInset: number) => void;
  applyPreferences: () => void;
  /** Switch Live Preview vs full Source mode inside the iframe. */
  setMode: (mode: EditorMode) => void;
  setReadOnly: (readOnly: boolean) => void;
  /** Push the complete asset map (default) or merge a single new asset. */
  setImageAssets: (assets: ImageAssetMap, replace?: boolean) => void;
}

/** Shared dark-mode detection (Zotero follows prefers-color-scheme). */
export function resolveEditorTheme(win?: Window): EditorTheme {
  if (typeof Zotero !== "undefined") {
    const preference = normalizeTheme(getPref("theme"));
    if (preference !== "system") return preference;
  }
  try {
    if (win?.matchMedia?.("(prefers-color-scheme: dark)")?.matches) {
      return "dark";
    }
  } catch {
    // ignore
  }
  try {
    const root = win?.document?.documentElement;
    const theme =
      root?.getAttribute("data-theme") || root?.getAttribute("theme") || "";
    if (/dark/i.test(theme)) return "dark";
    if (root?.classList?.contains("theme-dark")) return "dark";
    if (root?.classList?.contains("theme-light")) return "light";
  } catch {
    // ignore
  }
  return "light";
}

type PendingCommand = Extract<
  ParentToEditorMessage,
  {
    type:
      | "setValue"
      | "replaceRange"
      | "insertText"
      | "command"
      | "wrapSelection"
      | "prefixLine"
      | "revealPosition"
      | "showAgentRange"
      | "setAgentDraft"
      | "setReviewRanges"
      | "setPaperCitations"
      | "setSuggestionRanges"
      | "focus"
      | "requestMeasure"
      | "setTopInset"
      | "setTheme"
      | "setFontSize"
      | "setAppearance"
      | "setSlashSearchLanguage"
      | "setVimMode"
      | "setInsertShortcuts"
      | "setCommandShortcuts"
      | "setReadOnly"
      | "setMode"
      | "setImageAssets"
      | "requestSnapshot"
      | "assetResolved"
      | "linkSearchResults"
      | "init";
  }
>;

/** Upper bound for commands queued while the iframe is not ready yet. */
const MAX_PENDING_COMMANDS = 256;

function changesDocument(command: PendingCommand): boolean {
  return (
    command.type === "replaceRange" ||
    command.type === "insertText" ||
    command.type === "wrapSelection" ||
    command.type === "prefixLine" ||
    (command.type === "command" && command.payload.command !== "find")
  );
}

function editorPageURL(): string {
  const ref = addon.data.config.addonRef;
  return `chrome://${ref}/content/editor/index.html`;
}

function resolveAppearance() {
  const style = currentMarkdownStyle();
  return { fontFamily: style.fontFamily, backgroundColor: "", style };
}

function resolveFontSize(): number {
  return currentMarkdownStyle().fontSize;
}

export function createMarkdownEditor(
  parent: HTMLElement,
  options: {
    doc?: string;
    libraryID?: number;
    viewState?: DocumentViewState;
    onViewState?: (state: DocumentViewState) => void;
    readOnly?: boolean;
    onChange?: (
      value: string,
      deletedImages: string[] | undefined,
      changes: readonly EditorDocChange[],
      reserved: boolean,
    ) => void;
    onDocumentReplace?: (value: string) => void;
    onPaperCitations?: (references: ManuscriptCitation[]) => void;
    onAgentInputProtection?: (active: boolean) => void;
    onCompositionChange?: (active: boolean) => void;
    onOutline?: (
      items: readonly EditorOutlineItem[],
      activeID: string | null,
    ) => void;
    onOutlineActive?: (activeID: string | null) => void;
    onSave?: () => void;
    onPalette?: (kind: EditorPaletteKind) => void;
    onInsertAnnotations?: () => void;
    onInsertTable?: () => void;
    onPasteImage?: (payload: {
      bytes: ArrayBuffer;
      mimeType: string;
      name: string;
    }) => void | Promise<void>;
    onResolveAsset?: (
      reference: string,
    ) => Promise<{ dataUrl?: string; error?: string }>;
    onLinkSearch?: (
      query: string,
      filter: EditorLinkFilter,
    ) => Promise<EditorLinkCandidate[]>;
    onOpenLink?: (href: string) => void;
    /** Link bounds are translated to this host window's viewport. */
    onLinkHover?: (target: LinkHoverTarget | null) => void;
    /** Selection snapshots are positioned in this host window's viewport. */
    onTextSelection?: (selection: EditorTextSelection | null) => void;
    onSuggestionAction?: (action: EditorSuggestionAction) => void;
    win?: Window;
    channel?: string;
    surface?: EditorSurface;
    topInset?: number;
    /** Alternate browser page for development harnesses; defaults to chrome://. */
    pageURL?: string;
  } = {},
): MarkdownEditorHandle {
  ztoolkit.log("[Bamboo][EditorDebug] create-start", {
    channel: options.channel,
    docLength: options.doc?.length ?? 0,
    surface: options.surface ?? "default",
  });
  const {
    doc = "",
    readOnly = false,
    onChange,
    onDocumentReplace,
    onCompositionChange,
    onOutline,
    onOutlineActive,
    onSave,
    onPalette,
    onInsertAnnotations,
    onInsertTable,
    onPasteImage,
    onResolveAsset,
    onLinkSearch,
    onOpenLink,
    onLinkHover,
    onTextSelection,
  } = options;
  let currentReadOnly = readOnly;
  let currentTopInset = options.topInset ?? 0;
  const surface = options.surface ?? "default";

  const ownerWin =
    options.win || parent.ownerDocument?.defaultView || undefined;
  ensureDOMGlobals(ownerWin || undefined);

  const channel = options.channel || "";
  const documentRef = parent.ownerDocument || (globalThis as any).document;
  if (!documentRef) {
    throw new Error("No document available for markdown editor");
  }

  while (parent.firstChild) parent.removeChild(parent.firstChild);

  const wrap = documentRef.createElement("div");
  wrap.className = "zmd-editor-wrap";

  const iframe = documentRef.createElement("iframe") as HTMLIFrameElement;
  iframe.className = "zmd-codemirror-iframe";
  const pageURL = new URL(
    options.pageURL ?? editorPageURL(),
    documentRef.baseURI,
  );
  pageURL.searchParams.set("channel", channel);
  pageURL.searchParams.set("v", String(Date.now()));
  const iframeSrc = pageURL.href;
  iframe.setAttribute("src", iframeSrc);
  Object.assign(iframe.style, {
    border: "none",
    width: "100%",
    height: "100%",
    flex: "1 1 auto",
    minHeight: "0",
    minWidth: "0",
    display: "block",
    background: "transparent",
  });

  // Diagnostics: distinguish "page never loaded" from "page loaded but the
  // iframe never posted ready" (e.g. a script error in editor.js).
  let iframeLoaded = false;
  iframe.addEventListener("load", () => {
    iframeLoaded = true;
    ztoolkit.log("[Bamboo][EditorDebug] iframe-load", {
      channel,
      src: iframeSrc,
    });
    if (!iframeReady) {
      ztoolkit.log("Markdown editor iframe loaded but no ready yet", {
        channel,
        src: iframeSrc,
      });
    }
  });

  wrap.appendChild(iframe);
  parent.appendChild(wrap);

  let destroyed = false;
  let detachPdfSelectionTransfer = () => {};
  const detachNativeDrop = attachMarkdownIframeDrop(
    wrap,
    iframe,
    () => !destroyed && !currentReadOnly,
  );
  let iframeReady = false;
  let lastValue = doc;
  let lastRevision = 0;
  let composing = false;
  let lastStats: EditorStats | undefined;
  // Input changes only invalidate. Metadata callers can throttle their reads;
  // every explicit read still returns exact statistics for the current mirror.
  const getStats = () => (lastStats ??= computeStats(lastValue));
  let snapshotSeq = 0;
  const pendingSnapshots = new Map<
    number,
    { resolve: (value: string) => void; timer: number }
  >();
  let applySeq = 0;
  let rangeEditSeq = 0;
  let rangeEdit:
    | {
        requestId: number;
        snapshot: (value: string | null) => void;
        committed?: (applied: boolean) => void;
      }
    | undefined;
  const pendingApplies = new Map<
    number,
    { resolve: (applied: boolean) => void; timer: number }
  >();
  const pending: PendingCommand[] = [];
  let imageImport: { input: HTMLInputElement; detach: () => void } | null =
    null;

  const cancelImageImport = () => {
    imageImport?.detach();
    imageImport = null;
  };
  const importImage = () => {
    if (
      destroyed ||
      currentReadOnly ||
      composing ||
      !onPasteImage ||
      imageImport
    )
      return;
    const input = documentRef.createElement("input") as HTMLInputElement;
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.hidden = true;
    const active = () =>
      imageImport === operation && !destroyed && !currentReadOnly && !composing;
    const finish = () => {
      operation.detach();
      if (imageImport === operation) imageImport = null;
    };
    const fail = (error: unknown) => {
      if (!active()) return;
      ztoolkit.log("Markdown image selection failed", error);
      new ztoolkit.ProgressWindow(addon.data.config.addonName)
        .createLine({
          text: error instanceof Error ? error.message : String(error),
          type: "fail",
        })
        .show();
    };
    const choose = () => {
      const file = input.files?.[0];
      operation.detach();
      void (async () => {
        if (!file || !active()) return;
        const bytes = await file.arrayBuffer();
        if (!active()) return;
        await onPasteImage({ bytes, mimeType: file.type, name: file.name });
      })()
        .catch(fail)
        .finally(finish);
    };
    const operation = {
      input,
      detach: () => {
        input.removeEventListener("change", choose);
        input.removeEventListener("cancel", finish);
        input.remove();
      },
    };
    imageImport = operation;
    input.addEventListener("change", choose, { once: true });
    input.addEventListener("cancel", finish, { once: true });
    wrap.append(input);
    try {
      input.click();
    } catch (error) {
      fail(error);
      finish();
    }
  };

  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let readyTimer: number | null = null;

  const post = (message: ParentToEditorMessage) => {
    const target = iframe.contentWindow;
    if (!target) {
      ztoolkit.log("[Bamboo][EditorDebug] post-no-content-window", {
        channel,
        type: message.type,
      });
      return false;
    }
    ztoolkit.log("[Bamboo][EditorDebug] post-to-iframe", {
      channel,
      type: message.type,
    });
    target.postMessage(
      { ...message, channel, v: EDITOR_PROTOCOL_VERSION },
      "*",
    );
    return true;
  };

  let currentMode: EditorMode = "live";

  const sendOrQueue = (message: PendingCommand) => {
    if (destroyed) return;
    if (!iframeReady) {
      // Keep only the latest value/configuration. Range and insertion edits
      // are ordered operations; dropping an earlier one loses user input.
      if (message.type === "setValue") {
        for (let i = pending.length - 1; i >= 0; i--) {
          if (pending[i].type === "setValue" || changesDocument(pending[i])) {
            pending.splice(i, 1);
          }
        }
      } else if (
        message.type === "showAgentRange" ||
        message.type === "setAgentDraft" ||
        message.type === "setTheme" ||
        message.type === "setTopInset" ||
        message.type === "setFontSize" ||
        message.type === "setAppearance" ||
        message.type === "setSlashSearchLanguage" ||
        message.type === "setVimMode" ||
        message.type === "setInsertShortcuts" ||
        message.type === "setCommandShortcuts" ||
        message.type === "setReadOnly" ||
        message.type === "setMode"
      ) {
        for (let i = pending.length - 1; i >= 0; i--) {
          if (pending[i].type === message.type) pending.splice(i, 1);
        }
      } else if (message.type === "setImageAssets") {
        // A replacement supersedes all earlier image-map updates. Merge
        // updates must stay ordered so none of the resolved assets vanish.
        if (message.payload.replace !== false) {
          for (let i = pending.length - 1; i >= 0; i--) {
            if (pending[i].type === "setImageAssets") pending.splice(i, 1);
          }
        }
      }
      // Bound the queue: if the iframe never becomes ready, commands must
      // not accumulate without limit (requestSnapshot messages are not
      // deduplicated). Drop the oldest entries beyond the cap.
      if (pending.length >= MAX_PENDING_COMMANDS) {
        pending.splice(0, pending.length - MAX_PENDING_COMMANDS + 1);
      }
      pending.push(message);
      return;
    }
    post(message);
  };

  const flushPending = () => {
    const queue = pending.splice(0, pending.length);
    for (const cmd of queue) {
      post(cmd);
    }
  };

  let currentTheme = resolveEditorTheme(ownerWin);

  const applyTheme = (theme: EditorTheme) => {
    if (destroyed) return;
    // The floating toolbar sits outside the iframe, but shares its canvas.
    const workspace = parent.closest<HTMLElement>(".zotero-markdown-workspace");
    workspace?.style.setProperty(
      "background-color",
      currentMarkdownStyle()[theme].background,
    );
    const preview = parent
      .closest(".zotero-markdown-root")
      ?.querySelector<HTMLElement>(".zotero-markdown-preview-host");
    if (preview) applyPreviewStyle(preview, currentMarkdownStyle(), theme);
    if (theme === currentTheme) return;
    currentTheme = theme;
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setTheme",
      payload: { theme },
    });
  };

  applyTheme(currentTheme);

  const citations =
    ownerWin && options.libraryID !== undefined
      ? watchPaperCitations(
          ownerWin,
          options.libraryID,
          () => lastValue,
          (marks, references) => {
            sendOrQueue({
              source: EDITOR_MESSAGE_SOURCE,
              type: "setPaperCitations",
              payload: {
                rev: lastRevision,
                marks,
                missing: getString("markdown-citations-missing"),
              },
            });
            options.onPaperCitations?.(references);
          },
        )
      : undefined;
  const onMessage = (event: MessageEvent) => {
    if (destroyed) return;
    // Only accept messages from our iframe
    if (event.source && event.source !== iframe.contentWindow) return;
    if (!isEditorProtocolMessageForChannel(event.data, channel)) return;

    const data = event.data as EditorToParentMessage;
    switch (data.type) {
      case "suggestionAction": {
        if (data.payload.rev === lastRevision && !currentReadOnly)
          options.onSuggestionAction?.(data.payload.action);
        break;
      }
      case "agentInputProtection":
        options.onAgentInputProtection?.(data.payload.active);
        break;
      case "composition": {
        if (composing !== data.payload.active) {
          composing = data.payload.active;
          onCompositionChange?.(composing);
        }
        break;
      }
      case "ready": {
        detachPdfSelectionTransfer();
        detachPdfSelectionTransfer = attachMarkdownPdfSelectionTransfer(
          iframe.contentDocument!,
          pdfSelectionTransferMarkdown,
          () => !destroyed && !currentReadOnly && !composing,
          (error) => {
            ztoolkit.log("Markdown PDF selection transfer failed", error);
            new ztoolkit.ProgressWindow(addon.data.config.addonName)
              .createLine({
                text: getString("pdf-selection-failed"),
                type: "fail",
              })
              .show();
          },
        );
        lastRevision = 0;
        ztoolkit.log("[Bamboo][EditorDebug] iframe-ready", { channel });
        iframeReady = true;
        if (readyTimer != null) {
          ownerWin?.clearTimeout?.(readyTimer);
          readyTimer = null;
        }
        // Re-resolve at ready time (theme may have changed while loading)
        currentTheme = resolveEditorTheme(ownerWin);
        post({
          source: EDITOR_MESSAGE_SOURCE,
          channel,
          type: "init",
          payload: {
            doc: lastValue,
            viewState: options.viewState,
            readOnly,
            annotationInsertion: Boolean(onInsertAnnotations),
            tableInsertion: Boolean(onInsertTable),
            insertShortcuts: readMarkdownInsertShortcuts(),
            commandShortcuts: readMarkdownCommandShortcuts(
              ownerWin?.navigator.platform,
            ),
            fontSize: resolveFontSize(),
            appearance: resolveAppearance(),
            slashSearchLanguage: resolveSlashSearchLanguage(
              getPref("markdownSlashSearchLanguage"),
              Zotero.locale || "en-US",
            ),
            vimMode: getPref("markdownVimMode") === true,
            theme: currentTheme,
            mode: currentMode,
            surface,
            topInset: currentTopInset,
            mermaidLabels: {
              loading: getString("mermaid-loading"),
              error: getString("mermaid-error"),
              edit: getString("mermaid-edit"),
            },
            linkLabels: {
              all: getString("document-link-filter-all"),
              regular: getString("document-link-filter-regular"),
              notesAttachments: getString(
                "document-link-filter-notes-attachments",
              ),
              open: getString("document-link-filter-open"),
              empty: getString("document-link-filter-empty"),
              loading: getString("document-link-filter-loading"),
            },
            slashLabels: {
              title: getString("slash-menu-title"),
              hint: getString("slash-menu-hint"),
              empty: getString("slash-menu-empty"),
              reference: getString("slash-menu-reference"),
              h1: getString("tab-h1"),
              h2: getString("tab-h2"),
              h3: getString("tab-h3"),
              list: getString("tab-list"),
              orderedList: getString("slash-menu-ordered-list"),
              task: getString("tab-task"),
              quote: getString("slash-menu-quote"),
              bold: getString("tab-bold"),
              italic: getString("tab-italic"),
              code: getString("tab-code"),
              codeBlock: getString("slash-menu-code-block"),
              link: getString("tab-link"),
              table: getString("slash-menu-table"),
              image: getString("settings-shortcut-import-image"),
              divider: getString("slash-menu-divider"),
            },
            tableLabels: Object.fromEntries(
              (
                Object.keys(DEFAULT_TABLE_LABELS) as Array<
                  keyof EditorTableLabels
                >
              ).map((key) => [key, getString(`table-${key}`)]),
            ) as EditorTableLabels,
            imageLabels: {
              toolbar: getString("image-size-toolbar"),
              width: getString("image-size-width"),
              small: getString("image-size-small"),
              medium: getString("image-size-medium"),
              large: getString("image-size-large"),
              auto: getString("image-size-auto"),
              original: getString("image-view-original"),
              close: getString("image-view-close"),
              resize: getString("image-size-resize"),
            },
          },
        });
        flushPending();
        citations?.schedule();
        resolveReady();
        break;
      }
      case "change": {
        const { rev, changes } = data.payload;
        const current = toEditorText(lastValue);
        if (
          rev <= lastRevision ||
          changes.some(
            ({ from, to }, index) =>
              to > current.length ||
              (index > 0 && from < changes[index - 1].to),
          )
        )
          break;
        lastRevision = rev;
        onTextSelection?.(null);
        lastValue = applyDocChanges(current, changes);
        lastStats = undefined;
        onChange?.(
          lastValue,
          data.payload.deletedImages,
          data.payload.changes,
          !!rangeEdit?.committed,
        );
        citations?.schedule();
        break;
      }
      case "rangeEditSnapshot":
        if (rangeEdit?.requestId === data.payload.requestId)
          rangeEdit.snapshot(data.payload.value);
        break;
      case "rangeEditCommitted":
        if (rangeEdit?.requestId === data.payload.requestId)
          rangeEdit.committed?.(data.payload.applied);
        break;
      case "applyResult": {
        const pendingApply = pendingApplies.get(data.payload.requestId);
        if (pendingApply) {
          pendingApplies.delete(data.payload.requestId);
          ownerWin?.clearTimeout?.(pendingApply.timer);
          pendingApply.resolve(data.payload.applied);
        }
        break;
      }
      case "outline": {
        onOutline?.(data.payload.items, data.payload.activeID);
        break;
      }
      case "outlineActive": {
        onOutlineActive?.(data.payload.activeID);
        break;
      }
      case "viewState":
        options.onViewState?.(data.payload);
        break;
      case "snapshot": {
        lastRevision = data.payload.rev;
        lastValue = data.payload.value;
        lastStats = data.payload.stats;
        const pendingSnapshot = pendingSnapshots.get(data.payload.requestId);
        if (pendingSnapshot) {
          pendingSnapshots.delete(data.payload.requestId);
          ownerWin?.clearTimeout?.(pendingSnapshot.timer);
          pendingSnapshot.resolve(data.payload.value);
        }
        break;
      }
      case "resolveAsset": {
        if (!onResolveAsset) break;
        const { requestId, reference } = data.payload;
        void onResolveAsset(reference)
          .then((asset) => {
            if (destroyed) return;
            sendOrQueue({
              source: EDITOR_MESSAGE_SOURCE,
              type: "assetResolved",
              payload: { requestId, reference, ...asset },
            });
          })
          .catch((error) => {
            ztoolkit.log("Markdown image asset resolution failed", error);
            if (destroyed) return;
            sendOrQueue({
              source: EDITOR_MESSAGE_SOURCE,
              type: "assetResolved",
              payload: {
                requestId,
                reference,
                error: error instanceof Error ? error.message : String(error),
              },
            });
          });
        break;
      }
      case "linkSearch": {
        if (!onLinkSearch) break;
        const { requestId, query, filter = "all" } = data.payload;
        void onLinkSearch(query, filter)
          .then((results) => {
            if (destroyed) return;
            // Item IDs remain host-only; only stable Zotero URI metadata crosses
            // into the iframe and can be persisted by the user.
            const safeResults = results.slice(0, 24).map((candidate) => {
              const { itemID: _itemID, ...safeCandidate } =
                candidate as EditorLinkCandidate & {
                  itemID?: number;
                };
              return {
                ...safeCandidate,
                icon: isEditorLinkIcon(candidate.icon)
                  ? candidate.icon
                  : undefined,
                kindLabel:
                  candidate.kindLabel ||
                  getString(`document-link-kind-${candidate.kind}` as any),
              };
            });
            sendOrQueue({
              source: EDITOR_MESSAGE_SOURCE,
              type: "linkSearchResults",
              payload: { requestId, query, filter, results: safeResults },
            });
          })
          .catch((error) => {
            ztoolkit.log("Markdown document-link search failed", error);
            if (destroyed) return;
            sendOrQueue({
              source: EDITOR_MESSAGE_SOURCE,
              type: "linkSearchResults",
              payload: { requestId, query, filter, results: [] },
            });
          });
        break;
      }
      case "openLink": {
        onOpenLink?.(data.payload.href);
        break;
      }
      case "linkHover": {
        if (data.payload === null) onLinkHover?.(null);
        else {
          const frame = iframe.getBoundingClientRect();
          const { href, rect } = data.payload;
          const left = frame.left + iframe.clientLeft;
          const top = frame.top + iframe.clientTop;
          onLinkHover?.({
            href,
            rect: {
              left: left + rect.left,
              top: top + rect.top,
              right: left + rect.right,
              bottom: top + rect.bottom,
            },
          });
        }
        break;
      }
      case "textSelection": {
        if (data.payload === null) onTextSelection?.(null);
        else if (data.payload.rev === lastRevision) {
          // CodeMirror positions count LF-normalized text, including CRLF files.
          // Parent replacements can keep the same iframe revision, so compare
          // against the current buffer before exposing an in-flight selection.
          const current = toEditorText(lastValue);
          if (
            data.payload.to > current.length ||
            current.slice(data.payload.from, data.payload.to) !==
              data.payload.text
          )
            break;
          const frame = iframe.getBoundingClientRect();
          const left = frame.left + iframe.clientLeft;
          const top = frame.top + iframe.clientTop;
          const { rect } = data.payload;
          onTextSelection?.({
            ...data.payload,
            rect: {
              left: left + rect.left,
              top: top + rect.top,
              right: left + rect.right,
              bottom: top + rect.bottom,
            },
          });
        }
        break;
      }
      case "save": {
        onSave?.();
        break;
      }
      case "palette": {
        onPalette?.(data.payload.kind);
        break;
      }
      case "pasteImage": {
        if (!currentReadOnly) void onPasteImage?.(data.payload);
        break;
      }
      case "importImage": {
        importImage();
        break;
      }
      case "insertAnnotations": {
        if (!currentReadOnly && !composing) onInsertAnnotations?.();
        break;
      }
      case "insertTable": {
        if (!currentReadOnly && !composing) onInsertTable?.();
        break;
      }
      case "imageDebug": {
        const message = `[Bamboo][ImageDebug] ${data.payload.event}`;
        try {
          Zotero.debug(
            `${message} ${JSON.stringify(data.payload.details || {})}`,
          );
        } catch {
          ztoolkit.log(message, data.payload.details || {});
        }
        break;
      }
      case "error": {
        ztoolkit.log("[Bamboo][EditorDebug] iframe-error", {
          channel,
          message: data.payload.message,
        });
        break;
      }
      default:
        break;
    }
  };

  ownerWin?.addEventListener("message", onMessage);

  // Live-sync when Zotero/OS color scheme changes (same pattern as Zotero's
  // Ace/Monaco tools: matchMedia('(prefers-color-scheme: dark)').change).
  let colorSchemeMql: MediaQueryList | null = null;
  const onColorSchemeChange = () => {
    applyTheme(resolveEditorTheme(ownerWin));
  };
  try {
    colorSchemeMql =
      ownerWin?.matchMedia?.("(prefers-color-scheme: dark)") || null;
    colorSchemeMql?.addEventListener?.("change", onColorSchemeChange);
  } catch {
    // ignore
  }

  // Fallback: Zotero may also flip documentElement attributes/classes
  let themeObserver: MutationObserver | null = null;
  try {
    const rootEl = ownerWin?.document?.documentElement;
    if (rootEl && ownerWin?.MutationObserver) {
      const obs = new ownerWin.MutationObserver(() => {
        const next = resolveEditorTheme(ownerWin);
        if (next !== currentTheme) applyTheme(next);
      });
      obs.observe(rootEl, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "theme", "style"],
      });
      themeObserver = obs;
    }
  } catch {
    // ignore
  }

  // Fallback: if ready never arrives, still resolve after the timeout so
  // callers awaiting `ready` do not hang forever. The editor itself keeps
  // queueing (bounded) commands and recovers if `ready` arrives late.
  readyTimer = ownerWin?.setTimeout?.(() => {
    readyTimer = null;
    if (!iframeReady && !destroyed) {
      ztoolkit.log(
        "Markdown editor iframe ready timeout; commands will queue until ready",
        { channel, src: iframeSrc, loaded: iframeLoaded },
      );
      resolveReady();
    }
  }, 8000) as unknown as number;

  const applyPreferences = () => {
    if (destroyed) return;
    const theme = resolveEditorTheme(ownerWin);
    applyTheme(theme);
    const root = parent.closest(".zotero-markdown-root");
    root?.classList.toggle("theme-dark", theme === "dark");
    root?.classList.toggle("theme-light", theme === "light");
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setFontSize",
      payload: { fontSize: resolveFontSize() },
    });
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setAppearance",
      payload: resolveAppearance(),
    });
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setVimMode",
      payload: { enabled: getPref("markdownVimMode") === true },
    });
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setSlashSearchLanguage",
      payload: {
        language: resolveSlashSearchLanguage(
          getPref("markdownSlashSearchLanguage"),
          Zotero.locale || "en-US",
        ),
      },
    });
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setCommandShortcuts",
      payload: readMarkdownCommandShortcuts(ownerWin?.navigator.platform),
    });
    sendOrQueue({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setInsertShortcuts",
      payload: readMarkdownInsertShortcuts(),
    });
  };
  preferenceRefreshers.add(applyPreferences);

  return {
    ready,
    view: {
      requestMeasure: () => {
        sendOrQueue({
          source: EDITOR_MESSAGE_SOURCE,
          type: "requestMeasure",
        });
      },
      focus: () => {
        try {
          iframe.focus();
        } catch {
          // ignore
        }
        sendOrQueue({ source: EDITOR_MESSAGE_SOURCE, type: "focus" });
      },
      contentDOM: iframe,
      scrollDOM: iframe,
    },
    getValue: () => lastValue,
    isComposing: () => composing,
    requestSnapshot: () => {
      if (destroyed) {
        getStats();
        return Promise.resolve(lastValue);
      }
      const requestId = ++snapshotSeq;
      return new Promise<string>((resolve) => {
        const timer = ownerWin?.setTimeout?.(() => {
          pendingSnapshots.delete(requestId);
          getStats();
          resolve(lastValue);
        }, 400) as unknown as number;
        pendingSnapshots.set(requestId, { resolve, timer });
        sendOrQueue({
          source: EDITOR_MESSAGE_SOURCE,
          type: "requestSnapshot",
          payload: { requestId },
        });
      });
    },
    setValue: (value: string) => {
      if (rangeEdit) throw new Error("Markdown is committing a range edit");
      onTextSelection?.(null);
      lastValue = value;
      lastStats = undefined;
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setValue",
        payload: { value },
      });
      onDocumentReplace?.(value);
      citations?.schedule();
    },
    reserveRangeEdit: async () => {
      if (
        destroyed ||
        !iframeReady ||
        !ownerWin ||
        rangeEdit ||
        pendingApplies.size ||
        imageImport ||
        composing
      )
        return null;
      const requestId = ++rangeEditSeq;
      const release = () => {
        if (rangeEdit?.requestId !== requestId) return;
        const pending = rangeEdit;
        rangeEdit = undefined;
        pending.snapshot(null);
        pending.committed?.(false);
        post({
          source: EDITOR_MESSAGE_SOURCE,
          type: "releaseRangeEdit",
          payload: { requestId },
        });
      };
      const snapshot = Promise.withResolvers<string | null>();
      const timer = ownerWin.setTimeout(release, 1500);
      const state = {
        requestId,
        snapshot(value: string | null) {
          ownerWin.clearTimeout(timer);
          snapshot.resolve(value);
        },
      };
      rangeEdit = state;
      if (
        !post({
          source: EDITOR_MESSAGE_SOURCE,
          type: "reserveRangeEdit",
          payload: { requestId },
        })
      )
        release();
      const value = await snapshot.promise;
      if (value === null || rangeEdit !== state) {
        release();
        return null;
      }
      return {
        value,
        async commit(change, undo) {
          if (rangeEdit?.requestId !== requestId) return false;
          const pending: { committed?: (applied: boolean) => void } = rangeEdit;
          return new Promise<boolean>((resolve) => {
            const timer = ownerWin.setTimeout(() => resolve(false), 1500);
            pending.committed = (applied) => {
              ownerWin.clearTimeout(timer);
              resolve(applied);
            };
            if (
              !post({
                source: EDITOR_MESSAGE_SOURCE,
                type: "commitRangeEdit",
                payload: { requestId, change, undo },
              })
            )
              pending.committed(false);
          });
        },
        release,
      };
    },
    applyIfUnchanged: (expected, value) => {
      if (
        destroyed ||
        !iframeReady ||
        !ownerWin ||
        currentReadOnly ||
        rangeEdit ||
        composing ||
        toEditorText(lastValue) !== expected
      ) {
        return Promise.resolve(false);
      }
      const requestId = ++applySeq;
      const timeout = 1500;
      const expiresAt = Date.now() + timeout;
      return new Promise<boolean>((resolve) => {
        const finish = (applied: boolean) => {
          const pendingApply = pendingApplies.get(requestId);
          if (!pendingApply) return;
          pendingApplies.delete(requestId);
          ownerWin.clearTimeout(pendingApply.timer);
          resolve(applied);
        };
        const timer = ownerWin.setTimeout(() => finish(false), timeout);
        pendingApplies.set(requestId, { resolve, timer });
        try {
          if (
            !post({
              source: EDITOR_MESSAGE_SOURCE,
              type: "applyIfUnchanged",
              payload: {
                requestId,
                expected,
                value,
                expiresAt,
              },
            })
          )
            finish(false);
        } catch {
          finish(false);
        }
      });
    },
    replaceRange: (from, to, insert) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "replaceRange",
        payload: { from, to, insert },
      });
    },
    focus: () => {
      try {
        iframe.focus();
      } catch {
        // ignore
      }
      sendOrQueue({ source: EDITOR_MESSAGE_SOURCE, type: "focus" });
    },
    getStats,
    command: (command) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "command",
        payload: { command },
      });
    },
    insertText: (text, selectionFrom, selectionTo) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "insertText",
        payload: { text, selectionFrom, selectionTo },
      });
    },
    insertPdfQuotation: (markdown, expectedValue) => {
      if (destroyed || !iframeReady || currentReadOnly || composing)
        return false;
      const content = iframe.contentDocument?.querySelector(".cm-content");
      return content
        ? insertPdfQuotation(content, { markdown, expectedValue })
        : false;
    },
    importImage,
    wrapSelection: (before: string, after: string = before) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "wrapSelection",
        payload: { before, after },
      });
    },
    prefixLine: (prefix: string) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "prefixLine",
        payload: { prefix },
      });
    },
    revealPosition: (position: number) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "revealPosition",
        payload: { position },
      });
    },
    showAgentRange: (range) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "showAgentRange",
        payload: { rev: lastRevision, range },
      });
    },
    setAgentDraft: (draft) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setAgentDraft",
        payload: { rev: lastRevision, draft },
      });
    },
    setReviewRanges: (ranges) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setReviewRanges",
        payload: { rev: lastRevision, ranges },
      });
    },
    setSuggestionRanges: (ranges) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setSuggestionRanges",
        payload: { rev: lastRevision, ranges },
      });
    },
    applyPreferences,
    setTheme: (theme: EditorTheme) => {
      applyTheme(theme);
    },
    setTopInset: (topInset: number) => {
      if (destroyed || currentTopInset === topInset) return;
      currentTopInset = topInset;
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setTopInset",
        payload: { topInset },
      });
    },
    setMode: (mode: EditorMode) => {
      if (destroyed) return;
      currentMode = mode === "source" ? "source" : "live";
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setMode",
        payload: { mode: currentMode },
      });
    },
    setReadOnly: (readOnly: boolean) => {
      currentReadOnly = readOnly;
      if (readOnly) cancelImageImport();
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setReadOnly",
        payload: { readOnly },
      });
    },
    setImageAssets: (assets: ImageAssetMap, replace = true) => {
      sendOrQueue({
        source: EDITOR_MESSAGE_SOURCE,
        type: "setImageAssets",
        payload: { assets, replace },
      });
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      rangeEdit?.snapshot(null);
      rangeEdit?.committed?.(false);
      rangeEdit = undefined;
      citations?.dispose();
      onLinkHover?.(null);
      cancelImageImport();
      composing = false;
      detachNativeDrop();
      detachPdfSelectionTransfer();
      preferenceRefreshers.delete(applyPreferences);
      if (readyTimer != null) {
        ownerWin?.clearTimeout?.(readyTimer);
        readyTimer = null;
      }
      for (const [id, pendingSnapshot] of pendingSnapshots) {
        ownerWin?.clearTimeout?.(pendingSnapshot.timer);
        pendingSnapshot.resolve(lastValue);
        pendingSnapshots.delete(id);
      }
      for (const pendingApply of pendingApplies.values()) {
        ownerWin?.clearTimeout?.(pendingApply.timer);
        pendingApply.resolve(false);
      }
      pendingApplies.clear();
      try {
        colorSchemeMql?.removeEventListener?.("change", onColorSchemeChange);
      } catch {
        // ignore
      }
      try {
        themeObserver?.disconnect();
      } catch {
        // ignore
      }
      try {
        post({ source: EDITOR_MESSAGE_SOURCE, type: "destroy" });
      } catch {
        // ignore
      }
      ownerWin?.removeEventListener("message", onMessage);
      try {
        while (parent.firstChild) parent.removeChild(parent.firstChild);
      } catch {
        // ignore
      }
    },
  };
}
