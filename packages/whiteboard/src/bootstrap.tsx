import type { CanvasAgentPresence } from "./model/agent-view";
import { defaultWhiteboardShortcuts } from "./model/shortcuts";
/**
 * iframe-side whiteboard: React + @xyflow/react.
 */
/// <reference lib="dom" />

import { normalizeColorScheme, type ColorSchemeID } from "./model/colorSchemes";

import { createRoot, type Root } from "react-dom/client";
import {
  CanvasAssetReaderContext,
  createCanvasAssetClient,
} from "./whiteboard/canvas-assets";
import {
  NoteEditorContext,
  NotePreviewReaderContext,
  createNoteEditClient,
  createNotePreviewClient,
} from "./whiteboard/note-preview";
import { WhiteboardApp, type WhiteboardRuntime } from "./whiteboard/app";
import {
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  dispatchWhiteboardParentMessageEvent,
  type ParentToWhiteboardMessage,
  type WhiteboardToParentBody,
  type WhiteboardAppearance,
  type WhiteboardTheme,
  type CanvasFileImportResult,
  type CanvasFileImportInput,
} from "./model/protocol";
import { emptyCanvasDocument, type CanvasDocument } from "./model/document";
import type { NoteTemplate } from "./model/note-template";
import {
  createDeferredLabels,
  forwardAcademicParentMessage,
} from "./bootstrapState";

const channel = new URL(window.location.href).searchParams.get("channel") || "";

let colorScheme: ColorSchemeID = "traditional";
let theme: WhiteboardTheme = "light";
let appearance: WhiteboardAppearance = {
  fontFamily: "system",
  backgroundColor: "",
};
let pendingSnapshot: CanvasDocument | null = null;
let pendingTemplates: NoteTemplate[] = [];
let fileImport = false;
let nextImport = 0;
const fileImports = new Map<
  string,
  (results?: CanvasFileImportResult[]) => void
>();
function storeImportedFile(
  files: CanvasFileImportInput[],
  accept: (results: CanvasFileImportResult[]) => boolean,
): Promise<void> {
  const requestId = `file-${++nextImport}`;
  return new Promise((resolve) => {
    fileImports.set(requestId, (results) => {
      if (!results) {
        resolve();
        return;
      }
      let accepted = false;
      try {
        accepted = accept(results);
      } catch (error) {
        // A throwing callback may have applied part of the edit. Keep its files.
        accepted = true;
        postToParent({ type: "error", payload: { message: String(error) } });
      } finally {
        try {
          postToParent({
            type: "canvasFilesAccepted",
            payload: { requestId, accepted },
          });
        } finally {
          resolve();
        }
      }
    });
    try {
      postToParent({
        type: "importCanvasFile",
        payload: { requestId, files },
      });
    } catch {
      fileImports.delete(requestId);
      accept(files.map(() => ({ error: "failed" })));
      resolve();
    }
  });
}
let editable = true;
let sidebar = false;
let sidebarFocused = false;
const deferredLabels = createDeferredLabels();
let runtime: WhiteboardRuntime | null = null;
let reactRoot: Root | null = null;
let rev = 0;
const pasteRequests = new Map<string, (ok: boolean) => void>();
let shortcuts = defaultWhiteboardShortcuts();

function postToParent(message: WhiteboardToParentBody) {
  window.parent?.postMessage(
    {
      source: WHITEBOARD_MESSAGE_SOURCE,
      channel,
      v: WHITEBOARD_PROTOCOL_VERSION,
      ...message,
    },
    "*",
  );
}

const canvasAssets = createCanvasAssetClient((requestId, path, mode) =>
  postToParent({ type: "readCanvasAsset", payload: { requestId, path, mode } }),
);
const noteEdits = createNoteEditClient((payload) =>
  postToParent({ type: "editNote", payload }),
);
const notePreviews = createNotePreviewClient((requestId, source) =>
  postToParent({ type: "readNotePreview", payload: { requestId, source } }),
);

function applyDocumentTheme(next: WhiteboardTheme) {
  theme = next;
  document.documentElement.dataset.theme = next;
  applyDocumentAppearance(appearance);
}

function applyDocumentAppearance(next: WhiteboardAppearance) {
  appearance = next;
  document.body.style.background =
    next.backgroundColor || (theme === "dark" ? "#1a1d24" : "#fbfbfc");
}

let committingSavedBatch = false;
let pendingAgentPresence: CanvasAgentPresence | null = null;

