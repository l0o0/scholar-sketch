import type { CanvasAgentPresence } from "../../../packages/whiteboard/src/model/agent-view";
import type {
  CanvasCardAction,
  CanvasPlacementResult,
} from "../../../packages/whiteboard/src/model/questions";
import type {
  CanvasAssetReadMode,
  CanvasAssetReadResult,
  CanvasCardCommand,
  CanvasSelectionState,
  NoteEditRequest,
  NoteEditResult,
} from "./protocol";
import type { WhiteboardShortcuts } from "../../../packages/whiteboard/src/model/shortcuts";
/**
 * Parent-side canvas: mounts a chrome:// iframe and bridges via postMessage.
 */

import {
  normalizeColorScheme,
  type ColorSchemeID,
} from "../../../packages/whiteboard/src/model/colorSchemes";
import { resolveEditorTheme } from "../markdown/editor";
import { ensureDOMGlobals } from "../../utils/dom";
import {
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  readWhiteboardToParentMessageEvent,
  type AcademicAcquisition,
  type AcademicAcquisitionFailure,
  type AcademicDropFailureCode,
  type AcademicDropSourceRef,
  type AcademicRequestFailureCode,
  type AcademicSourceDescriptor,
  type AcademicSourceActionFailure,
  type AnnotationCandidate,
  type AnnotationListFailure,
  type ParentToWhiteboardMessage,
  type PdfSelectionEditingTarget,
  type IndexedAcademicAcquisition,
  type SourceResolutionPriority,
  type SourceResolutionResult,
  type WhiteboardAttachmentSyncState,
  type WhiteboardLabels,
  type WhiteboardAppearance,
  type CanvasFileImportResult,
  type CanvasFileImportInput,
  type WhiteboardTheme,
} from "./protocol";
import type { CanvasDocument } from "./snapshot";
import type { AnnotationListSource, NoteSource } from "./snapshot";
import type { AttachmentSource as AttachmentPreviewSource } from "../../../packages/whiteboard/src/model/academic";
import type { NoteTemplate } from "../../../packages/whiteboard/src/model/note-template";

interface WhiteboardSnapshot {
  rev: number;
  snapshot: CanvasDocument;
  selectionState?: CanvasSelectionState;
}

interface MessageWaiter<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
  timeoutId?: number;
}

export interface WhiteboardHandle {
  ready: Promise<void>;
  readonly epoch: number;
  setAgentPresence: (presence: CanvasAgentPresence | null) => void;
  focus: (selectedNodeIds?: string[]) => void;
  destroy: () => void;
  releaseFileImports: () => void;
  setColorScheme: (colorScheme: ColorSchemeID) => void;
  setAppearance: (appearance: WhiteboardAppearance) => void;
  setShortcuts: (shortcuts: WhiteboardShortcuts) => void;
  setTheme: (theme: WhiteboardTheme) => void;
  setSidebarFocus: (focused: boolean) => void;
  setTemplates: (templates: NoteTemplate[]) => void;
  loadSnapshot: (snapshot: CanvasDocument) => void;
  requestSnapshot: () => Promise<WhiteboardSnapshot>;
  requestCardCommand: (
    generation: number,
    input: CanvasCardCommand,
  ) => Promise<CanvasPlacementResult>;
  command: (command: "undo" | "redo") => void;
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
    diagnostic?: string,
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
    requestId: string,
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

export type NativeAcademicDropResolution =
  | { status: "ignored" }
  | {
      status: "rejected";
      code: AcademicDropFailureCode;
      diagnostic?: string;
    }
  | { status: "accepted"; sources: AcademicDropSourceRef[] }
  | { status: "text"; markdown: string };

type AcademicDropEventTarget = {
  addEventListener(
    type: string,
    listener: (event: DragEvent) => void,
    capture?: boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: DragEvent) => void,
    capture?: boolean,
  ): void;
};

