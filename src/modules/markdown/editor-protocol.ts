import { isAgentPointer, type AgentPointer } from "../../agent-pointer";
import {
  MARKDOWN_COMMAND_ACTIONS,
  isMarkdownCommandShortcut,
  type MarkdownCommandShortcuts,
} from "./markdown-command-shortcuts";
import { isMarkdownStyle, type MarkdownStyle } from "./style-presets";
import type { FontFamilyID, ResolvedSlashSearchLanguage } from "./preferences";
import { validViewState, type DocumentViewState } from "./editor-view-state";
import { parseDocumentLink } from "./document-link-shared";
import { parseNoteLink, portableNoteFilename } from "./note-links";
import type { EditorTableLabels } from "../../editor/table-labels";
import { config } from "../../../package.json";
import {
  MARKDOWN_INSERT_COMMANDS,
  type MarkdownInsertShortcuts,
} from "./shortcut";

/**
 * postMessage protocol between the Zotero tab (parent) and the
 * chrome:// editor iframe (CodeMirror host).
 */

export const EDITOR_MESSAGE_SOURCE = "zotero-markdown-editor" as const;
export const EDITOR_PROTOCOL_VERSION = 1;

/** Synchronous native-transfer input from the owning chrome host. */
export const PDF_SELECTION_EVENT = "zmd-pdf-selection";

export interface PdfSelectionInsertion {
  markdown: string;
  position?: { x: number; y: number };
  /** Picker results apply only to the document from which the picker opened. */
  expectedValue?: string;
}

export type EditorTheme = "light" | "dark";
export type EditorSurface = "default" | "sidebar";

/** Live Preview (document-like) vs full raw source. */
export type EditorMode = "live" | "source";

export interface EditorStats {
  chars: number;
  lines: number;
  words: number;
}

export type EditorHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface EditorOutlineItem {
  id: string;
  level: EditorHeadingLevel;
  text: string;
  from: number;
}

export type EditorCommand = "undo" | "redo" | "find";

export interface ImageAssetMap {
  [reference: string]: { dataUrl?: string; error?: string };
}

/** Serializable metadata shown by the [[…]] completion popup. */
/** Mod-O opens the note switcher; Mod-P opens the command palette. */
export type EditorPaletteKind = "switcher" | "commands";

export type EditorLinkFilter = "all" | "regular" | "notes-attachments" | "open";

export interface EditorLinkLabels {
  all: string;
  regular: string;
  notesAttachments: string;
  open: string;
  empty: string;
  loading: string;
}

export interface EditorSlashLabels {
  title: string;
  hint: string;
  empty: string;
  reference: string;
  h1: string;
  h2: string;
  h3: string;
  list: string;
  orderedList: string;
  task: string;
  quote: string;
  bold: string;
  italic: string;
  code: string;
  codeBlock: string;
  link: string;
  table: string;
  image: string;
  divider: string;
}

export interface EditorLinkCandidate {
  key: string;
  libraryID: number;
  groupID?: number;
  title: string;
  kind: "markdown" | "canvas" | "regular" | "note" | "attachment";
  kindLabel?: string;
  /** First creator display name, when the item has creator metadata. */
  author?: string;
  /** Packaged Zotero or addon icon; external image URLs are never accepted. */
  icon?: string;
  href: string;
  /** Original Markdown attachment filename; enables portable Wiki insertion. */
  filename?: string;
  heading?: string;
}

