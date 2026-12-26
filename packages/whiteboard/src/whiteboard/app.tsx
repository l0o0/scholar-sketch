import {
  AgentPresenceOverlay,
  isAgentCameraMove,
  type AgentCamera,
} from "../chrome/AgentPresenceOverlay";
import type { CanvasAgentPresence } from "../model/agent-view";
import {
  applyCanvasOperations,
  CanvasOperationError,
  type CanvasAgentPreview,
} from "../model/agent-operations";
import { hasOpaqueCanvasNode } from "../model/canvas-file";
import {
  canvasNodeLinkUrl,
  createLinkCardNode,
  LINK_CARD_SIZE,
  pastedWebUrl,
} from "../model/link-card";
import { cardNoteText, linkCardToNote } from "../model/card-note";
import { canvasNodeInk, createInkNode, livePath } from "../model/ink";
import {
  FramePresentation,
  presentationFrames,
  type PresentationFrame,
} from "./frame-presentation";
import { inferAttachmentContentType } from "../model/file-attachment";
import { useCanvasAsset } from "./canvas-assets";
import { NoteEditorPinsContext, useNoteEditorPins } from "./note-preview";
import {
  canvasQuestionNode,
  canvasPlacementFrameId,
  findCanvasPlacementPositions,
  type CanvasCardAction,
  type CanvasPlacementResult,
} from "../model/questions";
import type {
  CanvasCardCommand,
  CanvasSelectionState,
} from "../model/protocol";
import { CanvasAssetReaderContext } from "./canvas-assets";
import { embedCanvasExportAssets } from "./export-assets";
import { canvasAssetReferences } from "../model/asset-references";
import { keyboardShortcutKeyBinding } from "../../../../src/modules/markdown/shortcut";
import {
  defaultWhiteboardShortcuts,
  whiteboardShortcutMatches,
  type WhiteboardShortcuts,
} from "../model/shortcuts";
import {
  selectedDocument,
  cloneSelection,
  serializeSelection,
  readSelection,
  layoutSelection,
} from "./selection";
import { editorControlTokens, THEME_TOKENS } from "../../../../src/ui/theme";
import { flushSync } from "react-dom";
import {
  FullCanvasRenderContext,
  attachCanvasHandles,
  shouldCullCanvasNodes,
  waitForCanvasPaint,
} from "./rendering";
/// <reference lib="dom" />

import {
  getNoteType,
  canvasNodeSurfaceDefaults,
  canvasNodeUiSurfaceDefaults,
  MAX_NOTE_ATTACHMENTS,
  type NoteAttachment,
  type NoteReference,
  noteReferenceHref,
  type NoteType,
} from "../model/academic";

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactElement,
  type CSSProperties,
} from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ControlButton,
  Controls,
  MiniMap,
  getBezierPath,
  MarkerType,
  Position,
  ReactFlow,
  ViewportPortal,
  addEdge,
  applyEdgeChanges,
  reconnectEdge,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type OnNodeDrag,
  type OnConnectStart,
  type OnConnectEnd,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./board.css";
import {
  createAcademicNode,
  effectiveCanvasNodeUiTextStyle,
  nativeAnnotationIdentity,
  type CanvasNode,
  type CanvasNodeKind,
  type AnnotationListSource,
  type NoteSource,
} from "../model/academic";
import { createBasicNode } from "../model/basic";
import {
  applyNodeStyle,
  copyNodeStyle,
  supportsNodeStyleTransfer,
  type CopiedNodeStyle,
} from "../model/style-transfer";
import { hasDefaultTutorialViewport } from "../model/tutorial";
import {
  demoCanvasDocument,
  emptyCanvasDocument,
  parseCanvasDocument,
  type CanvasDocument,
} from "../model/document";
import {
  BUILTIN_NOTE_TEMPLATE_IDS,
  BUILTIN_NOTE_TEMPLATES,
  applyNoteTemplate,
  createBuiltinNoteTemplates,
  changeNoteType,
  createCustomNoteTemplate,
  materializeNoteTemplate,
  parseNoteTemplateRegistry,
  type NoteTemplate,
} from "../model/note-template";
import type {
  AcademicAcquisition,
  AcademicAcquisitionFailure,
  AcademicDropFailureCode,
  AcademicDropSourceRef,
  AcademicRequestFailureCode,
  AcademicSourceDescriptor,
  AcademicSourceActionFailure,
  AnnotationCandidate,
  AnnotationListFailure,
  CanvasFailureCode,
  CanvasNotice,
  IndexedAcademicAcquisition,
  PdfSelectionTransferPayload,
  SourceResolutionPriority,
  SourceResolutionResult,
  WhiteboardAppearance,
  WhiteboardAttachmentSyncState,
  WhiteboardLabels,
  WhiteboardTheme,
} from "../model/protocol";
import {
  normalizeColorScheme,
  type ColorSchemeID,
} from "../model/colorSchemes";
import { canvasNodeTypes, type CanvasFlowNode } from "../nodes";
import { nodeSurfaceInk } from "../nodes/CardShell";
import { PropertiesPanel } from "../chrome/PropertiesPanel";
import { GroupPicker } from "../chrome/GroupPicker";
import { Notice, type NoticeTone } from "../chrome/Notice";
import { joinFrame } from "./groupMembership";
import { createConnectedNote, createNoteFromQuote } from "./continuation";
import {
  AnnotationBrowser,
  existingAnnotationKeys,
  toggleAnnotationSelection,
} from "../chrome/AnnotationBrowser";
import { CanvasSearch } from "../chrome/CanvasSearch";
import { MarkdownExportDialog } from "../chrome/MarkdownExportDialog";
import { ShortcutsOverlay } from "../chrome/ShortcutsOverlay";
import { BatchStyleMenu } from "../chrome/BatchStyleMenu";
import { StyleBar } from "../chrome/StyleBar";
import { EdgeStyleBar } from "../chrome/EdgeStyleBar";
import { TextStyleBar } from "../chrome/TextStyleBar";
import { TopIsland } from "../chrome/TopIsland";
import { WhiteboardLabelsProvider, noteTypePrompt } from "../chrome/labels";
import {
  drawNodeKind,
  drawNodeStyle,
  frameFromDrag,
  isBorderHit,
  isDrawTool,
  isLibraryKind,
  isStampTool,
  shouldEditOnCreate,
  toolAfterDraw,
  type DrawFrame,
  type DrawKind,
} from "../chrome/draw";
import {
  connectionDisplayLabel,
  ConnectionEditor,
} from "../chrome/ConnectionEditor";
import type { CanvasTool } from "../chrome/tools";
import { alignNodes, distributeNodes, type AlignMode } from "./layout";
import { SmartGuides } from "./SmartGuideOverlay";
import {
  computeSmartSnap,
  type AlignmentGuide,
  type GapGuide,
  type GuideRect,
} from "./smartGuides";
import {
  buildCanvasMarkdown,
  buildCanvasSvg,
  connectionEndpoint,
} from "./export";
import { exportCanvasPng, pngExportSize, type PngScale } from "./png";
import {
  canAcceptNativeFileTransfer,
  fileImportFailureMessage,
  importedImageMarkdown,
  consumesNoteAttachmentSlot,
  importWhiteboardFiles,
  isEditingImportSessionCurrent,
  originalImagePreview,
  type ImportedCanvasFile,
  type StoreCanvasFile,
} from "./file-import";
import {
  acceptAnnotationListFailure,
  acceptAnnotationListResult,
  closeAnnotationBrowserSession,
  openAnnotationBrowserSession,
  replaceDocumentAnnotationBrowserSession,
  type AnnotationBrowserSession,
} from "./annotationBrowserState";
import {
  beginNodeEditing,
  canvasDocumentToFlow,
  flowNodeText,
  applyCanvasNodeChanges,
  labelTextStyle,
  nodeTextStyle,
  mergeEditingStyle,
  toggleEditingBold,
  type CanvasFlowEdge,
  updateCanvasNodeText,
  updateFlowNodeModel,
  verticalAlignmentStyle,
  withEdgeStyle,
} from "./document";
import { armEditFocusHold, handleEditBlur } from "./editFocus";
import {
  IconCopy,
  IconEdit,
  IconExport,
  IconFormatPaint,
  IconGroup,
  IconOpen,
  IconSave,
  IconTrash,
} from "./icons";
import {
  beginFrameDragState,
  assignNodeToFrame,
  deleteNodeFromDocument,
  finishFrameDragState,
  moveNodesInDocument,
  settleFrameDragState,
  updateFrameDragFlowNodes,
  type FrameDragState,
} from "./frame";
import {
  handleGlobalCanvasKeyDown,
  createCanvasHeldShortcuts,
  emptyCanvasHeldShortcuts,
  isCanvasShortcutTarget,
  isEditableTarget,
} from "./keyboard";
import {
  createAcademicAcquisitionRuntime,
  omitAcademicPlaceholders,
  useCanvasDocumentRuntime,
  type AcademicAcquisitionRuntime,
} from "./runtime";
import {
  createQuoteBatchRuntime,
  annotationListSourceForNode,
  createSourceActionCorrelation,
  createSourceRefreshRuntime,
  createSourceResolutionStates,
  prioritizedSourceRequests,
  sourceDescriptor,
  updateSourceResolutionStates,
  type SourceRefreshRuntime,
  type SourceResolutionRequest,
} from "./sourceState";
import {
  createNoteRefreshRuntime,
  type NoteRefreshRuntime,
} from "./noteRefresh";

type FileLabelKey =
  | "fileImage"
  | "filePdf"
  | "fileText"
  | "fileAudio"
  | "fileVideo"
  | "fileGeneric"
  | "fileOpen"
  | "fileDetails"
  | "filePreview"
  | "fileTooLarge"
  | "fileImportFailed"
  | "fileUnavailable"
  | "fileDimensions"
  | "filePages";
type FileLabelValues = Partial<Record<FileLabelKey, string>>;

const DEFAULT_APPEARANCE: WhiteboardAppearance = {
  fontFamily: "system",
  backgroundColor: "",
};

const APPEARANCE_FONT_FAMILY: Record<
  WhiteboardAppearance["fontFamily"],
  string
> = {
  system:
    'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Noto Serif SC", "Songti SC", serif',
  mono: 'ui-monospace, "Sarasa Mono SC", "Noto Sans Mono CJK SC", Menlo, Monaco, Consolas, monospace',
};

const DEFAULT_LABELS: WhiteboardLabels & FileLabelValues = {
  canvas: "Canvas",
  selection: "Selection",
  select: "Select (V)",
  hand: "Hand (H)",
  addItem: "Add Zotero materials",
  addNote: "Note",
  addQuestion: "Question",
  addClaim: "Viewpoint",
  addEvidence: "Evidence",
  addSummary: "Summary",
  noteType: "Card type",
  notePrompt: "Capture a thought or reading note.",
  questionPrompt: "What do I want to understand?",
  claimPrompt: "What is my view, and why?",
  evidencePrompt: "Which passage, data, or example matters?",
  summaryPrompt: "What agrees, what differs, and what remains open?",
  editNoteBody: "Edit body",
  addFrame: "Frame",
  addPdf: "PDF",
  addFile: "File",
  attachFile: "Attach file",
  addText: "Text",
  addRect: "Rect",
  addRoundedRect: "Rounded rectangle",
  addDiamond: "Diamond",
  attachmentNotDownloaded: "Not downloaded",
  fileImage: "Image",
  filePdf: "PDF",
  fileText: "Text",
  fileAudio: "Audio",
  fileVideo: "Video",
  fileGeneric: "File",
  fileOpen: "Open file",
  fileDetails: "File details",
  filePreview: "Preview",
  fileTooLarge: "Files must be 15 MB or smaller, up to 30 MB per batch.",
  fileImportFailed: "The file could not be imported.",
  fileUnavailable: "The file is unavailable.",
  fileDimensions: "Dimensions",
  filePages: "Pages",
  addEllipse: "Oval",
  addLine: "Line",
  addArrow: "Arrow",
  kindLiterature: "Literature",
  kindQuote: "Quote",
  kindNote: "Note",
  emptyNote: "Empty note",
  badge: "Title (optional)",
  applyTemplate: "Apply template",
  chooseTemplate: "Choose a template to apply…",
  saveAsTemplate: "Save as template",
  templateName: "Template name",
  includeTemplateContent: "Include body text",
  customTemplates: "Custom templates",
  noCustomTemplates: "No custom templates",
  renameTemplate: "Rename template",
  duplicateTemplate: "Duplicate template",
  deleteTemplate: "Delete template",
  kindFrame: "Frame",
  annotationColor: "Annotation color",
  annotations: { one: "annotation", other: "annotations" },
  sourceStatus: "Source status",
  sourceIdle: "Not checked",
  sourceAvailable: "Available",
  sourceLoading: "Checking…",
  sourceMissing: "Source unavailable",
  acquisitionSummary:
    "Added {successCount} source(s); {failureCount} could not be added.",
  dropMalformed: "The Zotero drop could not be read.",
  dropUnsupported: "This Zotero drag type cannot be added to the canvas.",
  acquisitionFailed: "The Zotero source could not be added.",
  sourceOpenFailed: "The Zotero source could not be opened.",
  sourceRefreshFailed: "The Zotero source could not be refreshed.",
  noteRefreshFailed: "The Zotero Note could not be refreshed.",
  failureLibraryMissing: "The Zotero library is unavailable.",
  failureItemMissing: "The Zotero item no longer exists.",
  failureWrongKind: "The Zotero item type no longer matches this source.",
  failureParentMismatch: "The Zotero item's parent has changed.",
  failureAttachmentUnavailable: "The Zotero attachment is unavailable.",
  failureAnnotationUnavailable: "The Zotero annotation is unavailable.",
  failureResolutionFailed: "Zotero could not resolve the current source.",
  failureOpenFailed: "Zotero could not open the current source.",
  failureListFailed: "Zotero could not list annotations for this source.",
  openSource: "Open source",
  refreshSource: "Refresh source",
  refreshNote: "Refresh from Zotero",
  viewAnnotations: "Add annotations",
  annotationBrowserTitle: "Annotations",
  searchAnnotations: "Search annotations",
  annotationsLoading: "Loading annotations…",
  annotationsEmpty: "No matching annotations",
  annotationsUnavailable: "Annotations unavailable",
  annotationsPartialFailure: "Some annotations could not be loaded",
  annotationAlreadyAdded: "Already added",
  focusExistingAnnotation: "Focus existing",
  addSelectedAnnotations: "Add selected",
  annotationPage: "Page",
  annotationTypeLabels: {
    highlight: "Highlight",
    underline: "Underline",
    note: "Note",
    text: "Text",
    image: "Image",
    ink: "Ink",
  },
  annotationTypeFilter: "Annotation type",
  annotationTagFilter: "Annotation tag",
  annotationAllTypes: "All",
  annotationAllTags: "All tags",
  annotationNoText: "Open source to view this annotation",
  noteOverwriteTitle: "Replace local Note?",
  noteOverwriteBody:
    "Zotero's current Note will replace local content. Local changes will be lost.",
  confirm: "Replace",
  cancel: "Cancel",
  groupSelection: "Group selection",
  removeFromGroup: "Remove from group",
  ungroup: "Ungroup",
  fitSelection: "Fit selection",
  drawTools: "Shapes and drawing",
  selectionDetails: "Selection details",
  edgeLabel: "Connection text",
  edgeRelation: "Relation",
  relationNone: "No relation",
  relationRelated: "Related",
  relationSupports: "Supports",
  relationContradicts: "Contradicts",
  eraser: "Eraser",
  undo: "Undo",
  redo: "Redo",
  save: "Save",
  switchWindow: "Open in standalone window",
  openTab: "Open in tab",
  sidebarFocus: "Focus sidebar",
  sidebarExitFocus: "Exit sidebar focus",
  editText: "Edit text",
  copy: "Copy",
  delete: "Delete",
  openItem: "Open item",
  alignLeft: "Align left",
  alignRight: "Align right",
  alignTop: "Align top",
  alignBottom: "Align bottom",
  alignHorizontal: "Align horizontal center",
  alignVertical: "Align vertical center",
  distributeHorizontal: "Distribute horizontally",
  distributeVertical: "Distribute vertically",
  fitView: "Fit view",
  autoLayout: "Auto layout",
  searchCanvas: "Search canvas",
  annotationColorFilter: "Annotation color",
  annotationAllColors: "All colors",
  annotationSelectResults: "Select results",
  annotationClearSelection: "Clear selection",
  annotationSelectedCount: "Selected: {count}",
  searchFilter: "Filter by type",
  searchResults: "Search results",
  searchEmpty: "No matching cards",
  searchPrompt: "Enter keywords to find cards",
  searchAll: "All",
  exportScope: "Export range",
  exportAll: "Entire canvas",
  exportSelection: "Selected cards",
  exportGroup: "Current group",
  exportOrganization: "Content order",
  exportByGroup: "By group and position",
  exportByType: "By card type",
  exportIncludeSources: "Keep literature and annotation source links",
  exportConfirm: "Export",
  exportUngrouped: "Ungrouped",
  duplicateSelection: "Duplicate selection",
  layoutAllConfirm:
    "No cards are selected. Arrange the entire canvas? This can be undone.",
  edgeColor: "Edge color",
  edgeDash: "Toggle dashed",
  edgeArrow: "Toggle arrow",
  edgeStyle: "Line style",
  edgeArrows: "Arrows",
  arrowNone: "None",
  arrowForward: "Forward",
  arrowReverse: "Reverse",
  arrowBoth: "Both ends",
  edgeSelection: "Connection",
  saved: "Saved",
  saving: "Saving…",
  saveFailed: "Save failed",
  exportPng: "Export PNG",
  exporting: "Rendering PNG…",
  exportRenderFailed:
    "Could not render PNG. Check that images have loaded, or try a lower resolution.",
  exportSvg: "Export SVG",
  exportMarkdown: "Export Markdown",
  more: "More",
  shortcutsTitle: "Keyboard shortcuts",
  close: "Close",
  stroke: "Stroke",
  background: "Background",
  transparent: "Transparent",
  style: "Style",
  batchStyle: "Batch styles",
  solid: "Solid",
  dashed: "Dashed",
  corners: "Corners",
  strokeWidth: "Stroke width",
  geometry: "Size and position",
  nodeWidth: "Width",
  nodeHeight: "Height",
  positionX: "Horizontal position",
  positionY: "Vertical position",
  format: "Format",
  color: "Color",
  size: "Size",
  alignment: "Alignment",
  textAlignment: "Text alignment",
  verticalAlignment: "Vertical alignment",
  fontSystem: "System font",
  fontGeorgia: "Georgia",
  fontTimes: "Times",
  fontInter: "Inter",
  fontMenlo: "Menlo",
  fontSerifSc: "Noto Serif SC",
  weightRegular: "Regular",
  textItalic: "Italic",
  textUnderline: "Underline",
  textStrike: "Strikethrough",
  fontFamily: "Font",
  fontDefault: "Default font",
  sizeAuto: "Auto",
  copyStyle: "Copy style",
  pasteStyle: "Paste style",
  formatPainter: "Format painter",
  formatPainterContinuous: "Continuous format painter",
  formatPainterTooltip: "Click to apply once; double-click to keep applying",
  formatPainterHint: "Click a target to apply style · Esc to exit",
  formatPainterContinuousHint:
    "Continuous format painter · Click targets to apply · Esc to exit",
  cancelFormatPainter: "Cancel format painter",
  styleCopied: "Style copied",
  weightBold: "Bold",
  commonColors: "Common custom colors",
  recentColors: "Recently used colors",
  opacity: "Opacity",
  customColor: "Custom color",
  resetColor: "Restore default",
  settings: "Settings",
  shortcutSelect: "Select",
  shortcutHand: "Pan canvas",
  shortcutRect: "Draw rectangle",
  shortcutEllipse: "Draw ellipse",
  shortcutArrow: "Draw arrow",
  shortcutLine: "Draw line",
  shortcutText: "Add text",
  shortcutQuestion: "Add question",
  shortcutClaim: "Add viewpoint",
  shortcutFrame: "Add frame",
  shortcutEraser: "Erase",
  shortcutConstrain: "Constrain ratio or angle while drawing",
  shortcutCancel: "Cancel drawing or close menu",
  shortcutDelete: "Delete selection",
  shortcutUndo: "Undo",
  shortcutRedo: "Redo",
};

function fileLabel(
  labels: WhiteboardLabels,
  key: FileLabelKey,
  fallback: string,
): string {
  return (labels as WhiteboardLabels & FileLabelValues)[key] ?? fallback;
}

export interface WhiteboardAppProps {
  theme: WhiteboardTheme;
  editable?: boolean;
  sidebar?: boolean;
  sidebarFocused?: boolean;
  colorScheme?: ColorSchemeID;
  appearance?: WhiteboardAppearance;
  shortcuts?: WhiteboardShortcuts;
  labels?: WhiteboardLabels;
  initialSnapshot?: CanvasDocument;
  templates?: NoteTemplate[];
  onReady: (api: WhiteboardRuntime) => void;
  onChange: (rev: number) => void;
  onSave: () => void;
  onSyncAttachment?: () => void;
  onSwitchWindow?: () => void;
  onOpenTab?: () => void;
  onToggleSidebarFocus?: () => void;
  onOpenSettings?: () => void;
  onDeletedCanvasAssets?: (paths: string[]) => void;
  onCopyAssets?: (token: string, paths: string[]) => void;
  onPasteSelection?: (
    request: import("../model/protocol").CanvasSelectionPaste,
  ) => Promise<boolean>;
  onPasteAssets?: (token: string, paths: string[]) => Promise<boolean>;
  onSaveNoteTemplate?: (template: NoteTemplate) => void;
  onDeleteNoteTemplate?: (templateId: string) => void;
  onPickAcademicSource: (
    requestId: string,
    nodeId: string,
    kind: "literature" | "slides",
  ) => void;
  onOpenLink?: (href: string) => void;
  onOpenItem: (payload: {
    itemID?: number;
    attachmentID?: number;
    pdfPage?: number;
  }) => void;
  onCardAction?: (action: CanvasCardAction) => void;
  getFileStore?: () => StoreCanvasFile | undefined;
  onOpenFile?: (payload: { nodeId: string; attachmentId?: string }) => void;
  onDropAcademicSources: (
    requestId: string,
    nodeId: string,
    sources: AcademicDropSourceRef[],
  ) => void;
  onResolveAcademicSources?: (
    requestId: string,
    generation: number,
    priority: SourceResolutionPriority,
    sources: SourceResolutionRequest[],
  ) => void;
  onOpenAcademicSource?: (
    requestId: string,
    nodeId: string,
    source: AcademicSourceDescriptor,
  ) => void;
  onRefreshZoteroNote: (
    requestId: string,
    nodeId: string,
    source: NoteSource,
  ) => void;
  onListLiteratureAnnotations?: (
    requestId: string,
    source: AnnotationListSource,
  ) => void;
  onExportFile: (payload: {
    requestId: string;
    format: "png" | "svg" | "md";
    mimeType: string;
    dataUrl?: string;
    text?: string;
  }) => void;
}

export interface WhiteboardRuntime {
  setEditable: (editable: boolean) => void;
  setSidebar: (sidebar: boolean) => void;
  setSidebarFocus: (focused: boolean) => void;
  setTheme: (theme: WhiteboardTheme) => void;
  setColorScheme: (scheme: ColorSchemeID) => void;
  setAppearance: (appearance: WhiteboardAppearance) => void;
  setShortcuts: (shortcuts: WhiteboardShortcuts) => void;
  setLabels: (labels: WhiteboardLabels) => void;
  setTemplates: (templates: NoteTemplate[]) => void;
  loadSnapshot: (snapshot: CanvasDocument) => void;
  getSnapshot: () => CanvasDocument;
  setSelection: (ids: string[]) => void;
  getSelectionState: () => CanvasSelectionState;
  setAgentPresence: (presence: CanvasAgentPresence | null) => void;
  applyCardCommand: (
    generation: number,
    input: CanvasCardCommand,
  ) => CanvasPlacementResult;
  undo: () => void;
  redo: () => void;
  beginAcademicDrop: (
    requestId: string,
    nodeId: string,
    position: { x: number; y: number },
    sources: AcademicDropSourceRef[],
    interaction?: "paste",
  ) => void;
  insertPdfSelection: (payload: PdfSelectionTransferPayload) => void;
  rejectAcademicDrop: (code: AcademicDropFailureCode) => void;
  resolveAcademicAcquisitionBatch: (
    requestId: string,
    nodeId: string,
    successes: IndexedAcademicAcquisition[],
    failures: AcademicAcquisitionFailure[],
  ) => void;
  rejectAcademicRequest: (
    requestId: string,
    nodeId: string,
    code: AcademicRequestFailureCode,
  ) => void;
  rejectSourceAction: (
    requestId: string,
    nodeId: string,
    source: AcademicSourceDescriptor,
    failure: AcademicSourceActionFailure,
  ) => void;
  acceptSourceAction: (
    requestId: string,
    nodeId: string,
    action: "open",
    source: AcademicSourceDescriptor,
  ) => void;
  applySourceResolutionBatch: (
    generation: number,
    results: SourceResolutionResult[],
  ) => void;
  applyNoteRefresh: (
    requestId: string,
    nodeId: string,
    acquisition: Extract<AcademicAcquisition, { kind: "note" }>,
  ) => void;
  applyAnnotationCandidates: (
    requestId: string,
    source: AnnotationListSource,
    candidates: AnnotationCandidate[],
    failures: AnnotationListFailure[],
  ) => void;
  rejectAnnotationList: (
    requestId: string,
    source: AnnotationListSource,
    failure: AnnotationListFailure,
  ) => void;
  setSaveState: (state: "saved" | "saving" | "error") => void;
  setAttachmentSyncState: (state: WhiteboardAttachmentSyncState) => void;
}