function handleParentMessage(data: ParentToWhiteboardMessage) {
  if (forwardAcademicParentMessage(runtime, data)) return;
  switch (data.type) {
    case "init":
      shortcuts = data.payload.shortcuts ?? defaultWhiteboardShortcuts();
      runtime?.setShortcuts(shortcuts);
      editable = data.payload.editable ?? true;
      fileImport = data.payload.fileImport === true;
      runtime?.setEditable(editable);
      sidebar = data.payload.sidebar ?? false;
      sidebarFocused = data.payload.sidebarFocused ?? false;
      runtime?.setSidebar(sidebar);
      runtime?.setSidebarFocus(sidebarFocused);
      applyDocumentTheme(data.payload.theme);
      applyDocumentAppearance(
        data.payload.appearance ?? {
          fontFamily: "system",
          backgroundColor: "",
        },
      );
      colorScheme = normalizeColorScheme(data.payload.colorScheme);
      runtime?.setColorScheme(colorScheme);
      pendingSnapshot = data.payload.snapshot ?? null;
      pendingTemplates = data.payload.templates ?? [];
      deferredLabels.receive(data.payload.labels);
      runtime?.setTheme(data.payload.theme);
      runtime?.setAppearance(appearance);
      runtime?.setTemplates(pendingTemplates);
      if (data.payload.snapshot) runtime?.loadSnapshot(data.payload.snapshot);
      break;
    case "canvasAssetResult":
      canvasAssets.accept(data.payload.requestId, data.payload.result);
      break;
    case "notePreviewResult":
      notePreviews.accept(data.payload.requestId, data.payload.markdown);
      break;
    case "noteEditResult":
      noteEdits.accept(data.payload);
      break;
    case "setSidebarFocus":
      sidebarFocused = data.payload.focused;
      runtime?.setSidebarFocus(sidebarFocused);
      break;
    case "setColorScheme":
      colorScheme = data.payload.colorScheme;
      runtime?.setColorScheme(colorScheme);
      break;
    case "setTheme":
      applyDocumentTheme(data.payload.theme);
      runtime?.setTheme(data.payload.theme);
      break;
    case "setShortcuts":
      shortcuts = data.payload.shortcuts;
      runtime?.setShortcuts(shortcuts);
      break;
    case "setAppearance":
      applyDocumentAppearance(data.payload.appearance);
      runtime?.setAppearance(appearance);
      break;
    case "loadSnapshot":
      pendingSnapshot = data.payload.snapshot;
      runtime?.loadSnapshot(data.payload.snapshot);
      break;
    case "canvasPasteAssetsReady":
      pasteRequests.get(data.payload.requestId)?.(data.payload.ok);
      pasteRequests.delete(data.payload.requestId);
      break;
    case "requestSnapshot": {
      const selectionState = runtime?.getSelectionState();
      postToParent({
        type: "snapshot",
        payload: {
          requestId: data.payload.requestId,
          rev,
          ...(selectionState ? { selectionState } : {}),
          snapshot:
            runtime?.getSnapshot() ?? pendingSnapshot ?? emptyCanvasDocument(),
        },
      });
      break;
    }
    case "canvasCardCommand":
      committingSavedBatch =
        data.payload.input.command === "finishAgentBatch" &&
        data.payload.input.commit;
      try {
        const result = runtime?.applyCardCommand(
          data.payload.generation,
          data.payload.input,
        ) ?? { status: "failed" as const, code: "CANVAS_CHANGED" as const };
        postToParent({
          type: "canvasCardReply",
          payload: { requestId: data.payload.requestId, result },
        });
      } finally {
        committingSavedBatch = false;
      }
      break;
    case "command":
      if (data.payload.command === "undo") runtime?.undo();
      if (data.payload.command === "redo") runtime?.redo();
      break;
    case "canvasFileImported":
      fileImports.get(data.payload.requestId)?.(data.payload.results);
      fileImports.delete(data.payload.requestId);
      break;
    case "agentPresence":
      pendingAgentPresence = data.payload;
      runtime?.setAgentPresence(pendingAgentPresence);
      break;
    case "saveState":
      runtime?.setSaveState(data.payload.state);
      break;
    case "attachmentSyncState":
      runtime?.setAttachmentSyncState(data.payload);
      break;
    case "noteTemplatesChanged":
      pendingTemplates = data.payload.templates;
      runtime?.setTemplates(pendingTemplates);
      break;
    case "focus":
      if (data.payload) runtime?.setSelection(data.payload.selectedNodeIds);
      window.focus();
      document.getElementById("whiteboard-root")?.focus();
      break;
    case "destroy":
      for (const finish of fileImports.values()) finish();
      fileImports.clear();
      runtime = null;
      deferredLabels.detach();
      for (const resolve of pasteRequests.values()) resolve(false);
      pasteRequests.clear();
      reactRoot?.unmount();
      reactRoot = null;
      window.removeEventListener("message", onWindowMessage);
      break;
    default:
      break;
  }
}

