import {
  validViewState,
  type DocumentViewState,
} from "./markdown/editor-view-state";
import { config } from "../../package.json";
import { suspendFeatureUpdates } from "./feature-updates";

export interface WorkspaceDocument {
  itemID: number;
  kind: "markdown" | "canvas" | "artifact" | "slides";
  slideId?: string;
  artifactRevision?: string;
  surface: "tab" | "window";
  open: boolean;
  mode?: "live" | "source" | "preview";
  view?: DocumentViewState;
  previewScroll?: number;
}
const KEY = `${config.prefsPrefix}.workspaceState`;
const SELECTED_TAB_KEY = `${config.prefsPrefix}.workspaceSelectedTab`;
const workspaceTabTypes = new Map<string, WorkspaceDocument["kind"]>([
  ["markdown", "markdown"],
  ["whiteboard", "canvas"],
  ["artifact", "artifact"],
  ["slides", "slides"],
]);

type WorkspaceTabSelection = Pick<WorkspaceDocument, "itemID" | "kind">;
let retaining = false;
const quitTopic = "quit-application-granted";
let unregisterQuitObserver: (() => void) | undefined;

export function parseWorkspace(value: unknown): WorkspaceDocument[] {
  try {
    const records = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(records)) return [];
    return records
      .filter(
        (entry) =>
          entry &&
          Number.isSafeInteger(entry.itemID) &&
          entry.itemID > 0 &&
          ["markdown", "canvas", "artifact", "slides"].includes(entry.kind) &&
          ["tab", "window"].includes(entry.surface) &&
          typeof entry.open === "boolean",
      )
      .slice(-100)
      .map((entry) => ({
        itemID: entry.itemID,
        kind: entry.kind,
        surface: entry.surface,
        open: entry.open,
        ...(["live", "source", "preview"].includes(entry.mode)
          ? { mode: entry.mode }
          : {}),
        ...(entry.kind === "artifact" &&
        typeof entry.artifactRevision === "string" &&
        /^[a-f0-9]{64}$/.test(entry.artifactRevision)
          ? { artifactRevision: entry.artifactRevision }
          : {}),
        ...(entry.kind === "slides" &&
        typeof entry.slideId === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(entry.slideId)
          ? { slideId: entry.slideId }
          : {}),
        ...(validViewState(entry.view) ? { view: entry.view } : {}),
        ...(Number.isFinite(entry.previewScroll) && entry.previewScroll >= 0
          ? { previewScroll: entry.previewScroll }
          : {}),
      }));
  } catch {
    return [];
  }
}
function readWorkspace(): WorkspaceDocument[] {
  try {
    return parseWorkspace(Zotero.Prefs.get(KEY, true));
  } catch {
    return [];
  }
}
export function documentWorkspace(
  itemID: number,
): WorkspaceDocument | undefined {
  return readWorkspace().find((entry) => entry.itemID === itemID);
}
export function rememberDocument(
  itemID: number,
  patch: Partial<WorkspaceDocument>,
): void {
  try {
    const records = readWorkspace();
    const previous = records.find((entry) => entry.itemID === itemID);
    const next = { ...previous, ...patch, itemID };
    Zotero.Prefs.set(
      KEY,
      JSON.stringify(
        parseWorkspace([
          ...records.filter((entry) => entry.itemID !== itemID),
          next,
        ]),
      ),
      true,
    );
  } catch (error) {
    if (typeof ztoolkit !== "undefined")
      ztoolkit.log("Could not save workspace state", error);
  }
}
export function forgetOpenDocument(itemID: number): void {
  if (!retaining) rememberDocument(itemID, { open: false });
}
export function resumeWorkspaceTracking(): void {
  retaining = false;
}
export function retainWorkspaceOnShutdown(): void {
  retaining = true;
}

/** The host closes native tabs before the plugin's async window unload hook. */
export function registerWorkspaceQuitObserver(): void {
  if (unregisterQuitObserver || typeof Services === "undefined") return;
  const observer = { observe: retainWorkspaceOnShutdown };
  const obs = Services.obs;
  obs.addObserver(observer, quitTopic);
  unregisterQuitObserver = () => obs.removeObserver(observer, quitTopic);
}

export function unregisterWorkspaceQuitObserver(): void {
  const remove = unregisterQuitObserver;
  unregisterQuitObserver = undefined;
  remove?.();
}

function readSelectedWorkspaceTab(): WorkspaceTabSelection | undefined {
  try {
    const value = Zotero.Prefs.get(SELECTED_TAB_KEY, true);
    const tab = typeof value === "string" ? JSON.parse(value) : null;
    if (
      tab &&
      Number.isSafeInteger(tab.itemID) &&
      tab.itemID > 0 &&
      ["markdown", "canvas", "artifact", "slides"].includes(tab.kind)
    )
      return { itemID: tab.itemID, kind: tab.kind };
  } catch {
    // Invalid or unavailable preferences leave the native tab selected.
  }
}

function rememberSelectedWorkspaceTab(
  win: _ZoteroTypes.MainWindow,
  tab: _ZoteroTypes.TabInstance,
) {
  if (retaining) return;
  try {
    const mainWindow = Zotero.getMainWindow?.();
    if (mainWindow && win !== mainWindow) return;
    const kind = workspaceTabTypes.get(tab.type);
    const itemID: unknown = tab.data?.itemID;
    const selected: WorkspaceTabSelection | null =
      kind &&
      typeof itemID === "number" &&
      Number.isSafeInteger(itemID) &&
      itemID > 0
        ? { kind, itemID }
        : null;
    const value = JSON.stringify(selected);
    if (Zotero.Prefs.get(SELECTED_TAB_KEY, true) !== value)
      Zotero.Prefs.set(SELECTED_TAB_KEY, value, true);
  } catch (error) {
    if (typeof ztoolkit !== "undefined")
      ztoolkit.log("Could not save workspace tab selection", error);
  }
}