function pdfSelectionEditingTarget(
  target: EventTarget | null,
  dropPoint?: { x: number; y: number },
): PdfSelectionEditingTarget | undefined {
  const input = (target as Element | null)?.closest?.<HTMLTextAreaElement>(
    "textarea[data-pdf-selection-note]",
  );
  if (!input || input.readOnly) return;
  const nodeId = input.dataset.pdfSelectionNote;
  const revision = Number(input.dataset.pdfSelectionRevision);
  if (!nodeId || !Number.isSafeInteger(revision) || revision < 0) return;
  if (dropPoint) {
    const caret = input.ownerDocument.caretPositionFromPoint?.(
      dropPoint.x,
      dropPoint.y,
    );
    if (
      !caret ||
      caret.offsetNode !== input ||
      !Number.isSafeInteger(caret.offset) ||
      caret.offset < 0 ||
      caret.offset > input.value.length
    )
      return;
    // Gecko maps a textarea's anonymous editor back to the textarea itself.
    // Collapse here because preventing the drop suppresses its native caret move.
    input.setSelectionRange(caret.offset, caret.offset);
  }
  return {
    nodeId,
    revision,
    value: input.value,
    from: input.selectionStart,
    to: input.selectionEnd,
  };
}

function isTextInput(target: EventTarget | null): boolean {
  return Boolean(
    (target as Element | null)?.closest?.(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
    ),
  );
}

export type NativeAcademicDropEvent =
  | { code: AcademicDropFailureCode; diagnostic?: string }
  | {
      position: { x: number; y: number };
      sources: AcademicDropSourceRef[];
      interaction?: "paste";
    }
  | {
      markdown: string;
      position: { x: number; y: number };
      interaction?: "paste";
      editing?: PdfSelectionEditingTarget;
    };