function newId(kind: string) {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;
}

const SOURCE_PRIORITY_ORDER: Record<SourceResolutionPriority, number> = {
  selected: 0,
  visible: 1,
  idle: 2,
};

const MINIMAP_PREFERENCE = "zmd-board-minimap";

// Storage may be unavailable in sandboxed frames; the minimap then starts off.
function readMinimapPreference(): boolean {
  try {
    return window.localStorage.getItem(MINIMAP_PREFERENCE) === "1";
  } catch {
    return false;
  }
}

function writeMinimapPreference(value: boolean) {
  try {
    window.localStorage.setItem(MINIMAP_PREFERENCE, value ? "1" : "0");
  } catch {
    // The choice then lasts for this board session only.
  }
}

export function canvasNoticeText(
  labels: WhiteboardLabels,
  notice: CanvasNotice,
): string {
  const withFailures = (
    message: string,
    codes: readonly CanvasFailureCode[],
  ) => {
    const reasons = [...new Set(codes)]
      .map((code) => canvasFailureText(labels, code))
      .filter((reason): reason is string => Boolean(reason));
    return reasons.length ? `${message} ${reasons.join(" ")}` : message;
  };
  switch (notice.code) {
    case "acquisition-summary":
      return labels.acquisitionSummary
        .replace("{successCount}", String(notice.context.successCount))
        .replace("{failureCount}", String(notice.context.failureCount));
    case "drop-malformed":
      return labels.dropMalformed;
    case "drop-unsupported":
      return labels.dropUnsupported;
    case "acquisition-failed":
      return labels.acquisitionFailed;
    case "group-required":
      return labels.noGroups ?? "Create a group first";
    case "source-open-failed":
      return withFailures(labels.sourceOpenFailed, [notice.failureCode]);
    case "source-refresh-failed":
      return withFailures(labels.sourceRefreshFailed, [notice.failureCode]);
    case "note-refresh-failed":
      return withFailures(labels.noteRefreshFailed, [notice.failureCode]);
    case "annotations-unavailable":
      return withFailures(labels.annotationsUnavailable, [notice.failureCode]);
    case "annotations-partial-failure":
      return withFailures(
        labels.annotationsPartialFailure,
        notice.failureCodes,
      );
  }
}

export function canvasFailureText(
  labels: WhiteboardLabels,
  code: CanvasFailureCode,
): string | null {
  switch (code) {
    case "library-missing":
      return labels.failureLibraryMissing;
    case "item-missing":
      return labels.failureItemMissing;
    case "wrong-kind":
      return labels.failureWrongKind;
    case "parent-mismatch":
      return labels.failureParentMismatch;
    case "attachment-unavailable":
      return labels.failureAttachmentUnavailable;
    case "annotation-unavailable":
      return labels.failureAnnotationUnavailable;
    case "resolution-failed":
      return labels.failureResolutionFailed;
    case "open-failed":
      return labels.failureOpenFailed;
    case "list-failed":
      return labels.failureListFailed;
    default:
      return null;
  }
}

const NOTICE_AUTO_DISMISS_MS = 8000;

function canvasNoticeTone(notice: CanvasNotice): NoticeTone {
  switch (notice.code) {
    case "group-required":
      return "info";
    case "acquisition-summary":
      if (notice.context.failureCount > 0) {
        return notice.context.successCount > 0 ? "warning" : "error";
      }
      return notice.context.successCount > 0 ? "success" : "info";
    case "annotations-partial-failure":
    case "drop-malformed":
    case "drop-unsupported":
      return "warning";
    default:
      return "error";
  }
}

export function CanvasNoticeRegion(props: {
  labels: WhiteboardLabels;
  notice: CanvasNotice | null;
  onDismiss: () => void;
  autoDismissMs?: number;
}): ReactElement | null {
  const { labels, notice, onDismiss } = props;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(
      onDismiss,
      props.autoDismissMs ?? NOTICE_AUTO_DISMISS_MS,
    );
    return () => window.clearTimeout(timer);
  }, [notice, onDismiss, props.autoDismissMs]);
  if (!notice) return null;
  return (
    <Notice
      tone={canvasNoticeTone(notice)}
      icon={notice.code === "group-required" ? <IconGroup /> : undefined}
      dismiss={{ label: labels.close, onClick: onDismiss }}
    >
      {canvasNoticeText(labels, notice)}
    </Notice>
  );
}

interface ContextMenuState {
  attachmentId?: string;
  x: number;
  y: number;
  nodeId: string;
  flowPosition?: { x: number; y: number };
}

interface EdgeEditingState {
  edgeId: string;
  value: string;
}

interface DrawSession {
  nodeId: string;
  kind: DrawKind;
  origin: { x: number; y: number };
  pointerId: number;
}

interface EmbeddedFileInfo {
  title: string;
  contentType: string;
  size: number;
  fileData?: string;
  fileAsset?: string;
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
  pageCount?: number;
}

function embeddedFileInfo(model: CanvasNode): EmbeddedFileInfo | undefined {
  if (model.kind !== "attachment" && model.kind !== "pdf") return undefined;
  const data = model.data as Record<string, unknown>;
  if (typeof data.fileData !== "string" && typeof data.fileAsset !== "string")
    return undefined;
  return {
    title: typeof data.title === "string" ? data.title : "File",
    contentType: typeof data.contentType === "string" ? data.contentType : "",
    size: typeof data.size === "number" ? data.size : 0,
    fileData: typeof data.fileData === "string" ? data.fileData : undefined,
    fileAsset: typeof data.fileAsset === "string" ? data.fileAsset : undefined,
    ...(typeof data.image === "string" ? { image: data.image } : {}),
    ...(typeof data.imageWidth === "number"
      ? { imageWidth: data.imageWidth }
      : {}),
    ...(typeof data.imageHeight === "number"
      ? { imageHeight: data.imageHeight }
      : {}),
    ...(typeof data.pageCount === "number"
      ? { pageCount: data.pageCount }
      : {}),
  };
}

function embeddedImageInfo(model: CanvasNode): EmbeddedFileInfo | undefined {
  if (model.kind !== "attachment" && model.kind !== "pdf") return undefined;
  const data = model.data as Record<string, unknown>;
  const image = originalImagePreview(
    typeof data.image === "string" ? data.image : undefined,
    typeof data.fileData === "string" ? data.fileData : undefined,
    typeof data.contentType === "string" ? data.contentType : undefined,
  );
  const fileAsset =
    typeof data.fileAsset === "string" &&
    inferAttachmentContentType(data.fileAsset).startsWith("image/")
      ? data.fileAsset
      : undefined;
  if (!image && !fileAsset) return undefined;
  return {
    title: typeof data.title === "string" ? data.title : "Image",
    contentType:
      typeof data.contentType === "string" ? data.contentType : "image/*",
    size: typeof data.size === "number" ? data.size : 0,
    fileData: typeof data.fileData === "string" ? data.fileData : image,
    fileAsset,
    image,
    ...(typeof data.imageWidth === "number"
      ? { imageWidth: data.imageWidth }
      : {}),
    ...(typeof data.imageHeight === "number"
      ? { imageHeight: data.imageHeight }
      : {}),
    ...(typeof data.pageCount === "number"
      ? { pageCount: data.pageCount }
      : {}),
  };
}

function dataUrlBlob(value: string | undefined): Blob | undefined {
  if (value === undefined || !/^data:[^,]+,/i.test(value)) return undefined;
  const comma = value.indexOf(",");
  const metadata = value.slice(5, comma);
  const body = value.slice(comma + 1);
  const base64 = /;base64$/i.test(metadata);
  try {
    const bytes = base64
      ? Uint8Array.from(atob(body), (character) => character.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(body));
    return new Blob([bytes], {
      type: metadata.replace(/;base64$/i, "") || "application/octet-stream",
    });
  } catch {
    return undefined;
  }
}

function frameMemberCount(nodes: readonly CanvasFlowNode[], frameId: string) {
  return nodes.filter(
    ({ data: { model } }) => "frameId" in model && model.frameId === frameId,
  ).length;
}

function nodeSize(node: CanvasFlowNode) {
  return {
    width:
      node.width ??
      (typeof node.style?.width === "number" ? node.style.width : 120),
    height:
      node.height ??
      (typeof node.style?.height === "number" ? node.style.height : 80),
  };
}

function applyDrawFrame(
  node: CanvasFlowNode,
  frame: DrawFrame,
  kind: DrawKind,
): CanvasFlowNode {
  let { position, width, height, start, end } = frame;
  if ((kind === "line" || kind === "arrow") && height < 16) {
    const pad = (16 - height) / 2;
    position = { x: position.x, y: position.y - pad };
    height = 16;
    start = { x: start.x, y: start.y + pad };
    end = { x: end.x, y: end.y + pad };
  }
  width = Math.max(width, 8);
  height = Math.max(height, 8);
  const next = updateFlowNodeModel(node, (model) => {
    if (model.kind !== "line" && model.kind !== "arrow") return model;
    return { ...model, data: { ...model.data, from: start, to: end } };
  });
  return {
    ...next,
    position,
    width,
    height,
    style: { width, height },
  };
}

function createCanvasNode(
  kind: CanvasNodeKind,
  position: { x: number; y: number },
  id: string,
  noteTemplate?: NoteTemplate,
): CanvasNode {
  if (kind === "note") {
    return materializeNoteTemplate(
      noteTemplate ?? BUILTIN_NOTE_TEMPLATES[0]!,
      position,
      id,
    );
  }
  if (kind === "frame") return createAcademicNode("frame", position, id);
  if (kind === "literature" || kind === "quote") {
    throw new Error(`${kind} nodes require a Zotero source and snapshot.`);
  }
  return createBasicNode(kind, position, id);
}

function hasOpenTarget(node: CanvasFlowNode): boolean {
  const model = node.data.model;
  if (embeddedFileInfo(model)) return true;
  if (sourceDescriptor(model)) return true;
  if (!("data" in model)) return false;
  return (
    ("itemID" in model.data && Boolean(model.data.itemID)) ||
    ("attachmentID" in model.data && Boolean(model.data.attachmentID))
  );
}

