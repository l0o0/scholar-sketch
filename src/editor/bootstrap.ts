import { vim } from "@replit/codemirror-vim";
import {
  reportAgentInput,
  agentNavigation,
  agentWidgetBusy,
  clearAgentOverlays,
  agentCommittedDecorations,
  agentDraftDecorations,
  showAgentDraft,
  showAgentRange,
} from "./agent-draft";
import { markdownAgentDraftCss } from "../modules/markdown/agent-draft-display";
import { showSuggestions, suggestionDecorations } from "./suggestion-widgets";
import {
  MARKDOWN_COMMAND_ACTIONS,
  defaultMarkdownCommandShortcuts,
  markdownCommandBindings,
  markdownCommandAllowsUnmodified,
  type MarkdownCommandAction,
  type MarkdownCommandShortcuts,
} from "../modules/markdown/markdown-command-shortcuts";
import type { EditorAppearance } from "../modules/markdown/editor-protocol";
import {
  createLinkCompletionPopup,
  DEFAULT_LINK_LABELS,
  type LinkCompletionPopup,
} from "./link-completion";
import {
  activeSlashQuery,
  createSlashCommandPopup,
  DEFAULT_SLASH_LABELS,
  type SlashCommandID,
  type SlashCommandPopup,
  type SlashQuery,
} from "./slash-commands";
import { frontmatterBounds } from "../modules/markdown/note-lines";
import { tableInsertTemplate } from "../modules/markdown/insert-template";
import {
  wrapSelectionTransaction,
  prefixLinesTransaction,
} from "./format-commands";
import { editorTableLabels } from "./table-config";
import { editorMermaidLabels } from "./live-preview/mermaid";
import { openEditorLink } from "./link-target";
import { editorLinkHover } from "./link-hover";
import { editorTextSelection } from "./text-selection";
import { pdfSelectionInput } from "./pdf-selection";
import {
  normalizeFontFamily,
  normalizeBackgroundColor,
  type ResolvedSlashSearchLanguage,
} from "../modules/markdown/preferences";
import { validViewState } from "../modules/markdown/editor-view-state";
import {
  keyboardShortcutKeyBinding,
  MARKDOWN_INSERT_COMMANDS,
  DEFAULT_MARKDOWN_INSERT_SHORTCUTS,
  markdownInsertKeyBinding,
  type MarkdownInsertShortcuts,
} from "../modules/markdown/shortcut";
/**
 * iframe-side entry: runs CodeMirror 6 inside a clean Web document.
 * Communicates with the parent Zotero tab via postMessage.
 *
 * This file is bundled into chrome://.../editor/editor.js and runs in a
 * real browser document (not the Zotero plugin sandbox). DOM types apply.
 */
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import {
  Annotation,
  EditorState,
  Compartment,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  Decoration,
  type DecorationSet,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  runScopeHandlers,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentMore,
  indentLess,
  isolateHistory,
  redo,
  undo,
} from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { GFM } from "@lezer/markdown";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  syntaxTree,
} from "@codemirror/language";
import {
  searchKeymap,
  highlightSelectionMatches,
  openSearchPanel,
  findNext,
  findPrevious,
} from "@codemirror/search";
import {
  EDITOR_MESSAGE_SOURCE,
  EDITOR_PROTOCOL_VERSION,
  computeStats,
  isEditorProtocolMessage,
  type EditorDocChange,
  type EditorNoteEdit,
  type EditorInitPayload,
  type EditorLinkCandidate,
  type EditorLinkFilter,
  type EditorLinkLabels,
  type EditorSlashLabels,
  type EditorMode,
  type EditorOutlineItem,
  type EditorSurface,
  type ImageAssetMap,
  type EditorTheme,
  type ParentToEditorMessage,
} from "../modules/markdown/editor-protocol";
import { clampOutlinePosition, extractEditorOutline } from "./outline";
import { formatNoteLink } from "../modules/markdown/note-links";
import {
  resolvedSyntaxTheme,
  codeSyntaxHighlighting,
  editorThemeExtension,
} from "./theme";
import { resolveCodeMirrorLanguage } from "./code-languages";
import { imageDebug } from "./image-debug";
import { deletedImage, imageControls } from "./image-controls";
import { MAX_IMAGE_BYTES } from "../modules/markdown/images/model";
import {
  livePreviewWhen,
  parseInlineL2,
  setLiveImageAssets,
  setLiveTableCellEdit,
  setLiveTableSelection,
} from "./live-preview";
import { forgetLiveAsset, rememberLiveAsset } from "./live-preview/assets";
import { tableKeymap } from "./table";
import {
  activateTableCellByIndex,
  interpretCellKey,
  isInsideSelector,
  planCellInput,
  planCellNavigation,
  remapActiveCell,
  TABLE_CELL_ACTIVATE_EVENT,
  TABLE_CELL_COMMIT_EVENT,
  TABLE_CELL_INPUT_EVENT,
  TABLE_CELL_NAVIGATE_EVENT,
  type TableCellActivateDetail,
  type TableCellEditTarget,
  type TableCellInputDetail,
  type TableCellNavigateDetail,
} from "./table-cell-edit";
import {
  isTableHandleClick,
  remapTableSelection,
  sameTableSelection,
  type TableSelection,
} from "./table-selection";
import {
  planTableEdgeAction,
  TABLE_EDGE_ACTION_EVENT,
  type TableEdgeActionDetail,
} from "./table-edge-actions";
import {
  planTableMoveColumnTo,
  planTableMoveRowTo,
  planTableOperation,
  planTableSelectionOperation,
  tableTargetAt,
  type TableAction,
  type TableSelectionAction,
} from "./table-operations";
import {
  createTableContextMenu,
  tableMenuItems,
  type TableContextMenu,
  type TableMenuAction,
} from "./table-menu";

import {
  paperCitationDecorations,
  showPaperCitations,
} from "./paper-citations";

const themeCompartment = new Compartment();
const topInsetCompartment = new Compartment();
const readOnlyCompartment = new Compartment();
const editorEditableCompartment = new Compartment();
const liveCompartment = new Compartment();
const guttersCompartment = new Compartment();
const modeAttrCompartment = new Compartment();
const insertShortcutsCompartment = new Compartment();
const commandShortcutsCompartment = new Compartment();
const vimCompartment = new Compartment();

const fromParentAnnotation = Annotation.define<boolean>();
const committedRangeAnnotation = Annotation.define<boolean>();
let reservedRangeEdit: { requestId: number; view: EditorView } | undefined;

type TableDragKind = "row" | "column";

interface TableDragSession {
  kind: TableDragKind;
  tableFrom: number;
  fromIndex: number;
  targetIndex: number;
  pointerId: number;
  handle: HTMLElement;
  startX: number;
  startY: number;
  moved: boolean;
}

interface EditorRuntime {
  view: EditorView | null;
  theme: EditorTheme;
  fontSize: number;
  appearance: EditorAppearance;
  mode: EditorMode;
  surface: EditorSurface;
  docRev: number;
  imageAssets: ImageAssetMap;
  removeImageDoubleClickListener: (() => void) | null;
  removeTableCellListeners: (() => void) | null;
  tableContextMenu: TableContextMenu | null;
  tableContextPosition: number | null;
  tableContextSelection: TableSelection;
  activeTableCell: TableCellEditTarget | null;
  tableDragSession: TableDragSession | null;
  tableSelection: TableSelection;
  outlineItems: EditorOutlineItem[];
  outlineTimer: number | null;
  outlineFrame: number | null;
  activeOutlineID: string | null;
  linkSearchRequestID: number;
  linkSearchQuery: string;
  linkSearchFrom: number | null;
  linkSearchFilter: EditorLinkFilter;
  linkLabels: EditorLinkLabels;
  linkCompletion: LinkCompletionPopup | null;
  slashLabels: EditorSlashLabels;
  slashSearchLanguage: ResolvedSlashSearchLanguage;
  slashCompletion: SlashCommandPopup | null;
  dismissedSlash: string | null;
  composing: boolean;
  annotationInsertion: boolean;
  tableInsertion: boolean;
  removeCompositionListeners: (() => void) | null;
}

const runtime: EditorRuntime = {
  view: null,
  theme: "light",
  fontSize: 14,
  appearance: { fontFamily: "system", backgroundColor: "" },
  mode: "live",
  surface: "default",
  docRev: 0,
  imageAssets: {},
  removeImageDoubleClickListener: null,
  removeTableCellListeners: null,
  tableContextMenu: null,
  tableContextPosition: null,
  tableContextSelection: null,
  activeTableCell: null,
  tableDragSession: null,
  tableSelection: null,
  outlineItems: [],
  outlineTimer: null,
  outlineFrame: null,
  activeOutlineID: null,
  linkSearchRequestID: 0,
  linkSearchQuery: "",
  linkSearchFrom: null,
  linkSearchFilter: "all",
  linkLabels: DEFAULT_LINK_LABELS,
  linkCompletion: null,
  slashLabels: DEFAULT_SLASH_LABELS,
  slashSearchLanguage: "english",
  slashCompletion: null,
  dismissedSlash: null,
  composing: false,
  annotationInsertion: false,
  tableInsertion: false,
  removeCompositionListeners: null,
};

const editorChannel =
  new URL(window.location.href).searchParams.get("channel") || "";

function editorDebug(event: string, details?: unknown) {
  const message = `[Bamboo][EditorDebug] ${event}`;
  try {
    console.log(message, details ?? "");
  } catch {
    // ignore console failures in chrome documents
  }
}

function activateImageLine(image: HTMLElement) {
  const editor = runtime.view;
  if (!editor) return false;
  const pos = Number(image.dataset.zmdImageFrom);
  if (!Number.isFinite(pos)) return false;
  const line = editor.state.doc.lineAt(pos);
  editor.dispatch({ selection: { anchor: line.from } });
  editor.focus();
  return true;
}

interface ActiveWikiQuery {
  from: number;
  to: number;
  query: string;
  label?: string;
}