/** Link bounds in the sender's viewport, in CSS pixels. */
export interface LinkHoverTarget {
  href: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

/** A settled CodeMirror selection and its head in the sender's viewport. */
export interface EditorTextSelection {
  rev: number;
  from: number;
  to: number;
  text: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

export interface EditorAppearance {
  style?: MarkdownStyle;
  fontFamily: FontFamilyID;
  backgroundColor: string;
}

export interface EditorInitPayload {
  appearance?: EditorAppearance;
  doc: string;
  readOnly: boolean;
  /** The host owns an annotation picker for this mounted editor. */
  annotationInsertion?: boolean;
  /** The host owns a table-size picker for this mounted editor. */
  tableInsertion?: boolean;
  insertShortcuts?: MarkdownInsertShortcuts;
  commandShortcuts?: MarkdownCommandShortcuts;
  fontSize: number;
  theme: EditorTheme;
  /** Default interpreted as `"live"` by the iframe bootstrap. */
  mode?: EditorMode;
  /** Layout density for the editor host. */
  surface?: EditorSurface;
  /** Space covered by host controls above the editor viewport, in CSS pixels. */
  topInset?: number;
  imageLabels?: EditorImageLabels;
  tableLabels?: EditorTableLabels;
  linkLabels?: EditorLinkLabels;
  slashLabels?: EditorSlashLabels;
  slashSearchLanguage?: ResolvedSlashSearchLanguage;
  /** Vim key bindings; off unless enabled in settings. */
  vimMode?: boolean;
  mermaidLabels?: EditorMermaidLabels;
  viewState?: DocumentViewState;
}

export interface EditorMermaidLabels {
  loading: string;
  error: string;
  edit: string;
}

export interface EditorImageLabels {
  toolbar: string;
  width: string;
  small: string;
  medium: string;
  large: string;
  auto: string;
  original: string;
  close: string;
  resize: string;
}

export interface EditorPaperCitation {
  from: number;
  to: number;
  id: string;
  href?: string;
}

export interface EditorReviewRange {
  from: number;
  to: number;
}

export interface EditorAgentRange extends EditorReviewRange {
  committed: boolean;
  follow: boolean;
}

/** Display-only candidate, anchored in the current normalized editor buffer. */
export interface EditorAgentDraft extends EditorReviewRange {
  quote: string;
  text: string;
  label: string;
  pointer?: AgentPointer;
}

export interface EditorSuggestionAction {
  suggestionID: string;
  candidateID: string;
  action: "accept" | "reject";
}

export interface EditorSuggestionRange extends EditorReviewRange {
  id: string;
  label: string;
  before: string;
  editable: boolean;
  acceptLabel: string;
  rejectLabel: string;
  candidates: {
    id: string;
    replacement: string;
    reason: string;
    warning: string;
  }[];
}

export interface EditorDocChange {
  from: number;
  to: number;
  insert: string;
}

/** A single undoable edit. Template text replaces the live body selection. */
export interface EditorNoteEdit {
  frontmatter: EditorDocChange | null;
  /** The body starts at this offset in the original document. */
  body?: { start: number; text: string };
}

export type EditorProtocolMessage = {
  source: typeof EDITOR_MESSAGE_SOURCE;
  channel?: string;
  v?: typeof EDITOR_PROTOCOL_VERSION;
};

/** Parent → iframe */
export type ParentToEditorMessage = (
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "init";
      payload: EditorInitPayload;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setValue";
      payload: { value: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "reserveRangeEdit" | "releaseRangeEdit";
      payload: { requestId: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "commitRangeEdit";
      payload: { requestId: number; change: EditorDocChange; undo: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "applyIfUnchanged";
      payload: {
        requestId: number;
        expected: string;
        value: string | EditorNoteEdit;
        expiresAt: number;
      };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "replaceRange";
      payload: { from: number; to: number; insert: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "insertText";
      payload: { text: string; selectionFrom?: number; selectionTo?: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "command";
      payload: { command: EditorCommand };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "wrapSelection";
      payload: { before: string; after?: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "prefixLine";
      payload: { prefix: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "revealPosition";
      payload: { position: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "showAgentRange";
      payload: { range: EditorAgentRange | null; rev: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setAgentDraft";
      payload: { rev: number; draft: EditorAgentDraft | null };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setReviewRanges";
      payload: { rev: number; ranges: EditorReviewRange[] };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setPaperCitations";
      payload: { rev: number; marks: EditorPaperCitation[]; missing: string };
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "focus" }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setSuggestionRanges";
      payload: { rev: number; ranges: EditorSuggestionRange[] };
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "requestMeasure" }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setTopInset";
      payload: { topInset: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setTheme";
      payload: { theme: EditorTheme };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setAppearance";
      payload: EditorAppearance;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setSlashSearchLanguage";
      payload: { language: ResolvedSlashSearchLanguage };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setVimMode";
      payload: { enabled: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setCommandShortcuts";
      payload: MarkdownCommandShortcuts;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setInsertShortcuts";
      payload: MarkdownInsertShortcuts;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setFontSize";
      payload: { fontSize: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setReadOnly";
      payload: { readOnly: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setMode";
      payload: { mode: EditorMode };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "setImageAssets";
      payload: {
        assets: ImageAssetMap;
        /**
         * `true` (default) replaces the iframe's whole asset map — the
         * parent sends the complete set for the current document. `false`
         * merges a single newly resolved asset so a partial push (e.g. right
         * after an image insert) does not drop already-loaded images.
         */
        replace?: boolean;
      };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "requestSnapshot";
      payload: { requestId: number };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "assetResolved";
      payload: {
        requestId: number;
        reference: string;
        dataUrl?: string;
        error?: string;
      };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "linkSearchResults";
      payload: {
        requestId: number;
        query: string;
        filter?: EditorLinkFilter;
        results: EditorLinkCandidate[];
      };
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "destroy" }
) &
  EditorProtocolMessage;

/** iframe → parent */
export type EditorToParentMessage = (
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "rangeEditSnapshot";
      payload: { requestId: number; value: string | null };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "rangeEditCommitted";
      payload: { requestId: number; applied: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "applyResult";
      payload: { requestId: number; applied: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "composition" | "agentInputProtection";
      payload: { active: boolean };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "viewState";
      payload: DocumentViewState;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "suggestionAction";
      payload: { rev: number; action: EditorSuggestionAction };
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "ready" }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "outline";
      payload: { items: EditorOutlineItem[]; activeID: string | null };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "outlineActive";
      payload: { activeID: string | null };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "change";
      payload: {
        rev: number;
        changes: EditorDocChange[];
        deletedImages?: string[];
      };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "snapshot";
      payload: {
        requestId: number;
        rev: number;
        value: string;
        /** Exact statistics for this snapshot value, reusable by the parent. */
        stats: EditorStats;
      };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "resolveAsset";
      payload: { requestId: number; reference: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "linkSearch";
      payload: { requestId: number; query: string; filter?: EditorLinkFilter };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "openLink";
      payload: { href: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "linkHover";
      payload: LinkHoverTarget | null;
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "textSelection";
      payload: EditorTextSelection | null;
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "save" }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "palette";
      payload: { kind: EditorPaletteKind };
    }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "importImage" }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "insertAnnotations" }
  | { source: typeof EDITOR_MESSAGE_SOURCE; type: "insertTable" }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "imageDebug";
      payload: { event: string; details?: Record<string, unknown> };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "pasteImage";
      payload: { bytes: ArrayBuffer; mimeType: string; name: string };
    }
  | {
      source: typeof EDITOR_MESSAGE_SOURCE;
      type: "error";
      payload: { message: string };
    }
) &
  EditorProtocolMessage;

export function isEditorProtocolMessageForChannel(
  data: unknown,
  channel: string,
): data is EditorToParentMessage {
  return (
    isEditorProtocolMessage(data) &&
    (data as EditorProtocolMessage).channel === channel
  );
}

export function isEditorProtocolMessage(
  data: unknown,
): data is ParentToEditorMessage | EditorToParentMessage {
  if (!data || typeof data !== "object") return false;
  const msg = data as { source?: string; type?: string };
  if (msg.source !== EDITOR_MESSAGE_SOURCE || typeof msg.type !== "string") {
    return false;
  }
  return isLinkMessagePayloadValid(data as Record<string, unknown>);
}

function isCommandShortcutPayload(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    MARKDOWN_COMMAND_ACTIONS.every((action) => {
      const binding = (value as Record<string, unknown>)[action];
      return (
        typeof binding === "string" &&
        isMarkdownCommandShortcut(action, binding)
      );
    })
  );
}

function isInsertShortcutPayload(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    MARKDOWN_INSERT_COMMANDS.every(
      (command) =>
        typeof (value as Record<string, unknown>)[command] === "string",
    )
  );
}

function isLinkMessagePayloadValid(data: Record<string, unknown>): boolean {
  if (data.type === "setCommandShortcuts")
    return isCommandShortcutPayload(data.payload);
  if (data.type === "setInsertShortcuts")
    return isInsertShortcutPayload(data.payload);
  if (data.type === "init" || data.type === "setTopInset") {
    const payload = data.payload as {
      topInset?: unknown;
      annotationInsertion?: unknown;
      tableInsertion?: unknown;
      insertShortcuts?: unknown;
      commandShortcuts?: unknown;
      appearance?: { style?: unknown };
      vimMode?: unknown;
    } | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      (payload.annotationInsertion === undefined ||
        typeof payload.annotationInsertion === "boolean") &&
      (payload.tableInsertion === undefined ||
        typeof payload.tableInsertion === "boolean") &&
      (payload.commandShortcuts === undefined ||
        isCommandShortcutPayload(payload.commandShortcuts)) &&
      (payload.insertShortcuts === undefined ||
        isInsertShortcutPayload(payload.insertShortcuts)) &&
      (payload.appearance?.style === undefined ||
        isMarkdownStyle(payload.appearance.style)) &&
      (payload.vimMode === undefined || typeof payload.vimMode === "boolean") &&
      ((data.type === "init" && payload.topInset === undefined) ||
        (typeof payload.topInset === "number" &&
          Number.isFinite(payload.topInset) &&
          payload.topInset >= 0))
    );
  }
  if (data.type === "change") {
    const payload = data.payload as Record<string, unknown> | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      Number.isInteger(payload.rev) &&
      Array.isArray(payload.changes) &&
      payload.changes.every(validDocChange) &&
      (payload.deletedImages === undefined ||
        (Array.isArray(payload.deletedImages) &&
          payload.deletedImages.every((source) => typeof source === "string")))
    );
  }
  if (
    data.type === "importImage" ||
    data.type === "insertAnnotations" ||
    data.type === "insertTable"
  )
    return data.payload === undefined;
  if (data.type === "palette") {
    const payload = data.payload as { kind?: unknown } | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      (payload.kind === "switcher" || payload.kind === "commands")
    );
  }
  if (data.type === "reserveRangeEdit" || data.type === "releaseRangeEdit") {
    const payload = data.payload as { requestId?: unknown } | null;
    return !!payload && validRequestID(payload.requestId);
  }
  if (data.type === "commitRangeEdit") {
    const payload = data.payload as Partial<{
      requestId: number;
      change: EditorDocChange;
      undo: boolean;
    }> | null;
    return (
      !!payload &&
      validRequestID(payload.requestId) &&
      validDocChange(payload.change) &&
      typeof payload.undo === "boolean"
    );
  }
  if (data.type === "rangeEditSnapshot") {
    const payload = data.payload as {
      requestId?: unknown;
      value?: unknown;
    } | null;
    return (
      !!payload &&
      validRequestID(payload.requestId) &&
      (payload.value === null || typeof payload.value === "string")
    );
  }
  if (data.type === "rangeEditCommitted") {
    const payload = data.payload as {
      requestId?: unknown;
      applied?: unknown;
    } | null;
    return (
      !!payload &&
      validRequestID(payload.requestId) &&
      typeof payload.applied === "boolean"
    );
  }
  if (data.type === "applyIfUnchanged") {
    const payload = data.payload as Record<string, unknown> | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      validRequestID(payload.requestId) &&
      typeof payload.expected === "string" &&
      (typeof payload.value === "string" ||
        validNoteEdit(payload.value, payload.expected.length)) &&
      typeof payload.expiresAt === "number" &&
      Number.isFinite(payload.expiresAt)
    );
  }
  if (data.type === "applyResult") {
    const payload = data.payload as Record<string, unknown> | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      validRequestID(payload.requestId) &&
      typeof payload.applied === "boolean"
    );
  }
  if (data.type === "composition" || data.type === "agentInputProtection") {
    const payload = data.payload as { active?: unknown } | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      typeof payload.active === "boolean"
    );
  }
  if (data.type === "setAppearance") {
    const payload = data.payload as Partial<EditorAppearance> | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      ["system", "serif", "mono"].includes(payload.fontFamily as string) &&
      typeof payload.backgroundColor === "string" &&
      (payload.backgroundColor === "" ||
        /^#[\da-f]{6}$/i.test(payload.backgroundColor)) &&
      (payload.style === undefined || isMarkdownStyle(payload.style))
    );
  }
  if (data.type === "setVimMode") {
    const payload = data.payload as Record<string, unknown> | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      Object.keys(payload).length === 1 &&
      typeof payload.enabled === "boolean"
    );
  }
  if (data.type === "setSlashSearchLanguage") {
    const payload = data.payload as { language?: unknown } | null;
    return (
      !!payload &&
      typeof payload === "object" &&
      (payload.language === "english" || payload.language === "pinyin")
    );
  }
  if (data.type === "viewState") return validViewState(data.payload);
  if (data.type === "setPaperCitations") {
    const p = data.payload as {
      rev?: unknown;
      missing?: unknown;
      marks?: unknown;
    } | null;
    return (
      !!p &&
      validRequestID(p.rev) &&
      typeof p.missing === "string" &&
      Array.isArray(p.marks) &&
      p.marks.every(
        (m) =>
          m &&
          validRequestID(m.from) &&
          validRequestID(m.to) &&
          m.from < m.to &&
          typeof m.id === "string" &&
          (m.href === undefined ||
            (typeof m.href === "string" &&
              /^zotero:\/\/select\/(?:library|groups\/[1-9]\d*)\/items\/[A-Z0-9]{8}$/.test(
                m.href,
              ))),
      )
    );
  }
  if (data.type === "showAgentRange") {
    const p = data.payload as {
      rev?: unknown;
      range?: Partial<EditorAgentRange> | null;
    } | null;
    if (!p || !validRequestID(p.rev)) return false;
    const r = p.range;
    return (
      r === null ||
      (!!r &&
        validRequestID(r.from) &&
        validRequestID(r.to) &&
        r.from <= r.to &&
        typeof r.committed === "boolean" &&
        typeof r.follow === "boolean")
    );
  }
  if (data.type === "setAgentDraft") {
    const p = data.payload as {
      rev?: unknown;
      draft?: Partial<EditorAgentDraft> | null;
    } | null;
    if (!p || !validRequestID(p.rev)) return false;
    const d = p.draft;
    return (
      d === null ||
      (!!d &&
        validRequestID(d.from) &&
        validRequestID(d.to) &&
        d.from <= d.to &&
        typeof d.quote === "string" &&
        d.quote.length === d.to - d.from &&
        typeof d.text === "string" &&
        (d.pointer === undefined || isAgentPointer(d.pointer)) &&
        typeof d.label === "string")
    );
  }
  if (data.type === "setReviewRanges") {
    const payload = data.payload as { rev?: unknown; ranges?: unknown } | null;
    return (
      !!payload &&
      validRequestID(payload.rev) &&
      Array.isArray(payload.ranges) &&
      payload.ranges.every(
        (range) =>
          range &&
          validRequestID(range.from) &&
          validRequestID(range.to) &&
          range.from < range.to,
      )
    );
  }
  if (data.type === "setSuggestionRanges") {
    const payload = data.payload as { rev?: unknown; ranges?: unknown } | null;
    return (
      !!payload &&
      validRequestID(payload.rev) &&
      Array.isArray(payload.ranges) &&
      payload.ranges.every(
        (range) =>
          range &&
          validRequestID(range.from) &&
          validRequestID(range.to) &&
          range.from <= range.to &&
          typeof range.id === "string" &&
          typeof range.label === "string" &&
          typeof range.before === "string" &&
          typeof range.editable === "boolean" &&
          typeof range.acceptLabel === "string" &&
          typeof range.rejectLabel === "string" &&
          Array.isArray(range.candidates) &&
          range.candidates.every(
            (candidate: unknown) =>
              !!candidate &&
              typeof candidate === "object" &&
              "id" in candidate &&
              typeof candidate.id === "string" &&
              "replacement" in candidate &&
              typeof candidate.replacement === "string" &&
              "reason" in candidate &&
              typeof candidate.reason === "string" &&
              "warning" in candidate &&
              typeof candidate.warning === "string",
          ),
      )
    );
  }
  if (data.type === "suggestionAction") {
    const payload = data.payload as {
      rev?: unknown;
      action?: Partial<EditorSuggestionAction>;
    } | null;
    return (
      !!payload &&
      validRequestID(payload.rev) &&
      typeof payload.action?.suggestionID === "string" &&
      typeof payload.action.candidateID === "string" &&
      (payload.action.action === "accept" || payload.action.action === "reject")
    );
  }
  if (data.type === "textSelection") {
    if (data.payload === null) return true;
    const payload = data.payload as Partial<EditorTextSelection> | undefined;
    const rect = payload?.rect;
    return (
      !!payload &&
      typeof payload === "object" &&
      typeof payload.rev === "number" &&
      Number.isSafeInteger(payload.rev) &&
      payload.rev >= 0 &&
      typeof payload.from === "number" &&
      Number.isSafeInteger(payload.from) &&
      payload.from >= 0 &&
      typeof payload.to === "number" &&
      Number.isSafeInteger(payload.to) &&
      payload.to > payload.from &&
      typeof payload.text === "string" &&
      payload.text.trim().length > 0 &&
      payload.text.length === payload.to - payload.from &&
      !!rect &&
      typeof rect === "object" &&
      [rect.left, rect.top, rect.right, rect.bottom].every(
        (value) => typeof value === "number" && Number.isFinite(value),
      ) &&
      rect.right >= rect.left &&
      rect.bottom >= rect.top
    );
  }
  if (data.type === "linkHover") {
    if (data.payload === null) return true;
    const payload = data.payload as Partial<LinkHoverTarget> | undefined;
    const rect = payload?.rect;
    return (
      !!payload &&
      typeof payload === "object" &&
      typeof payload.href === "string" &&
      payload.href.length > 0 &&
      payload.href.length <= 4096 &&
      !!rect &&
      typeof rect === "object" &&
      [rect.left, rect.top, rect.right, rect.bottom].every(
        (value) => typeof value === "number" && Number.isFinite(value),
      ) &&
      rect.right >= rect.left &&
      rect.bottom >= rect.top
    );
  }
  if (data.type === "openLink") {
    const payload = data.payload;
    return (
      !!payload &&
      typeof payload === "object" &&
      typeof (payload as { href?: unknown }).href === "string" &&
      (payload as { href: string }).href.length > 0 &&
      (payload as { href: string }).href.length <= 4096
    );
  }
  if (data.type === "linkSearch") {
    const payload = data.payload as {
      requestId?: unknown;
      query?: unknown;
      filter?: unknown;
    };
    return (
      !!payload &&
      typeof payload === "object" &&
      validRequestID(payload.requestId) &&
      typeof payload.query === "string" &&
      payload.query.length <= 512 &&
      (payload.filter === undefined || isEditorLinkFilter(payload.filter))
    );
  }
  if (data.type === "linkSearchResults") {
    const payload = data.payload as {
      requestId?: unknown;
      query?: unknown;
      filter?: unknown;
      results?: unknown;
    };
    return (
      !!payload &&
      typeof payload === "object" &&
      validRequestID(payload.requestId) &&
      typeof payload.query === "string" &&
      payload.query.length <= 512 &&
      (payload.filter === undefined || isEditorLinkFilter(payload.filter)) &&
      Array.isArray(payload.results) &&
      payload.results.length <= 24 &&
      payload.results.every(isEditorLinkCandidate)
    );
  }
  return true;
}

function validDocChange(value: unknown): value is EditorDocChange {
  const change = value as Partial<EditorDocChange> | null;
  return (
    !!change &&
    validRequestID(change.from) &&
    validRequestID(change.to) &&
    change.to >= change.from &&
    typeof change.insert === "string"
  );
}

function validNoteEdit(value: unknown, length: number) {
  const edit = value as Partial<EditorNoteEdit> | null;
  if (!edit) return false;
  const { frontmatter, body } = edit;
  if (
    frontmatter !== null &&
    (!validDocChange(frontmatter) || frontmatter.to > length)
  )
    return false;
  if (body === undefined) return frontmatter !== null;
  return (
    !!body &&
    typeof body.text === "string" &&
    validRequestID(body.start) &&
    body.start <= length &&
    (!frontmatter || (frontmatter.from === 0 && frontmatter.to === body.start))
  );
}

function validRequestID(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isEditorLinkFilter(value: unknown): value is EditorLinkFilter {
  return (
    value === "all" ||
    value === "regular" ||
    value === "notes-attachments" ||
    value === "open"
  );
}

export function isEditorLinkIcon(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 512) return false;
  const prefix = value.startsWith("chrome://zotero/skin/")
    ? "chrome://zotero/skin/"
    : `chrome://${config.addonRef}/content/icons/`;
  if (!value.startsWith(prefix)) return false;
  const path = value.slice(prefix.length);
  return (
    /^[A-Za-z0-9_/@.-]+\.(?:svg|png)$/.test(path) &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

function isEditorLinkCandidate(value: unknown): value is EditorLinkCandidate {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EditorLinkCandidate>;
  const reference =
    typeof candidate.href === "string"
      ? parseDocumentLink(candidate.href)
      : null;
  const zoteroHrefMatchesCandidate =
    reference !== null &&
    reference.key === candidate.key &&
    ((candidate.groupID === undefined && reference.scope === "library") ||
      (typeof candidate.groupID === "number" &&
        reference.scope === "group" &&
        reference.groupID === candidate.groupID));
  const fileReference =
    typeof candidate.href === "string" ? parseNoteLink(candidate.href) : null;
  const fileHrefMatchesCandidate =
    candidate.kind === "markdown" &&
    typeof candidate.filename === "string" &&
    candidate.filename.length > 0 &&
    candidate.filename.length <= 1000 &&
    typeof candidate.key === "string" &&
    /^[A-Za-z0-9]{8}$/.test(candidate.key) &&
    fileReference?.target ===
      portableNoteFilename({
        filename: candidate.filename,
        key: candidate.key,
      }) &&
    fileReference.heading === candidate.heading;
  return (
    typeof candidate.key === "string" &&
    /^[A-Za-z0-9]{8}$/.test(candidate.key) &&
    typeof candidate.libraryID === "number" &&
    Number.isSafeInteger(candidate.libraryID) &&
    candidate.libraryID > 0 &&
    (candidate.groupID === undefined ||
      (typeof candidate.groupID === "number" &&
        Number.isSafeInteger(candidate.groupID) &&
        candidate.groupID > 0)) &&
    typeof candidate.title === "string" &&
    candidate.title.length > 0 &&
    candidate.title.length <= 1000 &&
    (candidate.kindLabel === undefined ||
      (typeof candidate.kindLabel === "string" &&
        candidate.kindLabel.length > 0 &&
        candidate.kindLabel.length <= 100)) &&
    (candidate.author === undefined ||
      (typeof candidate.author === "string" &&
        candidate.author.trim().length > 0 &&
        candidate.author.length <= 200)) &&
    (candidate.icon === undefined || isEditorLinkIcon(candidate.icon)) &&
    (candidate.kind === "markdown" ||
      candidate.kind === "canvas" ||
      candidate.kind === "regular" ||
      candidate.kind === "note" ||
      candidate.kind === "attachment") &&
    typeof candidate.href === "string" &&
    candidate.href.length <= 4096 &&
    (candidate.filename === undefined ||
      (typeof candidate.filename === "string" &&
        candidate.filename.length > 0 &&
        candidate.filename.length <= 1000)) &&
    (candidate.heading === undefined ||
      (typeof candidate.heading === "string" &&
        candidate.heading.length <= 1000)) &&
    (zoteroHrefMatchesCandidate || fileHrefMatchesCandidate)
  );
}

/** CodeMirror counts one character per line break, including in CRLF files. */
export function toEditorText(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

/** Apply non-overlapping original-document changes from last to first. */
export function applyDocChanges(
  value: string,
  changes: readonly EditorDocChange[],
): string {
  let next = value;
  for (let index = changes.length - 1; index >= 0; index--) {
    const change = changes[index];
    next = next.slice(0, change.from) + change.insert + next.slice(change.to);
  }
  return next;
}

/** Exact UTF-16 chars, LF lines and Chinese-character/whitespace word counts. */
export function computeStats(text: string): EditorStats {
  return {
    chars: text.length,
    lines: countLines(text),
    words: countWords(text),
  };
}

function countLines(text: string): number {
  if (!text) return 1;
  let n = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) n++;
  }
  return n;
}

function countWords(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  const cjk = t.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  const rest = t
    .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return (cjk?.length || 0) + rest.length;
}