function onWindowMessage(event: MessageEvent) {
  try {
    dispatchWhiteboardParentMessageEvent(
      event,
      window.parent,
      channel,
      handleParentMessage,
    );
  } catch (error) {
    postToParent({
      type: "error",
      payload: {
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
}

function boot() {
  const host = document.getElementById("whiteboard-root");
  if (!host) {
    postToParent({
      type: "error",
      payload: { message: "Missing #whiteboard-root" },
    });
    return;
  }
  applyDocumentTheme("light");
  window.addEventListener("message", onWindowMessage);
  reactRoot = createRoot(host);
  reactRoot.render(
    <CanvasAssetReaderContext.Provider value={canvasAssets.read}>
      <NotePreviewReaderContext.Provider value={notePreviews.read}>
        <NoteEditorContext.Provider value={noteEdits.edit}>
          <WhiteboardApp
            theme={theme}
            editable={editable}
            sidebar={sidebar}
            sidebarFocused={sidebarFocused}
            colorScheme={colorScheme}
            appearance={appearance}
            shortcuts={shortcuts}
            labels={deferredLabels.current}
            initialSnapshot={pendingSnapshot ?? emptyCanvasDocument()}
            onReady={(next) => {
              const firstMount = runtime === null;
              runtime = next;
              if (firstMount) next.setAgentPresence(pendingAgentPresence);
              deferredLabels.attach(next);
              if (firstMount) postToParent({ type: "ready" });
            }}
            onChange={(nextRev) => {
              rev = nextRev;
              if (!committingSavedBatch)
                postToParent({ type: "change", payload: { rev } });
            }}
            onSave={() => postToParent({ type: "save" })}
            onSyncAttachment={() => postToParent({ type: "syncAttachment" })}
            onDeletedCanvasAssets={(paths) =>
              postToParent({ type: "deletedCanvasAssets", payload: { paths } })
            }
            onCopyAssets={(token, paths) =>
              postToParent({
                type: "canvasCopyAssets",
                payload: { token, paths },
              })
            }
            onPasteSelection={(payload) =>
              new Promise((resolve) => {
                pasteRequests.set(payload.requestId, resolve);
                postToParent({ type: "canvasPasteSelection", payload });
              })
            }
            onPasteAssets={(token, paths) =>
              new Promise((resolve) => {
                const requestId = crypto.randomUUID();
                pasteRequests.set(requestId, resolve);
                postToParent({
                  type: "canvasPasteAssets",
                  payload: { requestId, token, paths },
                });
              })
            }
            onOpenSettings={() => postToParent({ type: "openSettings" })}
            onSwitchWindow={() => postToParent({ type: "switchWindow" })}
            onOpenTab={() => postToParent({ type: "openTab" })}
            onToggleSidebarFocus={() =>
              postToParent({ type: "toggleSidebarFocus" })
            }
            onSaveNoteTemplate={(template) =>
              postToParent({ type: "saveNoteTemplate", payload: { template } })
            }
            onDeleteNoteTemplate={(templateId) =>
              postToParent({
                type: "deleteNoteTemplate",
                payload: { templateId },
              })
            }
            onPickAcademicSource={(requestId, nodeId, kind) =>
              postToParent({
                type: "pickAcademicSource",
                payload: { requestId, nodeId, kind },
              })
            }
            onOpenLink={(href) =>
              postToParent({ type: "openLink", payload: { href } })
            }
            onCardAction={(payload) =>
              postToParent({ type: "canvasCardAction", payload })
            }
            getFileStore={() => (fileImport ? storeImportedFile : undefined)}
            onOpenFile={(payload) =>
              postToParent({ type: "openFile", payload })
            }
            onOpenItem={(payload) =>
              postToParent({ type: "openItem", payload })
            }
            onDropAcademicSources={(requestId, nodeId, sources) =>
              postToParent({
                type: "dropAcademicSources",
                payload: { requestId, nodeId, sources },
              })
            }
            onResolveAcademicSources={(
              requestId,
              generation,
              priority,
              sources,
            ) =>
              postToParent({
                type: "resolveAcademicSources",
                payload: { requestId, generation, priority, sources },
              })
            }
            onOpenAcademicSource={(requestId, nodeId, source) =>
              postToParent({
                type: "openAcademicSource",
                payload: { requestId, nodeId, source },
              })
            }
            onListLiteratureAnnotations={(requestId, source) =>
              postToParent({
                type: "listLiteratureAnnotations",
                payload: { requestId, source },
              })
            }
            onRefreshZoteroNote={(requestId, nodeId, source) =>
              postToParent({
                type: "refreshZoteroNote",
                payload: { requestId, nodeId, source },
              })
            }
            onExportFile={(payload) =>
              postToParent({ type: "exportFile", payload })
            }
          />
        </NoteEditorContext.Provider>
      </NotePreviewReaderContext.Provider>
    </CanvasAssetReaderContext.Provider>,
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