function isCodeSyntaxAt(view: EditorView, position: number): boolean {
  let node: any = syntaxTree(view.state).resolveInner(position, -1);
  while (node) {
    if (/^(?:FencedCode|CodeBlock|InlineCode|CodeText)$/.test(node.name)) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

function activeWikiQuery(view: EditorView): ActiveWikiQuery | null {
  const position = view.state.selection.main.head;
  const line = view.state.doc.lineAt(position);
  if (isCodeSyntaxAt(view, position)) return null;
  const offset = position - line.from;
  const before = line.text.slice(0, offset);
  const open = before.lastIndexOf("[[");
  if (open < 0 || (open > 0 && line.text[open - 1] === "!")) return null;
  const precedingEscapes = before.slice(0, open).match(/\\+$/)?.[0].length || 0;
  if (precedingEscapes % 2 === 1) return null;
  // A completed wiki link is no longer a completion query.
  if (line.text.indexOf("]]", open + 2) >= 0) return null;
  const raw = before.slice(open + 2);
  if (raw.includes("]") || raw.includes("\n")) return null;
  // Do not activate inside inline code, including an unfinished code span.
  if (
    parseInlineL2(line.text).some(
      (range) =>
        range.kind === "code" && offset >= range.from && offset <= range.to,
    ) ||
    (before.match(/`/g)?.length || 0) % 2 === 1
  ) {
    return null;
  }
  const separator = raw.indexOf("|");
  const query = (separator < 0 ? raw : raw.slice(0, separator)).trim();
  return {
    from: line.from + open,
    to: position,
    query,
    ...(separator < 0 ? {} : { label: raw.slice(separator + 1).trim() }),
  };
}

function clearLinkCompletion() {
  runtime.linkCompletion?.destroy();
  runtime.linkCompletion = null;
  runtime.linkSearchRequestID += 1;
  runtime.linkSearchFrom = null;
  runtime.linkSearchFilter = "all";
}

function clearSlashCompletion(dismiss = false) {
  if (dismiss && runtime.view) {
    const active = activeSlashQuery(runtime.view.state);
    runtime.dismissedSlash = active ? `${active.from}:${active.query}` : null;
  }
  runtime.slashCompletion?.destroy();
  runtime.slashCompletion = null;
}

function runSlashCommand(view: EditorView, command: SlashCommandID) {
  if (runtime.view !== view || runtime.composing || view.compositionStarted)
    return;
  const query = activeSlashQuery(view.state);
  if (!query) return;
  clearSlashCompletion();
  const prefix = {
    h1: "# ",
    h2: "## ",
    h3: "### ",
    list: "- ",
    orderedList: "1. ",
    task: "- [ ] ",
    quote: "> ",
  };
  if (command in prefix) {
    prefixLineInView(view, prefix[command as keyof typeof prefix], query);
  } else if (command === "bold") wrapSelectionInView(view, "**", "**", query);
  else if (command === "italic") wrapSelectionInView(view, "*", "*", query);
  else if (command === "code") wrapSelectionInView(view, "`", "`", query);
  else if (command === "link") wrapSelectionInView(view, "[", "](url)", query);
  else if (command === "table") {
    const template = tableInsertTemplate();
    insertTextInView(
      view,
      template.text,
      template.selectionFrom,
      template.selectionTo,
      query,
    );
  } else if (command === "reference") insertTextInView(view, "[[", 2, 2, query);
  else if (command === "codeBlock")
    insertTextInView(view, "```\n\n```", 4, 4, query);
  else if (command === "divider") insertTextInView(view, "---\n", 4, 4, query);
  else if (command === "image") {
    insertTextInView(view, "", 0, 0, query);
    postToParent({ type: "importImage" });
  }
}

function updateSlashCompletion(view: EditorView) {
  if (runtime.composing || view.compositionStarted || view.state.readOnly) {
    clearSlashCompletion();
    return;
  }
  const active = activeSlashQuery(view.state);
  if (!active) {
    clearSlashCompletion();
    runtime.dismissedSlash = null;
    return;
  }
  if (runtime.dismissedSlash === `${active.from}:${active.query}`) return;
  clearLinkCompletion();
  if (!runtime.slashCompletion) {
    runtime.slashCompletion = createSlashCommandPopup({
      host: view.dom,
      contentDOM: view.contentDOM,
      labels: runtime.slashLabels,
      isComposing: () => runtime.composing || view.compositionStarted,
      anchor: () => {
        const query = activeSlashQuery(view.state);
        return query ? view.coordsAtPos(query.to) : null;
      },
      onChoose: (command) => runSlashCommand(view, command),
      onDismiss: () => clearSlashCompletion(true),
    });
  }
  runtime.slashCompletion.update(active.query, runtime.slashSearchLanguage);
}

function escapedMarkdownLabel(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

function completeLinkCandidate(candidate: EditorLinkCandidate) {
  const view = runtime.view;
  if (runtime.composing || view?.compositionStarted) return;
  const active = view && activeWikiQuery(view);
  if (!view || !active || view.state.readOnly) return;
  const label = active.label || candidate.title;
  const insert =
    candidate.kind === "markdown" && candidate.filename
      ? formatNoteLink(
          { ...candidate, filename: candidate.filename },
          { label, heading: candidate.heading },
        )
      : `[${escapedMarkdownLabel(label)}](${candidate.href})`;
  view.dispatch({
    changes: { from: active.from, to: active.to, insert },
    selection: { anchor: active.from + insert.length },
  });
  clearLinkCompletion();
  view.focus();
}

function showLinkCompletion(
  view: EditorView,
  results: readonly EditorLinkCandidate[],
  loading = false,
) {
  if (runtime.composing || view.compositionStarted || view.state.readOnly)
    return;
  if (!runtime.linkCompletion) {
    runtime.linkCompletion = createLinkCompletionPopup({
      host: view.dom,
      contentDOM: view.contentDOM,
      labels: runtime.linkLabels,
      isComposing: () => runtime.composing || view.compositionStarted,
      focusEditor: () => view.focus(),
      anchor: () => {
        const active = activeWikiQuery(view);
        return active ? view.coordsAtPos(active.to) : null;
      },
      onFilter: (filter) => {
        if (
          runtime.composing ||
          view.compositionStarted ||
          filter === runtime.linkSearchFilter
        )
          return;
        runtime.linkSearchFilter = filter;
        requestLinkSearch(view);
      },
      onChoose: completeLinkCandidate,
      onDismiss: clearLinkCompletion,
    });
  }
  runtime.linkCompletion.update(runtime.linkSearchFilter, results, loading);
}

function requestLinkSearch(view: EditorView) {
  if (runtime.composing || view.compositionStarted) return;
  const active = activeWikiQuery(view);
  if (!active || view.state.readOnly) {
    clearLinkCompletion();
    return;
  }
  if (runtime.linkSearchFrom !== active.from) runtime.linkSearchFilter = "all";
  runtime.linkSearchFrom = active.from;
  runtime.linkSearchRequestID += 1;
  const requestId = runtime.linkSearchRequestID;
  runtime.linkSearchQuery = active.query;
  showLinkCompletion(view, [], true);
  postToParent({
    type: "linkSearch",
    payload: {
      requestId,
      query: active.query,
      filter: runtime.linkSearchFilter,
    },
  });
}

function bindImageDoubleClick(host: HTMLElement) {
  runtime.removeImageDoubleClickListener?.();
  imageDebug("listener-bound", { hostID: host.id });
  let traceUntil = 0;
  let lastImageFrom: string | undefined;
  const onPointerEvent = (event: MouseEvent) => {
    const target = event.target as Element | null;
    const image = target?.closest?.(".zmd-lp-image") as HTMLElement | null;
    if (image) {
      traceUntil = Date.now() + 900;
      lastImageFrom = image.dataset.zmdImageFrom;
    } else if (Date.now() > traceUntil) {
      return;
    }
    imageDebug(`dom-${event.type}`, {
      detail: event.detail,
      target: target?.tagName,
      matchedImage: !!image,
      sourceFrom: image?.dataset.zmdImageFrom || lastImageFrom,
      className: image?.className,
    });
  };
  const onDoubleClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    const image = target?.closest?.(".zmd-lp-image") as HTMLElement | null;
    if (!image || !activateImageLine(image)) {
      imageDebug("dblclick-not-handled", {
        hasImage: !!image,
        hasView: !!runtime.view,
        target: target?.tagName,
      });
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  host.addEventListener("mousedown", onPointerEvent, true);
  host.addEventListener("pointerdown", onPointerEvent, true);
  host.addEventListener("click", onPointerEvent, true);
  host.addEventListener("dblclick", onPointerEvent, true);
  host.addEventListener("dblclick", onDoubleClick, true);
  runtime.removeImageDoubleClickListener = () => {
    host.removeEventListener("mousedown", onPointerEvent, true);
    host.removeEventListener("pointerdown", onPointerEvent, true);
    host.removeEventListener("click", onPointerEvent, true);
    host.removeEventListener("dblclick", onPointerEvent, true);
    host.removeEventListener("dblclick", onDoubleClick, true);
    runtime.removeImageDoubleClickListener = null;
  };
}

function editorEditableEffect() {
  const editable =
    !reservedRangeEdit &&
    !runtime.view?.state.readOnly &&
    !runtime.activeTableCell;
  return editorEditableCompartment.reconfigure(
    EditorView.editable.of(editable),
  );
}

function dispatchActiveTableCell(target: TableCellEditTarget | null) {
  runtime.activeTableCell = target;
  runtime.view?.dispatch({
    effects: [setLiveTableCellEdit.of(target), editorEditableEffect()],
  });
}

function setTableSelection(selection: TableSelection) {
  if (sameTableSelection(runtime.tableSelection, selection)) return;
  runtime.tableSelection = selection;
  runtime.tableContextSelection = null;
  runtime.tableContextMenu?.close();
  runtime.activeTableCell = null;
  runtime.view?.dispatch({
    effects: [
      setLiveTableSelection.of(selection),
      setLiveTableCellEdit.of(null),
      editorEditableEffect(),
    ],
  });
}

function selectionContainsTableTarget(
  selection: TableSelection,
  target: {
    tableFrom: number;
    rowIndex: number;
    columnIndex: number;
  },
) {
  if (!selection || selection.tableFrom !== target.tableFrom) return false;
  return selection.kind === "row"
    ? selection.rowIndex === target.rowIndex
    : selection.columnIndex === target.columnIndex;
}

function syncEditingCellDom(value: string, caretOffset: number) {
  const cell = runtime.view?.dom.querySelector(
    ".zmd-lp-table-cell-editing",
  ) as HTMLElement | null;
  if (!cell) return;
  if ((cell.textContent || "") !== value) cell.textContent = value;
  const selection = cell.ownerDocument.getSelection();
  const node = cell.firstChild || cell;
  const offset = Math.min(
    caretOffset,
    node.nodeType === 3 ? node.textContent?.length || 0 : 0,
  );
  const range = cell.ownerDocument.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function applyActiveCellKey(event: KeyboardEvent): boolean {
  const view = runtime.view;
  const active = runtime.activeTableCell;
  if (!view || !active) return false;
  // Navigation belongs to the configurable CodeMirror scope below.
  if (event.key === "Tab") return false;
  const intent = interpretCellKey(active.value, active.caretOffset, event.key, {
    shift: event.shiftKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    composing: event.isComposing,
  });
  if (intent.kind === "pass") return false;
  if (intent.kind === "commit") {
    dispatchActiveTableCell(null);
    return true;
  }
  if (intent.kind === "navigate") {
    const plan = planCellNavigation(view.state, active, intent.backwards);
    if (!plan) return true;
    runtime.activeTableCell = plan.active;
    view.dispatch({
      changes: plan.changes,
      selection: { anchor: plan.active.from },
      effects: [setLiveTableCellEdit.of(plan.active), editorEditableEffect()],
      scrollIntoView: true,
    });
    return true;
  }
  if (intent.kind === "caret") {
    const next = { ...active, caretOffset: intent.caretOffset };
    runtime.activeTableCell = next;
    view.dispatch({ effects: setLiveTableCellEdit.of(next) });
    syncEditingCellDom(next.value, next.caretOffset);
    return true;
  }
  const plan = planCellInput(
    view.state,
    active,
    intent.value,
    intent.caretOffset,
  );
  if (!plan) {
    dispatchActiveTableCell(null);
    return true;
  }
  runtime.activeTableCell = plan.active;
  view.dispatch({
    changes: plan.changes,
    effects: setLiveTableCellEdit.of(plan.active),
  });
  syncEditingCellDom(plan.active.value, plan.active.caretOffset);
  return true;
}

function applyTableSelectionDelete(): boolean {
  const view = runtime.view;
  const selection = runtime.tableSelection;
  if (!view || !selection) return false;
  if (view.state.readOnly) return false;
  const plan = planTableSelectionOperation(
    view.state,
    selection,
    "delete-selection",
  );
  if (!plan) return true;
  runtime.tableSelection = plan.nextTableSelection;
  runtime.tableContextSelection = null;
  runtime.activeTableCell = null;
  view.dispatch({
    changes: plan.changes,
    selection: plan.selection,
    effects: [
      setLiveTableSelection.of(plan.nextTableSelection),
      setLiveTableCellEdit.of(null),
      editorEditableEffect(),
    ],
    scrollIntoView: true,
  });
  return true;
}

function activateLiveTableCell(event: Event) {
  if (!runtime.view || runtime.view.state.readOnly) return;
  const detail = (event as CustomEvent<TableCellActivateDetail>).detail;
  const editTarget = activateTableCellByIndex(
    runtime.view.state,
    detail.tableFrom,
    detail.rowIndex,
    detail.columnIndex,
    detail.caretOffset,
  );
  if (!editTarget) return;
  if (
    runtime.activeTableCell &&
    runtime.activeTableCell.tableFrom === editTarget.tableFrom &&
    runtime.activeTableCell.rowIndex === editTarget.rowIndex &&
    runtime.activeTableCell.columnIndex === editTarget.columnIndex
  ) {
    return;
  }
  dispatchActiveTableCell(editTarget);
}

function tableDragTargetAtPoint(
  x: number,
  y: number,
  session: TableDragSession,
): number | null {
  const target = document.elementFromPoint(x, y);
  if (!target) return null;
  const line = target.closest(
    `.cm-line.zmd-lp-table-row[data-zmd-table-from="${session.tableFrom}"]`,
  ) as HTMLElement | null;
  if (!line) return null;
  if (session.kind === "row") {
    const rowIndex = Number(line.dataset.zmdTableRowIndex);
    return Number.isInteger(rowIndex) && rowIndex >= 1 ? rowIndex : null;
  }
  const handle = target.closest(
    `.zmd-lp-table-column-handle[data-zmd-table-from="${session.tableFrom}"]`,
  ) as HTMLElement | null;
  if (handle) {
    const columnIndex = Number(handle.dataset.zmdTableColumn);
    return Number.isInteger(columnIndex) ? columnIndex : null;
  }
  const cell = target.closest(".zmd-lp-table-cell") as HTMLElement | null;
  if (!cell) return null;
  const columnIndex = Number(cell.dataset.zmdTableCellColumn);
  return Number.isInteger(columnIndex) ? columnIndex : null;
}

function clearTableDragHighlight() {
  for (const element of document.querySelectorAll<HTMLElement>(
    ".zmd-lp-table-drag-source, .zmd-lp-table-drop-target",
  )) {
    element.classList.remove(
      "zmd-lp-table-drag-source",
      "zmd-lp-table-drop-target",
    );
  }
}

function applyTableDragHighlight(session: TableDragSession) {
  clearTableDragHighlight();
  const lines = document.querySelectorAll<HTMLElement>(
    `.cm-line.zmd-lp-table-row[data-zmd-table-from="${session.tableFrom}"]`,
  );
  for (const line of lines) {
    const rowIndex = Number(line.dataset.zmdTableRowIndex);
    const rowSource = session.kind === "row" && rowIndex === session.fromIndex;
    const rowTarget =
      session.kind === "row" &&
      session.targetIndex !== session.fromIndex &&
      rowIndex === session.targetIndex;
    if (rowSource) line.classList.add("zmd-lp-table-drag-source");
    if (rowTarget) line.classList.add("zmd-lp-table-drop-target");
    for (const cell of line.querySelectorAll<HTMLElement>(
      ".zmd-lp-table-cell",
    )) {
      const columnIndex = Number(cell.dataset.zmdTableCellColumn);
      const columnSource =
        session.kind === "column" && columnIndex === session.fromIndex;
      const columnTarget =
        session.kind === "column" &&
        session.targetIndex !== session.fromIndex &&
        columnIndex === session.targetIndex;
      if (rowSource || columnSource) {
        cell.classList.add("zmd-lp-table-drag-source");
      } else if (rowTarget || columnTarget) {
        cell.classList.add("zmd-lp-table-drop-target");
      }
    }
  }
}

function onTableDragMove(event: PointerEvent) {
  const session = runtime.tableDragSession;
  if (!session || event.pointerId !== session.pointerId) return;
  if (!session.moved) {
    if (
      isTableHandleClick(
        session.startX,
        session.startY,
        event.clientX,
        event.clientY,
      )
    ) {
      return;
    }
    session.moved = true;
    applyTableDragHighlight(session);
  }
  const targetIndex = tableDragTargetAtPoint(
    event.clientX,
    event.clientY,
    session,
  );
  if (targetIndex == null || targetIndex === session.targetIndex) return;
  session.targetIndex = targetIndex;
  applyTableDragHighlight(session);
}

function onTableDragEnd(event: PointerEvent) {
  const session = runtime.tableDragSession;
  if (!session || event.pointerId !== session.pointerId) return;
  document.removeEventListener("pointermove", onTableDragMove);
  document.removeEventListener("pointerup", onTableDragEnd);
  document.removeEventListener("pointercancel", onTableDragEnd);
  try {
    session.handle.releasePointerCapture?.(session.pointerId);
  } catch {
    // ignore
  }
  runtime.tableDragSession = null;
  clearTableDragHighlight();

  if (event.type === "pointercancel" || !runtime.view) return;
  if (!session.moved) {
    setTableSelection(
      session.kind === "row"
        ? {
            kind: "row",
            tableFrom: session.tableFrom,
            rowIndex: session.fromIndex,
          }
        : {
            kind: "column",
            tableFrom: session.tableFrom,
            columnIndex: session.fromIndex,
          },
    );
    return;
  }
  const targetIndex = tableDragTargetAtPoint(
    event.clientX,
    event.clientY,
    session,
  );
  if (targetIndex == null) return;
  if (targetIndex === session.fromIndex) {
    setTableSelection(
      session.kind === "row"
        ? {
            kind: "row",
            tableFrom: session.tableFrom,
            rowIndex: session.fromIndex,
          }
        : {
            kind: "column",
            tableFrom: session.tableFrom,
            columnIndex: session.fromIndex,
          },
    );
    return;
  }
  const plan =
    session.kind === "row"
      ? planTableMoveRowTo(
          runtime.view.state,
          session.tableFrom,
          session.fromIndex,
          targetIndex,
        )
      : planTableMoveColumnTo(
          runtime.view.state,
          session.tableFrom,
          session.fromIndex,
          targetIndex,
        );
  if (!plan) return;
  const selection: TableSelection =
    session.kind === "row"
      ? {
          kind: "row",
          tableFrom: session.tableFrom,
          rowIndex: targetIndex,
        }
      : {
          kind: "column",
          tableFrom: session.tableFrom,
          columnIndex: targetIndex,
        };
  runtime.tableSelection = selection;
  runtime.activeTableCell = null;
  runtime.view.dispatch({
    changes: plan.changes,
    selection: plan.selection,
    effects: [
      setLiveTableCellEdit.of(null),
      setLiveTableSelection.of(selection),
      editorEditableEffect(),
    ],
    scrollIntoView: true,
  });
}

function cancelTableDrag() {
  if (!runtime.tableDragSession) return;
  document.removeEventListener("pointermove", onTableDragMove);
  document.removeEventListener("pointerup", onTableDragEnd);
  document.removeEventListener("pointercancel", onTableDragEnd);
  runtime.tableDragSession = null;
  clearTableDragHighlight();
}

function startTableDrag(event: PointerEvent): boolean {
  const target = event.target as Element | null;
  const handle = target?.closest?.(
    "[data-zmd-table-drag]",
  ) as HTMLElement | null;
  if (!handle || !runtime.view || runtime.view.state.readOnly) return false;
  const kind = handle.dataset.zmdTableDrag as TableDragKind | undefined;
  if (kind !== "row" && kind !== "column") return false;
  const tableFrom = Number(handle.dataset.zmdTableFrom);
  const fromIndex = Number(
    kind === "row" ? handle.dataset.zmdTableRow : handle.dataset.zmdTableColumn,
  );
  if (!Number.isInteger(tableFrom) || !Number.isInteger(fromIndex))
    return false;
  if (kind === "row" && fromIndex < 1) return false;

  const session: TableDragSession = {
    kind,
    tableFrom,
    fromIndex,
    targetIndex: fromIndex,
    pointerId: event.pointerId,
    handle,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
  };
  runtime.tableDragSession = session;
  try {
    handle.setPointerCapture?.(event.pointerId);
  } catch {
    // ignore
  }
  document.addEventListener("pointermove", onTableDragMove);
  document.addEventListener("pointerup", onTableDragEnd);
  document.addEventListener("pointercancel", onTableDragEnd);
  event.preventDefault();
  return true;
}

function bindTableCellEditing(host: HTMLElement) {
  runtime.removeTableCellListeners?.();
  const onInput = (event: Event) => {
    if (
      !runtime.view ||
      !runtime.activeTableCell ||
      runtime.view.state.readOnly
    )
      return;
    const detail = (event as CustomEvent<TableCellInputDetail>).detail;
    const plan = planCellInput(
      runtime.view.state,
      runtime.activeTableCell,
      detail.value,
      detail.caretOffset,
    );
    if (!plan) {
      dispatchActiveTableCell(null);
      return;
    }
    runtime.activeTableCell = plan.active;
    runtime.view.dispatch({
      changes: plan.changes,
      effects: setLiveTableCellEdit.of(plan.active),
    });
  };
  const onCommit = () => dispatchActiveTableCell(null);
  const onNavigate = (event: Event) => {
    if (!runtime.view || !runtime.activeTableCell) return;
    const detail = (event as CustomEvent<TableCellNavigateDetail>).detail;
    const plan = planCellNavigation(
      runtime.view.state,
      runtime.activeTableCell,
      detail.backwards,
    );
    if (!plan) return;
    runtime.activeTableCell = plan.active;
    runtime.view.dispatch({
      changes: plan.changes,
      selection: { anchor: plan.active.from },
      effects: setLiveTableCellEdit.of(plan.active),
      scrollIntoView: true,
    });
  };
  const onEdgeAction = (event: Event) => {
    if (!runtime.view || runtime.view.state.readOnly) return;
    const detail = (event as CustomEvent<TableEdgeActionDetail>).detail;
    const plan = planTableEdgeAction(
      runtime.view.state,
      detail.position,
      detail.action,
    );
    if (!plan) return;
    const nextState = runtime.view.state.update({
      changes: plan.changes,
    }).state;
    const nextActive = remapActiveCell(nextState, plan.target);
    runtime.activeTableCell = nextActive;
    runtime.view.dispatch({
      changes: plan.changes,
      selection: plan.selection,
      effects: setLiveTableCellEdit.of(nextActive),
      scrollIntoView: true,
    });
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button === 2) return;
    if (isInsideSelector(event, "[data-zmd-table-drag]")) return;
    if (isInsideSelector(event, ".zmd-lp-table-edge-action")) return;
    if (isInsideSelector(event, ".zmd-table-context-menu")) return;
    const insideCell = isInsideSelector(event, ".zmd-lp-table-cell");
    if (runtime.tableSelection) setTableSelection(null);
    if (insideCell) return;
    if (!runtime.activeTableCell) return;
    dispatchActiveTableCell(null);
  };
  const onDragHandlePointerDown = (event: PointerEvent) => {
    startTableDrag(event);
  };
  host.addEventListener(TABLE_CELL_ACTIVATE_EVENT, activateLiveTableCell);
  host.addEventListener(TABLE_CELL_INPUT_EVENT, onInput);
  host.addEventListener(TABLE_CELL_COMMIT_EVENT, onCommit);
  host.addEventListener(TABLE_CELL_NAVIGATE_EVENT, onNavigate);
  host.addEventListener(TABLE_EDGE_ACTION_EVENT, onEdgeAction);
  host.addEventListener("pointerdown", onDragHandlePointerDown);
  document.addEventListener("pointerdown", onPointerDown, true);
  runtime.removeTableCellListeners = () => {
    host.removeEventListener(TABLE_CELL_ACTIVATE_EVENT, activateLiveTableCell);
    host.removeEventListener(TABLE_CELL_INPUT_EVENT, onInput);
    host.removeEventListener(TABLE_CELL_COMMIT_EVENT, onCommit);
    host.removeEventListener(TABLE_CELL_NAVIGATE_EVENT, onNavigate);
    host.removeEventListener(TABLE_EDGE_ACTION_EVENT, onEdgeAction);
    host.removeEventListener("pointerdown", onDragHandlePointerDown);
    document.removeEventListener("pointerdown", onPointerDown, true);
    runtime.removeTableCellListeners = null;
  };
}

function forwardImageFile(files: File[], event: Event) {
  if (!runtime.view || runtime.view.state.readOnly) return false;
  const file = files.find((candidate) => candidate.type.startsWith("image/"));
  if (!file) return false;
  event.preventDefault();
  if (file.size > MAX_IMAGE_BYTES) {
    postToParent({
      type: "error",
      payload: { message: "图片不能超过 15 MB" },
    });
    return true;
  }
  void file.arrayBuffer().then(
    (bytes) => {
      postToParent({
        type: "pasteImage",
        payload: {
          bytes,
          mimeType: file.type,
          name: file.name || "image",
        },
      });
    },
    (error) => {
      postToParent({
        type: "error",
        payload: { message: String(error) },
      });
    },
  );
  return true;
}

let viewStateTimer: ReturnType<typeof setTimeout> | undefined;

function bindComposition(view: EditorView) {
  let endTimer: number | undefined;
  const start = () => {
    window.clearTimeout(endTimer);
    if (runtime.composing) return;
    runtime.composing = true;
    view.plugin(agentNavigation)?.stop();
    clearTimeout(viewStateTimer);
    if (runtime.outlineTimer != null) {
      window.clearTimeout(runtime.outlineTimer);
      runtime.outlineTimer = null;
    }
    if (runtime.outlineFrame != null) {
      window.cancelAnimationFrame(runtime.outlineFrame);
      runtime.outlineFrame = null;
    }
    clearLinkCompletion();
    clearSlashCompletion();
    runtime.linkSearchRequestID += 1;
    postToParent({ type: "composition", payload: { active: true } });
  };
  const end = () => {
    window.clearTimeout(endTimer);
    if (!runtime.composing) return;
    // CodeMirror consumes pending native mutations after compositionend.
    // Notify the parent only afterwards so its title/save work sees the
    // committed text. Never dispatch or replace editor DOM in this event.
    endTimer = window.setTimeout(() => {
      endTimer = undefined;
      if (runtime.view !== view) return;
      runtime.composing = false;
      view.plugin(agentNavigation)?.refreshInput();
      if (!view.compositionStarted) clearAgentOverlays(view);
      postToParent({ type: "composition", payload: { active: false } });
      scheduleOutlineUpdate(view);
      scheduleViewState(view);
      if (view.hasFocus) {
        requestLinkSearch(view);
        updateSlashCompletion(view);
      }
    }, 0);
  };
  // Capture also covers editable table cells whose widgets handle events
  // themselves. Blur releases our background-work guard if the end event is
  // lost; ownership of the native IME session stays with the browser.
  view.dom.addEventListener("compositionstart", start, true);
  view.dom.addEventListener("compositionend", end, true);
  view.dom.addEventListener("blur", end, true);
  runtime.removeCompositionListeners = () => {
    window.clearTimeout(endTimer);
    view.dom.removeEventListener("compositionstart", start, true);
    view.dom.removeEventListener("compositionend", end, true);
    view.dom.removeEventListener("blur", end, true);
    if (runtime.composing) {
      runtime.composing = false;
      postToParent({ type: "composition", payload: { active: false } });
    }
    runtime.removeCompositionListeners = null;
  };
}

function scheduleViewState(view: EditorView) {
  clearTimeout(viewStateTimer);
  viewStateTimer = setTimeout(() => {
    if (runtime.view !== view || runtime.composing) return;
    postToParent({
      type: "viewState",
      payload: {
        anchor: view.state.selection.main.anchor,
        head: view.state.selection.main.head,
        scrollTop: view.scrollDOM.scrollTop,
      },
    });
  }, 200);
}

function postToParent(message: {
  type:
    | "ready"
    | "outline"
    | "outlineActive"
    | "change"
    | "applyResult"
    | "rangeEditSnapshot"
    | "rangeEditCommitted"
    | "agentInputProtection"
    | "composition"
    | "viewState"
    | "snapshot"
    | "resolveAsset"
    | "linkSearch"
    | "openLink"
    | "linkHover"
    | "textSelection"
    | "suggestionAction"
    | "save"
    | "palette"
    | "importImage"
    | "insertAnnotations"
    | "insertTable"
    | "error"
    | "pasteImage"
    | "imageDebug";
  payload?: unknown;
}) {
  window.parent?.postMessage(
    {
      source: EDITOR_MESSAGE_SOURCE,
      channel: editorChannel,
      v: EDITOR_PROTOCOL_VERSION,
      ...message,
    },
    "*",
  );
}

function activeOutlineAtScrollThreshold(
  view: EditorView,
  items: readonly EditorOutlineItem[],
): string | null {
  if (!items.length) return null;
  const { scrollDOM } = view;
  if (
    scrollDOM.scrollTop + scrollDOM.clientHeight >=
    scrollDOM.scrollHeight - 2
  ) {
    return items.at(-1)?.id ?? null;
  }
  const rect = scrollDOM.getBoundingClientRect();
  const threshold = rect.top + rect.height * 0.5;
  let active = items[0].id;
  for (const item of items) {
    const headingTop = view.documentTop + view.lineBlockAt(item.from).top;
    if (headingTop > threshold) break;
    active = item.id;
  }
  return active;
}

function publishOutline(view: EditorView) {
  runtime.outlineTimer = null;
  if (runtime.view !== view || runtime.composing) return;
  const items = extractEditorOutline(view.state);
  const activeID = activeOutlineAtScrollThreshold(view, items);
  runtime.outlineItems = items;
  runtime.activeOutlineID = activeID;
  postToParent({ type: "outline", payload: { items, activeID } });
}

function scheduleOutlineUpdate(view: EditorView, immediate = false) {
  if (runtime.outlineTimer != null) {
    window.clearTimeout(runtime.outlineTimer);
    runtime.outlineTimer = null;
  }
  if (runtime.composing) return;
  if (immediate) {
    publishOutline(view);
    return;
  }
  runtime.outlineTimer = window.setTimeout(() => publishOutline(view), 100);
}

function publishActiveOutline(view: EditorView) {
  if (runtime.composing) return;
  const activeID = activeOutlineAtScrollThreshold(view, runtime.outlineItems);
  if (activeID === runtime.activeOutlineID) return;
  runtime.activeOutlineID = activeID;
  postToParent({ type: "outlineActive", payload: { activeID } });
}

function scheduleActiveOutline(view: EditorView) {
  if (runtime.outlineFrame != null) return;
  runtime.outlineFrame = window.requestAnimationFrame(() => {
    runtime.outlineFrame = null;
    if (runtime.view === view) publishActiveOutline(view);
  });
}

function guttersForMode(mode: EditorMode): Extension {
  if (mode === "source") {
    return [lineNumbers(), highlightActiveLineGutter(), foldGutter()];
  }
  return [];
}

function modeUiForMode(mode: EditorMode): Extension {
  return EditorView.editorAttributes.of({
    class: mode === "live" ? "zmd-mode-live" : "zmd-mode-source",
  });
}

function topInsetExtension(topInset: number): Extension {
  return [
    pdfSelectionInput(() => runtime.composing),
    EditorView.theme({
      "&": { "--zmd-editor-top-inset": `${topInset}px` },
    }),
    // Content padding protects the first line; scroll margins also protect
    // caret navigation, search results, and outline jumps later in the document.
    EditorView.scrollMargins.of(() => ({ top: topInset })),
  ];
}

function insertShortcutExtension(
  shortcuts: MarkdownInsertShortcuts,
): Extension {
  return keymap.of(
    MARKDOWN_INSERT_COMMANDS.flatMap((command) => {
      const key = markdownInsertKeyBinding(shortcuts[command]);
      if (!key) return [];
      return [
        {
          key,
          win:
            markdownInsertKeyBinding(shortcuts[command], "Win32") ?? undefined,
          scope: "insert",
          run: (view: EditorView) => {
            if (command === "annotation") {
              if (!runtime.annotationInsertion) return false;
              postToParent({ type: "insertAnnotations" });
            } else if (command === "table") {
              if (!runtime.tableInsertion) return false;
              postToParent({ type: "insertTable" });
            } else if (command === "image") {
              postToParent({ type: "importImage" });
            } else if (command === "task") {
              prefixLineInView(view, "- [ ] ");
            } else {
              wrapSelectionInView(view, "`", "`");
            }
            return true;
          },
        },
      ];
    }),
  );
}

function runMarkdownCommand(
  action: MarkdownCommandAction,
  view: EditorView,
): boolean {
  if (runtime.composing || view.compositionStarted) return false;
  if (action === "save") {
    postToParent({ type: "save" });
    return true;
  }
  if (action === "find") return openSearchPanel(view);
  if (action === "findNext") return findNext(view);
  if (action === "findPrevious") return findPrevious(view);
  if (view.state.readOnly) return true;
  if (action === "tableNext" || action === "tablePrevious") {
    const backwards = action === "tablePrevious";
    if (runtime.activeTableCell) {
      const plan = planCellNavigation(
        view.state,
        runtime.activeTableCell,
        backwards,
      );
      if (plan) {
        runtime.activeTableCell = plan.active;
        view.dispatch({
          changes: plan.changes,
          selection: { anchor: plan.active.from },
          effects: [
            setLiveTableCellEdit.of(plan.active),
            editorEditableEffect(),
          ],
          scrollIntoView: true,
        });
      }
      return true;
    }
    return tableKeymap[backwards ? 1 : 0].run!(view);
  }
  if (action === "indent" || action === "unindent") {
    if (
      runtime.activeTableCell ||
      tableTargetAt(view.state, view.state.selection.main.head)
    )
      return false;
    return action === "indent" ? indentMore(view) : indentLess(view);
  }
  if (action === "undo") return undo(view);
  if (action === "redo") return redo(view);
  if (action === "bold") wrapSelectionInView(view, "**", "**");
  else if (action === "italic") wrapSelectionInView(view, "*", "*");
  else if (action === "link") wrapSelectionInView(view, "[", "](url)");
  else prefixLineInView(view, `${"#".repeat(Number(action.slice(1)))} `);
  return true;
}

function commandShortcutExtension(
  shortcuts: MarkdownCommandShortcuts,
): Extension {
  return keymap.of(
    MARKDOWN_COMMAND_ACTIONS.flatMap((action) =>
      markdownCommandBindings(action, shortcuts).flatMap((raw) => {
        const key = keyboardShortcutKeyBinding(raw);
        if (!key) return [];
        const readCommand = [
          "save",
          "find",
          "findNext",
          "findPrevious",
        ].includes(action);
        return [
          {
            key,
            win: keyboardShortcutKeyBinding(raw, "Win32") ?? undefined,
            // Auxiliary inputs own their selections. Formatting stays in the
            // document; cells receive navigation and non-writing commands only.
            scope: `markdown-command${readCommand ? " search-panel table-navigation" : action === "tableNext" || action === "tablePrevious" ? " table-navigation" : ""}`,
            preventDefault: !markdownCommandAllowsUnmodified(action),
            run: (view: EditorView) => runMarkdownCommand(action, view),
          },
        ];
      }),
    ),
  );
}

const setReviewDecorations = StateEffect.define<DecorationSet>();
const reviewDecorations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setReviewDecorations)) return effect.value;
    }
    return value.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});
const reviewMark = Decoration.mark({ class: "zmd-review-anchor" });

/** Vim key bindings with a status line for pending commands and `:` input. */
function vimExtension(enabled: boolean): Extension {
  return enabled ? vim({ status: true }) : [];
}

function buildExtensions(
  init: EditorInitPayload,
  disableLivePreview = false,
): Extension[] {
  runtime.theme = init.theme;
  runtime.fontSize = init.fontSize;
  runtime.appearance = {
    fontFamily: normalizeFontFamily(init.appearance?.fontFamily),
    backgroundColor: normalizeBackgroundColor(init.appearance?.backgroundColor),
    style: init.appearance?.style,
  };
  runtime.mode = init.mode === "source" ? "source" : "live";
  runtime.surface = init.surface === "sidebar" ? "sidebar" : "default";
  runtime.annotationInsertion = init.annotationInsertion === true;
  runtime.tableInsertion = init.tableInsertion === true;

  return [
    // Vim reads keys before every other keymap, as its docs require.
    vimCompartment.of(vimExtension(init.vimMode === true)),
    editorLinkHover((payload) => postToParent({ type: "linkHover", payload })),
    editorTextSelection({
      getRevision: () => runtime.docRev,
      isComposing: () => runtime.composing,
      publish: (payload) => postToParent({ type: "textSelection", payload }),
    }),
    topInsetCompartment.of(topInsetExtension(init.topInset ?? 0)),
    guttersCompartment.of(guttersForMode(runtime.mode)),
    highlightActiveLine(),
    drawSelection(),
    dropCursor(),
    history(),
    EditorState.transactionFilter.of((transaction) =>
      reservedRangeEdit &&
      transaction.docChanged &&
      !transaction.annotation(committedRangeAnnotation)
        ? []
        : transaction,
    ),
    imageControls(init.imageLabels),
    editorTableLabels.of(init.tableLabels ?? {}),
    init.mermaidLabels ? editorMermaidLabels.of(init.mermaidLabels) : [],
    bracketMatching(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    markdown({
      extensions: GFM,
      codeLanguages: resolveCodeMirrorLanguage,
    }),
    Prec.highest(
      keymap.of([
        {
          any(_view, event) {
            if (
              runtime.tableSelection &&
              (event.key === "Delete" || event.key === "Backspace")
            ) {
              return applyTableSelectionDelete();
            }
            if (!runtime.activeTableCell) return false;
            if (isInsideSelector(event, ".zmd-lp-table-cell-editing")) {
              return false;
            }
            return applyActiveCellKey(event);
          },
        },
      ]),
    ),
    keymap.of([
      // The configurable scope owns these commands, including their old aliases.
      ...defaultKeymap.filter(
        (binding) =>
          binding.key !== "Mod-i" &&
          binding.run !== indentMore &&
          binding.run !== indentLess,
      ),
      ...searchKeymap.filter(
        (binding) =>
          binding.run !== openSearchPanel &&
          binding.run !== findNext &&
          binding.run !== findPrevious,
      ),
      ...historyKeymap.filter(
        (binding) => binding.run !== undo && binding.run !== redo,
      ),
      ...foldKeymap,
    ]),
    commandShortcutsCompartment.of(
      commandShortcutExtension(
        init.commandShortcuts ?? defaultMarkdownCommandShortcuts(),
      ),
    ),
    // Fixed, like Obsidian. Settings reserve these keys, so no user binding
    // can collide, and the host owns both pickers. A handled key is
    // prevented; a declined one reaches Zotero unchanged.
    keymap.of(
      (
        [
          ["Mod-o", "switcher"],
          ["Mod-p", "commands"],
        ] as const
      ).map(([key, kind]) => ({
        key,
        scope: "markdown-command search-panel table-navigation",
        run: (view: EditorView) => {
          // The PDF sidebar has no pickers; leave the key to Zotero there.
          if (
            runtime.surface === "sidebar" ||
            runtime.composing ||
            view.compositionStarted
          )
            return false;
          postToParent({ type: "palette", payload: { kind } });
          return true;
        },
      })),
    ),
    insertShortcutsCompartment.of(
      insertShortcutExtension(
        init.insertShortcuts ?? DEFAULT_MARKDOWN_INSERT_SHORTCUTS,
      ),
    ),
    themeCompartment.of([
      editorThemeExtension(
        init.theme,
        init.fontSize,
        runtime.mode,
        runtime.surface,
        runtime.appearance,
      ),
      codeSyntaxHighlighting(
        resolvedSyntaxTheme(init.theme, runtime.appearance, runtime.mode),
      ),
    ]),
    liveCompartment.of(
      disableLivePreview ? [] : livePreviewWhen(runtime.mode === "live"),
    ),
    modeAttrCompartment.of(modeUiForMode(runtime.mode)),
    readOnlyCompartment.of(EditorState.readOnly.of(!!init.readOnly)),
    editorEditableCompartment.of(EditorView.editable.of(!init.readOnly)),
    reviewDecorations,
    agentDraftDecorations,
    agentCommittedDecorations,
    agentNavigation,
    agentWidgetBusy.of(() => !!runtime.activeTableCell || runtime.composing),
    reportAgentInput.of((active) =>
      postToParent({ type: "agentInputProtection", payload: { active } }),
    ),
    paperCitationDecorations,
    suggestionDecorations,
    EditorView.baseTheme({
      ".zmd-review-anchor": {
        backgroundColor: "color-mix(in srgb, #e3aa32 28%, transparent)",
        textDecoration: "underline dotted #ba7f17",
        textUnderlineOffset: "3px",
      },
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && runtime.tableSelection) {
        const hasSelectionEffect = update.transactions.some((transaction) =>
          transaction.effects.some((effect) =>
            effect.is(setLiveTableSelection),
          ),
        );
        if (!hasSelectionEffect) {
          const nextSelection = remapTableSelection(
            update.state,
            runtime.tableSelection,
            update.changes,
          );
          if (!sameTableSelection(runtime.tableSelection, nextSelection)) {
            runtime.tableSelection = nextSelection;
            const view = update.view;
            queueMicrotask(() => {
              if (
                runtime.view === view &&
                sameTableSelection(runtime.tableSelection, nextSelection)
              ) {
                view.dispatch({
                  effects: setLiveTableSelection.of(nextSelection),
                });
              }
            });
          }
        }
      }
      if (update.docChanged && runtime.activeTableCell) {
        const hasActiveEffect = update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(setLiveTableCellEdit)),
        );
        if (!hasActiveEffect) {
          runtime.activeTableCell = remapActiveCell(
            update.state,
            runtime.activeTableCell,
            update.changes.mapPos(runtime.activeTableCell.tableFrom, 1),
          );
        }
      }
      if (update.viewportChanged) scheduleActiveOutline(update.view);
      if (update.viewportChanged || update.selectionSet)
        scheduleViewState(update.view);
      if (update.docChanged || update.selectionSet) {
        requestLinkSearch(update.view);
        if (
          update.transactions.some((transaction) =>
            transaction.annotation(fromParentAnnotation),
          )
        )
          clearSlashCompletion(true);
        else updateSlashCompletion(update.view);
      }
      if (!update.docChanged) return;
      scheduleOutlineUpdate(update.view);
      if (
        update.transactions.some((transaction) =>
          transaction.annotation(fromParentAnnotation),
        )
      ) {
        return;
      }
      runtime.tableContextMenu?.close();
      runtime.docRev += 1;
      const changes: EditorDocChange[] = [];
      update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        changes.push({ from: fromA, to: toA, insert: inserted.toString() });
      });
      postToParent({
        type: "change",
        payload: {
          rev: runtime.docRev,
          changes,
          deletedImages: update.transactions.flatMap((transaction) => {
            const source = transaction.annotation(deletedImage);
            return source === undefined ? [] : [source];
          }),
        },
      });
    }),
    Prec.high(
      EditorView.domEventHandlers({
        keydown(event, view) {
          if (
            runtime.composing ||
            view.compositionStarted ||
            event.isComposing ||
            event.keyCode === 229 ||
            event.repeat
          )
            return false;
          // Accepted custom bindings precede CodeMirror's ordinary defaults.
          // Its platform matcher preserves AltGr input without a keyCode fallback.
          return (
            runScopeHandlers(
              view,
              event,
              isInsideSelector(event, ".cm-search")
                ? "search-panel"
                : runtime.activeTableCell
                  ? "table-navigation"
                  : "markdown-command",
            ) ||
            (!view.state.readOnly &&
              !runtime.activeTableCell &&
              !isInsideSelector(event, ".cm-search") &&
              runScopeHandlers(view, event, "insert"))
          );
        },
      }),
    ),
    EditorView.domEventHandlers({
      contextmenu(event, editorView) {
        const target = event.target as Element | null;
        const liveCell = target?.closest?.(
          ".zmd-lp-table-cell",
        ) as HTMLElement | null;
        const widgetPosition = liveCell
          ? Number(liveCell.dataset.zmdTableCellFrom)
          : NaN;
        const position = Number.isFinite(widgetPosition)
          ? widgetPosition
          : editorView.posAtCoords({ x: event.clientX, y: event.clientY });
        if (position == null) return false;
        const tableTarget = tableTargetAt(editorView.state, position);
        if (!tableTarget || !runtime.tableContextMenu) return false;
        const selectedTarget = selectionContainsTableTarget(
          runtime.tableSelection,
          tableTarget,
        );
        if (runtime.tableSelection && !selectedTarget) {
          setTableSelection(null);
        }
        const contextSelection = selectedTarget ? runtime.tableSelection : null;
        runtime.tableContextPosition = position;
        runtime.tableContextSelection = contextSelection;
        runtime.tableContextMenu.open(
          event.clientX,
          event.clientY,
          tableMenuItems(
            tableTarget,
            editorView.state.readOnly,
            contextSelection,
            editorView.state.facet(editorTableLabels),
          ),
        );
        event.preventDefault();
        return true;
      },
      dblclick(event) {
        const target = event.target as Element | null;
        const image = target?.closest?.(".zmd-lp-image") as HTMLElement | null;
        if (!image || !activateImageLine(image)) return false;
        event.preventDefault();
        return true;
      },
      mousedown(event, editorView) {
        return openEditorLink(event as MouseEvent, editorView, (href) => {
          postToParent({ type: "openLink", payload: { href } });
        });
      },
      paste(event) {
        return forwardImageFile([...(event.clipboardData?.files || [])], event);
      },
      dragover(event, view) {
        if (
          view.state.readOnly ||
          !Array.from(event.dataTransfer?.types ?? []).includes("Files")
        )
          return false;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        return true;
      },
      drop(event) {
        return forwardImageFile([...(event.dataTransfer?.files || [])], event);
      },
    }),
  ];
}

function applyMode(mode: EditorMode) {
  if (!runtime.view) return;
  clearLinkCompletion();
  runtime.mode = mode === "source" ? "source" : "live";
  runtime.view.dispatch({
    effects: [
      liveCompartment.reconfigure(livePreviewWhen(runtime.mode === "live")),
      guttersCompartment.reconfigure(guttersForMode(runtime.mode)),
      modeAttrCompartment.reconfigure(modeUiForMode(runtime.mode)),
      themeCompartment.reconfigure([
        editorThemeExtension(
          runtime.theme,
          runtime.fontSize,
          runtime.mode,
          runtime.surface,
          runtime.appearance,
        ),
        codeSyntaxHighlighting(
          resolvedSyntaxTheme(runtime.theme, runtime.appearance, runtime.mode),
        ),
      ]),
    ],
  });
}

function wrapSelectionInView(
  v: EditorView,
  before: string,
  after: string,
  query?: SlashQuery,
) {
  const transaction = wrapSelectionTransaction(v.state, before, after, query);
  if (!transaction) return;
  v.dispatch(transaction);
  v.focus();
}

function applyNoteEdit(
  view: EditorView,
  source: string,
  { frontmatter, body }: EditorNoteEdit,
) {
  // Resolve the live selection after the snapshot check. Both edits use
  // original offsets, metadata first when both start at zero in a blank note.
  const edits = frontmatter ? [frontmatter] : [];
  let cursor: number | undefined;
  if (body) {
    const selection = view.state.selection.main;
    const { start, text } = body;
    const from = Math.max(selection.from, start);
    cursor = Math.max(selection.to, from);
    // At the start of a plain note, protect a thematic break from becoming
    // YAML. After existing metadata, its closing delimiter may lack a newline.
    const first = source.startsWith("\uFEFF") ? 1 : 0;
    const needsBreak =
      from === start &&
      (start === first
        ? !frontmatter && frontmatterBounds(text + source.slice(cursor))
        : source[start - 1] !== "\n");
    edits.push({ from, to: cursor, insert: needsBreak ? "\n" + text : text });
  }
  const changes = view.state.changes(edits);
  if (changes.empty) return;
  view.dispatch({
    changes,
    selection:
      cursor === undefined ? undefined : { anchor: changes.mapPos(cursor, 1) },
    annotations: isolateHistory.of("full"),
    userEvent: "input.replace",
    scrollIntoView: !!body,
  });
  if (body) view.focus();
}

function insertTextInView(
  v: EditorView,
  text: string,
  selectionFrom = text.length,
  selectionTo = selectionFrom,
  query?: SlashQuery,
) {
  const { from, to } = query ?? v.state.selection.main;
  v.dispatch({
    changes: { from, to, insert: text },
    selection: {
      anchor: from + selectionFrom,
      head: from + selectionTo,
    },
    annotations: query ? isolateHistory.of("full") : undefined,
  });
  v.focus();
}

function prefixLineInView(v: EditorView, prefix: string, query?: SlashQuery) {
  const transaction = prefixLinesTransaction(v.state, prefix, query);
  if (!transaction) return;
  v.dispatch(transaction);
  v.focus();
}

function isTableSelectionAction(
  action: TableMenuAction,
): action is TableSelectionAction {
  return (
    action === "clear-selection" ||
    action === "delete-selection" ||
    action === "align-selection-default" ||
    action === "align-selection-left" ||
    action === "align-selection-center" ||
    action === "align-selection-right"
  );
}

function dispatchTableSelectionAction(
  selection: TableSelection,
  action: TableSelectionAction,
) {
  const view = runtime.view;
  if (!view || !selection || view.state.readOnly) return;
  const plan = planTableSelectionOperation(view.state, selection, action);
  if (!plan) return;
  runtime.tableSelection = plan.nextTableSelection;
  runtime.tableContextSelection = null;
  runtime.activeTableCell = null;
  view.dispatch({
    changes: plan.changes,
    selection: plan.selection,
    effects: [
      setLiveTableSelection.of(plan.nextTableSelection),
      setLiveTableCellEdit.of(null),
      editorEditableEffect(),
    ],
    scrollIntoView: true,
  });
  view.focus();
}

function createOrResetEditor(init: EditorInitPayload) {
  editorDebug("init-received", {
    channel: editorChannel,
    mode: init.mode,
    surface: init.surface,
    docLength: init.doc?.length ?? 0,
  });
  const host = document.getElementById("editor-root");
  if (!host) {
    postToParent({
      type: "error",
      payload: { message: "Missing #editor-root" },
    });
    return;
  }

  if (runtime.view) {
    runtime.removeCompositionListeners?.();
    if (runtime.outlineTimer != null) {
      window.clearTimeout(runtime.outlineTimer);
      runtime.outlineTimer = null;
    }
    runtime.removeImageDoubleClickListener?.();
    clearLinkCompletion();
    clearSlashCompletion();
    runtime.removeTableCellListeners?.();
    cancelTableDrag();
    runtime.activeTableCell = null;
    runtime.tableSelection = null;
    runtime.tableContextSelection = null;
    runtime.tableContextMenu?.destroy();
    runtime.tableContextMenu = null;
    runtime.tableContextPosition = null;
    runtime.view.destroy();
    runtime.view = null;
  }

  runtime.docRev = 0;
  // Bump rather than reset: an in-flight response from a previous document
  // must never match the first request of this freshly initialized editor.
  runtime.linkSearchRequestID += 1;
  runtime.linkSearchQuery = "";
  runtime.linkSearchFrom = null;
  runtime.linkSearchFilter = "all";
  runtime.linkLabels = { ...DEFAULT_LINK_LABELS, ...init.linkLabels };
  runtime.slashLabels = { ...DEFAULT_SLASH_LABELS, ...init.slashLabels };
  runtime.slashSearchLanguage =
    init.slashSearchLanguage === "pinyin" ? "pinyin" : "english";
  runtime.dismissedSlash = null;
  runtime.imageAssets = {};
  runtime.tableSelection = null;
  runtime.tableContextSelection = null;
  let state: EditorState;
  try {
    editorDebug("state-create-start");
    state = EditorState.create({
      doc: init.doc ?? "",
      extensions: buildExtensions(init),
    });
    editorDebug("state-create-complete");
    runtime.view = new EditorView({ state, parent: host });
    editorDebug("view-create-complete", {
      mode: runtime.mode,
      docLength: runtime.view.state.doc.length,
    });
  } catch (error) {
    editorDebug("live-init-failed", {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    runtime.view?.destroy();
    runtime.view = null;
    postToParent({
      type: "error",
      payload: {
        message: `Live Preview initialization failed; using Source mode: ${
          error instanceof Error ? error.message : String(error)
        }`,
      },
    });
    const fallbackInit = { ...init, mode: "source" as const };
    runtime.mode = "source";
    state = EditorState.create({
      doc: fallbackInit.doc ?? "",
      extensions: buildExtensions(fallbackInit, true),
    });
    runtime.view = new EditorView({ state, parent: host });
    editorDebug("source-fallback-complete", {
      docLength: runtime.view.state.doc.length,
    });
  }
  bindComposition(runtime.view);
  const viewState = init.viewState;
  if (validViewState(viewState)) {
    runtime.view.dispatch({
      selection: {
        anchor: Math.min(viewState.anchor, runtime.view.state.doc.length),
        head: Math.min(viewState.head, runtime.view.state.doc.length),
      },
    });
    const view = runtime.view;
    view.requestMeasure({
      read: () => viewState.scrollTop,
      write: (value) => {
        view.scrollDOM.scrollTop = value;
      },
    });
  }
  runtime.view.scrollDOM.addEventListener(
    "scroll",
    () => {
      if (runtime.view) scheduleViewState(runtime.view);
    },
    { passive: true },
  );
  runtime.tableContextMenu = createTableContextMenu({
    document,
    parent: runtime.view.dom,
    onAction: (action: TableMenuAction) => {
      if (!runtime.view) return;
      if (isTableSelectionAction(action)) {
        dispatchTableSelectionAction(runtime.tableContextSelection, action);
        return;
      }
      if (runtime.tableContextPosition == null || runtime.view.state.readOnly)
        return;
      const target = tableTargetAt(
        runtime.view.state,
        runtime.tableContextPosition,
      );
      if (!target) return;
      const plan = planTableOperation(
        runtime.view.state,
        target,
        action as TableAction,
      );
      if (!plan) return;
      const nextState = runtime.view.state.update({
        changes: plan.changes,
      }).state;
      const nextActive = runtime.activeTableCell
        ? remapActiveCell(nextState, plan.target)
        : null;
      runtime.activeTableCell = nextActive;
      runtime.view.dispatch({
        changes: plan.changes,
        selection: plan.selection,
        effects: setLiveTableCellEdit.of(nextActive),
        scrollIntoView: true,
      });
      runtime.view.focus();
    },
  });
  bindImageDoubleClick(host);
  bindTableCellEditing(host);
  scheduleOutlineUpdate(runtime.view, true);
}

function handleParentMessage(data: ParentToEditorMessage) {
  editorDebug("parent-message", { type: data.type, channel: editorChannel });
  switch (data.type) {
    case "init":
      reservedRangeEdit = undefined;
      createOrResetEditor(data.payload);
      break;
    case "setValue": {
      if (!runtime.view) return;
      const value = data.payload.value;
      runtime.view.dispatch({
        changes: {
          from: 0,
          to: runtime.view.state.doc.length,
          insert: value,
        },
        annotations: fromParentAnnotation.of(true),
      });
      break;
    }
    case "reserveRangeEdit": {
      const { requestId } = data.payload;
      const view = runtime.view;
      let value: string | null = null;
      if (
        view &&
        !reservedRangeEdit &&
        !runtime.composing &&
        !view.compositionStarted &&
        !runtime.activeTableCell
      ) {
        reservedRangeEdit = { requestId, view };
        view.dispatch({ effects: editorEditableEffect() });
        value = view.state.doc.toString();
      }
      postToParent({
        type: "rangeEditSnapshot",
        payload: { requestId, value },
      });
      break;
    }
    case "commitRangeEdit": {
      const { requestId, change, undo } = data.payload;
      const view = runtime.view;
      let applied = false;
      if (
        view &&
        reservedRangeEdit?.view === view &&
        reservedRangeEdit.requestId === requestId &&
        change.to <= view.state.doc.length
      ) {
        const expected = view.state.doc.replace(
          change.from,
          change.to,
          view.state.toText(change.insert),
        );
        view.dispatch({
          changes: change,
          annotations: [
            committedRangeAnnotation.of(true),
            undo
              ? isolateHistory.of("full")
              : Transaction.addToHistory.of(false),
          ],
        });
        applied = view.state.doc.eq(expected);
      }
      postToParent({
        type: "rangeEditCommitted",
        payload: { requestId, applied },
      });
      break;
    }
    case "releaseRangeEdit":
      if (reservedRangeEdit?.requestId === data.payload.requestId) {
        reservedRangeEdit = undefined;
        runtime.view?.dispatch({ effects: editorEditableEffect() });
      }
      break;
    case "applyIfUnchanged": {
      const view = runtime.view;
      const { requestId, expected, value, expiresAt } = data.payload;
      let applied = false;
      if (
        view &&
        !reservedRangeEdit &&
        !runtime.composing &&
        !view.compositionStarted &&
        !view.state.readOnly &&
        (!runtime.activeTableCell ||
          typeof value === "string" ||
          !value.body) &&
        Date.now() < expiresAt &&
        view.state.doc.toString() === expected
      ) {
        try {
          if (typeof value !== "string") {
            applyNoteEdit(view, expected, value);
          } else if (value !== expected) {
            // Deliberately use the normal change channel so saving and undo
            // see the edit only after the iframe has accepted the comparison.
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: value },
              userEvent: "input.replace",
            });
          }
          applied = true;
        } catch {
          applied = false;
        }
      }
      postToParent({ type: "applyResult", payload: { requestId, applied } });
      break;
    }
    case "replaceRange": {
      if (!runtime.view) return;
      // Clamp against the current document: the parent computes these
      // positions from its echoed mirror, which can lag the live buffer
      // during fast typing — an out-of-range dispatch would throw inside
      // CodeMirror and the title sync would fail silently.
      const docLength = runtime.view.state.doc.length;
      const from = data.payload.from;
      const to = data.payload.to;
      if (!Number.isFinite(from) || !Number.isFinite(to)) return;
      const safeFrom = Math.max(0, Math.min(Math.trunc(from), docLength));
      const safeTo = Math.max(safeFrom, Math.min(Math.trunc(to), docLength));
      runtime.view.dispatch({
        changes: { from: safeFrom, to: safeTo, insert: data.payload.insert },
      });
      break;
    }
    case "insertText": {
      if (!runtime.view) return;
      insertTextInView(
        runtime.view,
        data.payload.text,
        data.payload.selectionFrom,
        data.payload.selectionTo,
      );
      break;
    }
    case "command": {
      if (!runtime.view) return;
      if (data.payload.command === "find") openSearchPanel(runtime.view);
      else (data.payload.command === "undo" ? undo : redo)(runtime.view);
      break;
    }
    case "wrapSelection": {
      if (!runtime.view) return;
      wrapSelectionInView(
        runtime.view,
        data.payload.before,
        data.payload.after ?? data.payload.before,
      );
      break;
    }
    case "prefixLine": {
      if (!runtime.view) return;
      prefixLineInView(runtime.view, data.payload.prefix);
      break;
    }
    case "setSuggestionRanges": {
      const view = runtime.view;
      const { rev, ranges } = data.payload;
      if (!view || rev !== runtime.docRev) return;
      view.dispatch({
        effects: showSuggestions(view.state.doc, ranges, (action) =>
          postToParent({ type: "suggestionAction", payload: { rev, action } }),
        ),
      });
      break;
    }
    case "setPaperCitations": {
      if (runtime.view && data.payload.rev === runtime.docRev)
        showPaperCitations(
          runtime.view,
          data.payload.marks,
          data.payload.missing,
        );
      break;
    }
    case "showAgentRange": {
      const view = runtime.view;
      if (!view) break;
      if (data.payload.range === null) view.plugin(agentNavigation)?.stop();
      else if (
        !runtime.composing &&
        !runtime.activeTableCell &&
        data.payload.rev === runtime.docRev
      )
        showAgentRange(view, data.payload.range);
      break;
    }
    case "setAgentDraft": {
      const view = runtime.view;
      if (
        !view ||
        data.payload.rev !== runtime.docRev ||
        runtime.composing ||
        view.compositionStarted ||
        runtime.activeTableCell
      )
        break;
      const draft = view.plugin(agentNavigation)?.active
        ? null
        : data.payload.draft;
      if (draft || view.state.field(agentDraftDecorations).size)
        view.dispatch({ effects: showAgentDraft(view.state.doc, draft) });
      break;
    }
    case "setReviewRanges": {
      const view = runtime.view;
      if (!view || data.payload.rev !== runtime.docRev) return;
      const ranges = data.payload.ranges
        .filter(({ to }) => to <= view.state.doc.length)
        .map(({ from, to }) => reviewMark.range(from, to));
      view.dispatch({
        effects: setReviewDecorations.of(Decoration.set(ranges, true)),
      });
      break;
    }
    case "revealPosition": {
      if (!runtime.view) return;
      const position = clampOutlinePosition(
        data.payload.position,
        runtime.view.state.doc.length,
      );
      if (position == null) return;
      runtime.view.dispatch({
        selection: { anchor: position },
        effects: EditorView.scrollIntoView(position, {
          y: "start",
          yMargin: 24,
        }),
      });
      runtime.view.focus();
      break;
    }
    case "requestSnapshot": {
      if (!runtime.view) return;
      const value = runtime.view.state.doc.toString();
      postToParent({
        type: "viewState",
        payload: {
          anchor: runtime.view.state.selection.main.anchor,
          head: runtime.view.state.selection.main.head,
          scrollTop: runtime.view.scrollDOM.scrollTop,
        },
      });
      postToParent({
        type: "snapshot",
        payload: {
          requestId: data.payload.requestId,
          rev: runtime.docRev,
          value,
          stats: computeStats(value),
        },
      });
      break;
    }
    case "focus":
      runtime.view?.focus();
      break;
    case "requestMeasure":
      runtime.view?.requestMeasure();
      break;
    case "setTopInset":
      runtime.view?.dispatch({
        effects: topInsetCompartment.reconfigure(
          topInsetExtension(data.payload.topInset),
        ),
      });
      break;
    case "setTheme": {
      if (!runtime.view) return;
      runtime.theme = data.payload.theme;
      runtime.view.dispatch({
        effects: themeCompartment.reconfigure([
          editorThemeExtension(
            runtime.theme,
            runtime.fontSize,
            runtime.mode,
            runtime.surface,
            runtime.appearance,
          ),
          codeSyntaxHighlighting(
            resolvedSyntaxTheme(
              runtime.theme,
              runtime.appearance,
              runtime.mode,
            ),
          ),
        ]),
      });
      break;
    }
    case "setAppearance": {
      if (!runtime.view) return;
      runtime.appearance = data.payload;
      runtime.view.dispatch({
        effects: themeCompartment.reconfigure([
          editorThemeExtension(
            runtime.theme,
            runtime.fontSize,
            runtime.mode,
            runtime.surface,
            runtime.appearance,
          ),
          codeSyntaxHighlighting(
            resolvedSyntaxTheme(
              runtime.theme,
              runtime.appearance,
              runtime.mode,
            ),
          ),
        ]),
      });
      break;
    }
    case "setVimMode": {
      runtime.view?.dispatch({
        effects: vimCompartment.reconfigure(vimExtension(data.payload.enabled)),
      });
      break;
    }
    case "setSlashSearchLanguage": {
      runtime.slashSearchLanguage = data.payload.language;
      if (runtime.view && runtime.slashCompletion)
        updateSlashCompletion(runtime.view);
      break;
    }
    case "setCommandShortcuts": {
      runtime.view?.dispatch({
        effects: commandShortcutsCompartment.reconfigure(
          commandShortcutExtension(data.payload),
        ),
      });
      break;
    }
    case "setInsertShortcuts": {
      runtime.view?.dispatch({
        effects: insertShortcutsCompartment.reconfigure(
          insertShortcutExtension(data.payload),
        ),
      });
      break;
    }
    case "setFontSize": {
      if (!runtime.view) return;
      runtime.fontSize = data.payload.fontSize;
      runtime.view.dispatch({
        effects: themeCompartment.reconfigure([
          editorThemeExtension(
            runtime.theme,
            runtime.fontSize,
            runtime.mode,
            runtime.surface,
            runtime.appearance,
          ),
          codeSyntaxHighlighting(
            resolvedSyntaxTheme(
              runtime.theme,
              runtime.appearance,
              runtime.mode,
            ),
          ),
        ]),
      });
      break;
    }
    case "setReadOnly": {
      if (!runtime.view) return;
      const readOnly = !!data.payload.readOnly;
      if (readOnly) {
        clearSlashCompletion();
        setTableSelection(null);
        runtime.activeTableCell = null;
      }
      runtime.view.dispatch({
        effects: [
          readOnlyCompartment.reconfigure(EditorState.readOnly.of(readOnly)),
          editorEditableCompartment.reconfigure(
            EditorView.editable.of(
              !reservedRangeEdit && !readOnly && !runtime.activeTableCell,
            ),
          ),
          setLiveTableCellEdit.of(runtime.activeTableCell),
        ],
      });
      break;
    }
    case "setMode": {
      setTableSelection(null);
      dispatchActiveTableCell(null);
      applyMode(data.payload.mode === "source" ? "source" : "live");
      break;
    }
    case "setImageAssets": {
      if (!runtime.view) return;
      // Full-set pushes (the parent sends the complete map for the current
      // document) replace the map so stale data URLs from removed references
      // do not accumulate; single-asset pushes (`replace: false`) merge.
      runtime.imageAssets = data.payload.replace
        ? { ...data.payload.assets }
        : { ...runtime.imageAssets, ...data.payload.assets };
      for (const reference of Object.keys(data.payload.assets)) {
        rememberLiveAsset(reference);
      }
      runtime.view.dispatch({
        effects: setLiveImageAssets.of(runtime.imageAssets),
      });
      break;
    }
    case "assetResolved": {
      if (!runtime.view) return;
      rememberLiveAsset(data.payload.reference);
      runtime.imageAssets = {
        ...runtime.imageAssets,
        [data.payload.reference]: {
          dataUrl: data.payload.dataUrl,
          error: data.payload.error,
        },
      };
      if (data.payload.error) {
        // Failed resolution: allow a later re-request (cooldown-bounded in
        // assets.ts) so the placeholder recovers once the file appears.
        forgetLiveAsset(data.payload.reference);
      }
      runtime.view.dispatch({
        effects: setLiveImageAssets.of(runtime.imageAssets),
      });
      break;
    }
    case "linkSearchResults": {
      if (!runtime.view) return;
      if (
        data.payload.requestId !== runtime.linkSearchRequestID ||
        data.payload.query !== runtime.linkSearchQuery ||
        (data.payload.filter || "all") !== runtime.linkSearchFilter
      )
        return;
      const active = activeWikiQuery(runtime.view);
      if (
        !active ||
        active.from !== runtime.linkSearchFrom ||
        active.query !== data.payload.query
      )
        return;
      showLinkCompletion(runtime.view, data.payload.results);
      break;
    }
    case "destroy": {
      reservedRangeEdit = undefined;
      runtime.removeCompositionListeners?.();
      if (runtime.outlineTimer != null) {
        window.clearTimeout(runtime.outlineTimer);
        runtime.outlineTimer = null;
      }
      if (runtime.outlineFrame != null) {
        window.cancelAnimationFrame(runtime.outlineFrame);
        runtime.outlineFrame = null;
      }
      runtime.outlineItems = [];
      runtime.activeOutlineID = null;
      runtime.linkSearchRequestID += 1;
      runtime.removeImageDoubleClickListener?.();
      clearLinkCompletion();
      clearSlashCompletion();
      runtime.removeTableCellListeners?.();
      cancelTableDrag();
      runtime.activeTableCell = null;
      runtime.tableSelection = null;
      runtime.tableContextSelection = null;
      runtime.tableContextMenu?.destroy();
      runtime.tableContextMenu = null;
      runtime.tableContextPosition = null;
      runtime.view?.destroy();
      runtime.view = null;
      break;
    }
    default:
      break;
  }
}

const PARENT_TO_EDITOR_TYPES = new Set([
  "init",
  "setValue",
  "applyIfUnchanged",
  "reserveRangeEdit",
  "commitRangeEdit",
  "releaseRangeEdit",
  "replaceRange",
  "insertText",
  "command",
  "wrapSelection",
  "prefixLine",
  "revealPosition",
  "setAgentDraft",
  "showAgentRange",
  "setReviewRanges",
  "setSuggestionRanges",

  "setPaperCitations",
  "focus",
  "requestMeasure",
  "setTopInset",
  "setTheme",
  "setFontSize",
  "setAppearance",
  "setSlashSearchLanguage",
  "setVimMode",
  "setInsertShortcuts",
  "setCommandShortcuts",
  "setReadOnly",
  "setMode",
  "setImageAssets",
  "requestSnapshot",
  "assetResolved",
  "linkSearchResults",
  "destroy",
]);

function onWindowMessage(event: MessageEvent) {
  editorDebug("message-received", {
    sourceIsParent: event.source === window.parent,
    sourceIsNull: event.source == null,
    type: (event.data as { type?: unknown } | null)?.type,
    channel: (event.data as { channel?: unknown } | null)?.channel,
  });
  // Only ever accept messages from the embedding parent window. Without this
  // check, any script running in the parent document context could forge
  // editor commands (setValue / destroy / ...) for a guessed channel.
  // In Zotero's privileged chrome iframe, MessageEvent.source can be null or
  // a wrapper that is not object-identical to window.parent. The channel and
  // protocol checks below remain mandatory, so accept those two valid cases.
  if (event.source != null && event.source !== window.parent) {
    editorDebug("message-rejected-source");
    return;
  }
  if (!isEditorProtocolMessage(event.data)) return;
  if (!PARENT_TO_EDITOR_TYPES.has(event.data.type)) return;
  if (event.data.channel !== editorChannel) return;
  const data = event.data as ParentToEditorMessage;
  try {
    handleParentMessage(data);
  } catch (e) {
    postToParent({
      type: "error",
      payload: {
        message: e instanceof Error ? e.message : String(e),
      },
    });
  }
}

function boot() {
  const style = document.createElement("style");
  style.textContent = markdownAgentDraftCss;
  document.head.append(style);
  editorDebug("boot", {
    readyState: document.readyState,
    channel: editorChannel,
    hasRoot: !!document.getElementById("editor-root"),
  });
  window.addEventListener("message", onWindowMessage);
  postToParent({ type: "ready" });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