/** Native restore runs before plugin tab hooks exist. Its session only receives tabs it can reconstruct. */
export function registerWorkspaceTabSerialization(
  win: _ZoteroTypes.MainWindow,
) {
  const pane = win.ZoteroPane;
  const previous = pane?.getState;
  if (!previous) return () => {};
  let enabled = true;
  const getState: typeof previous = function () {
    const state = previous.call(pane);
    if (!enabled || !state?.tabs) return state;
    const selected = state.tabs.find((tab) => tab.selected);
    if (selected) rememberSelectedWorkspaceTab(win, selected);
    return {
      ...state,
      tabs: state.tabs.filter((tab) => !workspaceTabTypes.has(tab.type)),
    };
  };
  pane.getState = getState;
  return () => {
    enabled = false;
    if (pane.getState === getState) pane.getState = previous;
  };
}

export async function restoreWorkspace(
  win: _ZoteroTypes.MainWindow,
  openDocument = restoreDocument,
): Promise<void> {
  const resumeUpdates = suspendFeatureUpdates();
  const tabs = win.Zotero_Tabs;
  const initialSelection = tabs.selectedID;
  const selectedDocument = readSelectedWorkspaceTab();
  let changedSelection = false;
  let selectionObserver: string | undefined;
  try {
    if (selectedDocument) {
      selectionObserver = Zotero.Notifier?.registerObserver(
        {
          notify(event, type, ids) {
            if (event !== "select" || type !== "tab") return;
            if (
              ids.some(
                (id) =>
                  id !== initialSelection && tabs._getTab(String(id))?.tab,
              )
            )
              changedSelection = true;
          },
        },
        ["tab"],
        "scholar-sketch-workspace-restore",
      );
    }
    retaining = false;
    // Snapshot before opening: opening editors may update the preference itself.
    const records = readWorkspace().filter((entry) => entry.open);
    let restoreSelection: string | undefined;
    for (const entry of records) {
      if (win.closed) return;
      try {
        const shouldOpen = () => {
          if (win.closed) return false;
          if (entry.kind !== "artifact") return true;
          // Restoring would replace the single live reader even when its tab is in the background.
          return !tabs.getState().some((tab) => tab.type === "artifact");
        };
        const tabID = await openDocument(win, entry, shouldOpen);
        if (
          tabID &&
          entry.surface === "tab" &&
          entry.itemID === selectedDocument?.itemID &&
          entry.kind === selectedDocument.kind
        ) {
          restoreSelection = tabID;
        }
      } catch (error) {
        ztoolkit.log("Could not restore document", entry.itemID, error);
      }
    }
    if (
      restoreSelection &&
      !win.closed &&
      !changedSelection &&
      tabs.selectedID === initialSelection &&
      tabs._getTab(restoreSelection)?.tab
    ) {
      tabs.select(restoreSelection);
    }
  } finally {
    try {
      if (selectionObserver)
        Zotero.Notifier.unregisterObserver(selectionObserver);
    } finally {
      resumeUpdates();
    }
  }
}

async function restoreDocument(
  win: _ZoteroTypes.MainWindow,
  entry: WorkspaceDocument,
  shouldOpen: () => boolean,
): Promise<string | null | undefined> {
  if (!shouldOpen()) return;
  const item = await Zotero.Items.getAsync(entry.itemID);
  if (!item || item.deleted || !item.isAttachment()) {
    forgetOpenDocument(entry.itemID);
    return;
  }
  if (!shouldOpen()) return;
  if (entry.kind === "slides") {
    const { isSlidesAttachment } = await import("./slides/detect");
    if (!isSlidesAttachment(item)) return;
    const { openSlidesView } = await import("./slides/view");
    return openSlidesView(item.id, {
      win,
      slideId: entry.slideId,
      select: false,
      shouldOpen,
    });
  }
  if (entry.kind === "artifact") {
    const { isArtifactAttachment } = await import("./artifacts/repository");
    if (!isArtifactAttachment(item)) return;
    const { openArtifactView } = await import("./artifacts/view");
    try {
      return await openArtifactView(item.id, {
        win,
        revisionId: entry.artifactRevision,
        workspaceRestore: true,
        select: false,
        shouldOpen,
      });
    } catch (error) {
      const { ArtifactError } = await import("./artifacts/schema");
      if (
        !(error instanceof ArtifactError) ||
        error.code !== "UNSUPPORTED_ATTACHMENT"
      )
        throw error;
      forgetOpenDocument(entry.itemID);
      return;
    }
  }
  if (entry.kind === "markdown") {
    const { isMarkdownAttachment } = await import("./markdown/detect");
    if (!isMarkdownAttachment(item)) return;
    if (entry.surface === "window") {
      const { openMarkdownWindow } = await import("./markdown/window");
      if (shouldOpen()) await openMarkdownWindow(item, { opener: win });
      return;
    }
    const { openMarkdownTab } = await import("./markdown/tab");
    return openMarkdownTab(item, { win, select: false, shouldOpen });
  }
  const { isWhiteboardAttachment } = await import("./whiteboard/detect");
  if (!isWhiteboardAttachment(item)) return;
  const { openWhiteboardTab, openWhiteboardWindow } =
    await import("./whiteboard/tab");
  if (entry.surface === "window") {
    if (shouldOpen()) await openWhiteboardWindow(item, { win });
    return;
  }
  return openWhiteboardTab(item, { win, select: false, shouldOpen });
}