export function attachNativeAcademicDropListeners(
  target: AcademicDropEventTarget,
  resolve: (dataTransfer: DataTransfer) => NativeAcademicDropResolution,
  emit: (drop: NativeAcademicDropEvent, event: DragEvent) => void,
): () => void {
  const onDragOver = (event: DragEvent) => {
    const types = Array.from(event.dataTransfer?.types ?? []);
    if (
      !types.some((type) =>
        [
          "zotero/collection",
          "zotero/annotation",
          "zotero/item",
          "zotero/search",
          "text/html",
        ].includes(type),
      )
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (event: DragEvent) => {
    const transfer = event.dataTransfer;
    if (!transfer) return;
    let resolved: NativeAcademicDropResolution;
    try {
      resolved = resolve(transfer);
    } catch (error) {
      event.preventDefault();
      event.stopPropagation();
      emit(
        {
          code: "drop-malformed",
          diagnostic: error instanceof Error ? error.message : String(error),
        },
        event,
      );
      return;
    }
    if (resolved.status === "ignored") return;
    const editing =
      resolved.status === "text"
        ? pdfSelectionEditingTarget(event.target, {
            x: event.clientX,
            y: event.clientY,
          })
        : undefined;
    if (resolved.status === "text" && isTextInput(event.target) && !editing)
      return;
    event.preventDefault();
    event.stopPropagation();
    if (resolved.status === "rejected") {
      emit({ code: resolved.code, diagnostic: resolved.diagnostic }, event);
      return;
    }
    emit(
      {
        position: { x: event.clientX, y: event.clientY },
        ...(resolved.status === "text"
          ? { markdown: resolved.markdown, ...(editing ? { editing } : {}) }
          : { sources: resolved.sources }),
      },
      event,
    );
  };
  target.addEventListener("dragenter", onDragOver, true);
  target.addEventListener("dragover", onDragOver, true);
  target.addEventListener("drop", onDrop, true);
  return () => {
    target.removeEventListener("dragenter", onDragOver, true);
    target.removeEventListener("dragover", onDragOver, true);
    target.removeEventListener("drop", onDrop, true);
  };
}

function attachNativeAnnotationPasteListener(
  target: Document,
  resolve: (transfer: DataTransfer) => NativeAcademicDropResolution,
  emit: (drop: NativeAcademicDropEvent) => void,
): () => void {
  const isPasteBlocked = (element: Element | null) =>
    Boolean(
      element?.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"]',
      ) || target.querySelector('[role="dialog"][aria-modal="true"]'),
    );
  const onPaste = (event: ClipboardEvent) => {
    const editing = pdfSelectionEditingTarget(event.target);
    if (
      target.querySelector('[role="dialog"][aria-modal="true"]') ||
      (isPasteBlocked(event.target as Element | null) && !editing)
    )
      return;
    const transfer = event.clipboardData;
    if (
      !transfer ||
      !Array.from(transfer.types).some(
        (type) => type === "zotero/annotation" || type === "text/html",
      )
    )
      return;
    const result = resolve(transfer);
    if (result.status === "ignored" || (editing && result.status !== "text"))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (result.status === "rejected") {
      emit({ code: result.code, diagnostic: result.diagnostic });
      return;
    }
    const viewport = target.documentElement.getBoundingClientRect();
    emit({
      ...(result.status === "text"
        ? { markdown: result.markdown, ...(editing ? { editing } : {}) }
        : { sources: result.sources }),
      position: { x: viewport.width / 2, y: viewport.height / 2 },
      interaction: "paste",
    });
  };
  // Gecko disables cmd_paste on non-editable chrome documents. Let this
  // focused canvas own the command, but retain Gecko's trusted clipboard
  // event and custom MIME decoding by calling its original controller.
  const controllers = target.defaultView!.controllers;
  const nativePaste = controllers.getControllerForCommand("cmd_paste");
  let attached = true;
  const canPaste = (command: string) =>
    attached &&
    command === "cmd_paste" &&
    target.hasFocus() &&
    !isPasteBlocked(target.activeElement);
  const controller: nsIController = {
    QueryInterface: ChromeUtils.generateQI(["nsIController"]),
    supportsCommand: canPaste,
    isCommandEnabled: canPaste,
    doCommand(command) {
      if (canPaste(command)) nativePaste.doCommand(command);
    },
    onEvent() {},
  };
  target.addEventListener("paste", onPaste, true);
  controllers.insertControllerAt(0, controller);
  return () => {
    if (!attached) return;
    attached = false;
    controllers.removeController(controller);
    target.removeEventListener("paste", onPaste, true);
  };
}

function whiteboardPageURL() {
  const ref = addon.data.config.addonRef;
  return `chrome://${ref}/content/whiteboard/index.html`;
}

type PendingCommand = Extract<
  ParentToWhiteboardMessage,
  {
    type:
      | "init"
      | "agentPresence"
      | "setTheme"
      | "setSidebarFocus"
      | "setAppearance"
      | "setShortcuts"
      | "setColorScheme"
      | "loadSnapshot"
      | "command"
      | "focus"
      | "destroy"
      | "canvasCardCommand"
      | "academicSourcesAcquired"
      | "academicDropStarted"
      | "academicDropRejected"
      | "pdfSelectionTransferred"
      | "sourceResolutionBatch"
      | "noteRefreshed"
      | "annotationsListed"
      | "annotationListFailed"
      | "academicRequestFailed"
      | "sourceActionFailed"
      | "sourceActionSucceeded"
      | "saveState"
      | "attachmentSyncState"
      | "noteTemplatesChanged";
  }
>;

export function createWhiteboardEditor(
  parent: HTMLElement,
  options: {
    win?: Window;
    channel?: string;
    snapshot?: CanvasDocument | null;
    editable?: boolean;
    sidebar?: boolean;
    sidebarFocused?: boolean;
    labels?: WhiteboardLabels;
    templates?: NoteTemplate[];
    appearance?: WhiteboardAppearance;
    shortcuts?: WhiteboardShortcuts;
    colorScheme?: ColorSchemeID;
    onChange?: (rev: number) => void;
    onSave?: () => void;
    onSyncAttachment?: () => void;
    onOpenSettings?: () => void;
    onSwitchWindow?: () => void;
    onOpenTab?: () => void;
    onToggleSidebarFocus?: () => void;
    onSaveNoteTemplate?: (template: NoteTemplate) => void;
    onDeleteNoteTemplate?: (templateId: string) => void;
    onError?: (message: string) => void;
    onPickAcademicSource?: (
      requestId: string,
      nodeId: string,
      kind: "literature" | "slides",
    ) => void;
    onOpenLink?: (href: string) => void;
    onCardAction?: (action: CanvasCardAction) => void;
    onReadCanvasAsset?: (
      path: string,
      mode: CanvasAssetReadMode,
    ) => Promise<CanvasAssetReadResult>;
    /** Current Markdown of a referenced note for its card preview. */
    onReadNotePreview?: (
      source: AttachmentPreviewSource,
    ) => Promise<string | null>;
    /** Reads or writes a referenced note edited on its card. */
    onEditNote?: (
      request: NoteEditRequest,
    ) => Promise<Omit<NoteEditResult, "requestId">>;
    importFile?: (
      files: CanvasFileImportInput[],
      accept: (results: CanvasFileImportResult[]) => Promise<boolean>,
    ) => Promise<void>;
    onOpenFile?: (payload: { nodeId: string; attachmentId?: string }) => void;
    onOpenItem?: (payload: {
      itemID?: number;
      attachmentID?: number;
      pdfPage?: number;
    }) => void;
    resolveNativeAcademicDrop?: (
      dataTransfer: DataTransfer,
    ) => NativeAcademicDropResolution;
    resolvePdfSelectionTransfer?: (
      transfer: Pick<DataTransfer, "types" | "getData">,
      document: Document,
    ) => string | null;
    onNativeAcademicDropRejected?: (
      requestId: string,
      code: AcademicDropFailureCode,
      diagnostic?: string,
    ) => void;
    onDropAcademicSources?: (
      requestId: string,
      nodeId: string,
      sources: AcademicDropSourceRef[],
    ) => void;
    onResolveAcademicSources?: (
      requestId: string,
      generation: number,
      priority: SourceResolutionPriority,
      sources: Array<{
        nodeId: string;
        source: AcademicSourceDescriptor;
        refresh?: boolean;
      }>,
    ) => void;
    onOpenAcademicSource?: (
      requestId: string,
      nodeId: string,
      source: AcademicSourceDescriptor,
    ) => void;
    onRefreshZoteroNote?: (
      requestId: string,
      nodeId: string,
      source: NoteSource,
    ) => void;
    onListLiteratureAnnotations?: (
      requestId: string,
      source: AnnotationListSource,
    ) => void;
    onDeletedCanvasAssets?: (paths: string[]) => void;
    onCopyAssets?: (token: string, paths: string[]) => void;
    onPasteSelection?: (
      request: import("./protocol").CanvasSelectionPaste,
    ) => Promise<boolean>;
    onPasteAssets?: (token: string, paths: string[]) => Promise<boolean>;
    onExportFile?: (payload: {
      requestId: string;
      format: "png" | "svg" | "md";
      mimeType: string;
      dataUrl?: string;
      text?: string;
    }) => void;
  } = {},
): WhiteboardHandle {
  const ownerWin =
    options.win || parent.ownerDocument?.defaultView || undefined;
  ensureDOMGlobals(ownerWin || undefined);

  const channel = options.channel || "";
  const documentRef = parent.ownerDocument || (globalThis as any).document;
  if (!documentRef) {
    throw new Error("No document available for whiteboard");
  }

  while (parent.firstChild) parent.removeChild(parent.firstChild);

  const wrap = documentRef.createElement("div");
  wrap.className = "zmd-whiteboard-wrap";

  const iframe = documentRef.createElement("iframe") as HTMLIFrameElement;
  iframe.className = "zmd-whiteboard-iframe";
  iframe.setAttribute(
    "src",
    `${whiteboardPageURL()}?channel=${encodeURIComponent(channel)}&v=${Date.now()}`,
  );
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

  wrap.appendChild(iframe);
  parent.appendChild(wrap);

  let destroyed = false;
  let iframeReady = false;
  let epoch = 0;
  let pendingSnapshot = options.snapshot ?? null;
  const pending: PendingCommand[] = [];
  const importDecisions = new Map<string, (accepted: boolean) => void>();
  const releaseFileImports = () => {
    // Once delivered the editor may already hold these files. A lost acknowledgement
    // must not erase bytes its last snapshot can reference.
    for (const resolve of importDecisions.values()) resolve(true);
  };
  const snapshotWaiters = new Map<string, MessageWaiter<WhiteboardSnapshot>>();
  const cardWaiters = new Map<string, MessageWaiter<CanvasPlacementResult>>();
  let cardSequence = 0;

  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const post = (message: ParentToWhiteboardMessage) => {
    const target = iframe.contentWindow;
    if (!target) return false;
    target.postMessage(
      { ...message, channel, v: WHITEBOARD_PROTOCOL_VERSION },
      "*",
    );
    return true;
  };

  const sendOrQueue = (message: PendingCommand) => {
    if (destroyed) return;
    if (!iframeReady) {
      if (
        message.type === "init" ||
        message.type === "agentPresence" ||
        message.type === "setTheme" ||
        message.type === "setSidebarFocus" ||
        message.type === "setAppearance" ||
        message.type === "setShortcuts" ||
        message.type === "setColorScheme" ||
        message.type === "loadSnapshot"
      ) {
        for (let i = pending.length - 1; i >= 0; i--) {
          if (pending[i].type === message.type) pending.splice(i, 1);
        }
      }
      pending.push(message);
      return;
    }
    post(message);
  };

  const onMessage = (event: MessageEvent) => {
    if (destroyed) return;
    const data = readWhiteboardToParentMessageEvent(
      event,
      iframe.contentWindow,
      channel,
    );
    if (!data) return;

    switch (data.type) {
      case "ready": {
        epoch++;
        // The ready handshake identifies the loaded whiteboard document;
        // the iframe can initially expose a complete about:blank document.
        if (iframeReady) {
          releaseFileImports();
          for (const waiter of cardWaiters.values()) {
            ownerWin?.clearTimeout(waiter.timeoutId);
            waiter.reject(new Error("Canvas editor reloaded"));
          }
          cardWaiters.clear();
        }
        attachDropListeners();
        iframeReady = true;
        post({
          source: WHITEBOARD_MESSAGE_SOURCE,
          type: "init",
          payload: {
            ...(options.editable !== undefined
              ? { editable: options.editable }
              : {}),
            ...(options.importFile ? { fileImport: true } : {}),
            ...(options.sidebar !== undefined
              ? { sidebar: options.sidebar }
              : {}),
            ...(options.sidebarFocused !== undefined
              ? { sidebarFocused: options.sidebarFocused }
              : {}),
            theme: resolveEditorTheme(ownerWin),
            colorScheme: normalizeColorScheme(options.colorScheme),
            ...(options.appearance ? { appearance: options.appearance } : {}),
            ...(options.shortcuts ? { shortcuts: options.shortcuts } : {}),
            snapshot: pendingSnapshot,
            ...(options.labels ? { labels: options.labels } : {}),
            ...(options.templates ? { templates: options.templates } : {}),
          },
        });
        for (const cmd of pending.splice(0, pending.length)) post(cmd);
        resolveReady();
        break;
      }
      case "change":
        options.onChange?.(data.payload.rev);
        break;
      case "snapshot": {
        const waiter = snapshotWaiters.get(data.payload.requestId);
        snapshotWaiters.delete(data.payload.requestId);
        if (waiter) {
          if (waiter.timeoutId !== undefined) {
            ownerWin?.clearTimeout(waiter.timeoutId);
          }
          waiter.resolve({
            rev: data.payload.rev,
            snapshot: data.payload.snapshot,
            ...(data.payload.selectionState
              ? { selectionState: data.payload.selectionState }
              : {}),
          });
        }
        break;
      }
      case "canvasCardReply": {
        const waiter = cardWaiters.get(data.payload.requestId);
        if (waiter) {
          cardWaiters.delete(data.payload.requestId);
          if (waiter.timeoutId !== undefined)
            ownerWin?.clearTimeout(waiter.timeoutId);
          waiter.resolve(data.payload.result);
        }
        break;
      }
      case "canvasCardAction":
        options.onCardAction?.(data.payload);
        break;
      case "openSettings":
        options.onOpenSettings?.();
        break;
      case "switchWindow":
        options.onSwitchWindow?.();
        break;
      case "openTab":
        options.onOpenTab?.();
        break;
      case "toggleSidebarFocus":
        options.onToggleSidebarFocus?.();
        break;
      case "save":
        options.onSave?.();
        break;
      case "syncAttachment":
        options.onSyncAttachment?.();
        break;
      case "saveNoteTemplate":
        options.onSaveNoteTemplate?.(data.payload.template);
        break;
      case "deleteNoteTemplate":
        options.onDeleteNoteTemplate?.(data.payload.templateId);
        break;
      case "pickAcademicSource":
        options.onPickAcademicSource?.(
          data.payload.requestId,
          data.payload.nodeId,
          data.payload.kind,
        );
        break;
      case "openLink":
        options.onOpenLink?.(data.payload.href);
        break;
      case "editNote": {
        const { requestId } = data.payload;
        const reply = (result: Omit<NoteEditResult, "requestId">) => {
          if (!destroyed)
            post({
              source: WHITEBOARD_MESSAGE_SOURCE,
              type: "noteEditResult",
              payload: { requestId, ...result },
            });
        };
        if (options.onEditNote)
          void options
            .onEditNote(data.payload)
            .then(reply, () => reply({ status: "failed", markdown: null }));
        else reply({ status: "unavailable", markdown: null });
        break;
      }
      case "readNotePreview": {
        const { requestId, source } = data.payload;
        const reply = (markdown: string | null) => {
          if (!destroyed)
            post({
              source: WHITEBOARD_MESSAGE_SOURCE,
              type: "notePreviewResult",
              payload: { requestId, markdown },
            });
        };
        if (options.onReadNotePreview)
          void options.onReadNotePreview(source).then(reply, () => reply(null));
        else reply(null);
        break;
      }
      case "readCanvasAsset": {
        const { requestId, path, mode } = data.payload;
        const reply = (result: CanvasAssetReadResult) => {
          if (!destroyed)
            post({
              source: WHITEBOARD_MESSAGE_SOURCE,
              type: "canvasAssetResult",
              payload: { requestId, result },
            });
        };
        if (options.onReadCanvasAsset)
          void options
            .onReadCanvasAsset(path, mode)
            .then(reply, () => reply(null));
        else reply(null);
        break;
      }
      case "importCanvasFile": {
        const { requestId, files } = data.payload;
        const receivingDocument = iframe.contentDocument;
        let offered = false;
        const reply = (results: CanvasFileImportResult[]) =>
          !destroyed &&
          iframe.contentDocument === receivingDocument &&
          post({
            source: WHITEBOARD_MESSAGE_SOURCE,
            type: "canvasFileImported",
            payload: { requestId, results },
          });
        const accept = (results: CanvasFileImportResult[]) =>
          new Promise<boolean>((resolve) => {
            const settle = (accepted: boolean) => {
              importDecisions.delete(requestId);
              resolve(accepted);
            };
            importDecisions.set(requestId, settle);
            try {
              offered = reply(results);
              if (!offered) settle(false);
            } catch (error) {
              // postMessage did not enqueue a result; the iframe cannot reference the batch.
              ztoolkit.log(
                "Canvas import result could not be delivered",
                error,
              );
              settle(false);
            }
          });
        const failed = () => {
          if (!offered) reply(files.map(() => ({ error: "failed" })));
        };
        if (options.importFile)
          void options.importFile(files, accept).then(failed, (error) => {
            ztoolkit.log("Canvas file import failed", error);
            failed();
          });
        else failed();
        break;
      }
      case "canvasFilesAccepted":
        importDecisions.get(data.payload.requestId)?.(data.payload.accepted);
        break;
      case "openFile":
        options.onOpenFile?.(data.payload);
        break;
      case "openItem":
        options.onOpenItem?.(data.payload);
        break;
      case "dropAcademicSources":
        options.onDropAcademicSources?.(
          data.payload.requestId,
          data.payload.nodeId,
          data.payload.sources,
        );
        break;
      case "resolveAcademicSources":
        options.onResolveAcademicSources?.(
          data.payload.requestId,
          data.payload.generation,
          data.payload.priority,
          data.payload.sources,
        );
        break;
      case "openAcademicSource":
        options.onOpenAcademicSource?.(
          data.payload.requestId,
          data.payload.nodeId,
          data.payload.source,
        );
        break;
      case "refreshZoteroNote":
        options.onRefreshZoteroNote?.(
          data.payload.requestId,
          data.payload.nodeId,
          data.payload.source,
        );
        break;
      case "listLiteratureAnnotations":
        options.onListLiteratureAnnotations?.(
          data.payload.requestId,
          data.payload.source,
        );
        break;
      case "deletedCanvasAssets":
        options.onDeletedCanvasAssets?.(data.payload.paths);
        break;
      case "canvasCopyAssets":
        options.onCopyAssets?.(data.payload.token, data.payload.paths);
        break;
      case "canvasPasteSelection":
      case "canvasPasteAssets": {
        const { requestId } = data.payload;
        const prepared =
          data.type === "canvasPasteSelection"
            ? options.onPasteSelection?.(data.payload)
            : options.onPasteAssets?.(data.payload.token, data.payload.paths);
        void Promise.resolve(prepared)
          .catch((error) => {
            ztoolkit.log("Could not prepare copied canvas files", error);
            return false;
          })
          .then((ok) => {
            if (!destroyed)
              post({
                source: WHITEBOARD_MESSAGE_SOURCE,
                type: "canvasPasteAssetsReady",
                payload: { requestId, ok: Boolean(ok) },
              });
          });
        break;
      }
      case "exportFile":
        options.onExportFile?.(data.payload);
        break;
      case "error":
        options.onError?.(data.payload.message);
        break;
      default:
        break;
    }
  };

  ownerWin?.addEventListener("message", onMessage);

  let dropSequence = 0;
  const emitNativeDrop = (drop: NativeAcademicDropEvent) => {
    if (options.editable === false) return;
    const suffix = `${Date.now().toString(36)}-${dropSequence++}`;
    if ("code" in drop) {
      options.onNativeAcademicDropRejected?.(
        `drop-${suffix}`,
        drop.code,
        drop.diagnostic,
      );
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "academicDropRejected",
        payload: { code: drop.code },
      });
      return;
    }
    if ("markdown" in drop) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "pdfSelectionTransferred",
        payload: {
          markdown: drop.markdown,
          position: drop.position,
          interaction: drop.interaction ?? "drop",
          ...(drop.editing ? { editing: drop.editing } : {}),
        },
      });
      return;
    }
    sendOrQueue({
      source: WHITEBOARD_MESSAGE_SOURCE,
      type: "academicDropStarted",
      payload: {
        requestId: `drop-${suffix}`,
        nodeId: `literature-${suffix}`,
        position: drop.position,
        sources: drop.sources,
        ...(drop.interaction ? { interaction: drop.interaction } : {}),
      },
    });
  };
  const resolveNativeTransfer = (
    transfer: DataTransfer,
  ): NativeAcademicDropResolution => {
    const document = iframe.contentDocument;
    try {
      if (document && pdfSelectionEditingTarget(document.activeElement)) {
        const markdown = options.resolvePdfSelectionTransfer?.(
          transfer,
          document,
        );
        if (markdown) return { status: "text", markdown };
      }
      const academic = options.resolveNativeAcademicDrop?.(transfer) ?? {
        status: "ignored" as const,
      };
      if (academic.status !== "ignored") return academic;
      const markdown =
        document && options.resolvePdfSelectionTransfer?.(transfer, document);
      return markdown ? { status: "text", markdown } : academic;
    } catch (error) {
      return {
        status: "rejected",
        code: "drop-malformed",
        diagnostic: error instanceof Error ? error.message : String(error),
      };
    }
  };
  // Native cross-window drags may target the iframe element in the outer
  // document. Those events do not reach the iframe's document listener.
  const detachOuterDropListeners =
    options.resolveNativeAcademicDrop || options.resolvePdfSelectionTransfer
      ? attachNativeAcademicDropListeners(
          wrap,
          resolveNativeTransfer,
          (drop, event) => {
            // Gecko can deliver an inner-document drop to this chrome ancestor.
            // Its client coordinates already belong to the iframe.
            if (
              "code" in drop ||
              (event.target as Node | null)?.ownerDocument ===
                iframe.contentDocument
            ) {
              emitNativeDrop(drop);
              return;
            }
            const rect = iframe.getBoundingClientRect();
            emitNativeDrop({
              ...drop,
              position: {
                x: drop.position.x - rect.left,
                y: drop.position.y - rect.top,
              },
            });
          },
        )
      : () => undefined;
  let detachDropListeners: () => void = () => undefined;
  let detachPasteListener: () => void = () => undefined;
  const attachDropListeners = () => {
    detachDropListeners();
    detachPasteListener();
    const target = iframe.contentDocument;
    if (
      !target ||
      (!options.resolveNativeAcademicDrop &&
        !options.resolvePdfSelectionTransfer) ||
      options.editable === false
    )
      return;
    detachDropListeners = attachNativeAcademicDropListeners(
      target,
      resolveNativeTransfer,
      emitNativeDrop,
    );
    detachPasteListener = attachNativeAnnotationPasteListener(
      target,
      resolveNativeTransfer,
      emitNativeDrop,
    );
  };

  return {
    ready,
    get epoch() {
      return epoch;
    },
    setAgentPresence(presence) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "agentPresence",
        payload: presence,
      });
    },
    focus(selectedNodeIds) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "focus",
        ...(selectedNodeIds ? { payload: { selectedNodeIds } } : {}),
      });
      try {
        iframe.focus();
      } catch {
        // ignore
      }
    },
    releaseFileImports,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      releaseFileImports();
      ownerWin?.removeEventListener("message", onMessage);
      detachDropListeners();
      detachPasteListener();
      detachOuterDropListeners();
      for (const waiter of [
        ...snapshotWaiters.values(),
        ...cardWaiters.values(),
      ]) {
        if (waiter.timeoutId !== undefined) {
          ownerWin?.clearTimeout(waiter.timeoutId);
        }
        waiter.reject(new Error("whiteboard destroyed"));
      }
      snapshotWaiters.clear();
      cardWaiters.clear();
      post({ source: WHITEBOARD_MESSAGE_SOURCE, type: "destroy" });
      iframe.remove();
      wrap.remove();
    },
    setColorScheme(colorScheme) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "setColorScheme",
        payload: { colorScheme },
      });
    },
    setShortcuts(shortcuts) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "setShortcuts",
        payload: { shortcuts },
      });
    },
    setAppearance(appearance) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "setAppearance",
        payload: { appearance },
      });
    },
    setTheme(theme) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "setTheme",
        payload: { theme },
      });
    },
    setTemplates(templates) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "noteTemplatesChanged",
        payload: { templates },
      });
    },
    loadSnapshot(snapshot) {
      pendingSnapshot = snapshot;
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "loadSnapshot",
        payload: { snapshot },
      });
    },
    requestSnapshot() {
      const requestId = `snap-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      return new Promise((resolve, reject) => {
        if (destroyed) {
          reject(new Error("whiteboard destroyed"));
          return;
        }
        const waiter: MessageWaiter<WhiteboardSnapshot> = { resolve, reject };
        snapshotWaiters.set(requestId, waiter);
        post({
          source: WHITEBOARD_MESSAGE_SOURCE,
          type: "requestSnapshot",
          payload: { requestId },
        });
        waiter.timeoutId = ownerWin?.setTimeout?.(() => {
          if (snapshotWaiters.delete(requestId)) {
            reject(new Error("snapshot timeout"));
          }
        }, 8000);
      });
    },
    requestCardCommand(generation, input) {
      const requestId = `card-${++cardSequence}`;
      return new Promise((resolve, reject) => {
        if (destroyed || !iframeReady) {
          reject(new Error("Canvas editor is unavailable"));
          return;
        }
        const waiter: MessageWaiter<CanvasPlacementResult> = {
          resolve,
          reject,
        };
        cardWaiters.set(requestId, waiter);
        if (
          !post({
            source: WHITEBOARD_MESSAGE_SOURCE,
            type: "canvasCardCommand",
            payload: { requestId, generation, input },
          })
        ) {
          cardWaiters.delete(requestId);
          reject(new Error("Canvas editor is unavailable"));
          return;
        }
        waiter.timeoutId = ownerWin?.setTimeout?.(() => {
          if (cardWaiters.delete(requestId)) {
            ztoolkit.log("Canvas editor did not acknowledge " + input.command);
            reject(new Error("Canvas command timeout"));
          }
        }, 8000);
      });
    },
    command(command) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "command",
        payload: { command },
      });
    },
    setSidebarFocus(focused) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "setSidebarFocus",
        payload: { focused },
      });
    },
    resolveAcademicAcquisitionBatch(requestId, nodeId, successes, failures) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "academicSourcesAcquired",
        payload: { requestId, nodeId, successes, failures },
      });
    },
    rejectAcademicRequest(requestId, nodeId, code, diagnostic) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "academicRequestFailed",
        payload: {
          requestId,
          nodeId,
          code,
          ...(diagnostic !== undefined ? { diagnostic } : {}),
        },
      });
    },
    rejectSourceAction(requestId, nodeId, source, failure) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "sourceActionFailed",
        payload: { requestId, nodeId, source, failure },
      });
    },
    acceptSourceAction(requestId, nodeId, action, source) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "sourceActionSucceeded",
        payload: { requestId, nodeId, action, source },
      });
    },
    applySourceResolutionBatch(requestId, generation, results) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "sourceResolutionBatch",
        payload: { requestId, generation, results },
      });
    },
    applyNoteRefresh(requestId, nodeId, acquisition) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "noteRefreshed",
        payload: { requestId, nodeId, acquisition },
      });
    },
    applyAnnotationCandidates(requestId, source, candidates, failures) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "annotationsListed",
        payload: { requestId, source, candidates, failures },
      });
    },
    rejectAnnotationList(requestId, source, failure) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "annotationListFailed",
        payload: { requestId, source, failure },
      });
    },
    setAttachmentSyncState(state) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "attachmentSyncState",
        payload: state,
      });
    },
    setSaveState(state) {
      sendOrQueue({
        source: WHITEBOARD_MESSAGE_SOURCE,
        type: "saveState",
        payload: { state },
      });
    },
  };
}