export function WhiteboardApp(props: WhiteboardAppProps): ReactElement {
  const initial = useMemo(
    () =>
      parseCanvasDocument(props.initialSnapshot ?? demoCanvasDocument())
        .document,
    [props.initialSnapshot],
  );
  const flowRef = useRef<ReactFlowInstance<
    CanvasFlowNode,
    CanvasFlowEdge
  > | null>(null);
  const fitInitialView =
    !props.initialSnapshot || hasDefaultTutorialViewport(initial);
  const fitPendingViewRef = useRef(false);
  const fitPendingView = useCallback(() => {
    if (!fitPendingViewRef.current || !flowRef.current) return;
    fitPendingViewRef.current = false;
    void flowRef.current.fitView({ padding: 0.15, maxZoom: 1 });
  }, []);
  const [agentPresence, setAgentPresence] =
    useState<CanvasAgentPresence | null>(null);
  const [agentLanding, setAgentLanding] = useState<CanvasAgentPreview["nodes"]>(
    [],
  );
  const agentSessionRef = useRef<string | undefined>(undefined);
  const noticesRef = useRef<HTMLDivElement>(null);
  const reservedBatch = useRef<{
    id: string;
    rev: number;
    result: ReturnType<typeof applyCanvasOperations>;
    operations: Extract<
      CanvasCardCommand,
      { command: "agentBatch" }
    >["operations"];
    showLanding: boolean;
    timer: number;
  } | null>(null);
  const lastCommittedBatch = useRef<{ id: string; nodeIds: string[] } | null>(
    null,
  );
  const releaseBatch = useCallback(() => {
    if (!reservedBatch.current) return;
    window.clearTimeout(reservedBatch.current.timer);
    reservedBatch.current = null;
    if (canvasHostRef.current) canvasHostRef.current.inert = false;
  }, []);
  useEffect(() => releaseBatch, [releaseBatch]);
  const followingCamera = useRef<AgentCamera>({ active: false });
  const resizingRef = useRef(false);
  const exportBusyRef = useRef(false);
  const [exportStatus, setExportStatus] = useState<"busy" | "error" | null>(
    null,
  );
  const sourceGenerationRef = useRef(1);
  const sourceGenerationAnnouncedRef = useRef(0);
  const sourcePrioritiesRef = useRef(
    new Map<string, SourceResolutionPriority>(),
  );
  const sourceStatesRef = useRef(createSourceResolutionStates(initial.nodes));
  const [, renderSourceState] = useState(0);
  const cancelIdleResolutionRef = useRef<(() => void) | null>(null);
  const [sourceCycle, setSourceCycle] = useState(1);
  useEffect(fitPendingView, [sourceCycle, fitPendingView]);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [canvasNotice, setCanvasNotice] = useState<CanvasNotice | null>(null);
  const clearCanvasNotice = useCallback(() => setCanvasNotice(null), []);
  const showCanvasNotice = useCallback(
    (notice: CanvasNotice) => setCanvasNotice(notice),
    [],
  );
  const clearMatchingNotice = useCallback(
    (matches: (notice: CanvasNotice) => boolean) => {
      setCanvasNotice((current) => {
        if (!current || !matches(current)) return current;
        return null;
      });
    },
    [],
  );
  const openSourceRequestsRef = useRef(createSourceActionCorrelation());
  const notePickRequestsRef = useRef(new Map<string, string>());
  const academicAcquisitionRef = useRef<AcademicAcquisitionRuntime | null>(
    null,
  );
  const noteRefreshRuntimeRef = useRef<NoteRefreshRuntime | null>(null);
  const sourceRefreshRuntimeRef = useRef<SourceRefreshRuntime | null>(null);
  const documentRuntime = useCanvasDocumentRuntime(
    initial,
    (revision) => propsRef.current.onChange(revision),
    (viewport) => flowRef.current?.setViewport(viewport),
    (document) =>
      omitAcademicPlaceholders(
        document,
        academicAcquisitionRef.current?.pendingNodeIds() ?? [],
      ),
  );
  const {
    nodes,
    edges,
    setNodes,
    setEdges,
    nodesRef,
    edgesRef,
    viewportRef,
    shellRef,
    history: documentHistory,
    changed: bump,
    pushHistory,
    applyDocument,
    loadSnapshot: loadDocumentSnapshot,
    applySourceResolutionBatch: applyDocumentSourceResolutionBatch,
    applyLiteratureAnnotationCount,
    getRawSnapshot: workingSnapshot,
    getSnapshot: snapshotNow,
    undo,
    redo,
  } = documentRuntime;
  if (!academicAcquisitionRef.current) {
    academicAcquisitionRef.current = createAcademicAcquisitionRuntime({
      getNodes: () => nodesRef.current,
      setNodes,
      getEdges: () => edgesRef.current,
      setEdges,
      pushHistory,
      changed: bump,
      onNotice: showCanvasNotice,
      createNodeId: () => newId("academic"),
      onPickAcademicSource: (requestId, nodeId, kind) =>
        propsRef.current.onPickAcademicSource(requestId, nodeId, kind),
      onDropAcademicSources: (requestId, nodeId, sources) =>
        propsRef.current.onDropAcademicSources(requestId, nodeId, sources),
    });
  }
  const academicAcquisition = academicAcquisitionRef.current;
  const [theme, setTheme] = useState<WhiteboardTheme>(props.theme);
  const [editable, setEditable] = useState(props.editable ?? true);
  const [sidebar, setSidebar] = useState(props.sidebar ?? false);
  const [sidebarFocused, setSidebarFocus] = useState(
    props.sidebarFocused ?? false,
  );
  const editableRef = useRef(editable);
  editableRef.current = editable;
  useEffect(() => setEditable(props.editable ?? true), [props.editable]);
  const [appearance, setAppearance] = useState<WhiteboardAppearance>(
    props.appearance ?? DEFAULT_APPEARANCE,
  );
  const [colorScheme, setColorScheme] = useState<ColorSchemeID>(() =>
    normalizeColorScheme(props.colorScheme),
  );
  useEffect(() => {
    if (props.colorScheme !== undefined) {
      setColorScheme(normalizeColorScheme(props.colorScheme));
    }
  }, [props.colorScheme]);
  const [labels, setLabels] = useState<WhiteboardLabels>(
    props.labels ?? DEFAULT_LABELS,
  );
  const [customTemplates, setCustomTemplates] = useState<NoteTemplate[]>(() =>
    parseNoteTemplateRegistry(props.templates ?? []),
  );
  const noteTemplates = useMemo(
    () => [
      ...createBuiltinNoteTemplates({
        note: labels.addNote,
        question: labels.addQuestion,
        claim: labels.addClaim,
        evidence: labels.addEvidence,
        summary: labels.addSummary,
      }),
      ...customTemplates,
    ],
    [
      customTemplates,
      labels.addClaim,
      labels.addNote,
      labels.addQuestion,
      labels.addEvidence,
      labels.addSummary,
    ],
  );
  if (!noteRefreshRuntimeRef.current) {
    noteRefreshRuntimeRef.current = createNoteRefreshRuntime({
      getWorkingDocument: workingSnapshot,
      getHistoryDocument: snapshotNow,
      applyDocument,
      commitHistory: (document) => documentHistory.commit(document),
      confirm: (warning) => window.confirm(warning),
      request: (requestId, nodeId, source) =>
        propsRef.current.onRefreshZoteroNote(requestId, nodeId, source),
      onError: (_message, nodeId) =>
        showCanvasNotice({
          code: "note-refresh-failed",
          nodeId,
          failureCode: "note-refresh-failed",
        }),
      createRequestId: () => newId("note-refresh"),
    });
  }
  const noteRefreshRuntime = noteRefreshRuntimeRef.current;
  if (!sourceRefreshRuntimeRef.current) {
    sourceRefreshRuntimeRef.current = createSourceRefreshRuntime({
      getNodes: () => nodesRef.current,
      applyResolutionBatch: applyDocumentSourceResolutionBatch,
      changed: bump,
    });
  }
  const sourceRefreshRuntime = sourceRefreshRuntimeRef.current;
  const [selectedTool, setActiveTool] = useState<CanvasTool>("select");
  const [shortcuts, setShortcuts] = useState<WhiteboardShortcuts>(
    () => props.shortcuts ?? defaultWhiteboardShortcuts(),
  );
  const [heldShortcuts, setHeldShortcuts] = useState(emptyCanvasHeldShortcuts);
  const heldController = useMemo(
    () => createCanvasHeldShortcuts(shortcuts, setHeldShortcuts),
    [shortcuts],
  );
  const [activeNoteTemplateId, setActiveNoteTemplateId] = useState<string>(
    BUILTIN_NOTE_TEMPLATE_IDS.note,
  );
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">(
    "saved",
  );
  const [attachmentSyncState, setAttachmentSyncState] =
    useState<WhiteboardAttachmentSyncState>({
      status: null,
      canSync: false,
    });
  const [editing, setEditingState] = useState<{
    nodeId: string;
    value: string;
  } | null>(null);
  const editingRef = useRef(editing);
  const noteEditors = useNoteEditorPins();
  const [minimap, setMinimap] = useState(readMinimapPreference);
  const [presentation, setPresentation] = useState<PresentationFrame[] | null>(
    null,
  );
  // While frames are presented the board is shown, not edited: keyboard
  // commands, paste and drops must not reach the document.
  const presentingRef = useRef(false);
  presentingRef.current = presentation !== null;
  const startPresentation = useCallback(() => {
    const frames = presentationFrames(workingSnapshot().nodes);
    if (!frames.length) return;
    setMenu(null);
    setPresentation(frames);
  }, [workingSnapshot]);
  const exitPresentation = useCallback(() => setPresentation(null), []);
  const toggleMinimap = useCallback(() => {
    setMinimap((value) => {
      writeMinimapPreference(!value);
      return !value;
    });
  }, []);
  const setEditing = useCallback((next: typeof editing) => {
    // Snapshot requests can arrive synchronously from the change callback.
    editingRef.current = next;
    setEditingState(next);
  }, []);
  const editingRevisionRef = useRef(0);
  const snapshotWithDraft = useCallback(() => {
    const document = snapshotNow();
    const draft = editingRef.current;
    if (!draft) return document;
    return {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === draft.nodeId
          ? updateCanvasNodeText(node, draft.value)
          : node,
      ),
    };
  }, [snapshotNow]);
  const [edgeEditorHeight, setEdgeEditorHeight] = useState(32);
  const [editingEdge, setEditingEdgeState] = useState<EdgeEditingState | null>(
    null,
  );
  const editingEdgeRef = useRef(editingEdge);
  const setEditingEdge = useCallback((next: EdgeEditingState | null) => {
    editingEdgeRef.current = next;
    setEditingEdgeState(next);
  }, []);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [copiedStyle, setCopiedStyle] = useState<CopiedNodeStyle | null>(null);
  const [formatPainter, setFormatPainter] = useState<{
    sourceId: string;
    style: CopiedNodeStyle;
    continuous: boolean;
  } | null>(null);
  const formatPainterRef = useRef(formatPainter);
  const [formatTargetId, setFormatTargetId] = useState<string | null>(null);
  const lastPaintedNodeRef = useRef<string | null>(null);
  const [styleFeedback, setStyleFeedback] = useState<string | null>(null);
  const cancelFormatPainter = useCallback(() => {
    formatPainterRef.current = null;
    setFormatPainter(null);
    setFormatTargetId(null);
  }, []);
  useEffect(() => {
    if (!styleFeedback) return;
    const timeout = window.setTimeout(() => setStyleFeedback(null), 2200);
    return () => window.clearTimeout(timeout);
  }, [styleFeedback]);
  const [groupPicker, setGroupPicker] = useState<{ ids: string[] } | null>(
    null,
  );
  const [groupPreviewId, setGroupPreviewId] = useState<string | null>(null);
  const [groupFeedback, setGroupFeedback] = useState<string | null>(null);
  const continuationRef = useRef<{
    originId: string;
    handleId: string | null;
    handleType: "source" | "target";
  } | null>(null);
  const reconnectingRef = useRef(false);
  const connectionCanceledRef = useRef(false);
  useEffect(() => {
    const cancelConnectionGesture = () => {
      if (!continuationRef.current && !reconnectingRef.current) return;
      continuationRef.current = null;
      connectionCanceledRef.current = true;
    };
    window.addEventListener("blur", cancelConnectionGesture);
    document.addEventListener("pointercancel", cancelConnectionGesture);
    document.addEventListener("touchcancel", cancelConnectionGesture);
    return () => {
      window.removeEventListener("blur", cancelConnectionGesture);
      document.removeEventListener("pointercancel", cancelConnectionGesture);
      document.removeEventListener("touchcancel", cancelConnectionGesture);
    };
  }, []);
  useEffect(() => {
    if (editable) return;
    setGroupPicker(null);
    setGroupPreviewId(null);
    continuationRef.current = null;
    connectionCanceledRef.current = true;
  }, [editable]);
  const [imageViewer, setImageViewer] = useState<EmbeddedFileInfo | null>(null);
  const originalAssetImage = useCanvasAsset(imageViewer?.fileAsset, "image");
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [fileDropTargetId, setFileDropTargetId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [markdownExportOpen, setMarkdownExportOpen] = useState(false);
  const focusSearchNode = (id: string) => {
    if (!nodesRef.current.some((node) => node.id === id)) return;
    setNodes((current) =>
      current.map((node) => ({ ...node, selected: node.id === id })),
    );
    void flowRef.current?.fitView({
      nodes: [{ id }],
      padding: 0.3,
      maxZoom: 1.2,
      duration: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
        ? 0
        : 200,
    });
  };
  const [detailsTarget, setDetailsTarget] = useState<string | null>(null);
  const [annotationBrowser, setAnnotationBrowser] =
    useState<AnnotationBrowserSession | null>(null);
  // The configured pan key temporarily owns pointer gestures over cards.
  const activeTool =
    heldShortcuts.pan && !editing && !editingEdge && !annotationBrowser
      ? "hand"
      : selectedTool;
  const eraser = activeTool === "eraser";
  useEffect(() => {
    const blocked = Boolean(
      editing ||
      editingEdge ||
      annotationBrowser ||
      imageViewer ||
      groupPicker ||
      markdownExportOpen ||
      formatPainter,
    );
    const onDown = (event: KeyboardEvent) => {
      const held = heldController.keyDown(
        event,
        blocked || !isCanvasShortcutTarget(event.target),
      );
      if (
        held.pan &&
        keyboardShortcutKeyBinding(shortcuts.pan) !== null &&
        whiteboardShortcutMatches(event, "pan", shortcuts)
      )
        event.preventDefault();
    };
    const onUp = (event: KeyboardEvent) =>
      heldController.keyUp(
        event,
        blocked || !isCanvasShortcutTarget(event.target),
      );
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", heldController.clear);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", heldController.clear);
      heldController.clear();
    };
  }, [
    heldController,
    shortcuts,
    editing,
    editingEdge,
    annotationBrowser,
    imageViewer,
    groupPicker,
    markdownExportOpen,
    formatPainter,
  ]);
  const annotationBrowserRef = useRef<AnnotationBrowserSession | null>(null);
  annotationBrowserRef.current = annotationBrowser;
  const nativePasteBlockedRef = useRef(false);
  nativePasteBlockedRef.current = Boolean(
    imageViewer || editing || editingEdge || annotationBrowser,
  );
  const annotationBrowserOriginNodeIdRef = useRef<string | null>(null);
  const viewAnnotationsRef = useRef<HTMLButtonElement | null>(null);
  const detailsButtonRef = useRef<HTMLButtonElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const imageViewerCloseRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerModeRef = useRef<"attachment" | "note">("attachment");
  const filePickerNoteRef = useRef<{
    nodeId: string;
    generation: number;
    editing?: { revision: number; value: string };
  } | null>(null);
  const filePickerPositionRef = useRef<{ x: number; y: number } | undefined>(
    undefined,
  );
  const mountedRef = useRef(true);
  const importGenerationRef = useRef(0);
  const holdEditFocusRef = useRef(false);
  const updateEditingDraft = useCallback(
    (nodeId: string, value: string) => {
      const current = editingRef.current;
      if (
        !mountedRef.current ||
        !editableRef.current ||
        current?.nodeId !== nodeId ||
        current.value === value
      )
        return;
      editingRevisionRef.current += 1;
      setEditing({ nodeId, value });
      // Keep draft notifications separate from the committed undo history.
      bump();
    },
    [bump, setEditing],
  );

  useEffect(() => {
    if (!imageViewer) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    imageViewerCloseRef.current?.focus();
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
      else canvasHostRef.current?.focus();
    };
  }, [imageViewer]);

  const runtimeRef = useRef<WhiteboardRuntime | null>(null);
  const drawRef = useRef<DrawSession | null>(null);
  const preDrawRef = useRef<{
    history: CanvasDocument;
  } | null>(null);
  const frameDragRef = useRef<FrameDragState | null>(null);
  const nodeDragRef = useRef<{
    ids: Set<string>;
    primaryId: string;
    disabled: boolean;
    ending: boolean;
  } | null>(null);
  const [smartGuides, setSmartGuides] = useState<{
    guides: AlignmentGuide[];
    gaps: GapGuide[];
    zoom: number;
  }>({ guides: [], gaps: [], zoom: 1 });
  const clearSmartGuides = useCallback(() => {
    setSmartGuides((current) =>
      current.guides.length || current.gaps.length
        ? { ...current, guides: [], gaps: [] }
        : current,
    );
  }, []);
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  useEffect(() => {
    if (
      !editable ||
      selectedTool !== "select" ||
      editing ||
      editingEdge ||
      annotationBrowser ||
      imageViewer ||
      groupPicker ||
      searchOpen ||
      markdownExportOpen ||
      (formatPainter &&
        !nodes.some((node) => node.id === formatPainter.sourceId))
    )
      cancelFormatPainter();
  }, [
    editable,
    selectedTool,
    editing,
    editingEdge,
    annotationBrowser,
    imageViewer,
    groupPicker,
    searchOpen,
    markdownExportOpen,
    nodes,
    formatPainter,
    cancelFormatPainter,
  ]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      importGenerationRef.current += 1;
    },
    [],
  );

  const cancelIdleResolution = useCallback(() => {
    cancelIdleResolutionRef.current?.();
    cancelIdleResolutionRef.current = null;
  }, []);

  const requestSources = useCallback(
    (
      priority: SourceResolutionPriority,
      sources: readonly SourceResolutionRequest[],
      generation = sourceGenerationRef.current,
    ) => {
      if (generation !== sourceGenerationRef.current) return;
      const requested = sources.filter(({ nodeId, refresh }) => {
        const previous = sourcePrioritiesRef.current.get(nodeId);
        if (
          !refresh &&
          previous &&
          SOURCE_PRIORITY_ORDER[previous] <= SOURCE_PRIORITY_ORDER[priority]
        ) {
          return false;
        }
        sourcePrioritiesRef.current.set(nodeId, priority);
        return true;
      });
      const generationWasAnnounced =
        sourceGenerationAnnouncedRef.current === generation;
      if (!requested.length && generationWasAnnounced) return;
      sourceStatesRef.current = updateSourceResolutionStates(
        sourceStatesRef.current,
        requested.map(({ nodeId }) => ({ nodeId, status: "loading" })),
      );
      if (requested.length) renderSourceState((revision) => revision + 1);
      sourceGenerationAnnouncedRef.current = generation;
      propsRef.current.onResolveAcademicSources?.(
        newId("source-resolution"),
        generation,
        priority,
        requested,
      );
    },
    [],
  );

  const currentSourceRequests = useCallback(
    () =>
      prioritizedSourceRequests(nodesRef.current, viewportRef.current, {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    [nodesRef, viewportRef],
  );

  const scheduleSourceResolution = useCallback(() => {
    cancelIdleResolution();
    const generation = sourceGenerationRef.current;
    const requests = currentSourceRequests();
    requestSources("selected", requests.selected, generation);
    requestSources("visible", requests.visible, generation);

    const runIdle = () => {
      cancelIdleResolutionRef.current = null;
      if (generation !== sourceGenerationRef.current) return;
      requestSources("idle", currentSourceRequests().idle, generation);
    };
    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(runIdle);
      cancelIdleResolutionRef.current = () => window.cancelIdleCallback(idleId);
    } else {
      const timeoutId = window.setTimeout(runIdle, 0);
      cancelIdleResolutionRef.current = () => window.clearTimeout(timeoutId);
    }
  }, [cancelIdleResolution, currentSourceRequests, requestSources]);

  const requestVisibleSources = useCallback(() => {
    const requests = currentSourceRequests();
    requestSources("selected", requests.selected);
    requestSources("visible", requests.visible);
  }, [currentSourceRequests, requestSources]);

  const loadSnapshot = useCallback(
    (value: CanvasDocument) => {
      cancelFormatPainter();
      setCopiedStyle(null);
      setStyleFeedback(null);
      lastPaintedNodeRef.current = null;
      setGroupPicker(null);
      setGroupPreviewId(null);
      setGroupFeedback(null);
      setSearchOpen(false);
      setSearchQuery("");
      setMarkdownExportOpen(false);
      setExportStatus(null);
      continuationRef.current = null;
      connectionCanceledRef.current = true;
      importGenerationRef.current += 1;
      cancelIdleResolution();
      annotationBrowserRef.current = replaceDocumentAnnotationBrowserSession(
        annotationBrowserRef.current,
      );
      setAnnotationBrowser(annotationBrowserRef.current);
      noteRefreshRuntimeRef.current?.clear();
      sourceRefreshRuntimeRef.current?.clear();
      academicAcquisitionRef.current?.clear();
      notePickRequestsRef.current.clear();
      openSourceRequestsRef.current.clear();
      clearCanvasNotice();
      annotationBrowserOriginNodeIdRef.current = null;
      sourceGenerationRef.current += 1;
      sourcePrioritiesRef.current.clear();
      sourceStatesRef.current = createSourceResolutionStates(value.nodes);
      fitPendingViewRef.current = hasDefaultTutorialViewport(value);
      loadDocumentSnapshot(value);
      setSourceCycle(sourceGenerationRef.current);
    },
    [
      cancelFormatPainter,
      cancelIdleResolution,
      clearCanvasNotice,
      loadDocumentSnapshot,
    ],
  );

  const applySourceResolutionBatch = useCallback(
    (generation: number, results: SourceResolutionResult[]) => {
      if (generation !== sourceGenerationRef.current) return;
      const current = results.filter(
        (result) => result.generation === generation,
      );
      if (!current.length) return;
      sourceStatesRef.current = updateSourceResolutionStates(
        sourceStatesRef.current,
        current.map((result) =>
          result.status === "resolved"
            ? { nodeId: result.nodeId, status: "resolved" as const }
            : {
                nodeId: result.nodeId,
                status: "unavailable" as const,
                message: result.message,
              },
        ),
      );
      renderSourceState((revision) => revision + 1);
      const explicitResults = sourceRefreshRuntime.apply(generation, current);
      for (const result of explicitResults) {
        if (result.status !== "resolved") continue;
        clearMatchingNotice(
          (notice) =>
            notice.code === "source-refresh-failed" &&
            notice.nodeId === result.nodeId,
        );
      }
      const failedRefresh = explicitResults.find(
        (result) => result.status === "unavailable",
      );
      if (failedRefresh?.status === "unavailable") {
        showCanvasNotice({
          code: "source-refresh-failed",
          nodeId: failedRefresh.nodeId,
          failureCode: failedRefresh.code,
        });
      }
    },
    [clearMatchingNotice, showCanvasNotice, sourceRefreshRuntime],
  );

  const refreshNoteSource = useCallback(
    (node: CanvasFlowNode) => {
      noteRefreshRuntime.request(node, labels);
    },
    [labels, noteRefreshRuntime],
  );

  const refreshAcademicSource = useCallback(
    (node: CanvasFlowNode) => {
      const request = sourceRefreshRuntime.request(node);
      if (!request) return;
      requestSources("selected", [{ ...request, refresh: true }]);
    },
    [requestSources, sourceRefreshRuntime],
  );

  const refreshNodeSource = useCallback(
    (node: CanvasFlowNode) => {
      if (node.data.model.kind === "note") refreshNoteSource(node);
      else refreshAcademicSource(node);
    },
    [refreshAcademicSource, refreshNoteSource],
  );

  const applyNoteRefresh = useCallback(
    (
      requestId: string,
      nodeId: string,
      acquisition: Extract<AcademicAcquisition, { kind: "note" }>,
    ) => {
      if (noteRefreshRuntime.resolve(requestId, nodeId, acquisition)) {
        clearMatchingNotice(
          (notice) =>
            notice.code === "note-refresh-failed" && notice.nodeId === nodeId,
        );
        sourceStatesRef.current = updateSourceResolutionStates(
          sourceStatesRef.current,
          [{ nodeId, status: "resolved" }],
        );
        renderSourceState((revision) => revision + 1);
      }
    },
    [clearMatchingNotice, noteRefreshRuntime],
  );

  const openAnnotationBrowser = useCallback((node: CanvasFlowNode) => {
    const model = node.data.model;
    const source = annotationListSourceForNode(model);
    if (!source || annotationBrowserRef.current) return;
    const requestId = newId("annotations");
    const session = openAnnotationBrowserSession(requestId, source);
    annotationBrowserOriginNodeIdRef.current = node.id;
    annotationBrowserRef.current = session;
    setAnnotationBrowser(session);
    propsRef.current.onListLiteratureAnnotations?.(requestId, source);
  }, []);

  const applyAnnotationCandidates = useCallback(
    (
      requestId: string,
      source: AnnotationListSource,
      candidates: AnnotationCandidate[],
      failures: AnnotationListFailure[],
    ) => {
      const current = annotationBrowserRef.current;
      const next = acceptAnnotationListResult(current, requestId, source, {
        candidates,
        failures,
      });
      if (next === current) return;
      const originNodeId = annotationBrowserOriginNodeIdRef.current;
      if (originNodeId && "itemKey" in source) {
        applyLiteratureAnnotationCount(originNodeId, source, candidates.length);
      }
      annotationBrowserRef.current = next;
      setAnnotationBrowser(next);
      if (failures.length) {
        showCanvasNotice({
          code: "annotations-partial-failure",
          requestId,
          failureCodes: failures.map((failure) => failure.code),
        });
      } else {
        clearMatchingNotice(
          (notice) =>
            notice.code === "annotations-unavailable" ||
            notice.code === "annotations-partial-failure",
        );
      }
    },
    [applyLiteratureAnnotationCount, clearMatchingNotice, showCanvasNotice],
  );

  const rejectAnnotationList = useCallback(
    (
      requestId: string,
      source: AnnotationListSource,
      failure: AnnotationListFailure,
    ) => {
      const current = annotationBrowserRef.current;
      const next = acceptAnnotationListFailure(
        current,
        requestId,
        source,
        failure,
      );
      if (next === current) return;
      annotationBrowserRef.current = next;
      setAnnotationBrowser(next);
      showCanvasNotice({
        code: "annotations-unavailable",
        requestId,
        failureCode: failure.code,
      });
    },
    [showCanvasNotice],
  );

  const closeAnnotationBrowser = useCallback(() => {
    annotationBrowserRef.current = closeAnnotationBrowserSession(
      annotationBrowserRef.current,
    );
    setAnnotationBrowser(annotationBrowserRef.current);
    annotationBrowserOriginNodeIdRef.current = null;
  }, []);

  const addSelectedAnnotations = useCallback(() => {
    const session = annotationBrowserRef.current;
    const originNodeId = annotationBrowserOriginNodeIdRef.current;
    if (!session || !originNodeId || session.state.status !== "ready") {
      closeAnnotationBrowser();
      return;
    }
    const addedNodeIds = createQuoteBatchRuntime({
      getWorkingDocument: workingSnapshot,
      getHistoryDocument: snapshotNow,
      applyDocument,
      commitHistory: (document) => documentHistory.commit(document),
      createNodeId: () => newId("quote"),
      createConnectionId: () => newId("edge"),
    }).add(originNodeId, session.state.candidates, session.selectedKeys);
    if (addedNodeIds.length) {
      setNodes((current) =>
        current.map((node) => ({
          ...node,
          selected: node.id === originNodeId,
        })),
      );
      sourceStatesRef.current = updateSourceResolutionStates(
        sourceStatesRef.current,
        addedNodeIds.map((nodeId) => ({ nodeId, status: "idle" })),
      );
      renderSourceState((revision) => revision + 1);
      setSourceCycle((cycle) => cycle + 1);
    }
    closeAnnotationBrowser();
  }, [
    applyDocument,
    closeAnnotationBrowser,
    documentHistory,
    setNodes,
    snapshotNow,
    workingSnapshot,
  ]);

  const focusExistingAnnotation = useCallback(
    (annotationIdentity: string) => {
      const existing = nodesRef.current.find(
        (node) =>
          node.data.model.kind === "quote" &&
          nativeAnnotationIdentity(node.data.model.source) ===
            annotationIdentity,
      );
      if (!existing) return;
      closeAnnotationBrowser();
      setNodes((current) =>
        current.map((node) => ({
          ...node,
          selected: node.id === existing.id,
        })),
      );
      void flowRef.current?.fitView({
        nodes: [{ id: existing.id }],
        padding: 0.4,
        duration: 200,
      });
      window.requestAnimationFrame(() => {
        const canvasHost = canvasHostRef.current;
        const existingElement = Array.from(
          canvasHost?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [],
        ).find((element) => element.dataset.id === existing.id);
        (existingElement ?? canvasHost)?.focus();
      });
    },
    [closeAnnotationBrowser, nodesRef, setNodes],
  );

  const applyNodePositions = useCallback(
    (positioned: readonly CanvasFlowNode[]) => {
      const document = moveNodesInDocument(
        workingSnapshot(),
        positioned.map((node) => ({ id: node.id, position: node.position })),
      );
      const models = new Map(document.nodes.map((node) => [node.id, node]));
      setNodes((current) =>
        current.map((node) => {
          const model = models.get(node.id);
          return model
            ? {
                ...node,
                position: model.position,
                data: { ...node.data, model },
              }
            : node;
        }),
      );
    },
    [setNodes, workingSnapshot],
  );

  const deleteCanvasElements = useCallback(
    (nodeIds: string[], edgeIds: string[] = []) => {
      const nodeIdSet = new Set(nodeIds);
      const edgeIdSet = new Set(edgeIds);
      if (!nodeIdSet.size && !edgeIdSet.size) return;

      let document = workingSnapshot();
      const existingNodeIds = new Set(document.nodes.map((node) => node.id));
      const existingEdgeIds = new Set(
        document.connections.map((connection) => connection.id),
      );
      if (
        !nodeIds.some((id) => existingNodeIds.has(id)) &&
        !edgeIds.some((id) => existingEdgeIds.has(id))
      ) {
        return;
      }

      const settledDrag = settleFrameDragState(
        frameDragRef.current ?? undefined,
      );
      frameDragRef.current = settledDrag.state ?? null;
      clearSmartGuides();
      if (
        nodeDragRef.current &&
        nodeIds.some((id) => nodeDragRef.current!.ids.has(id))
      )
        nodeDragRef.current.ending = true;
      const deletedAssets = canvasAssetReferences({
        ...document,
        nodes: document.nodes.filter((node) => nodeIdSet.has(node.id)),
      });
      if (deletedAssets.length)
        propsRef.current.onDeletedCanvasAssets?.(deletedAssets);
      pushHistory();
      for (const nodeId of nodeIdSet) {
        document = deleteNodeFromDocument(document, nodeId);
      }
      if (edgeIdSet.size) {
        document = {
          ...document,
          connections: document.connections.filter(
            (connection) => !edgeIdSet.has(connection.id),
          ),
        };
      }
      applyDocument(document);
      bump();
    },
    [applyDocument, bump, clearSmartGuides, pushHistory, workingSnapshot],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<CanvasFlowNode>[]) => {
      const removedNodeIds = changes
        .filter((change) => change.type === "remove")
        .map((change) => change.id);
      if (removedNodeIds.length) {
        deleteCanvasElements(removedNodeIds);
      }

      let retainedChanges: NodeChange<CanvasFlowNode>[] = changes.filter(
        (change) => change.type !== "remove",
      );
      if (!retainedChanges.length) return;
      if (retainedChanges.some((change) => change.type === "add")) {
        pushHistory();
      }

      const resizeChanges = retainedChanges.filter(
        (change) => change.type === "dimensions",
      );
      if (
        resizeChanges.some((change) => change.resizing === true) &&
        !resizingRef.current
      ) {
        pushHistory();
        resizingRef.current = true;
      }
      if (resizeChanges.some((change) => change.resizing === false))
        resizingRef.current = false;

      const drag = frameDragRef.current;
      const nodeDrag = nodeDragRef.current;
      if (drag?.phase === "ending" || nodeDrag?.ending) {
        retainedChanges = retainedChanges.flatMap<NodeChange<CanvasFlowNode>>(
          (change) =>
            change.type !== "position" ||
            change.dragging === undefined ||
            (nodeDrag && !nodeDrag.ids.has(change.id))
              ? [change]
              : change.dragging === false
                ? [
                    {
                      type: "position" as const,
                      id: change.id,
                      dragging: false,
                    },
                  ]
                : [],
        );
        if (!retainedChanges.length) return;
      }
      if (
        nodeDrag &&
        !nodeDrag.ending &&
        retainedChanges.some(
          (change) => change.type === "position" && change.position,
        )
      ) {
        // React Flow reports pointer positions from the original grab point.
        // Apply one correction to the whole selection, never to each card.
        const proposed = new Map(
          retainedChanges.flatMap((change) =>
            change.type === "position" && change.position
              ? [[change.id, change.position] as const]
              : [],
          ),
        );
        const movingFrames = new Set(
          nodesRef.current
            .filter(
              (node) =>
                nodeDrag.ids.has(node.id) && node.data.model.kind === "frame",
            )
            .map((node) => node.id),
        );
        const rect = (node: CanvasFlowNode): GuideRect => {
          const position = proposed.get(node.id) ?? node.position;
          return {
            id: node.id,
            x: position.x,
            y: position.y,
            ...nodeSize(node),
          };
        };
        const moving = nodesRef.current.filter(
          (node) =>
            nodeDrag.ids.has(node.id) &&
            !node.hidden &&
            (node.data.model.kind === "frame" ||
              !movingFrames.has(node.data.model.frameId ?? "")),
        );
        const viewport = flowRef.current?.getViewport() ?? viewportRef.current;
        const host = canvasHostRef.current;
        const stationary = nodesRef.current.filter((node) => {
          if (
            nodeDrag.ids.has(node.id) ||
            node.hidden ||
            node.data.model.kind === "frame" ||
            movingFrames.has(node.data.model.frameId ?? "")
          )
            return false;
          const size = nodeSize(node);
          return (
            !host ||
            (node.position.x + size.width >= -viewport.x / viewport.zoom &&
              node.position.y + size.height >= -viewport.y / viewport.zoom &&
              node.position.x <=
                (host.clientWidth - viewport.x) / viewport.zoom &&
              node.position.y <=
                (host.clientHeight - viewport.y) / viewport.zoom)
          );
        });
        const snapped = computeSmartSnap({
          moving: moving.map(rect),
          stationary: stationary.map(rect),
          primaryId: nodeDrag.primaryId,
          zoom: viewport.zoom,
          disabled: nodeDrag.disabled,
        });
        retainedChanges = retainedChanges.map((change) =>
          change.type === "position" && change.position
            ? {
                ...change,
                position: {
                  x: change.position.x + snapped.delta.x,
                  y: change.position.y + snapped.delta.y,
                },
              }
            : change,
        );
        setSmartGuides({
          guides: snapped.guides,
          gaps: snapped.gaps,
          zoom: viewport.zoom,
        });
      }
      const positionUpdates = retainedChanges.flatMap((change) =>
        change.type === "position" && change.position
          ? [{ id: change.id, position: change.position }]
          : [],
      );

      if (drag?.phase === "active" && positionUpdates.length) {
        setNodes((current) => {
          const moved = updateFrameDragFlowNodes(
            current,
            drag,
            positionUpdates,
          );
          frameDragRef.current = moved.state;
          return applyCanvasNodeChanges(retainedChanges, moved.nodes);
        });
      } else {
        setNodes((current) => applyCanvasNodeChanges(retainedChanges, current));
      }

      if (!drag || drag.phase !== "active") {
        if (retainedChanges.some((change) => change.type !== "select")) bump();
      }
    },
    [
      bump,
      deleteCanvasElements,
      edgesRef,
      nodesRef,
      pushHistory,
      shellRef,
      viewportRef,
    ],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<CanvasFlowEdge>[]) => {
      const removedEdgeIds = changes
        .filter((change) => change.type === "remove")
        .map((change) => change.id);
      if (removedEdgeIds.length) {
        deleteCanvasElements([], removedEdgeIds);
      }
      const retainedChanges = changes.filter(
        (change) => change.type !== "remove",
      );
      if (!retainedChanges.length) return;
      setEdges((current) => applyEdgeChanges(retainedChanges, current));
      if (retainedChanges.some((change) => change.type !== "select")) bump();
    },
    [bump, deleteCanvasElements],
  );

  const beginNodeDrag = useCallback<OnNodeDrag<CanvasFlowNode>>(
    (event, node, draggedNodes) => {
      pushHistory();
      clearSmartGuides();
      nodeDragRef.current = {
        ids: new Set(draggedNodes.map((dragged) => dragged.id)),
        primaryId: node.id,
        disabled:
          "altKey" in event ? heldController.pointer(event).freeMove : false,
        ending: false,
      };
      frameDragRef.current =
        beginFrameDragState(
          workingSnapshot(),
          draggedNodes.map((dragged) => dragged.id),
        ) ?? null;
    },
    [clearSmartGuides, pushHistory, workingSnapshot, heldController],
  );

  const endFrameDrag = useCallback(() => {
    clearSmartGuides();
    if (nodeDragRef.current) nodeDragRef.current.ending = true;
    const settled = settleFrameDragState(frameDragRef.current ?? undefined);
    frameDragRef.current = settled.state ?? null;
    if (settled.notify) bump();
  }, [bump, clearSmartGuides]);

  const finishNodeDrag = useCallback<OnNodeDrag<CanvasFlowNode>>(() => {
    nodeDragRef.current = null;
    clearSmartGuides();
    const stopped = finishFrameDragState(frameDragRef.current ?? undefined);
    frameDragRef.current = stopped.state ?? null;
    if (stopped.notify) bump();
  }, [bump, clearSmartGuides]);

  useEffect(() => {
    const onMove = (event: MouseEvent | KeyboardEvent) => {
      if (!nodeDragRef.current) return;
      const held =
        event instanceof KeyboardEvent
          ? event.type === "keyup"
            ? heldController.keyUp(event)
            : heldController.keyDown(event)
          : heldController.pointer(event);
      nodeDragRef.current.disabled = held.freeMove;
      if (held.freeMove) clearSmartGuides();
    };
    // Capture modifiers before React Flow's window-level drag handler.
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("keydown", onMove, true);
    window.addEventListener("keyup", onMove, true);
    window.addEventListener("blur", endFrameDrag);
    window.addEventListener("pointercancel", endFrameDrag);
    return () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("keydown", onMove, true);
      window.removeEventListener("keyup", onMove, true);
      window.removeEventListener("blur", endFrameDrag);
      window.removeEventListener("pointercancel", endFrameDrag);
    };
  }, [clearSmartGuides, endFrameDrag, heldController]);

  const onConnect = useCallback(
    (connection: Connection) => {
      continuationRef.current = null;
      if (connectionCanceledRef.current || !editableRef.current) return;
      pushHistory();
      const id = newId("edge");
      const color = "#9ca3af";
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id,
            data: {
              connection: {
                id,
                kind: "basic",
                source: connection.source,
                target: connection.target,
                sourceHandle: connection.sourceHandle,
                targetHandle: connection.targetHandle,
                color,
                arrow: true,
              },
            },
            style: { stroke: color },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              width: 16,
              height: 16,
              color,
            },
          },
          current,
        ),
      );
      bump();
    },
    [bump, pushHistory],
  );

  const onReconnect = useCallback(
    (edge: CanvasFlowEdge, connection: Connection) => {
      if (!editableRef.current || connectionCanceledRef.current) return;
      if (
        edge.source === connection.source &&
        edge.target === connection.target &&
        edge.sourceHandle === connection.sourceHandle &&
        edge.targetHandle === connection.targetHandle
      )
        return;
      const rawEdge = edgesRef.current.find(
        (candidate) => candidate.id === edge.id,
      );
      if (!rawEdge) return;
      pushHistory();
      setEdges((current) =>
        reconnectEdge(rawEdge, connection, current, {
          shouldReplaceId: false,
        }),
      );
      bump();
    },
    [bump, edgesRef, pushHistory],
  );

  const addLinkCard = useCallback(
    (url: string) => {
      const center = flowRef.current?.screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      }) ?? { x: 120, y: 120 };
      const nodeId = newId("text");
      setActiveTool("select");
      pushHistory();
      const created = canvasDocumentToFlow({
        version: 2,
        nodes: [
          createLinkCardNode(
            url,
            {
              x: center.x - LINK_CARD_SIZE.width / 2,
              y: center.y - LINK_CARD_SIZE.height / 2,
            },
            nodeId,
          ),
        ],
        connections: [],
      }).nodes[0];
      setNodes((current) => [
        ...current.map((node) =>
          node.selected ? { ...node, selected: false } : node,
        ),
        { ...created, selected: true },
      ]);
      bump();
    },
    [bump, pushHistory],
  );
  const addLinkCardRef = useRef(addLinkCard);
  addLinkCardRef.current = addLinkCard;

  const addNode = useCallback(
    (kind: CanvasNodeKind, position?: { x: number; y: number }) => {
      const center = position ??
        flowRef.current?.screenToFlowPosition({
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        }) ?? { x: 120, y: 120 };
      const nodeId = newId(kind);
      setActiveTool("select");
      if (kind === "literature") {
        const requestId = `pick-${nodeId}-${Date.now().toString(36)}`;
        academicAcquisition.placeLiterature(requestId, nodeId, center);
        return;
      }
      pushHistory();
      const created = canvasDocumentToFlow({
        version: 2,
        nodes: [
          createCanvasNode(
            kind,
            center,
            nodeId,
            kind === "note"
              ? noteTemplates.find(
                  (template) => template.id === activeNoteTemplateId,
                )
              : undefined,
          ),
        ],
        connections: [],
      }).nodes[0];
      const editOnCreate = isStampTool(kind) && shouldEditOnCreate(kind);
      setNodes((current) => {
        const next = [...current, created];
        return editOnCreate
          ? (beginNodeEditing(next, nodeId)?.nodes ?? next)
          : next;
      });
      bump();
      if (editOnCreate) {
        setDetailsTarget(null);
        setEditingEdge(null);
        editingRevisionRef.current += 1;
        setEditing({ nodeId, value: flowNodeText(created) });
      }
    },
    [
      academicAcquisition,
      activeNoteTemplateId,
      bump,
      noteTemplates,
      pushHistory,
    ],
  );

  const pickNoteReference = useCallback(
    (nodeId: string) => {
      if (
        nodesRef.current.find((node) => node.id === nodeId)?.data.model.kind !==
        "note"
      )
        return;
      armEditFocusHold(holdEditFocusRef);
      const requestId = newId("note-reference");
      notePickRequestsRef.current.set(requestId, nodeId);
      propsRef.current.onPickAcademicSource(requestId, nodeId, "literature");
    },
    [nodesRef],
  );

  const openContextMenu = useCallback(
    (
      event: { clientX: number; clientY: number; target?: EventTarget | null },
      nodeId: string,
      flowPosition?: { x: number; y: number },
    ) => {
      const width = 220;
      const height = 480;
      const attachmentId =
        event.target instanceof Element
          ? event.target
              .closest("[data-zmd-note-attachment]")
              ?.getAttribute("data-zmd-note-attachment")
          : null;
      setMenu({
        ...(attachmentId ? { attachmentId } : {}),
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
        y: Math.max(
          8,
          Math.min(event.clientY, window.innerHeight - height - 8),
        ),
        nodeId,
        ...(flowPosition ? { flowPosition } : {}),
      });
    },
    [],
  );

  const flowPoint = useCallback((clientX: number, clientY: number) => {
    return (
      flowRef.current?.screenToFlowPosition({ x: clientX, y: clientY }) ?? {
        x: clientX,
        y: clientY,
      }
    );
  }, []);

  const reportFileFailures = useCallback(
    (
      failures: Awaited<ReturnType<typeof importWhiteboardFiles>>["failures"],
    ) => {
      if (!failures.length) return;
      setFileNotice(
        failures
          .map((failure) =>
            fileImportFailureMessage(failure, {
              parentRequired: labels.fileParentRequired,
              fileTooLarge: fileLabel(
                labels,
                "fileTooLarge",
                "Files must be 15 MB or smaller, up to 30 MB per batch.",
              ),
              fileImportFailed: fileLabel(
                labels,
                "fileImportFailed",
                "The file could not be imported.",
              ),
            }),
          )
          .join(" "),
      );
    },
    [labels],
  );

  const noteCapacityAllows = useCallback(
    (note: Extract<CanvasNode, { kind: "note" }>, count: number) => {
      if ((note.attachments?.length ?? 0) + count <= MAX_NOTE_ATTACHMENTS)
        return true;
      setFileNotice(
        labels.noteAttachmentLimit ??
          `A note can contain up to ${MAX_NOTE_ATTACHMENTS} attachments.`,
      );
      return false;
    },
    [labels],
  );

  const applyImportedFilesToNote = useCallback(
    (
      files: readonly ImportedCanvasFile[],
      nodeId: string,
      options: {
        editing?: { revision: number; value: string };
        selection?: { start: number; end: number };
      } = {},
    ) => {
      if (!files.length || !mountedRef.current || !editableRef.current)
        return false;
      const node = nodesRef.current.find(
        (candidate) => candidate.id === nodeId,
      );
      if (!node || node.data.model.kind !== "note") return false;
      const currentEditing = editingRef.current;
      if (options.editing) {
        if (
          !currentEditing ||
          !isEditingImportSessionCurrent(
            { ...currentEditing, revision: editingRevisionRef.current },
            {
              nodeId,
              value: options.editing.value,
              revision: options.editing.revision,
            },
          )
        ) {
          return false;
        }
      } else if (currentEditing?.nodeId === nodeId) {
        return false;
      }

      const images = files
        .map((file) => importedImageMarkdown(file))
        .filter(Boolean);
      const attachments: NoteAttachment[] = files
        .filter((file) => !importedImageMarkdown(file))
        .map((file) => ({
          id: newId("note-file"),
          title: file.title.slice(0, 512),
          contentType: file.contentType.slice(0, 160),
          size: file.size,
          ...(file.fileData !== undefined
            ? { fileData: file.fileData }
            : "fileAsset" in file && file.fileAsset
              ? { fileAsset: file.fileAsset }
              : "source" in file
                ? { source: file.source }
                : {}),
          ...(file.preview !== undefined
            ? { preview: file.preview.slice(0, 2000) }
            : {}),
        }));
      if (!noteCapacityAllows(node.data.model, attachments.length))
        return false;

      if (options.editing) {
        const current = currentEditing!;
        const textarea = editingTextareaRef.current;
        const start = Math.min(
          options.selection?.start ??
            textarea?.selectionStart ??
            current.value.length,
          current.value.length,
        );
        const end = Math.min(
          options.selection?.end ?? textarea?.selectionEnd ?? start,
          current.value.length,
        );
        if (images.length) {
          const markdown = images.join("\n");
          updateEditingDraft(
            nodeId,
            `${current.value.slice(0, start)}${markdown}${current.value.slice(end)}`,
          );
          window.requestAnimationFrame(() => {
            const textarea = editingTextareaRef.current;
            if (!textarea) return;
            const caret = start + markdown.length;
            textarea.setSelectionRange(caret, caret);
          });
        }
        if (attachments.length) {
          pushHistory();
          setNodes((currentNodes) =>
            currentNodes.map((candidate) =>
              candidate.id === nodeId
                ? updateFlowNodeModel(candidate, (model) =>
                    model.kind === "note"
                      ? {
                          ...model,
                          attachments: [
                            ...(model.attachments ?? []),
                            ...attachments,
                          ],
                        }
                      : model,
                  )
                : candidate,
            ),
          );
          bump();
        }
      } else if (images.length || attachments.length) {
        const current = node.data.model.content;
        const markdown = images.join("\n");
        const separator = current && !current.endsWith("\n") ? "\n\n" : "";
        const nextContent = `${current}${separator}${markdown}`;
        pushHistory();
        setNodes((currentNodes) =>
          currentNodes.map((candidate) =>
            candidate.id === nodeId
              ? updateFlowNodeModel(candidate, (model) =>
                  model.kind === "note"
                    ? {
                        ...model,
                        ...(images.length ? { content: nextContent } : {}),
                        ...(attachments.length
                          ? {
                              attachments: [
                                ...(model.attachments ?? []),
                                ...attachments,
                              ],
                            }
                          : {}),
                      }
                    : model,
                )
              : candidate,
          ),
        );
        bump();
      }
      return true;
    },
    [
      bump,
      noteCapacityAllows,
      nodesRef,
      pushHistory,
      setNodes,
      updateEditingDraft,
    ],
  );

  const addImportedFilesToNote = useCallback(
    async (
      input: Iterable<File>,
      nodeId: string,
      editingSession?: { revision: number; value: string },
      selection?: { start: number; end: number },
    ) => {
      const generation = importGenerationRef.current;
      const files = Array.from(input);
      const note = nodesRef.current.find((node) => node.id === nodeId)?.data
        .model;
      if (
        !editableRef.current ||
        note?.kind !== "note" ||
        !noteCapacityAllows(
          note,
          files.filter(consumesNoteAttachmentSlot).length,
        )
      )
        return;
      await importWhiteboardFiles(files, propsRef.current.getFileStore?.(), {
        note: true,
        accept: (result) => {
          if (!mountedRef.current || generation !== importGenerationRef.current)
            return false;
          reportFileFailures(result.failures);
          return applyImportedFilesToNote(result.files, nodeId, {
            editing: editingSession,
            selection,
          });
        },
      });
    },
    [
      applyImportedFilesToNote,
      nodesRef,
      noteCapacityAllows,
      reportFileFailures,
    ],
  );

  const addImportedFiles = useCallback(
    async (input: Iterable<File>, origin?: { x: number; y: number }) => {
      const generation = importGenerationRef.current;
      await importWhiteboardFiles(input, propsRef.current.getFileStore?.(), {
        accept: (result) => {
          if (
            !mountedRef.current ||
            !editableRef.current ||
            generation !== importGenerationRef.current
          )
            return false;
          reportFileFailures(result.failures);
          if (!result.files.length) return false;
          const point =
            origin ?? flowPoint(window.innerWidth / 2, window.innerHeight / 2);
          const imported = result.files.map((file, index) => {
            const model = createBasicNode(
              "attachment",
              {
                x: point.x + (index % 3) * 280,
                y: point.y + Math.floor(index / 3) * 260,
              },
              newId("attachment"),
            );
            model.data = {
              ...model.data,
              title: file.title,
              subtitle: file.contentType,
              contentType: file.contentType,
              size: file.size,
              ...(file.fileData !== undefined
                ? { fileData: file.fileData }
                : "fileAsset" in file && file.fileAsset
                  ? { fileAsset: file.fileAsset }
                  : "source" in file
                    ? { source: file.source }
                    : {}),
              ...(file.preview !== undefined ? { preview: file.preview } : {}),
              ...("thumbnailAsset" in file && file.thumbnailAsset
                ? { thumbnailAsset: file.thumbnailAsset }
                : {}),
              ...(file.image !== undefined ? { image: file.image } : {}),
              ...(file.imageWidth !== undefined
                ? { imageWidth: file.imageWidth }
                : {}),
              ...(file.imageHeight !== undefined
                ? { imageHeight: file.imageHeight }
                : {}),
            } as typeof model.data;
            if (file.image || file.contentType.startsWith("image/")) {
              model.height = 220;
            } else if (file.preview) {
              model.height = 180;
            }
            return canvasDocumentToFlow({
              version: 2,
              nodes: [model],
              connections: [],
            }).nodes[0];
          });
          pushHistory();
          setNodes((current) => [
            ...current.map((node) => ({ ...node, selected: false })),
            ...imported.map((node) => ({ ...node, selected: true })),
          ]);
          bump();
          return true;
        },
      });
    },
    [bump, flowPoint, pushHistory, reportFileFailures, setNodes],
  );

  const editingTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const addFilesToEditing = useCallback(
    async (
      input: Iterable<File>,
      nodeId: string,
      expected?: { revision: number; value: string },
    ) => {
      const session = editingRef.current;
      if (!session || session.nodeId !== nodeId) return;
      if (
        expected &&
        !isEditingImportSessionCurrent(
          { ...session, revision: editingRevisionRef.current },
          { nodeId, ...expected },
        )
      )
        return;
      if (
        nodesRef.current.find((node) => node.id === nodeId)?.data.model.kind !==
        "note"
      )
        return;
      const revision = editingRevisionRef.current;
      const selection = {
        start:
          editingTextareaRef.current?.selectionStart ??
          editingRef.current?.value.length ??
          0,
        end:
          editingTextareaRef.current?.selectionEnd ??
          editingTextareaRef.current?.value.length ??
          0,
      };
      await addImportedFilesToNote(
        input,
        nodeId,
        expected ?? { revision, value: session.value },
        selection,
      );
    },
    [addImportedFilesToNote, nodesRef],
  );

  const openFilePicker = useCallback(
    (
      mode: "attachment" | "note",
      position?: { x: number; y: number },
      noteId?: string,
    ) => {
      filePickerModeRef.current = mode;
      filePickerPositionRef.current = position;
      filePickerNoteRef.current =
        mode === "note" && noteId
          ? {
              nodeId: noteId,
              generation: importGenerationRef.current,
              ...(editingRef.current?.nodeId === noteId
                ? {
                    editing: {
                      revision: editingRevisionRef.current,
                      value: editingRef.current.value,
                    },
                  }
                : {}),
            }
          : null;
      const input = fileInputRef.current;
      if (!input) return;
      input.value = "";
      input.click();
    },
    [],
  );

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.currentTarget.files;
      const noteTarget = filePickerNoteRef.current;
      const mode = filePickerModeRef.current;
      const position = filePickerPositionRef.current;
      filePickerPositionRef.current = undefined;
      filePickerNoteRef.current = null;
      event.currentTarget.value = "";
      if (!files?.length) return;
      const input = Array.from(files);
      if (mode === "note" && noteTarget) {
        if (noteTarget.generation !== importGenerationRef.current) return;
        if (noteTarget.editing) {
          void addFilesToEditing(input, noteTarget.nodeId, noteTarget.editing);
        } else {
          void addImportedFilesToNote(input, noteTarget.nodeId);
        }
      } else {
        void addImportedFiles(input, position);
      }
    },
    [addFilesToEditing, addImportedFiles, addImportedFilesToNote],
  );

  const openEmbeddedFile = useCallback(
    (node: CanvasFlowNode) => {
      const file = embeddedFileInfo(node.data.model);
      if (!file) {
        setFileNotice(
          fileLabel(labels, "fileUnavailable", "The file is unavailable."),
        );
        return;
      }
      const handler = propsRef.current.onOpenFile;
      if (handler) {
        handler({ nodeId: node.id });
        return;
      }
      if (!file.fileData || !/^data:[^,]+,/i.test(file.fileData)) {
        setFileNotice(
          fileLabel(labels, "fileUnavailable", "The file is unavailable."),
        );
        return;
      }
      const blob = dataUrlBlob(file.fileData);
      if (!blob) {
        setFileNotice(
          fileLabel(labels, "fileUnavailable", "The file is unavailable."),
        );
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.title;
      anchor.rel = "noopener";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [labels],
  );

  const openNoteAttachment = useCallback(
    (node: CanvasFlowNode, attachmentId: string) => {
      const model = node.data.model;
      if (model.kind !== "note") return;
      const attachment = model.attachments?.find(
        (candidate) => candidate.id === attachmentId,
      );
      if (!attachment) {
        setFileNotice(
          fileLabel(labels, "fileUnavailable", "The file is unavailable."),
        );
        return;
      }
      const handler = propsRef.current.onOpenFile;
      if (handler) {
        handler({ nodeId: node.id, attachmentId });
        return;
      }
      const blob = attachment.fileData && dataUrlBlob(attachment.fileData);
      if (!blob) {
        setFileNotice(
          fileLabel(labels, "fileUnavailable", "The file is unavailable."),
        );
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = attachment.title;
      anchor.rel = "noopener";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [labels],
  );

  const isNativeFileTransfer = useCallback(canAcceptNativeFileTransfer, []);

  const setFileDropTarget = useCallback(
    (nodeId: string | null) => {
      setFileDropTargetId(nodeId);
      setNodes((current) =>
        current.map((node) => {
          const classes = (node.className ?? "")
            .split(/\s+/u)
            .filter(Boolean)
            .filter((name) => name !== "is-file-drop-target");
          if (node.id === nodeId) classes.push("is-file-drop-target");
          return { ...node, className: classes.join(" ") || undefined };
        }),
      );
    },
    [setNodes],
  );

  const fileDropNodeId = useCallback((target: EventTarget | null) => {
    const element = (target as Element | null)?.closest?.(".react-flow__node");
    const nodeId = element?.getAttribute("data-id");
    if (nodeId) return nodeId;
    return (target as Element | null)?.closest?.(".zmd-board-editor")
      ? (editingRef.current?.nodeId ?? null)
      : null;
  }, []);

  const onCanvasDragOver = useCallback(
    (event: DragEvent) => {
      if (presentingRef.current) return;
      if (!isNativeFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      const nodeId = fileDropNodeId(event.target);
      setFileDropTarget(
        nodesRef.current.find((node) => node.id === nodeId)?.data.model.kind ===
          "note"
          ? nodeId
          : null,
      );
    },
    [fileDropNodeId, isNativeFileTransfer, setFileDropTarget, nodesRef],
  );

  const onCanvasDragLeave = useCallback(
    (event: DragEvent) => {
      if (!isNativeFileTransfer(event.dataTransfer)) return;
      const next = event.relatedTarget as Node | null;
      if (next && canvasHostRef.current?.contains(next)) return;
      setFileDropTarget(null);
    },
    [isNativeFileTransfer, setFileDropTarget],
  );

  const onCanvasDrop = useCallback(
    (event: DragEvent) => {
      if (presentingRef.current) {
        event.preventDefault();
        return;
      }
      if (!isNativeFileTransfer(event.dataTransfer)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer.files);
      const nodeId = fileDropNodeId(event.target);
      const node = nodeId
        ? nodesRef.current.find((candidate) => candidate.id === nodeId)
        : undefined;
      setFileDropTarget(null);
      if (node?.data.model.kind === "note") {
        const editingSession =
          editingRef.current?.nodeId === node.id
            ? {
                revision: editingRevisionRef.current,
                value: editingRef.current.value,
              }
            : undefined;
        if (editingSession) {
          void addFilesToEditing(files, node.id, editingSession);
        } else {
          void addImportedFilesToNote(files, node.id);
        }
        return;
      }
      void addImportedFiles(files, flowPoint(event.clientX, event.clientY));
    },
    [
      addFilesToEditing,
      addImportedFiles,
      addImportedFilesToNote,
      fileDropNodeId,
      flowPoint,
      isNativeFileTransfer,
      nodesRef,
      setFileDropTarget,
    ],
  );

  const cancelDraw = useCallback(() => {
    const session = drawRef.current;
    if (!session) return;
    drawRef.current = null;
    preDrawRef.current = null;
    setNodes((current) => current.filter((node) => node.id !== session.nodeId));
  }, []);

  const updateDraw = useCallback(
    (clientX: number, clientY: number, shift: boolean) => {
      const session = drawRef.current;
      if (!session) return;
      const current = flowPoint(clientX, clientY);
      const frame = frameFromDrag(session.origin, current, {
        kind: session.kind,
        shift,
      });
      setNodes((nodes) =>
        nodes.map((node) =>
          node.id === session.nodeId
            ? applyDrawFrame(node, frame, session.kind)
            : node,
        ),
      );
    },
    [flowPoint],
  );

  const finishDraw = useCallback(() => {
    const session = drawRef.current;
    if (!session) return;
    drawRef.current = null;
    const previous = preDrawRef.current;
    preDrawRef.current = null;
    if (previous) {
      documentHistory.push(previous.history);
    }
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        selected: node.id === session.nodeId,
      })),
    );
    setActiveTool(toolAfterDraw(session.kind));
    bump();
  }, [bump, documentHistory]);

  const beginDraw = useCallback(
    (
      event: {
        clientX: number;
        clientY: number;
        pointerId: number;
        shiftKey: boolean;
        ctrlKey: boolean;
        metaKey: boolean;
        altKey: boolean;
      },
      kind: DrawKind,
    ) => {
      const origin = flowPoint(event.clientX, event.clientY);
      const nodeId = newId(kind);
      const frame = frameFromDrag(origin, origin, {
        kind,
        shift: heldController.pointer(event).constrain,
      });
      preDrawRef.current = {
        history: snapshotNow(),
      };
      const model = createBasicNode(drawNodeKind(kind), origin, nodeId);
      model.style = { ...model.style, ...drawNodeStyle(kind) };
      if (model.kind === "rect" || model.kind === "ellipse") {
        // New shapes inherit the active theme until a color is chosen.
        delete model.style.fill;
        delete model.style.stroke;
      }
      const created = applyDrawFrame(
        canvasDocumentToFlow({
          version: 2,
          nodes: [model],
          connections: [],
        }).nodes[0],
        frame,
        kind,
      );
      drawRef.current = {
        nodeId,
        kind,
        origin,
        pointerId: event.pointerId,
      };
      setNodes((current) => [...current, created]);
    },
    [flowPoint, snapshotNow, heldController],
  );

  const inkRef = useRef<{
    pointerId: number;
    points: { x: number; y: number }[];
  } | null>(null);
  const [inkPreview, setInkPreview] = useState<string | null>(null);
  const finishInk = useCallback(
    (commit: boolean) => {
      const session = inkRef.current;
      inkRef.current = null;
      setInkPreview(null);
      if (!session || !commit || !editableRef.current) return;
      const model = createInkNode(session.points, newId("ink"));
      if (!model) return;
      const [created] = canvasDocumentToFlow({
        version: 2,
        nodes: [model],
        connections: [],
      }).nodes;
      pushHistory();
      setNodes((current) => [
        ...current.map((node) =>
          node.selected ? { ...node, selected: false } : node,
        ),
        created,
      ]);
      bump();
    },
    [bump, pushHistory, setNodes],
  );
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const session = inkRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      const events = event.getCoalescedEvents?.() ?? [event];
      for (const item of events.length ? events : [event])
        session.points.push(flowPoint(item.clientX, item.clientY));
      setInkPreview(livePath(session.points));
    };
    const onUp = (event: PointerEvent) => {
      const session = inkRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      finishInk(event.type === "pointerup");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [finishInk, flowPoint]);

  const eraseNode = useCallback(
    (id: string) => {
      deleteCanvasElements([id]);
    },
    [deleteCanvasElements],
  );

  const eraseEdge = useCallback(
    (id: string) => {
      deleteCanvasElements([], [id]);
    },
    [deleteCanvasElements],
  );

  const updateNode = useCallback(
    (nodeId: string, updater: (node: CanvasFlowNode) => CanvasFlowNode) => {
      pushHistory();
      setNodes((current) =>
        current.map((node) => (node.id === nodeId ? updater(node) : node)),
      );
      bump();
    },
    [bump, pushHistory],
  );

  const copyStyleFromNode = useCallback(
    (nodeId: string) => {
      const node = nodesRef.current.find(
        (candidate) => candidate.id === nodeId,
      );
      const style = node && copyNodeStyle(node.data.model);
      if (!style) return;
      cancelFormatPainter();
      setCopiedStyle(style);
      setStyleFeedback(labels.styleCopied ?? "Style copied");
      setMenu(null);
    },
    [nodesRef, cancelFormatPainter, labels.styleCopied],
  );

  const startFormatPainter = useCallback(
    (nodeId: string, continuous: boolean) => {
      if (!editableRef.current || editingRef.current || editingEdge) return;
      const node = nodesRef.current.find(
        (candidate) => candidate.id === nodeId,
      );
      const style = node && copyNodeStyle(node.data.model);
      if (!style) return;
      const session = { sourceId: nodeId, style, continuous };
      formatPainterRef.current = session;
      setFormatPainter(session);
      setCopiedStyle(style);
      setFormatTargetId(null);
      setStyleFeedback(null);
      setMenu(null);
      setDetailsTarget(null);
      setActiveTool("select");
      setNodes((current) =>
        current.map((item) => ({ ...item, selected: item.id === nodeId })),
      );
      setEdges((current) =>
        current.map((edge) => ({ ...edge, selected: false })),
      );
    },
    [editingEdge, nodesRef, setNodes, setEdges],
  );

  const applyStyleToNodes = useCallback(
    (ids: readonly string[], style: CopiedNodeStyle) => {
      if (!editableRef.current || editingRef.current || editingEdge) return;
      const targets = new Set(ids);
      let changed = false;
      const next = nodesRef.current.map((node) => {
        if (!targets.has(node.id)) return node;
        const model = applyNodeStyle(node.data.model, style);
        if (model === node.data.model) return node;
        changed = true;
        return { ...node, data: { ...node.data, model } };
      });
      if (!changed) return;
      pushHistory();
      setNodes(next);
      bump();
    },
    [editingEdge, nodesRef, pushHistory, setNodes, bump],
  );

  const paintNode = useCallback(
    (nodeId: string) => {
      const session = formatPainterRef.current;
      if (!session || !editableRef.current || session.sourceId === nodeId)
        return;
      const node = nodesRef.current.find(
        (candidate) => candidate.id === nodeId,
      );
      if (!node || !supportsNodeStyleTransfer(node.data.model)) return;
      applyStyleToNodes([nodeId], session.style);
      lastPaintedNodeRef.current = nodeId;
      if (!session.continuous) cancelFormatPainter();
    },
    [applyStyleToNodes, cancelFormatPainter, nodesRef],
  );

  const pasteCopiedStyle = useCallback(
    (nodeId?: string) => {
      if (!copiedStyle) return;
      const clicked = nodesRef.current.find((node) => node.id === nodeId);
      const ids =
        clicked && !clicked.selected
          ? [clicked.id]
          : nodesRef.current
              .filter((node) => node.selected)
              .map((node) => node.id);
      cancelFormatPainter();
      applyStyleToNodes(ids, copiedStyle);
      setMenu(null);
    },
    [copiedStyle, nodesRef, cancelFormatPainter, applyStyleToNodes],
  );

  const startEdit = useCallback((nodeId: string) => {
    const model = nodesRef.current.find((node) => node.id === nodeId)?.data
      .model;
    if (!model || hasOpaqueCanvasNode(model) || canvasNodeInk(model)) return;
    const transition = beginNodeEditing(nodesRef.current, nodeId);
    if (!transition) return;
    setMenu(null);
    setDetailsTarget(null);
    setEditingEdge(null);
    setActiveTool("select");
    setNodes(transition.nodes);
    editingRevisionRef.current += 1;
    setEditing(transition.editing);
  }, []);

  const canContinue = useCallback(
    () =>
      editableRef.current &&
      activeToolRef.current === "select" &&
      !editingRef.current &&
      !formatPainterRef.current &&
      !editingEdge &&
      !annotationBrowserRef.current &&
      !imageViewer &&
      !groupPicker,
    [editingEdge, groupPicker, imageViewer],
  );
  const commitContinuation = useCallback(
    (result: ReturnType<typeof createConnectedNote>) => {
      if (!result) return;
      pushHistory();
      applyDocument(result.document);
      startEdit(result.noteId);
      bump();
    },
    [applyDocument, bump, pushHistory, startEdit],
  );
  const onConnectStart = useCallback<OnConnectStart>(
    (_event, params) => {
      continuationRef.current = null;
      connectionCanceledRef.current = false;
      if (
        !canContinue() ||
        reconnectingRef.current ||
        !params.nodeId ||
        !params.handleType
      )
        return;
      const node = nodesRef.current.find((node) => node.id === params.nodeId);
      if (
        !node ||
        node.data.model.kind === "frame" ||
        academicAcquisition.pendingNodeIds().includes(node.id)
      )
        return;
      continuationRef.current = {
        originId: node.id,
        handleId: params.handleId,
        handleType: params.handleType,
      };
    },
    [academicAcquisition, canContinue, nodesRef],
  );
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, state) => {
      const pending = continuationRef.current;
      continuationRef.current = null;
      if (
        !pending ||
        connectionCanceledRef.current ||
        reconnectingRef.current ||
        !canContinue() ||
        state.isValid ||
        state.toNode ||
        state.toHandle
      )
        return;
      const pointer =
        "changedTouches" in event ? event.changedTouches[0] : event;
      if (
        !pointer ||
        !Number.isFinite(pointer.clientX) ||
        !Number.isFinite(pointer.clientY)
      )
        return;
      const hit =
        document.elementFromPoint?.(pointer.clientX, pointer.clientY) ??
        (event.target as Element | null);
      if (
        !hit?.closest?.(".react-flow__pane") ||
        hit.closest(".react-flow__node, .react-flow__handle") ||
        !canvasHostRef.current?.contains(hit)
      )
        return;
      const position = flowRef.current?.screenToFlowPosition({
        x: pointer.clientX,
        y: pointer.clientY,
      });
      if (!position) return;
      commitContinuation(
        createConnectedNote(workingSnapshot(), {
          ...pending,
          nodeId: newId("note"),
          edgeId: newId("edge"),
          position: { x: position.x - 130, y: position.y - 76 },
        }),
      );
    },
    [canContinue, commitContinuation, workingSnapshot],
  );
  const continueQuote = useCallback(
    (nodeId: string, noteType: "claim" | "evidence") => {
      if (!canContinue()) return;
      const origin = nodesRef.current.find((node) => node.id === nodeId);
      if (!origin || origin.data.model.kind !== "quote") return;
      commitContinuation(
        createNoteFromQuote(workingSnapshot(), {
          originId: nodeId,
          noteType,
          nodeId: newId("note"),
          edgeId: newId("edge"),
          position: {
            x: origin.position.x + nodeSize(origin).width + 48,
            y: origin.position.y,
          },
        }),
      );
    },
    [canContinue, commitContinuation, nodesRef, workingSnapshot],
  );

  const startEdgeEdit = useCallback(
    (edgeId: string) => {
      const edge = edgesRef.current.find(
        (candidate) => candidate.id === edgeId,
      );
      if (!edge) return;
      const connection = edge.data?.connection;
      editingRevisionRef.current += 1;
      setEditing(null);
      setDetailsTarget(null);
      setMenu(null);
      setActiveTool("select");
      setEditingEdge({
        edgeId,
        value: connection
          ? (connectionDisplayLabel(
              connection,
              labels,
              typeof edge.label === "string" ? edge.label : undefined,
            ) ?? "")
          : typeof edge.label === "string"
            ? edge.label
            : "",
      });
    },
    [edgesRef, labels],
  );

  const openNode = useCallback(
    (node: CanvasFlowNode) => {
      const model = node.data.model;
      const embeddedImage = embeddedImageInfo(model);
      const academicSource = sourceDescriptor(model);
      if (academicSource) {
        requestSources("selected", [
          { nodeId: node.id, source: academicSource },
        ]);
        const requestId = newId("open-source");
        openSourceRequestsRef.current.begin(requestId, node.id, academicSource);
        propsRef.current.onOpenAcademicSource?.(
          requestId,
          node.id,
          academicSource,
        );
      } else if (model.kind === "pdf" && model.data.attachmentID) {
        propsRef.current.onOpenItem({
          attachmentID: model.data.attachmentID,
          pdfPage: model.data.pdfPage,
        });
      } else if (model.kind === "attachment" && model.data.attachmentID) {
        propsRef.current.onOpenItem({
          attachmentID: model.data.attachmentID,
        });
      } else if (model.kind === "item" && model.data.itemID) {
        propsRef.current.onOpenItem({ itemID: model.data.itemID });
      } else if (model.kind === "pdf" && embeddedImage) {
        setImageViewer(embeddedImage);
      } else if (embeddedFileInfo(model)) {
        openEmbeddedFile(node);
      } else {
        startEdit(node.id);
      }
    },
    [openEmbeddedFile, requestSources, startEdit],
  );

  const commitEdit = useCallback(() => {
    const currentEditing = editingRef.current;
    if (!currentEditing) return;
    const { nodeId, value } = currentEditing;
    editingRef.current = null;
    holdEditFocusRef.current = false;
    editingRevisionRef.current += 1;
    setEditing(null);
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) {
      setNodes((current) =>
        current.map((item) => ({ ...item, className: undefined })),
      );
      return;
    }
    if (flowNodeText(node) === value) {
      setNodes((current) =>
        current.map((item) => ({ ...item, className: undefined })),
      );
      return;
    }
    updateNode(nodeId, (current) => ({
      ...mergeEditingStyle(current, value, {}),
      className: undefined,
    }));
  }, [updateNode]);

  const cancelEdit = useCallback(() => {
    const current = editingRef.current;
    const node = nodesRef.current.find((item) => item.id === current?.nodeId);
    const changed = current && node && flowNodeText(node) !== current.value;
    editingRevisionRef.current += 1;
    setEditing(null);
    setNodes((current) =>
      current.map((item) => ({ ...item, className: undefined })),
    );
    if (changed) bump();
  }, [bump, nodesRef, setEditing, setNodes]);

  const commitEdgeEdit = useCallback(
    (text: string) => {
      if (!editingEdge) return;
      const edge = edgesRef.current.find(
        (candidate) => candidate.id === editingEdge.edgeId,
      );
      setEditingEdge(null);
      if (!edge) return;
      const connection = edge.data?.connection ?? {
        id: edge.id,
        kind: "basic" as const,
        source: edge.source,
        target: edge.target,
      };
      const value = text.trim();
      // Unchanged visible fallback labels should not be materialized on blur.
      if (value === editingEdge.value.trim()) return;
      // An explicit empty label suppresses relation fallback without losing semantics.
      const nextConnection = { ...connection, label: value };
      pushHistory();
      setEdges((current) =>
        current.map((candidate) =>
          candidate.id === edge.id
            ? {
                ...candidate,
                label: nextConnection.label,
                data: { ...candidate.data, connection: nextConnection },
              }
            : candidate,
        ),
      );
      bump();
    },
    [bump, edgesRef, editingEdge, pushHistory],
  );

  const cancelEdgeEdit = useCallback(() => setEditingEdge(null), []);

  const pendingSelectionPastes = useRef(
    new Map<string, { document: CanvasDocument; center: boolean }>(),
  );
  const pasteSelection = useCallback(
    (document: CanvasDocument, center = false) => {
      if (!document.nodes.length) return;
      let offset = { x: 24, y: 24 };
      if (center) {
        const host = canvasHostRef.current?.getBoundingClientRect();
        if (host && flowRef.current) {
          const point = flowRef.current.screenToFlowPosition({
            x: host.left + host.width / 2,
            y: host.top + host.height / 2,
          });
          offset = {
            x: point.x - Math.min(...document.nodes.map((n) => n.position.x)),
            y: point.y - Math.min(...document.nodes.map((n) => n.position.y)),
          };
        }
      }
      const copied = cloneSelection(document, () => newId("copy"), offset);
      const flow = canvasDocumentToFlow(copied);
      pushHistory();
      setNodes((current) => [
        ...current.map((n) => ({ ...n, selected: false })),
        ...flow.nodes.map((n) => ({ ...n, selected: true })),
      ]);
      setEdges((current) => [
        ...current.map((e) => ({ ...e, selected: false })),
        ...flow.edges,
      ]);
      bump();
      return flow.nodes.map(({ id }) => id);
    },
    [pushHistory, setNodes, setEdges, bump],
  );

  const requestSelectionPaste = useCallback(
    (
      document: CanvasDocument,
      center = false,
      assets?: { token: string; paths: string[] },
    ) => {
      if (!assets || !propsRef.current.onPasteSelection) return false;
      const requestId = crypto.randomUUID();
      const generation = sourceGenerationRef.current;
      pendingSelectionPastes.current.set(requestId, { document, center });
      void Promise.resolve(
        propsRef.current.onPasteSelection?.({
          requestId,
          generation,
          assets,
        }),
      )
        .catch(() => false)
        .then((ok) => {
          pendingSelectionPastes.current.delete(requestId);
          if (
            !ok &&
            mountedRef.current &&
            editableRef.current &&
            generation === sourceGenerationRef.current
          )
            setFileNotice(
              labels.pasteAssetsFailed ?? "Could not copy the selected files.",
            );
        });
      return true;
    },
    [labels.pasteAssetsFailed],
  );

  const copyNode = useCallback(
    (nodeId?: string) => {
      const selected = nodesRef.current
        .filter((node) => node.selected)
        .map((node) => node.id);
      const ids = nodeId && !selected.includes(nodeId) ? [nodeId] : selected;
      const document = selectedDocument(snapshotNow(), ids);
      pasteSelection(document);
    },
    [nodesRef, snapshotNow, pasteSelection],
  );

  useEffect(() => {
    const allowed = (event: ClipboardEvent) =>
      !reservedBatch.current &&
      !imageViewer &&
      !editing &&
      !editingEdge &&
      !annotationBrowserRef.current &&
      !isEditableTarget(event.target);
    const onCopy = (event: ClipboardEvent) => {
      if (
        !allowed(event) ||
        !event.clipboardData ||
        window.getSelection()?.toString()
      )
        return;
      const document = selectedDocument(
        snapshotNow(),
        nodesRef.current.filter((n) => n.selected).map((n) => n.id),
      );
      if (!document.nodes.length) return;
      const paths = canvasAssetReferences(document);
      const assetToken = paths.length ? crypto.randomUUID() : undefined;
      if (assetToken) propsRef.current.onCopyAssets?.(assetToken, paths);
      event.clipboardData.setData(
        "text/plain",
        serializeSelection(document, assetToken),
      );
      event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (presentingRef.current) {
        event.preventDefault();
        return;
      }
      if (!editableRef.current || !allowed(event) || !event.clipboardData)
        return;
      const imageItem = Array.from(event.clipboardData.items ?? []).find(
        (item) => item.type.startsWith("image/"),
      );
      const imageFile = imageItem?.getAsFile();
      if (imageFile) {
        event.preventDefault();
        void addImportedFiles([imageFile]);
        return;
      }
      const pastedText = event.clipboardData.getData("text/plain");
      const selection = readSelection(pastedText);
      if (!selection) {
        const url = pastedWebUrl(pastedText);
        if (url) {
          event.preventDefault();
          addLinkCardRef.current(url);
        }
        return;
      }
      event.preventDefault();
      const paths = canvasAssetReferences(selection.document);
      if (
        paths.length &&
        selection.assetToken &&
        requestSelectionPaste(selection.document, true, {
          token: selection.assetToken,
          paths,
        })
      )
        return;
      if (!paths.length) {
        pasteSelection(selection.document, true);
        return;
      }
      const generation = importGenerationRef.current;
      const prepare = propsRef.current.onPasteAssets;
      const ready =
        selection.assetToken && prepare
          ? prepare(selection.assetToken, paths)
          : Promise.resolve(false);
      void ready
        .catch(() => false)
        .then((ok) => {
          if (
            !mountedRef.current ||
            !editableRef.current ||
            generation !== importGenerationRef.current
          )
            return;
          if (ok) pasteSelection(selection.document, true);
          else
            setFileNotice(
              fileLabel(
                labels,
                "fileImportFailed",
                "The file could not be imported.",
              ),
            );
        });
    };
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [
    addImportedFiles,
    labels,
    editing,
    editingEdge,
    imageViewer,
    nodesRef,
    snapshotNow,
    pasteSelection,
    requestSelectionPaste,
  ]);

  const deleteNode = useCallback(
    (nodeId: string) => {
      setMenu(null);
      deleteCanvasElements([nodeId]);
    },
    [deleteCanvasElements],
  );

  const changeSelectedNoteType = useCallback(
    (nodeId: string, noteType: NoteType) => {
      updateNode(nodeId, (current) =>
        updateFlowNodeModel(current, (model) =>
          model.kind === "note" ? changeNoteType(model, noteType) : model,
        ),
      );
    },
    [updateNode],
  );

  const changeNoteBadge = useCallback(
    (nodeId: string, badge: string) => {
      updateNode(nodeId, (current) =>
        updateFlowNodeModel(current, (model) => {
          if (model.kind !== "note") return model;
          const { badge: _badge, ...withoutBadge } = model;
          return {
            ...withoutBadge,
            noteType: getNoteType(model),
            ...(badge ? { badge } : {}),
          };
        }),
      );
    },
    [updateNode],
  );

  const applyTemplateToNote = useCallback(
    (nodeId: string, templateId: string) => {
      const template = noteTemplates.find((item) => item.id === templateId);
      if (!template) return;
      updateNode(nodeId, (current) => {
        const model = current.data.model;
        if (model.kind !== "note") return current;
        const nextModel = applyNoteTemplate(model, template);
        return {
          ...updateFlowNodeModel(current, () => nextModel),
          width: nextModel.width,
          height: nextModel.height,
          style: { width: nextModel.width, height: nextModel.height },
        };
      });
    },
    [noteTemplates, updateNode],
  );

  const persistTemplate = useCallback((template: NoteTemplate) => {
    setCustomTemplates((current) => [
      ...current.filter((item) => item.id !== template.id),
      template,
    ]);
    propsRef.current.onSaveNoteTemplate?.(template);
  }, []);

  const saveNoteAsTemplate = useCallback(
    (nodeId: string, name: string, includeContent: boolean) => {
      const model = nodesRef.current.find((node) => node.id === nodeId)?.data
        .model;
      if (model?.kind !== "note") return;
      persistTemplate(
        createCustomNoteTemplate(model, {
          id: newId("template"),
          name,
          includeContent,
          updatedAt: new Date().toISOString(),
        }),
      );
    },
    [nodesRef, persistTemplate],
  );

  const renameTemplate = useCallback(
    (templateId: string, name: string) => {
      const template = customTemplates.find((item) => item.id === templateId);
      if (!template) return;
      persistTemplate({
        ...template,
        name,
        updatedAt: new Date().toISOString(),
      });
    },
    [customTemplates, persistTemplate],
  );

  const duplicateTemplate = useCallback(
    (templateId: string) => {
      const template = customTemplates.find((item) => item.id === templateId);
      if (!template) return;
      persistTemplate({
        ...template,
        id: newId("template"),
        name: `${template.name} ${labels.copy}`,
        style: { ...template.style },
        ...(template.defaultSize
          ? { defaultSize: { ...template.defaultSize } }
          : {}),
        updatedAt: new Date().toISOString(),
      });
    },
    [customTemplates, labels.copy, persistTemplate],
  );

  const deleteTemplate = useCallback(
    (templateId: string) => {
      if (!window.confirm(labels.deleteTemplate)) return;
      setCustomTemplates((current) =>
        current.filter((item) => item.id !== templateId),
      );
      propsRef.current.onDeleteNoteTemplate?.(templateId);
      if (activeNoteTemplateId === templateId) {
        setActiveNoteTemplateId(BUILTIN_NOTE_TEMPLATE_IDS.note);
      }
    },
    [activeNoteTemplateId, labels.deleteTemplate],
  );

  const alignSelected = useCallback(
    (mode: AlignMode) => {
      const selected = nodesRef.current.filter((node) => node.selected);
      if (selected.length < 2) return;
      pushHistory();
      const aligned = alignNodes(selected, mode);
      applyNodePositions(aligned);
      bump();
    },
    [applyNodePositions, bump, pushHistory],
  );

  const distributeSelected = useCallback(
    (direction: "horizontal" | "vertical") => {
      const selected = nodesRef.current.filter((node) => node.selected);
      if (selected.length < 3) return;
      pushHistory();
      const distributed = distributeNodes(selected, direction);
      applyNodePositions(distributed);
      bump();
    },
    [applyNodePositions, bump, pushHistory],
  );

  const autoLayout = useCallback(() => {
    if (
      !nodesRef.current.some((node) => node.selected) &&
      !window.confirm(labels.layoutAllConfirm ?? "Arrange the entire canvas?")
    )
      return;
    pushHistory();
    applyNodePositions(layoutSelection(nodesRef.current));
    bump();
  }, [
    applyNodePositions,
    bump,
    nodesRef,
    pushHistory,
    labels.layoutAllConfirm,
  ]);

  const nudgeSelected = useCallback(
    (key: string, shift: boolean): boolean => {
      const selected = nodesRef.current.filter((node) => node.selected);
      if (!selected.length || !key.startsWith("Arrow")) return false;
      const step = shift ? 16 : 1;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      if (!dx && !dy) return false;

      pushHistory();
      const positioned = selected.map((node) => ({
        ...node,
        position: {
          x: node.position.x + dx,
          y: node.position.y + dy,
        },
      }));
      applyNodePositions(positioned);
      bump();
      return true;
    },
    [applyNodePositions, bump, nodesRef, pushHistory],
  );

  const fitView = useCallback(() => {
    void flowRef.current?.fitView({ padding: 0.2, duration: 300 });
  }, []);

  const fitSelection = useCallback(() => {
    const selected = nodesRef.current
      .filter((node) => node.selected)
      .map((node) => ({ id: node.id }));
    if (!selected.length) return;
    void flowRef.current?.fitView({
      nodes: selected,
      padding: 0.24,
      duration: 300,
    });
  }, [nodesRef]);

  const groupSelection = useCallback(() => {
    setMenu(null);
    const pending = new Set(academicAcquisition.pendingNodeIds());
    const selected = nodesRef.current.filter(
      (node) =>
        node.selected &&
        node.data.model.kind !== "frame" &&
        !pending.has(node.id),
    );
    if (!selected.length) return;
    const padding = 32;
    const titleSpace = 64;
    const bounds = selected.reduce(
      (current, node) => {
        const size = nodeSize(node);
        return {
          left: Math.min(current.left, node.position.x),
          top: Math.min(current.top, node.position.y),
          right: Math.max(current.right, node.position.x + size.width),
          bottom: Math.max(current.bottom, node.position.y + size.height),
        };
      },
      {
        left: Number.POSITIVE_INFINITY,
        top: Number.POSITIVE_INFINITY,
        right: Number.NEGATIVE_INFINITY,
        bottom: Number.NEGATIVE_INFINITY,
      },
    );
    const frameId = newId("frame");
    const frame = {
      ...createAcademicNode(
        "frame",
        {
          x: bounds.left - padding,
          y: bounds.top - titleSpace,
        },
        frameId,
      ),
      width: bounds.right - bounds.left + padding * 2,
      height: bounds.bottom - bounds.top + titleSpace + padding,
      title: "",
    };
    let document = workingSnapshot();
    document = {
      ...document,
      nodes: [...document.nodes, frame],
    };
    for (const node of selected) {
      document = assignNodeToFrame(document, node.id, frameId);
    }
    pushHistory();
    applyDocument(document);
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        selected: node.id === frameId,
      })),
    );
    bump();
  }, [
    academicAcquisition,
    applyDocument,
    bump,
    labels.kindFrame,
    nodesRef,
    pushHistory,
    setMenu,
    setNodes,
    workingSnapshot,
  ]);

  const openGroupPicker = useCallback(
    (nodeId?: string) => {
      if (!canContinue()) return;
      const selected = nodesRef.current
        .filter((node) => node.selected)
        .map((node) => node.id);
      const ids = nodeId && !selected.includes(nodeId) ? [nodeId] : selected;
      const pending = new Set(academicAcquisition.pendingNodeIds());
      const eligible = nodesRef.current
        .filter(
          (node) =>
            ids.includes(node.id) &&
            node.data.model.kind !== "frame" &&
            !pending.has(node.id),
        )
        .map((node) => node.id);
      if (!eligible.length) return;
      setMenu(null);
      setDetailsTarget(null);
      setGroupFeedback(null);
      if (
        !nodesRef.current.some(
          (node) => node.data.model.kind === "frame" && !node.hidden,
        )
      ) {
        showCanvasNotice({ code: "group-required" });
        canvasHostRef.current?.focus();
        return;
      }
      clearMatchingNotice((notice) => notice.code === "group-required");
      setGroupPicker({ ids: eligible });
    },
    [
      academicAcquisition,
      canContinue,
      clearMatchingNotice,
      nodesRef,
      showCanvasNotice,
    ],
  );
  const closeGroupPicker = useCallback(() => {
    setGroupPicker(null);
    setGroupPreviewId(null);
    canvasHostRef.current?.focus();
  }, []);
  const joinSelectedToFrame = useCallback(
    (frameId: string) => {
      if (
        !groupPicker ||
        !editableRef.current ||
        editingRef.current ||
        editingEdge ||
        annotationBrowserRef.current ||
        imageViewer
      )
        return;
      const before = workingSnapshot();
      const joined = joinFrame(before, groupPicker.ids, frameId);
      closeGroupPicker();
      if (joined === before) return;
      const nodeSelection = new Set(
        nodesRef.current.filter((node) => node.selected).map((node) => node.id),
      );
      const edgeSelection = new Set(
        edgesRef.current.filter((edge) => edge.selected).map((edge) => edge.id),
      );
      pushHistory();
      applyDocument(joined);
      setNodes((current) =>
        current.map((node) => ({
          ...node,
          selected: nodeSelection.has(node.id),
        })),
      );
      setEdges((current) =>
        current.map((edge) => ({
          ...edge,
          selected: edgeSelection.has(edge.id),
        })),
      );
      const frame = joined.nodes.find((node) => node.id === frameId);
      const title =
        frame?.kind === "frame"
          ? frame.title || labels.unnamedGroup || labels.kindFrame
          : labels.kindFrame;
      setGroupFeedback(
        (labels.groupJoined ?? "Joined {title}").replace("{title}", title),
      );
      bump();
    },
    [
      applyDocument,
      bump,
      closeGroupPicker,
      edgesRef,
      editingEdge,
      groupPicker,
      imageViewer,
      labels,
      nodesRef,
      pushHistory,
      setEdges,
      setNodes,
      workingSnapshot,
    ],
  );
  useEffect(() => {
    if (!groupFeedback) return;
    const timer = window.setTimeout(() => setGroupFeedback(null), 3000);
    return () => window.clearTimeout(timer);
  }, [groupFeedback]);

  const removeFromGroup = useCallback(
    (nodeId: string) => {
      const node = nodesRef.current.find(
        (candidate) => candidate.id === nodeId,
      );
      if (!node || !("frameId" in node.data.model) || !node.data.model.frameId)
        return;
      const selectedIds = new Set(
        nodesRef.current
          .filter((candidate) => candidate.selected)
          .map((candidate) => candidate.id),
      );
      pushHistory();
      applyDocument(assignNodeToFrame(workingSnapshot(), nodeId, undefined));
      setNodes((current) =>
        current.map((candidate) => ({
          ...candidate,
          selected: selectedIds.has(candidate.id),
        })),
      );
      setMenu(null);
      bump();
    },
    [applyDocument, bump, nodesRef, pushHistory, setNodes, workingSnapshot],
  );

  const closeEditing = useCallback(() => {
    cancelFormatPainter();
    clearSmartGuides();
    if (nodeDragRef.current) nodeDragRef.current.ending = true;
    editingRevisionRef.current += 1;
    setEditing(null);
    setEditingEdge(null);
    setDetailsTarget(null);
    setNodes((current) =>
      current.map((item) => ({ ...item, className: undefined })),
    );
  }, [cancelFormatPainter, clearSmartGuides, setNodes]);

  const loadCanvasSnapshot = useCallback(
    (snapshot: CanvasDocument) => {
      releaseBatch();
      lastCommittedBatch.current = null;
      setAgentLanding([]);
      closeEditing();
      loadSnapshot(snapshot);
    },
    [closeEditing, loadSnapshot, releaseBatch],
  );

  const undoCanvas = useCallback(() => {
    if (reservedBatch.current) return;
    setAgentLanding([]);
    closeEditing();
    undo();
  }, [closeEditing, undo]);

  const redoCanvas = useCallback(() => {
    if (reservedBatch.current) return;
    setAgentLanding([]);
    closeEditing();
    redo();
  }, [closeEditing, redo]);

  const changeEdgeStyle = useCallback(
    (edgeId: string, patch: Parameters<typeof withEdgeStyle>[1]) => {
      if (!edgesRef.current.some((edge) => edge.id === edgeId)) return;
      pushHistory();
      setEdges((current) =>
        current.map((edge) =>
          edge.id === edgeId ? withEdgeStyle(edge, patch) : edge,
        ),
      );
      bump();
    },
    [bump, pushHistory],
  );

  const readExportAsset = useContext(CanvasAssetReaderContext);
  const withExportAssets = useCallback(
    (document: CanvasDocument, emit: (data: CanvasDocument) => void) => {
      if (!canvasAssetReferences(document).length) {
        emit(document);
        return;
      }
      if (!readExportAsset) {
        setExportStatus("error");
        return;
      }
      const generation = importGenerationRef.current;
      const current = () =>
        mountedRef.current && generation === importGenerationRef.current;
      exportBusyRef.current = true;
      setExportStatus("busy");
      void embedCanvasExportAssets(document, readExportAsset)
        .then((resolved) => {
          if (current()) {
            emit(resolved);
            setExportStatus(null);
          }
        })
        .catch(() => {
          if (current()) setExportStatus("error");
        })
        .finally(() => {
          exportBusyRef.current = false;
        });
    },
    [readExportAsset],
  );
  const exportAs = useCallback(
    (format: "png" | "svg" | "md", scale: PngScale = 2) => {
      if (exportBusyRef.current) return;
      setMenu(null);
      if (format === "md") {
        setMarkdownExportOpen(true);
        return;
      }
      const doc = snapshotWithDraft();
      const requestId = `export-${Date.now().toString(36)}`;
      if (format === "svg") {
        withExportAssets(doc, (prepared) => {
          const svg = buildCanvasSvg(prepared, labels, {
            theme,
            fontFamily: APPEARANCE_FONT_FAMILY[appearance.fontFamily],
            backgroundColor:
              appearance.backgroundColor || THEME_TOKENS[theme].bg,
          });
          propsRef.current.onExportFile({
            requestId,
            format,
            mimeType: "image/svg+xml",
            dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          });
        });
        return;
      }
      const host = canvasHostRef.current;
      if (!host) return;
      try {
        pngExportSize(doc, scale);
      } catch {
        setExportStatus("error");
        return;
      }
      exportBusyRef.current = true;
      flushSync(() => setExportStatus("busy"));
      void waitForCanvasPaint(host)
        .then(() => exportCanvasPng(host, doc, scale))
        .then((dataUrl) => {
          propsRef.current.onExportFile({
            requestId,
            format,
            mimeType: "image/png",
            dataUrl,
          });
          setExportStatus(null);
        })
        .catch((error: unknown) => {
          console.error("PNG export failed", error);
          setExportStatus("error");
        })
        .finally(() => {
          exportBusyRef.current = false;
        });
    },
    [snapshotWithDraft, labels, appearance, theme, withExportAssets],
  );

  const onCanvasKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (presentingRef.current) return;
      if (reservedBatch.current || markdownExportOpen) return;
      if (
        formatPainterRef.current &&
        whiteboardShortcutMatches(event, "cancel", shortcuts)
      ) {
        event.preventDefault();
        cancelFormatPainter();
        setMenu(null);
        canvasHostRef.current?.focus();
        return;
      }
      if (
        formatPainterRef.current &&
        (event.key.startsWith("Arrow") ||
          event.key === "Delete" ||
          event.key === "Backspace")
      )
        return;
      if (
        whiteboardShortcutMatches(event, "cancel", shortcuts) &&
        (continuationRef.current || reconnectingRef.current)
      ) {
        continuationRef.current = null;
        connectionCanceledRef.current = true;
      }
      if (groupPicker) {
        if (whiteboardShortcutMatches(event, "cancel", shortcuts)) {
          event.preventDefault();
          closeGroupPicker();
        }
        return;
      }
      if (imageViewer) {
        if (whiteboardShortcutMatches(event, "cancel", shortcuts)) {
          event.preventDefault();
          event.stopPropagation();
          setImageViewer(null);
        }
        return;
      }
      handleGlobalCanvasKeyDown(
        event,
        {
          annotationBrowserOpen: annotationBrowserRef.current !== null,
          editing: Boolean(editing || editingEdge),
          drawing: drawRef.current !== null,
          selectedNodeIds: nodesRef.current
            .filter((node) => node.selected)
            .map((node) => node.id),
          selectedEdgeIds: edgesRef.current
            .filter((edge) => edge.selected)
            .map((edge) => edge.id),
        },
        {
          endFrameDrag,
          cancelDraw,
          dismissTransientUi() {
            setMenu(null);
            setHelpOpen(false);
            setDetailsTarget(null);
          },
          setActiveTool(tool) {
            cancelFormatPainter();
            setActiveTool(tool);
          },
          save: props.onSave,
          find: () => setSearchOpen(true),
          setNoteTemplate(type) {
            setActiveNoteTemplateId(BUILTIN_NOTE_TEMPLATE_IDS[type]);
          },
          deleteSelection: deleteCanvasElements,
          nudgeSelected,
          fitView,
          fitSelection,
          undo: undoCanvas,
          redo: redoCanvas,
        },
        shortcuts,
      );
    },
    [
      editing,
      editingEdge,
      imageViewer,
      groupPicker,
      markdownExportOpen,
      cancelFormatPainter,
      closeGroupPicker,
      cancelDraw,
      deleteCanvasElements,
      edgesRef,
      endFrameDrag,
      fitSelection,
      fitView,
      nudgeSelected,
      redoCanvas,
      undoCanvas,
      shortcuts,
      props.onSave,
    ],
  );

  useEffect(() => {
    window.addEventListener("keydown", onCanvasKeyDown);
    return () => window.removeEventListener("keydown", onCanvasKeyDown);
  }, [onCanvasKeyDown]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (!drawRef.current || event.pointerId !== drawRef.current.pointerId)
        return;
      updateDraw(
        event.clientX,
        event.clientY,
        heldController.pointer(event).constrain,
      );
    };
    const onUp = (event: PointerEvent) => {
      if (!drawRef.current || event.pointerId !== drawRef.current.pointerId)
        return;
      updateDraw(
        event.clientX,
        event.clientY,
        heldController.pointer(event).constrain,
      );
      finishDraw();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [finishDraw, updateDraw, heldController]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest(".zmd-board-context-menu")) {
        setMenu(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [menu]);

  useEffect(() => {
    setTheme(props.theme);
  }, [props.theme]);

  useEffect(() => {
    if (props.appearance !== undefined) setAppearance(props.appearance);
  }, [props.appearance]);

  const applyCardCommand = useCallback(
    (generation: number, input: CanvasCardCommand): CanvasPlacementResult => {
      if (generation !== sourceGenerationRef.current)
        return { status: "failed", code: "CANVAS_CHANGED" };

      if (input.command === "finishAgentBatch") {
        const reserved = reservedBatch.current;
        if (!reserved || reserved.id !== input.batchId) {
          if (input.commit && lastCommittedBatch.current?.id === input.batchId)
            return {
              status: "placed",
              nodeIds: lastCommittedBatch.current.nodeIds,
            };
          return { status: "failed", code: "CANVAS_CHANGED" };
        }
        try {
          if (!input.commit)
            return {
              status: "placed",
              nodeIds: reserved.result.affectedNodeIds,
            };
          if (documentHistory.revision !== reserved.rev)
            return { status: "failed", code: "CANVAS_CHANGED" };
          const result = reserved.result;
          const flow = canvasDocumentToFlow(result.document);
          const affected = new Set(result.affectedNodeIds);
          const previous = new Map(
            nodesRef.current.map((node) => [node.id, node]),
          );
          const oldEdges = new Map(
            edgesRef.current.map((edge) => [edge.id, edge]),
          );
          pushHistory();
          setNodes(
            flow.nodes.map((node) => {
              const existing = previous.get(node.id);
              if (!existing) return node;
              return affected.has(node.id)
                ? { ...existing, position: node.position, data: node.data }
                : existing;
            }),
          );
          // A remove/add pair may reuse an ID with different endpoints.
          const changedEdges = new Set(
            reserved.operations.flatMap((op) =>
              op.op === "addConnection" ? [op.id] : [],
            ),
          );
          setEdges(
            flow.edges.map((edge) =>
              changedEdges.has(edge.id)
                ? edge
                : (oldEdges.get(edge.id) ?? edge),
            ),
          );
          if (reserved.showLanding) setAgentLanding(result.preview.nodes);
          bump();
          lastCommittedBatch.current = {
            id: input.batchId,
            nodeIds: result.affectedNodeIds,
          };
          return { status: "placed", nodeIds: result.affectedNodeIds };
        } finally {
          releaseBatch();
        }
      }
      if (!editableRef.current) return { status: "failed", code: "READ_ONLY" };
      if (drawRef.current) return { status: "failed", code: "CANVAS_CHANGED" };
      if (reservedBatch.current)
        return { status: "failed", code: "CANVAS_CHANGED" };
      if (input.command === "agentBatch") {
        if (
          documentHistory.revision !== input.expectedRev ||
          Date.now() >= input.expiresAt ||
          editingRef.current ||
          editingEdgeRef.current ||
          isEditableTarget(window.document.activeElement) ||
          resizingRef.current ||
          frameDragRef.current?.phase === "active" ||
          nodesRef.current.some((n) => n.dragging) ||
          academicAcquisitionRef.current?.pendingNodeIds().length ||
          !mountedRef.current ||
          !canvasHostRef.current
        )
          return { status: "failed", code: "CANVAS_CHANGED" };
        try {
          const result = applyCanvasOperations(snapshotNow(), input.operations);
          // Nothing is inserted into history or React Flow until the protected file replacement succeeds.
          reservedBatch.current = {
            id: input.batchId,
            rev: input.expectedRev,
            showLanding: true,
            result,
            operations: input.operations,
            timer: window.setTimeout(
              releaseBatch,
              input.expiresAt - Date.now(),
            ),
          };
          canvasHostRef.current.inert = true;
          return {
            status: "placed",
            nodeIds: result.affectedNodeIds,
            transaction: {
              rev: input.expectedRev + 1,
              document: result.document,
            },
          };
        } catch (error) {
          if (error instanceof CanvasOperationError)
            return { status: "failed", code: "CANVAS_CHANGED" };
          throw error;
        }
      }

      if (input.command === "paste") {
        const selection = pendingSelectionPastes.current.get(input.pasteId);
        if (!selection || Date.now() >= input.expiresAt || !mountedRef.current)
          return { status: "failed", code: "CANVAS_CHANGED" };
        pendingSelectionPastes.current.delete(input.pasteId);
        const nodeIds = pasteSelection(selection.document, selection.center);
        return nodeIds
          ? { status: "placed", nodeIds }
          : { status: "failed", code: "SELECTION_CHANGED" };
      }
      if (input.command === "linkNote") {
        const target = nodesRef.current.find(
          (node) => node.id === input.nodeId,
        );
        if (
          !target ||
          editingRef.current?.nodeId === input.nodeId ||
          cardNoteText(target.data.model) !== input.text
        )
          return { status: "failed", code: "SELECTION_CHANGED" };
        const [linked] = canvasDocumentToFlow({
          version: 2,
          nodes: [linkCardToNote(target.data.model, input.source, input.title)],
          connections: [],
        }).nodes;
        pushHistory();
        setNodes((current) =>
          current.map((node) =>
            node.id === input.nodeId
              ? { ...linked, selected: node.selected }
              : node,
          ),
        );
        bump();
        return { status: "placed", nodeIds: [input.nodeId] };
      }

      const document = workingSnapshot();
      const positions = findCanvasPlacementPositions(document, 1, {
        nearNodeIds: input.nodeIds,
      });
      if (!Array.isArray(positions)) return positions;
      const id = newId("card-question");
      const additions = [
        canvasQuestionNode(
          id,
          input.question,
          input.nodeIds,
          positions[0],
          canvasPlacementFrameId(document, input.nodeIds),
        ),
      ];

      const draft = editingRef.current;
      const editedNode =
        draft && nodesRef.current.find((node) => node.id === draft.nodeId);
      if (draft && editedNode && flowNodeText(editedNode) !== draft.value) {
        // Commit existing input before recording placement so its undo leaves
        // the text intact. Keep the textarea active for continued typing.
        pushHistory();
        setNodes((current) =>
          current.map((node) =>
            node.id === draft.nodeId
              ? updateFlowNodeModel(node, (model) =>
                  updateCanvasNodeText(model, draft.value),
                )
              : node,
          ),
        );
      }
      pushHistory();
      const inserted = canvasDocumentToFlow({
        version: 2,
        nodes: additions,
        connections: [],
      }).nodes;
      setNodes((current) => [...current, ...inserted]);
      bump();
      return { status: "placed", nodeIds: [id] };
    },
    [
      bump,
      releaseBatch,
      documentHistory,
      nodesRef,
      edgesRef,
      pasteSelection,
      pushHistory,
      setNodes,
      setEdges,
      snapshotNow,
      workingSnapshot,
    ],
  );

  useEffect(() => {
    const runtime: WhiteboardRuntime = {
      setEditable,
      setSidebar,
      setSidebarFocus,
      setTheme,
      setColorScheme,
      setAppearance,
      setShortcuts,
      setLabels,
      setTemplates(templates) {
        setCustomTemplates(parseNoteTemplateRegistry(templates));
      },
      loadSnapshot: loadCanvasSnapshot,
      getSnapshot: snapshotWithDraft,
      undo: undoCanvas,
      redo: redoCanvas,
      beginAcademicDrop(
        requestId,
        nodeId,
        screenPosition,
        sources,
        interaction,
      ) {
        if (
          !editableRef.current ||
          (interaction === "paste" &&
            (nativePasteBlockedRef.current ||
              isEditableTarget(document.activeElement)))
        )
          return;
        setActiveTool("select");
        const position =
          flowRef.current?.screenToFlowPosition(screenPosition) ??
          screenPosition;
        academicAcquisition.dropLiterature(
          requestId,
          nodeId,
          position,
          sources,
        );
      },
      insertPdfSelection(payload) {
        if (!mountedRef.current || !editableRef.current) return;
        if (payload.editing) {
          const target = payload.editing;
          const current = editingRef.current;
          const textarea = editingTextareaRef.current;
          const node = nodesRef.current.find(
            (node) => node.id === target.nodeId,
          );
          if (
            current?.nodeId !== target.nodeId ||
            current.value !== target.value ||
            editingRevisionRef.current !== target.revision ||
            node?.data.model.kind !== "note" ||
            !textarea ||
            textarea.selectionStart !== target.from ||
            textarea.selectionEnd !== target.to ||
            document.querySelector('[role="dialog"][aria-modal="true"]')
          )
            return;
          const before = current.value.slice(0, target.from);
          const after = current.value.slice(target.to);
          const leadingBreak = before && !before.endsWith("\n\n") ? "\n\n" : "";
          const trailingBreak =
            after && !after.startsWith("\n\n") ? "\n\n" : "";
          const inserted = `${leadingBreak}${payload.markdown}${trailingBreak}`;
          updateEditingDraft(target.nodeId, `${before}${inserted}${after}`);
          const revision = editingRevisionRef.current;
          window.requestAnimationFrame(() => {
            if (
              editingRef.current?.nodeId !== target.nodeId ||
              editingRevisionRef.current !== revision ||
              editingTextareaRef.current !== textarea
            )
              return;
            const caret = target.from + inserted.length;
            textarea.setSelectionRange(caret, caret);
          });
          return;
        }
        if (
          nativePasteBlockedRef.current ||
          isEditableTarget(document.activeElement) ||
          document.querySelector('[role="dialog"][aria-modal="true"]')
        )
          return;
        const position =
          flowRef.current?.screenToFlowPosition(payload.position) ??
          payload.position;
        const note = createAcademicNode("note", position, newId("note"), {
          content: payload.markdown,
          noteType: "evidence",
        });
        const node = canvasDocumentToFlow({
          ...emptyCanvasDocument(),
          nodes: [note],
        }).nodes[0]!;
        pushHistory();
        setActiveTool("select");
        setNodes((current) => [
          ...current.map((node) => ({ ...node, selected: false })),
          { ...node, selected: true },
        ]);
        bump();
      },
      rejectAcademicDrop(code) {
        showCanvasNotice({ code });
      },
      resolveAcademicAcquisitionBatch(requestId, nodeId, successes, failures) {
        if (!editableRef.current) {
          notePickRequestsRef.current.delete(requestId);
          academicAcquisition.reject(requestId, nodeId, "acquisition-failed");
          return;
        }
        const noteId = notePickRequestsRef.current.get(requestId);
        if (noteId) {
          notePickRequestsRef.current.delete(requestId);
          if (noteId !== nodeId) return;
          const node = nodesRef.current.find((node) => node.id === noteId);
          if (node?.data.model.kind !== "note") return;
          const references: NoteReference[] = [];
          for (const { acquisition } of successes) {
            if (acquisition.kind === "literature")
              references.push({
                id: newId("reference"),
                kind: "literature",
                source: acquisition.source,
                title: acquisition.snapshot.title.slice(0, 4096),
                ...(acquisition.snapshot.creators
                  ? { creators: acquisition.snapshot.creators }
                  : {}),
                ...(acquisition.snapshot.year
                  ? { year: acquisition.snapshot.year }
                  : {}),
              });
            else if (acquisition.kind === "attachment")
              references.push({
                id: newId("reference"),
                kind: "attachment",
                source: acquisition.source,
                title: (
                  acquisition.snapshot.title || acquisition.snapshot.filename
                ).slice(0, 4096),
              });
            else showCanvasNotice({ code: "drop-unsupported" });
          }
          const merged = [...(node.data.model.references ?? [])];
          const keys = new Set(merged.map(noteReferenceHref));
          for (const reference of references) {
            const key = noteReferenceHref(reference);
            if (!keys.has(key)) {
              keys.add(key);
              merged.push(reference);
            }
          }
          if (merged.length > MAX_NOTE_ATTACHMENTS) {
            showCanvasNotice({ code: "drop-unsupported" });
            return;
          }
          if (merged.length !== (node.data.model.references?.length ?? 0)) {
            pushHistory();
            setNodes((current) =>
              current.map((candidate) =>
                candidate.id === noteId
                  ? updateFlowNodeModel(candidate, (model) =>
                      model.kind === "note"
                        ? { ...model, references: merged }
                        : model,
                    )
                  : candidate,
              ),
            );
            bump();
          }
          if (failures.length) showCanvasNotice({ code: "drop-unsupported" });
          return;
        }
        const addedNodeIds = academicAcquisition.resolveBatch(
          requestId,
          nodeId,
          successes,
          failures,
        );
        if (addedNodeIds.length) {
          sourceStatesRef.current = updateSourceResolutionStates(
            sourceStatesRef.current,
            addedNodeIds.map((addedNodeId) => ({
              nodeId: addedNodeId,
              status: "idle",
            })),
          );
          renderSourceState((revision) => revision + 1);
          setSourceCycle((cycle) => cycle + 1);
        }
      },
      rejectAcademicRequest(requestId, nodeId, code) {
        if (notePickRequestsRef.current.has(requestId)) {
          notePickRequestsRef.current.delete(requestId);
          if (code !== "picker-cancelled")
            showCanvasNotice({ code: "drop-unsupported" });
          return;
        }
        if (
          noteRefreshRuntime.reject(requestId, nodeId, labels.noteRefreshFailed)
        ) {
          showCanvasNotice({
            code: "note-refresh-failed",
            nodeId,
            failureCode:
              code === "library-missing" ||
              code === "item-missing" ||
              code === "wrong-kind" ||
              code === "parent-mismatch"
                ? code
                : "note-refresh-failed",
          });
          return;
        }
        academicAcquisition.reject(requestId, nodeId, code);
      },
      rejectSourceAction(requestId, nodeId, source, failure) {
        if (!openSourceRequestsRef.current.accept(requestId, nodeId, source)) {
          return;
        }
        showCanvasNotice({
          code: "source-open-failed",
          nodeId,
          failureCode: failure.code,
        });
      },
      acceptSourceAction(requestId, nodeId, action, source) {
        if (action !== "open") return;
        if (!openSourceRequestsRef.current.accept(requestId, nodeId, source)) {
          return;
        }
        clearMatchingNotice(
          (notice) =>
            notice.code === "source-open-failed" && notice.nodeId === nodeId,
        );
      },
      applySourceResolutionBatch,
      applyNoteRefresh,
      applyAnnotationCandidates,
      rejectAnnotationList,
      setAttachmentSyncState,
      setSaveState(state) {
        setSaveState(state);
      },
      setSelection(ids) {
        const selected = new Set(ids);
        setNodes((current) =>
          current.map((node) => ({
            ...node,
            selected: selected.has(node.id),
          })),
        );
        setEdges((current) =>
          current.map((edge) => ({ ...edge, selected: false })),
        );
      },
      getSelectionState() {
        return {
          generation: sourceGenerationRef.current,
          selectedNodeIds: nodesRef.current
            .filter((node) => node.selected)
            .map((node) => node.id),
        };
      },
      setAgentPresence(presence) {
        if (!presence || presence.sessionId !== agentSessionRef.current) {
          setAgentLanding([]);
          // A saved batch may still be awaiting confirmation after its session ended.
          if (reservedBatch.current) reservedBatch.current.showLanding = false;
        }
        agentSessionRef.current = presence?.sessionId;
        setAgentPresence(presence);
      },
      applyCardCommand,
    };
    runtimeRef.current = runtime;
    propsRef.current.onReady(runtime);
  }, [
    academicAcquisition,
    applyCardCommand,
    applySourceResolutionBatch,
    applyNoteRefresh,
    applyAnnotationCandidates,
    clearMatchingNotice,
    documentHistory,
    labels.noteRefreshFailed,
    loadCanvasSnapshot,
    noteRefreshRuntime,
    rejectAnnotationList,
    redoCanvas,
    snapshotWithDraft,
    showCanvasNotice,
    undoCanvas,
    bump,
    nodesRef,
    pushHistory,
    setNodes,
    updateEditingDraft,
  ]);

  useEffect(() => {
    scheduleSourceResolution();
    return cancelIdleResolution;
  }, [cancelIdleResolution, scheduleSourceResolution, sourceCycle]);

  useEffect(
    () => () => {
      openSourceRequestsRef.current.clear();
      academicAcquisitionRef.current?.clear();
      notePickRequestsRef.current.clear();
      noteRefreshRuntimeRef.current?.clear();
      sourceRefreshRuntimeRef.current?.clear();
    },
    [],
  );

  useEffect(() => {
    requestSources("selected", currentSourceRequests().selected);
  }, [currentSourceRequests, nodes, requestSources]);

  const selectedNodes = nodes.filter((node) => node.selected);
  const selectedFrameIds = new Set(
    selectedNodes.map(({ data: { model } }) =>
      model.kind === "frame" ? model.id : model.frameId,
    ),
  );
  const exportFrameNode =
    selectedFrameIds.size === 1
      ? nodes.find(
          (node) =>
            node.id === [...selectedFrameIds][0] &&
            node.data.model.kind === "frame",
        )?.data.model
      : undefined;
  const exportFrame =
    exportFrameNode?.kind === "frame" ? exportFrameNode : undefined;
  const formatPainting = Boolean(
    formatPainter && editable && activeTool === "select",
  );
  const renderedNodes = useMemo(
    () =>
      attachCanvasHandles(
        nodes.map((node) => {
          const highlights = [
            node.id === groupPreviewId ? "is-group-target" : "",
            formatPainting && node.id === formatPainter?.sourceId
              ? "is-format-source"
              : "",
            formatPainting && node.id === formatTargetId
              ? "is-format-target"
              : "",
          ].filter(Boolean);
          return highlights.length
            ? {
                ...node,
                className: [node.className, ...highlights]
                  .filter(Boolean)
                  .join(" "),
              }
            : node;
        }),
      ),
    [
      nodes,
      groupPreviewId,
      formatPainting,
      formatPainter?.sourceId,
      formatTargetId,
    ],
  );
  const selectedEdges = edges.filter((edge) => edge.selected);
  useEffect(() => {
    setDetailsTarget((current) => {
      if (
        !current ||
        editing ||
        editingEdge ||
        selectedNodes.length !== 1 ||
        selectedEdges.length
      ) {
        return null;
      }
      return selectedNodes[0]!.id === current ? current : null;
    });
  }, [editing, editingEdge, nodes, edges]);
  const editingNode = editing
    ? nodes.find((node) => node.id === editing.nodeId)
    : null;
  const editingStroke =
    editingNode &&
    (editingNode.data.model.kind === "line" ||
      editingNode.data.model.kind === "arrow")
      ? editingNode.data.model
      : null;
  const editingStrokeCenter = editingStroke
    ? {
        x:
          ((editingStroke.data.from?.x ?? 0) +
            (editingStroke.data.to?.x ?? nodeSize(editingNode!).width)) /
          2,
        y:
          ((editingStroke.data.from?.y ?? nodeSize(editingNode!).height / 2) +
            (editingStroke.data.to?.y ?? nodeSize(editingNode!).height / 2)) /
          2,
      }
    : null;
  const editingNoteType =
    editingNode?.data.model.kind === "note"
      ? getNoteType(editingNode.data.model)
      : undefined;
  const editingSurfaceDefaults = editingNode
    ? canvasNodeSurfaceDefaults(editingNode.data.model.kind, editingNoteType)
    : undefined;
  const editingScreen = editingNode
    ? flowRef.current?.flowToScreenPosition(editingNode.position)
    : null;
  const editingTextStyle = editingNode
    ? effectiveCanvasNodeUiTextStyle(
        editingNode.data.model.kind,
        editingNode.data.model.style,
        { ...nodeSize(editingNode), text: editing?.value },
      )
    : null;
  const menuNode = menu ? nodes.find((node) => node.id === menu.nodeId) : null;
  const menuAttachment =
    menuNode?.data.model.kind === "note"
      ? menuNode.data.model.attachments?.find(
          (attachment) => attachment.id === menu?.attachmentId,
        )
      : undefined;
  const toolbarNode =
    selectedNodes.length === 1 &&
    !selectedEdges.length &&
    !editing &&
    !editingEdge
      ? selectedNodes[0]
      : null;
  const toolbarScreen = toolbarNode
    ? flowRef.current?.flowToScreenPosition(toolbarNode.position)
    : null;
  const toolbarEdge =
    selectedEdges.length === 1 &&
    !selectedNodes.length &&
    !editing &&
    !editingEdge
      ? selectedEdges[0]
      : null;
  const anchoredEdge = editingEdge
    ? edges.find((edge) => edge.id === editingEdge.edgeId)
    : toolbarEdge;
  const edgeToolbarAnchor = anchoredEdge
    ? (() => {
        const source = nodes.find((node) => node.id === anchoredEdge.source);
        const target = nodes.find((node) => node.id === anchoredEdge.target);
        if (!source || !target) return null;
        const from = connectionEndpoint(
          { position: source.position, ...nodeSize(source) },
          anchoredEdge.sourceHandle,
          Position.Right,
        );
        const to = connectionEndpoint(
          { position: target.position, ...nodeSize(target) },
          anchoredEdge.targetHandle,
          Position.Left,
        );
        const [, x, y] = getBezierPath({
          sourceX: from.x,
          sourceY: from.y,
          sourcePosition: from.position,
          targetX: to.x,
          targetY: to.y,
          targetPosition: to.position,
        });
        const screen = flowRef.current?.flowToScreenPosition({ x, y });
        return screen ? { ...screen, width: 0, height: 0 } : null;
      })()
    : null;
  const batchMembers = nodes.filter(
    (node) =>
      node.selected ||
      selectedEdges.some(
        (edge) => edge.source === node.id || edge.target === node.id,
      ),
  );
  const batchNode = selectedNodes[0]?.data.model;
  const batchDefaults = batchNode
    ? canvasNodeUiSurfaceDefaults(
        batchNode.kind,
        theme,
        batchNode.kind === "note" ? getNoteType(batchNode) : undefined,
      )
    : undefined;
  const batchAnchor =
    selectedNodes.length + selectedEdges.length > 1 &&
    batchMembers.length &&
    !editing &&
    !editingEdge
      ? flowRef.current?.flowToScreenPosition({
          x: Math.max(
            ...batchMembers.map(
              (node) => node.position.x + nodeSize(node).width,
            ),
          ),
          y: Math.min(...batchMembers.map((node) => node.position.y)),
        })
      : null;
  const zoom = viewportRef.current.zoom || 1;
  const propertyNode =
    toolbarNode && detailsTarget === toolbarNode.id ? toolbarNode : null;
  const propertyPosition = propertyNode
    ? (() => {
        const screen = flowRef.current?.flowToScreenPosition(
          propertyNode.position,
        );
        if (!screen) return undefined;
        return {
          x: screen.x,
          y: screen.y,
          width: nodeSize(propertyNode).width * zoom,
          height: nodeSize(propertyNode).height * zoom,
        };
      })()
    : undefined;
  const displayEdges = useMemo(
    () =>
      edges.map((edge) => {
        const connection = edge.data?.connection;
        if (!connection) return edge;
        const label = connectionDisplayLabel(
          connection,
          labels,
          typeof edge.label === "string" ? edge.label : undefined,
        );
        return {
          ...edge,
          label:
            editingEdge?.edgeId === edge.id
              ? undefined
              : label?.includes("\n")
                ? label.split("\n").map((line, index, lines) => (
                    <tspan
                      key={index}
                      x={0}
                      dy={
                        index === 0
                          ? `${-(lines.length - 1) * 0.625}em`
                          : "1.25em"
                      }
                    >
                      {line || "\u00a0"}
                    </tspan>
                  ))
                : label,
          labelStyle: {
            fontSize: 12,
            ...nodeTextStyle(connection.textStyle ?? {}),
            fill:
              connection.textStyle?.textColor ??
              "var(--zmd-board-text, #111827)",
          },
          labelBgStyle: {
            fill: "var(--zmd-board-surface, #fff)",
            fillOpacity: 1,
          },
          labelBgPadding: [12, 7] as [number, number],
          labelBgBorderRadius: 8,
        };
      }),
    [edges, labels, editingEdge],
  );

  const canvas = (
    <WhiteboardLabelsProvider value={labels}>
      <div
        ref={canvasHostRef}
        style={
          {
            ...editorControlTokens(theme),
            "--zmd-board-bg":
              appearance.backgroundColor || THEME_TOKENS[theme].bg,
            "--zmd-board-font-family":
              APPEARANCE_FONT_FAMILY[appearance.fontFamily] ??
              APPEARANCE_FONT_FAMILY.system,
          } as CSSProperties
        }
        className={`zmd-board-host${eraser ? " is-eraser" : ""}${activeTool === "hand" ? " is-hand" : ""}${isDrawTool(activeTool) || activeTool === "pen" ? " is-draw" : ""}${activeTool === "pen" ? " is-pen" : ""}${fileDropTargetId ? " is-file-drop-target" : ""}${formatPainting ? " is-format-painter" : ""}`}
        data-theme={theme}
        data-sidebar={sidebar || undefined}
        data-file-drop-target={fileDropTargetId ?? undefined}
        tabIndex={-1}
        onDragOver={onCanvasDragOver}
        onDragLeave={onCanvasDragLeave}
        onDrop={onCanvasDrop}
        onClickCapture={(event) => {
          const target = event.target as Element;
          const nodeId = target
            .closest(".react-flow__node")
            ?.getAttribute("data-id");
          if (
            formatPainting &&
            target.closest(
              ".react-flow__node, .react-flow__pane, .react-flow__edge",
            )
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (nodeId) paintNode(nodeId);
          } else if (
            nodeId &&
            event.detail > 1 &&
            lastPaintedNodeRef.current === nodeId
          ) {
            event.preventDefault();
            event.stopPropagation();
          } else if (event.detail <= 1) {
            lastPaintedNodeRef.current = null;
          }
        }}
        onDoubleClickCapture={(event) => {
          const target = event.target as Element;
          const nodeId = target
            .closest(".react-flow__node")
            ?.getAttribute("data-id");
          if (
            (formatPainting &&
              target.closest(
                ".react-flow__node, .react-flow__pane, .react-flow__edge",
              )) ||
            (nodeId && lastPaintedNodeRef.current === nodeId)
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onDoubleClick={(event) => {
          if (
            formatPainting ||
            activeTool !== "select" ||
            editing ||
            editingEdge
          )
            return;
          const target = event.target as HTMLElement | null;
          if (
            target?.closest(
              ".react-flow__node, .react-flow__edge, .react-flow__controls, .zmd-board-toolbars",
            )
          )
            return;
          if (!target?.closest(".react-flow__pane")) return;
          event.preventDefault();
          addNode(
            "note",
            flowRef.current?.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            }),
          );
        }}
        onPointerDownCapture={(event) => {
          const target = event.target as Element;
          if (
            formatPainting &&
            event.button === 0 &&
            target.closest(".react-flow__node")
          ) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const current = editingRef.current;
          if (!current || event.button !== 0) return;
          const nodeId = target
            .closest(".react-flow__node")
            ?.getAttribute("data-id");
          if (
            (nodeId && nodeId !== current.nodeId) ||
            target.matches(".react-flow__pane") ||
            target.closest(".react-flow__edge")
          )
            commitEdit();
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || editing) return;
          if (activeToolRef.current === "pen") {
            const target = event.target as HTMLElement | null;
            if (!editableRef.current || !target?.closest(".react-flow__pane"))
              return;
            event.preventDefault();
            inkRef.current = {
              pointerId: event.pointerId,
              points: [flowPoint(event.clientX, event.clientY)],
            };
            return;
          }
          if (!isDrawTool(activeToolRef.current)) return;
          const target = event.target as HTMLElement | null;
          if (!target?.closest(".react-flow__pane")) return;
          event.preventDefault();
          beginDraw(event, activeToolRef.current);
        }}
      >
        <TopIsland
          sidebar={sidebar}
          sidebarFocused={sidebarFocused}
          onOpenTab={props.onOpenTab}
          onToggleSidebarFocus={props.onToggleSidebarFocus}
          editable={editable}
          canUndo={documentHistory.canUndo || !!editing}
          canRedo={documentHistory.canRedo}
          labels={labels}
          theme={theme}
          shortcuts={shortcuts}
          onOpenSettings={props.onOpenSettings}
          activeTool={activeTool}
          onSelectTool={(tool) => {
            cancelFormatPainter();
            if (tool === "literature") {
              const editingId = editingRef.current?.nodeId;
              if (
                editingId &&
                nodesRef.current.find((node) => node.id === editingId)?.data
                  .model.kind === "note"
              )
                pickNoteReference(editingId);
              else addNode("literature");
            } else setActiveTool(tool);
          }}
          noteTemplates={noteTemplates}
          activeNoteTemplateId={activeNoteTemplateId}
          onSelectNoteTemplate={setActiveNoteTemplateId}
          saveState={saveState}
          attachmentSyncState={attachmentSyncState}
          onSyncAttachment={props.onSyncAttachment}
          selectedNodeCount={selectedNodes.length}
          selectedEdgeCount={selectedEdges.length}
          onUndo={undoCanvas}
          onRedo={redoCanvas}
          onHoldEditFocus={() => armEditFocusHold(holdEditFocusRef)}
          onAddFile={() => {
            const editingId = editingRef.current?.nodeId;
            if (
              editingId &&
              nodesRef.current.find((node) => node.id === editingId)?.data.model
                .kind === "note"
            )
              openFilePicker("note", undefined, editingId);
            else openFilePicker("attachment");
          }}
          onSave={() => propsRef.current.onSave()}
          onSwitchWindow={props.onSwitchWindow}
          onExportPng={() => exportAs("png")}
          onExportSvg={() => exportAs("svg")}
          onExportMarkdown={() => exportAs("md")}
          exportBusy={exportStatus === "busy"}
          onFitView={fitView}
          onFitSelection={fitSelection}
          onGroupSelection={groupSelection}
          onAutoLayout={autoLayout}
          onDuplicate={() => copyNode()}
          onSearch={() => setSearchOpen(true)}
          onOpenShortcuts={() => setHelpOpen(true)}
          onAlign={alignSelected}
          onDistribute={distributeSelected}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={handleFileInputChange}
          aria-hidden="true"
        />
        {searchOpen ? (
          <CanvasSearch
            nodes={nodes.map((node) => node.data.model)}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onFocusNode={focusSearchNode}
            onClose={() => {
              setSearchOpen(false);
              canvasHostRef.current?.focus();
            }}
            labels={{
              search: labels.searchCanvas ?? "Search canvas",
              close: labels.close,
              all: labels.searchAll ?? "All",
              literature: labels.kindLiterature,
              quote: labels.kindQuote,
              note: labels.kindNote,
              frame: labels.kindFrame,
              other: labels.fileGeneric,
              filter: labels.searchFilter ?? "Filter by type",
              results: labels.searchResults ?? "Search results",
              empty: labels.searchEmpty ?? "No matching cards",
              prompt: labels.searchPrompt ?? "Enter keywords to find cards",
            }}
          />
        ) : null}
        {markdownExportOpen ? (
          <MarkdownExportDialog
            returnFocusRef={canvasHostRef}
            labels={{
              title: labels.exportMarkdown,
              scope: labels.exportScope ?? "Export range",
              all: labels.exportAll ?? "Entire canvas",
              selection: labels.exportSelection ?? "Selected cards",
              group: labels.exportGroup ?? "Current group",
              organization: labels.exportOrganization ?? "Content order",
              byGroup: labels.exportByGroup ?? "By group and position",
              byType: labels.exportByType ?? "By card type",
              includeSources:
                labels.exportIncludeSources ??
                "Keep literature and annotation source links",
              confirm: labels.exportConfirm ?? "Export",
              cancel: labels.cancel,
            }}
            selectionCount={selectedNodes.length}
            groupTitle={
              exportFrame?.title ||
              (exportFrame
                ? (labels.unnamedGroup ?? labels.kindFrame)
                : undefined)
            }
            onClose={() => setMarkdownExportOpen(false)}
            onExport={({ scope, organization }) => {
              const snapshot = snapshotWithDraft();
              const doc =
                scope === "all"
                  ? snapshot
                  : selectedDocument(
                      snapshot,
                      scope === "group" && exportFrame
                        ? [exportFrame.id]
                        : selectedNodes.map((node) => node.id),
                    );
              withExportAssets(doc, (prepared) =>
                propsRef.current.onExportFile({
                  requestId: `export-${Date.now().toString(36)}`,
                  format: "md",
                  mimeType: "text/markdown",
                  text: buildCanvasMarkdown(prepared, {
                    organization,
                    labels: {
                      source: labels.openSource,
                      ungrouped: labels.exportUngrouped ?? "Ungrouped",
                    },
                  }),
                }),
              );
              setMarkdownExportOpen(false);
            }}
          />
        ) : null}
        <div ref={noticesRef} className="zmd-board-notice-stack">
          {exportStatus ? (
            <Notice
              tone={exportStatus === "error" ? "error" : "progress"}
              role={exportStatus === "error" ? "alert" : "status"}
              dismiss={
                exportStatus === "error"
                  ? {
                      label: labels.close,
                      onClick: () => setExportStatus(null),
                    }
                  : undefined
              }
            >
              {exportStatus === "busy"
                ? labels.exporting
                : labels.exportRenderFailed}
            </Notice>
          ) : null}
          <CanvasNoticeRegion
            labels={labels}
            notice={canvasNotice}
            onDismiss={clearCanvasNotice}
          />
          {fileNotice ? (
            <Notice
              tone="error"
              role="alert"
              dismiss={{
                label: labels.close,
                onClick: () => setFileNotice(null),
              }}
            >
              {fileNotice}
            </Notice>
          ) : null}
          {groupFeedback ? (
            <Notice tone="success">{groupFeedback}</Notice>
          ) : null}
        </div>
        {imageViewer ? (
          <div
            className="zmd-board-image-viewer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={fileLabel(labels, "filePreview", "Preview")}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setImageViewer(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              event.preventDefault();
              imageViewerCloseRef.current?.focus();
            }}
          >
            <div className="zmd-board-image-viewer">
              <button
                ref={imageViewerCloseRef}
                type="button"
                className="zmd-board-image-viewer-close"
                aria-label={labels.close}
                onClick={() => setImageViewer(null)}
              >
                ×
              </button>
              {originalAssetImage === false ? (
                <span>{labels.fileUnavailable}</span>
              ) : (
                <img
                  src={
                    typeof originalAssetImage === "string"
                      ? originalAssetImage
                      : imageViewer.image
                  }
                  alt={imageViewer.title}
                />
              )}
              <span>{imageViewer.title}</span>
            </div>
          </div>
        ) : null}
        <PropertiesPanel
          labels={labels}
          node={propertyNode}
          frameMembers={
            propertyNode?.data.model.kind === "frame"
              ? frameMemberCount(nodes, propertyNode.id)
              : undefined
          }
          position={propertyPosition}
          sourceState={
            selectedNodes.length === 1
              ? sourceStatesRef.current.get(selectedNodes[0].id)
              : undefined
          }
          onClose={() => {
            setDetailsTarget(null);
            window.requestAnimationFrame(() =>
              detailsButtonRef.current?.focus(),
            );
          }}
          onOpen={openNode}
          onRefreshSource={refreshNodeSource}
          onCopy={copyNode}
          onDelete={deleteNode}
          onRemoveFromGroup={removeFromGroup}
          onJoinGroup={
            editable && !editing && !editingEdge ? openGroupPicker : undefined
          }
          groupTitle={
            propertyNode && "frameId" in propertyNode.data.model
              ? (() => {
                  const model = propertyNode.data.model;
                  const frame = nodes.find(
                    (node) => "frameId" in model && node.id === model.frameId,
                  )?.data.model;
                  return frame?.kind === "frame"
                    ? frame.title || labels.unnamedGroup || labels.kindFrame
                    : undefined;
                })()
              : undefined
          }
          noteTemplates={noteTemplates}
          onBadgeChange={changeNoteBadge}
          onTypeChange={changeSelectedNoteType}
          onApplyTemplate={applyTemplateToNote}
          onSaveTemplate={saveNoteAsTemplate}
          onRenameTemplate={renameTemplate}
          onDuplicateTemplate={duplicateTemplate}
          onDeleteTemplate={deleteTemplate}
        />
        {annotationBrowser ? (
          <AnnotationBrowser
            labels={{
              title: labels.annotationBrowserTitle,
              search: labels.searchAnnotations,
              loading: labels.annotationsLoading,
              empty: labels.annotationsEmpty,
              unavailable: labels.annotationsUnavailable,
              partialFailure: labels.annotationsPartialFailure,
              alreadyAdded: labels.annotationAlreadyAdded,
              focusExisting: labels.focusExistingAnnotation,
              addSelected: labels.addSelectedAnnotations,
              page: labels.annotationPage,
              typeLabels: labels.annotationTypeLabels,
              typeFilter: labels.annotationTypeFilter,
              tagFilter: labels.annotationTagFilter,
              allTypes: labels.annotationAllTypes,
              allTags: labels.annotationAllTags,
              colorFilter: labels.annotationColorFilter,
              allColors: labels.annotationAllColors,
              selectResults: labels.annotationSelectResults,
              clearSelection: labels.annotationClearSelection,
              selectedCount: labels.annotationSelectedCount,
              noText: labels.annotationNoText,
              close: labels.close,
            }}
            state={annotationBrowser.state}
            query={annotationBrowser.query}
            selectedKeys={annotationBrowser.selectedKeys}
            existingKeys={existingAnnotationKeys(workingSnapshot())}
            returnFocusRef={viewAnnotationsRef}
            onQueryChange={(query) =>
              setAnnotationBrowser((current) =>
                current ? { ...current, query } : current,
              )
            }
            onToggle={(annotationKey, checked) =>
              setAnnotationBrowser((current) =>
                current
                  ? {
                      ...current,
                      selectedKeys: toggleAnnotationSelection(
                        current.selectedKeys,
                        annotationKey,
                        checked,
                      ),
                    }
                  : current,
              )
            }
            onSelectionChange={(selectedKeys) =>
              setAnnotationBrowser((current) =>
                current ? { ...current, selectedKeys } : current,
              )
            }
            onClose={closeAnnotationBrowser}
            onFocusExisting={focusExistingAnnotation}
            onAddSelected={addSelectedAnnotations}
          />
        ) : null}
        <ReactFlow<CanvasFlowNode, CanvasFlowEdge>
          onlyRenderVisibleElements={shouldCullCanvasNodes(
            nodes.length,
            exportStatus === "busy",
            Boolean(editing) || noteEditors.ids.size > 0,
          )}
          colorMode={theme}
          nodes={renderedNodes}
          edges={displayEdges}
          nodeTypes={canvasNodeTypes}
          defaultViewport={initial.viewport}
          fitView={fitInitialView}
          fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
          minZoom={0.1}
          connectionMode={ConnectionMode.Loose}
          connectionLineType={ConnectionLineType.Bezier}
          connectionRadius={28}
          reconnectRadius={7}
          defaultEdgeOptions={{
            type: "default",
            interactionWidth: 24,
            markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
          }}
          snapToGrid={false}
          snapGrid={[16, 16]}
          deleteKeyCode={null}
          panActivationKeyCode={null}
          onKeyDownCapture={(event) => {
            if (
              (event.target as Element).closest?.(
                "[data-zmd-note-source-trigger], .zmd-board-note-source-menu",
              )
            )
              return;
            if (formatPainting) {
              const nodeId = (event.target as Element)
                .closest(".react-flow__node")
                ?.getAttribute("data-id");
              if (nodeId && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                event.stopPropagation();
                paintNode(nodeId);
              } else if (
                [
                  "ArrowUp",
                  "ArrowDown",
                  "ArrowLeft",
                  "ArrowRight",
                  "Delete",
                  "Backspace",
                ].includes(event.key)
              ) {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            onCanvasKeyDown(event.nativeEvent);
            if (event.nativeEvent.defaultPrevented) event.stopPropagation();
          }}
          panOnDrag={activeTool === "hand" ? true : [1, 2]}
          panOnScroll={heldShortcuts.pan && activeTool === "hand"}
          selectionOnDrag={!formatPainting && activeTool === "select"}
          elementsSelectable={!formatPainting && activeTool === "select"}
          nodesDraggable={
            !formatPainting && !eraser && !editing && activeTool === "select"
          }
          nodesConnectable={
            editable &&
            !formatPainting &&
            !eraser &&
            !editing &&
            !editingEdge &&
            activeTool === "select"
          }
          edgesReconnectable={
            editable &&
            !formatPainting &&
            !eraser &&
            !editing &&
            activeTool === "select"
          }
          onNodeMouseEnter={(_event, node) => {
            if (
              formatPainting &&
              node.id !== formatPainter?.sourceId &&
              supportsNodeStyleTransfer(node.data.model)
            )
              setFormatTargetId(node.id);
          }}
          onNodeMouseLeave={(_event, node) => {
            setFormatTargetId((current) =>
              current === node.id ? null : current,
            );
          }}
          onInit={(instance) => {
            flowRef.current = instance;
            if (fitPendingViewRef.current) fitPendingView();
            else if (!fitInitialView)
              void instance.setViewport(viewportRef.current);
          }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          onReconnect={onReconnect}
          onReconnectStart={() => {
            reconnectingRef.current = true;
            connectionCanceledRef.current = false;
            continuationRef.current = null;
          }}
          onReconnectEnd={() => {
            reconnectingRef.current = false;
            continuationRef.current = null;
          }}
          onNodeClick={(event, node) => {
            if (editingRef.current && editingRef.current.nodeId !== node.id)
              commitEdit();
            const linkButton = (event.target as Element).closest?.(
              "[data-zmd-link-open]",
            );
            const linkUrl = canvasNodeLinkUrl(node.data.model);
            if (linkButton && linkUrl) {
              event.preventDefault();
              event.stopPropagation();
              // The host opens web pages in the system browser.
              if (propsRef.current.onOpenLink)
                propsRef.current.onOpenLink(linkUrl);
              else window.open(linkUrl, "_blank", "noopener,noreferrer");
              return;
            }
            const sourceButton = (event.target as Element).closest?.(
              "[data-zmd-note-source]",
            );
            if (sourceButton && node.data.model.kind === "note") {
              event.preventDefault();
              event.stopPropagation();
              const href = sourceButton.getAttribute("data-zmd-note-source");
              if (href) propsRef.current.onOpenLink?.(href);
              return;
            }
            const referenceButton = (event.target as Element).closest?.(
              "[data-zmd-note-reference]",
            );
            if (referenceButton && node.data.model.kind === "note") {
              event.preventDefault();
              event.stopPropagation();
              const reference = node.data.model.references?.find(
                (reference) =>
                  reference.id ===
                  referenceButton.getAttribute("data-zmd-note-reference"),
              );
              if (reference) {
                const source =
                  reference.kind === "literature"
                    ? { kind: "literature" as const, source: reference.source }
                    : { kind: "attachment" as const, source: reference.source };
                const requestId = newId("open-reference");
                openSourceRequestsRef.current.begin(requestId, node.id, source);
                propsRef.current.onOpenAcademicSource?.(
                  requestId,
                  node.id,
                  source,
                );
              }
              return;
            }
            const noteAttachment = (event.target as Element).closest?.(
              "[data-zmd-note-attachment]",
            );
            if (noteAttachment) {
              const attachmentId = noteAttachment.getAttribute(
                "data-zmd-note-attachment",
              );
              if (attachmentId) {
                event.preventDefault();
                event.stopPropagation();
                openNoteAttachment(node, attachmentId);
              }
              return;
            }
            const image = (event.target as Element).closest?.(
              ".zmd-board-pdf-image, .zmd-board-attachment-image, .zmd-board-card img",
            );
            if (image) {
              const info = embeddedImageInfo(node.data.model);
              if (info) {
                event.preventDefault();
                event.stopPropagation();
                setImageViewer(info);
                return;
              }
            }
            const link = (event.target as Element).closest?.(
              "a[href], [data-zmd-wikilink]",
            );
            if (link) {
              event.preventDefault();
              event.stopPropagation();
              const wiki = link.getAttribute("data-zmd-wikilink");
              const href = wiki
                ? `[[${wiki}]]`
                : link.getAttribute("href") || "";
              if (href.startsWith("#")) {
                const target = [
                  ...(link
                    .closest(".zmd-board-card-markdown")
                    ?.querySelectorAll("[id]") ?? []),
                ].find((element) => element.id === href.slice(1));
                target?.scrollIntoView({ block: "nearest" });
              } else if (propsRef.current.onOpenLink)
                propsRef.current.onOpenLink(href);
              else if (/^https?:/.test(href))
                window.open(href, "_blank", "noopener,noreferrer");
              return;
            }
            if (!eraser) return;
            event.preventDefault();
            eraseNode(node.id);
          }}
          zoomOnDoubleClick={false}
          onNodeDoubleClick={(event, node) => {
            if (
              (event.target as Element).closest?.(
                "a[href], [data-zmd-wikilink], [data-zmd-note-source], [data-zmd-note-source-trigger]",
              )
            )
              return;
            event.preventDefault();
            setEditingEdge(null);
            const origin = flowRef.current?.flowToScreenPosition(node.position);
            const size = nodeSize(node);
            const zoom = viewportRef.current.zoom || 1;
            const kind = node.data.model.kind;
            if (origin) {
              const local = {
                x: (event.clientX - origin.x) / zoom,
                y: (event.clientY - origin.y) / zoom,
              };
              if (
                !(event.target as Element).closest?.(
                  ".zmd-board-stroke-label",
                ) &&
                isBorderHit(local, {
                  width: size.width,
                  height: size.height,
                  kind,
                  shape: node.data.model.style?.shape,
                })
              ) {
                editingRevisionRef.current += 1;
                setEditing(null);
                setDetailsTarget(null);
                return;
              }
            }
            if (
              isLibraryKind(kind) ||
              kind === "literature" ||
              kind === "quote"
            ) {
              openNode(node);
              return;
            }
            startEdit(node.id);
          }}
          onEdgeClick={(event, edge) => {
            if (!eraser) return;
            event.preventDefault();
            eraseEdge(edge.id);
          }}
          onEdgeDoubleClick={(event, edge) => {
            if (eraser || activeTool !== "select") return;
            event.preventDefault();
            startEdgeEdit(edge.id);
          }}
          onNodeContextMenu={(event, node) => {
            event.preventDefault();
            openContextMenu(event, node.id);
          }}
          onPaneClick={(event) => {
            setMenu(null);
            setDetailsTarget(null);
            if (eraser) {
              setActiveTool("select");
              return;
            }
            if (isDrawTool(activeTool) || drawRef.current) return;
            if (!isStampTool(activeTool) && activeTool !== "literature") return;
            const position = flowRef.current?.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            });
            addNode(activeTool, position);
          }}
          onPaneContextMenu={(event) => {
            event.preventDefault();
            if (activeTool !== "select") return;
            openContextMenu(
              event,
              "",
              flowRef.current?.screenToFlowPosition({
                x: event.clientX,
                y: event.clientY,
              }),
            );
          }}
          onNodeDragStart={beginNodeDrag}
          onNodeDragStop={finishNodeDrag}
          onMoveEnd={(event, viewport) => {
            if (isAgentCameraMove(followingCamera.current, event, viewport))
              return;
            const previous = viewportRef.current;
            if (
              previous.x === viewport.x &&
              previous.y === viewport.y &&
              previous.zoom === viewport.zoom
            ) {
              return;
            }
            viewportRef.current = viewport;
            requestVisibleSources();
            bump();
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          <Controls showInteractive={false} position="bottom-right">
            <ControlButton
              className="zmd-board-minimap-toggle"
              aria-pressed={minimap}
              title={labels.minimap ?? "Minimap"}
              aria-label={labels.minimap ?? "Minimap"}
              onClick={() => toggleMinimap()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
                <rect x="8" y="8" width="5" height="4" rx="0.5" />
              </svg>
            </ControlButton>
            <ControlButton
              className="zmd-board-present-toggle"
              title={labels.presentFrames ?? "Present frames"}
              aria-label={labels.presentFrames ?? "Present frames"}
              disabled={!nodes.some((node) => node.data.model.kind === "frame")}
              onClick={() => startPresentation()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1.5" y="2.5" width="13" height="9" rx="1.5" />
                <path d="M7 5.2v3.6L10 7z" />
                <path d="M8 11.5v2.5M5.5 14h5" />
              </svg>
            </ControlButton>
          </Controls>
          {presentation ? (
            <FramePresentation
              frames={presentation}
              exit={exitPresentation}
              labels={{
                previous: labels.presentPrevious ?? "Previous frame",
                next: labels.presentNext ?? "Next frame",
                exit: labels.presentExit ?? "Exit",
                untitled: labels.addFrame ?? "Frame",
              }}
            />
          ) : null}
          {minimap ? (
            <MiniMap
              className="zmd-board-minimap"
              position="bottom-right"
              pannable
              zoomable
              ariaLabel={labels.minimap ?? "Minimap"}
              nodeBorderRadius={4}
            />
          ) : null}
          <AgentPresenceOverlay
            presence={agentPresence}
            notices={noticesRef.current}
            focusQuestion={focusSearchNode}
            landing={agentLanding}
            camera={followingCamera}
            protectedInput={Boolean(
              editing ||
              editingEdge ||
              agentPresence?.dirty ||
              nodes.some((node) => node.selected || node.dragging) ||
              edges.some((edge) => edge.selected) ||
              saveState === "error",
            )}
            revision={documentHistory.revision}
          />
          <ViewportPortal>
            {inkPreview ? (
              <svg className="zmd-board-ink-live" width="1" height="1">
                <path
                  d={inkPreview}
                  fill="none"
                  stroke="var(--zmd-board-text, #1f2937)"
                  strokeWidth={3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : null}
            <SmartGuides
              guides={smartGuides.guides}
              gaps={smartGuides.gaps}
              zoom={smartGuides.zoom}
            />
            {editing && editingNode && editingTextStyle ? (
              <div
                className={`zmd-board-editor is-in-shape nodrag nopan nowheel${editingStroke ? " is-stroke-label" : ""}`}
                data-kind={editingNode.type}
                data-note-type={editingNoteType}
                data-shape={editingNode.data.model.style?.shape}
                style={{
                  borderWidth:
                    editingNode.type === "note" ||
                    editingNode.type === "text" ||
                    editingNode.type === "frame"
                      ? (editingNode.data.model.style?.strokeWidth ??
                        editingSurfaceDefaults?.strokeWidth ??
                        1)
                      : undefined,
                  left: editingNode.position.x,
                  top: editingNode.position.y,
                  width: nodeSize(editingNode).width,
                  height: nodeSize(editingNode).height,
                  borderRadius:
                    editingNode.type === "ellipse"
                      ? 999
                      : (editingNode.data.model.style?.radius ??
                        editingSurfaceDefaults?.radius ??
                        8),
                  ...verticalAlignmentStyle(editingTextStyle),
                  ...(editingStroke
                    ? {}
                    : nodeSurfaceInk(editingNode.data.model.style ?? {})),
                  ...(editingStrokeCenter
                    ? {
                        left: editingNode.position.x + editingStrokeCenter.x,
                        top: editingNode.position.y + editingStrokeCenter.y,
                        width: "max-content",
                        height: "auto",
                        borderRadius: 8,
                      }
                    : {}),
                }}
              >
                <div className="zmd-board-edit-content">
                  {editingNode.type === "text" ||
                  editingNode.type === "rect" ||
                  editingNode.type === "ellipse" ||
                  editingStroke ? (
                    <span
                      className="zmd-board-edit-measure"
                      aria-hidden="true"
                      style={labelTextStyle(editingTextStyle)}
                    >
                      {editing.value + "\u200b"}
                    </span>
                  ) : null}
                  <textarea
                    cols={editingStroke ? 1 : undefined}
                    ref={(element) => {
                      editingTextareaRef.current = element;
                      if (
                        element &&
                        (editingNode.type === "note" ||
                          editingNode.type === "frame")
                      ) {
                        element.style.height = "0px";
                        element.style.height = `${element.scrollHeight}px`;
                      }
                    }}
                    rows={
                      editingNode.type === "text" ||
                      editingNode.type === "rect" ||
                      editingNode.type === "ellipse" ||
                      editingNode.type === "frame" ||
                      editingStroke
                        ? 1
                        : undefined
                    }
                    autoFocus
                    aria-label={
                      editingNode.type === "note"
                        ? labels.editNoteBody
                        : labels.editText
                    }
                    placeholder={
                      editingNoteType
                        ? noteTypePrompt(labels, editingNoteType)
                        : undefined
                    }
                    className="zmd-board-in-shape-edit"
                    data-pdf-selection-note={
                      editingNode.type === "note" ? editing.nodeId : undefined
                    }
                    data-pdf-selection-revision={editingRevisionRef.current}
                    readOnly={!editable}
                    value={editing.value}
                    style={{
                      ...labelTextStyle(editingTextStyle),
                      lineHeight: editingNode.type === "note" ? 1.5 : 1.25,
                    }}
                    onChange={(event) => {
                      updateEditingDraft(editing.nodeId, event.target.value);
                    }}
                    onPaste={(event) => {
                      if (editingNode.type !== "note") return;
                      const item = Array.from(
                        event.clipboardData.items ?? [],
                      ).find((candidate) =>
                        candidate.type.startsWith("image/"),
                      );
                      const file = item?.getAsFile();
                      if (!file) return;
                      event.preventDefault();
                      void addFilesToEditing([file], editing.nodeId);
                    }}
                    onBlur={() => {
                      handleEditBlur(holdEditFocusRef, commitEdit);
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.nativeEvent.isComposing ||
                        event.keyCode === 229
                      )
                        return;
                      if (
                        (event.metaKey || event.ctrlKey) &&
                        event.key.toLowerCase() === "b"
                      ) {
                        event.preventDefault();
                        updateNode(editing.nodeId, (current) =>
                          toggleEditingBold(current, editing.value),
                        );
                        return;
                      }
                      if (
                        event.key === "Enter" &&
                        (editingNode.type === "note"
                          ? event.metaKey || event.ctrlKey
                          : !event.shiftKey)
                      ) {
                        event.preventDefault();
                        commitEdit();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelEdit();
                      }
                    }}
                  />
                </div>
              </div>
            ) : null}
          </ViewportPortal>
        </ReactFlow>
        {menu ? (
          <div
            className="zmd-board-context-menu"
            style={{ left: menu.x, top: menu.y }}
            role="menu"
            aria-label={labels.more}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              setMenu(null);
            }}
          >
            {menuNode && menuAttachment && (
              <button
                type="button"
                onClick={() => {
                  const { id, fileAsset } = menuAttachment;
                  if (fileAsset)
                    propsRef.current.onDeletedCanvasAssets?.([fileAsset]);
                  updateNode(menuNode.id, (current) =>
                    updateFlowNodeModel(current, (model) =>
                      model.kind === "note"
                        ? {
                            ...model,
                            attachments: model.attachments?.filter(
                              (attachment) => attachment.id !== id,
                            ),
                          }
                        : model,
                    ),
                  );
                  setMenu(null);
                }}
              >
                <IconTrash />
                <span>
                  {labels.delete} · {menuAttachment.title}
                </span>
              </button>
            )}
            {menuNode && supportsNodeStyleTransfer(menuNode.data.model) ? (
              <>
                <button
                  type="button"
                  onClick={() => copyStyleFromNode(menuNode.id)}
                >
                  <IconCopy />
                  <span>{labels.copyStyle ?? "Copy style"}</span>
                </button>
                {[false, true].map((continuous) => (
                  <button
                    key={String(continuous)}
                    type="button"
                    disabled={
                      !editable ||
                      Boolean(editing || editingEdge || annotationBrowser)
                    }
                    onClick={() => startFormatPainter(menuNode.id, continuous)}
                  >
                    <IconFormatPaint />
                    <span>
                      {continuous
                        ? (labels.formatPainterContinuous ??
                          "Continuous format painter")
                        : (labels.formatPainter ?? "Format painter")}
                    </span>
                  </button>
                ))}
              </>
            ) : null}
            {(
              menuNode
                ? supportsNodeStyleTransfer(menuNode.data.model)
                : selectedNodes.some((node) =>
                    supportsNodeStyleTransfer(node.data.model),
                  )
            ) ? (
              <button
                type="button"
                disabled={
                  !copiedStyle ||
                  !editable ||
                  Boolean(editing || editingEdge || annotationBrowser)
                }
                onClick={() => pasteCopiedStyle(menuNode?.id)}
              >
                <IconFormatPaint />
                <span>{labels.pasteStyle ?? "Paste style"}</span>
              </button>
            ) : null}
            {menuNode ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null);
                    startEdit(menuNode.id);
                  }}
                >
                  <IconEdit />
                  <span>{labels.editText}</span>
                </button>
                {editable && props.onCardAction ? (
                  <button
                    type="button"
                    disabled={selectedNodes.length > 100}
                    onClick={() => {
                      setMenu(null);
                      const selection = selectedNodes.some(
                        (node) => node.id === menuNode.id,
                      )
                        ? selectedNodes.map((node) => node.id)
                        : [menuNode.id];
                      propsRef.current.onCardAction?.({
                        action: "ask",
                        generation: sourceGenerationRef.current,
                        nodeIds: selection,
                      });
                    }}
                  >
                    <IconEdit />
                    <span>{labels.askCards ?? "Ask about cards"}</span>
                  </button>
                ) : null}
                {editable &&
                props.onCardAction &&
                cardNoteText(menuNode.data.model) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMenu(null);
                      propsRef.current.onCardAction?.({
                        action: "save-as-note",
                        generation: sourceGenerationRef.current,
                        nodeId: menuNode.id,
                      });
                    }}
                  >
                    <IconSave />
                    <span>{labels.saveAsNote ?? "Save as Markdown note"}</span>
                  </button>
                ) : null}
                {hasOpenTarget(menuNode) && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenu(null);
                      openNode(menuNode);
                    }}
                  >
                    <IconOpen />
                    <span>
                      {embeddedFileInfo(menuNode.data.model)
                        ? fileLabel(labels, "fileOpen", "Open file")
                        : sourceDescriptor(menuNode.data.model)
                          ? labels.openSource
                          : labels.openItem}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null);
                    copyNode(menuNode.id);
                  }}
                >
                  <IconCopy />
                  <span>{labels.copy}</span>
                </button>
                {selectedNodes.some(
                  (node) => node.data.model.kind !== "frame",
                ) ? (
                  <button type="button" onClick={groupSelection}>
                    <IconCopy />
                    <span>{labels.groupSelection}</span>
                  </button>
                ) : null}
                {menuNode.data.model.kind !== "frame" ? (
                  <button
                    type="button"
                    disabled={
                      !editable ||
                      Boolean(editing || editingEdge || annotationBrowser)
                    }
                    onClick={() => openGroupPicker(menuNode.id)}
                  >
                    <IconOpen />
                    <span>{labels.joinGroup ?? "Join group"}</span>
                  </button>
                ) : null}
                {menuNode.data.model.kind === "quote" ? (
                  <>
                    <button
                      type="button"
                      disabled={
                        !editable ||
                        Boolean(editing || editingEdge || annotationBrowser)
                      }
                      onClick={() => continueQuote(menuNode.id, "claim")}
                    >
                      <IconEdit />
                      <span>
                        {labels.quoteCreateClaim ?? "Create a viewpoint"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        !editable ||
                        Boolean(editing || editingEdge || annotationBrowser)
                      }
                      onClick={() => continueQuote(menuNode.id, "evidence")}
                    >
                      <IconEdit />
                      <span>
                        {labels.quoteCreateEvidence ??
                          "Create an evidence note"}
                      </span>
                    </button>
                  </>
                ) : null}
                {menuNode.data.model.kind === "frame" ? (
                  <button type="button" onClick={() => deleteNode(menuNode.id)}>
                    <IconOpen />
                    <span>{labels.ungroup ?? "Ungroup"}</span>
                  </button>
                ) : null}
                {"frameId" in menuNode.data.model &&
                menuNode.data.model.frameId ? (
                  <button
                    type="button"
                    onClick={() => removeFromGroup(menuNode.id)}
                  >
                    <IconOpen />
                    <span>{labels.removeFromGroup}</span>
                  </button>
                ) : null}
                <button type="button" onClick={() => deleteNode(menuNode.id)}>
                  <IconTrash />
                  <span>{labels.delete}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const position = menu.flowPosition;
                    setMenu(null);
                    addNode("note", position);
                  }}
                >
                  <IconEdit />
                  <span>{labels.addNote}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const position = menu.flowPosition;
                    setMenu(null);
                    openFilePicker("attachment", position);
                  }}
                >
                  <IconOpen />
                  <span>{labels.addFile}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const position = menu.flowPosition;
                    setMenu(null);
                    addNode("literature", position);
                  }}
                >
                  <IconOpen />
                  <span>{labels.kindLiterature}</span>
                </button>
                {editable && props.onCardAction ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMenu(null);
                        if (!menu.flowPosition) return;
                        const id = newId("attachment");
                        academicAcquisition.placeLiterature(
                          newId("pick"),
                          id,
                          menu.flowPosition,
                          "slides",
                        );
                      }}
                    >
                      <IconOpen />
                      <span>{labels.slidesAdd ?? "Add slide deck"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenu(null);
                        propsRef.current.onCardAction?.({
                          action: "create-slides",
                          generation: sourceGenerationRef.current,
                        });
                      }}
                    >
                      <IconCopy />
                      <span>
                        {labels.slidesFromCanvas ??
                          "Create slides from outline"}
                      </span>
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    const position = menu.flowPosition;
                    setMenu(null);
                    addNode("frame", position);
                  }}
                >
                  <IconCopy />
                  <span>{labels.addFrame}</span>
                </button>
                {nodes.some((node) => node.data.model.kind === "frame") ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMenu(null);
                      startPresentation();
                    }}
                  >
                    <IconOpen />
                    <span>{labels.presentFrames ?? "Present frames"}</span>
                  </button>
                ) : null}
                {([1, 2, 4] as const).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    disabled={exportStatus === "busy"}
                    onClick={() => exportAs("png", scale)}
                  >
                    <IconExport />
                    <span>
                      {labels.exportPng} · {scale}×
                    </span>
                  </button>
                ))}
                <button type="button" onClick={() => exportAs("svg")}>
                  <IconExport />
                  <span>{labels.exportSvg}</span>
                </button>
                <button type="button" onClick={() => exportAs("md")}>
                  <IconExport />
                  <span>{labels.exportMarkdown}</span>
                </button>
              </>
            )}
          </div>
        ) : null}
        {groupPicker ? (
          <GroupPicker
            labels={labels}
            frames={nodes
              .filter(
                (node) => node.data.model.kind === "frame" && !node.hidden,
              )
              .map((node) => ({
                id: node.id,
                title:
                  (node.data.model.kind === "frame" && node.data.model.title) ||
                  labels.unnamedGroup ||
                  labels.kindFrame,
                members: frameMemberCount(nodes, node.id),
                current: groupPicker.ids.every((id) => {
                  const member = nodes.find((node) => node.id === id)?.data
                    .model;
                  return (
                    member && "frameId" in member && member.frameId === node.id
                  );
                }),
              }))}
            onPreview={setGroupPreviewId}
            onJoin={joinSelectedToFrame}
            onClose={closeGroupPicker}
          />
        ) : null}
        {formatPainter || styleFeedback ? (
          <Notice
            className="zmd-board-format-status"
            tone={formatPainter ? "info" : "success"}
            icon={formatPainter ? <IconFormatPaint /> : undefined}
            dismiss={
              formatPainter
                ? {
                    label:
                      labels.cancelFormatPainter ?? "Cancel format painter",
                    onClick: () => {
                      cancelFormatPainter();
                      canvasHostRef.current?.focus();
                    },
                  }
                : undefined
            }
          >
            {formatPainter
              ? formatPainter.continuous
                ? (labels.formatPainterContinuousHint ??
                  "Continuous format painter · Click targets to apply · Esc to exit")
                : (labels.formatPainterHint ??
                  "Click a target to apply style · Esc to exit")
              : styleFeedback}
          </Notice>
        ) : null}
        {editing && editingNode && editingScreen ? (
          <TextStyleBar
            node={editingNode}
            text={editing.value}
            labels={labels}
            theme={theme}
            colorScheme={colorScheme}
            left={
              editingScreen.x +
              (nodeSize(editingNode).width * (viewportRef.current.zoom || 1)) /
                2 -
              280
            }
            top={Math.max(8, editingScreen.y - 56)}
            anchor={{
              x: editingScreen.x,
              y: editingScreen.y,
              width: nodeSize(editingNode).width * zoom,
              height: nodeSize(editingNode).height * zoom,
            }}
            onHoldFocus={() => {
              armEditFocusHold(holdEditFocusRef);
            }}
            onAddItem={
              editingNode.data.model.kind === "note"
                ? () => pickNoteReference(editing.nodeId)
                : undefined
            }
            onChange={(patch) => {
              updateNode(editing.nodeId, (current) =>
                mergeEditingStyle(current, editing.value, patch),
              );
            }}
          />
        ) : null}
        {editingEdge && edgeToolbarAnchor ? (
          <ConnectionEditor
            key={editingEdge.edgeId}
            labels={labels}
            value={editingEdge.value}
            left={edgeToolbarAnchor.x}
            top={edgeToolbarAnchor.y}
            zoom={zoom}
            textStyle={anchoredEdge?.data?.connection.textStyle}
            onHeightChange={setEdgeEditorHeight}
            onCommit={commitEdgeEdit}
            onCancel={cancelEdgeEdit}
          />
        ) : null}
        {editingEdge && anchoredEdge && edgeToolbarAnchor ? (
          <TextStyleBar
            textStyle={{
              fontSize: 12,
              ...anchoredEdge.data?.connection.textStyle,
            }}
            labels={labels}
            theme={theme}
            colorScheme={colorScheme}
            left={edgeToolbarAnchor.x}
            top={edgeToolbarAnchor.y - 56}
            anchor={{
              ...edgeToolbarAnchor,
              y: edgeToolbarAnchor.y - (edgeEditorHeight * zoom) / 2,
            }}
            onChange={(patch) => {
              pushHistory();
              setEdges((current) =>
                current.map((edge) =>
                  edge.id === editingEdge.edgeId && edge.data
                    ? {
                        ...edge,
                        data: {
                          ...edge.data,
                          connection: {
                            ...edge.data.connection,
                            textStyle: {
                              ...edge.data.connection.textStyle,
                              ...patch,
                            },
                          },
                        },
                      }
                    : edge,
                ),
              );
              bump();
            }}
          />
        ) : null}
        {batchAnchor ? (
          <BatchStyleMenu
            key={JSON.stringify([
              selectedNodes.map((node) => node.id),
              selectedEdges.map((edge) => edge.id),
            ])}
            left={batchAnchor.x - 36}
            top={batchAnchor.y - 44}
            nodeCount={selectedNodes.length}
            edgeCount={selectedEdges.length}
            colorScheme={colorScheme}
            stroke={
              batchNode?.style?.stroke ?? batchDefaults?.stroke ?? "#2563eb"
            }
            fill={batchNode?.style?.fill ?? batchDefaults?.fill ?? "#ffffff"}
            edgeColor={String(selectedEdges[0]?.style?.stroke ?? "#9ca3af")}
            labels={labels}
            onNodes={(patch, recordHistory = true) => {
              if (!nodesRef.current.some((node) => node.selected)) return;
              if (recordHistory) pushHistory();
              setNodes((current) =>
                current.map((node) =>
                  node.selected
                    ? updateFlowNodeModel(node, (model) => ({
                        ...model,
                        style: { ...model.style, ...patch },
                      }))
                    : node,
                ),
              );
              bump();
            }}
            onEdges={(patch, recordHistory = true) => {
              if (!edgesRef.current.some((edge) => edge.selected)) return;
              if (recordHistory) pushHistory();
              setEdges((current) =>
                current.map((edge) =>
                  edge.selected ? withEdgeStyle(edge, patch) : edge,
                ),
              );
              bump();
            }}
          />
        ) : null}
        {toolbarNode && toolbarScreen ? (
          <StyleBar
            key={toolbarNode.id}
            node={toolbarNode}
            labels={labels}
            theme={theme}
            colorScheme={colorScheme}
            left={
              toolbarScreen.x + (nodeSize(toolbarNode).width * zoom) / 2 - 280
            }
            top={Math.max(8, toolbarScreen.y - 56)}
            anchor={{
              x: toolbarScreen.x,
              y: toolbarScreen.y,
              width: nodeSize(toolbarNode).width * zoom,
              height: nodeSize(toolbarNode).height * zoom,
            }}
            onEdit={
              !hasOpaqueCanvasNode(toolbarNode.data.model)
                ? () => startEdit(toolbarNode.id)
                : undefined
            }
            onViewAnnotations={() => openAnnotationBrowser(toolbarNode)}
            annotationsOpen={
              !!annotationBrowser &&
              annotationBrowserOriginNodeIdRef.current === toolbarNode.id
            }
            viewAnnotationsRef={viewAnnotationsRef}
            onStartFormatPaint={
              editable && supportsNodeStyleTransfer(toolbarNode.data.model)
                ? (continuous) => startFormatPainter(toolbarNode.id, continuous)
                : undefined
            }
            formatPaintMode={
              formatPainter?.sourceId === toolbarNode.id
                ? formatPainter.continuous
                  ? "continuous"
                  : "single"
                : undefined
            }
            onToggleDetails={() => {
              setDetailsTarget((current) =>
                current === toolbarNode.id ? null : toolbarNode.id,
              );
              setMenu(null);
            }}
            detailsOpen={propertyNode?.id === toolbarNode.id}
            detailsButtonRef={detailsButtonRef}
            onChange={(patch) => {
              const { width, height, x, y, ...style } = patch;
              if (x !== undefined || y !== undefined) {
                pushHistory();
                applyNodePositions([
                  {
                    ...toolbarNode,
                    position: {
                      x: x ?? toolbarNode.position.x,
                      y: y ?? toolbarNode.position.y,
                    },
                  },
                ]);
                bump();
                return;
              }
              updateNode(toolbarNode.id, (current) => {
                const next = updateFlowNodeModel(current, (model) => ({
                  ...model,
                  style: { ...(model.style ?? {}), ...style },
                }));
                return {
                  ...next,
                  width: width ?? current.width,
                  height: height ?? current.height,
                  style: {
                    width: width ?? nodeSize(current).width,
                    height: height ?? nodeSize(current).height,
                  },
                };
              });
            }}
          />
        ) : null}
        {toolbarEdge && edgeToolbarAnchor ? (
          <EdgeStyleBar
            key={toolbarEdge.id}
            edge={toolbarEdge}
            labels={labels}
            theme={theme}
            colorScheme={colorScheme}
            anchor={edgeToolbarAnchor}
            onChange={(patch) => changeEdgeStyle(toolbarEdge.id, patch)}
            onEdit={() => startEdgeEdit(toolbarEdge.id)}
          />
        ) : null}
        {helpOpen ? (
          <ShortcutsOverlay
            labels={labels}
            shortcuts={shortcuts}
            onClose={() => setHelpOpen(false)}
          />
        ) : null}
      </div>
    </WhiteboardLabelsProvider>
  );
  return (
    <FullCanvasRenderContext.Provider value={exportStatus === "busy"}>
      <NoteEditorPinsContext.Provider value={noteEditors}>
        {canvas}
      </NoteEditorPinsContext.Provider>
    </FullCanvasRenderContext.Provider>
  );
}
