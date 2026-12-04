import {
  registerItemPane,
  unregisterItemPane,
  disposeItemPaneForWindow,
} from "./modules/item-pane";
import {
  registerWorkspaceQuitObserver,
  registerWorkspaceTabSerialization,
  retainWorkspaceOnShutdown,
  restoreWorkspace,
  resumeWorkspaceTracking,
  unregisterWorkspaceQuitObserver,
} from "./modules/workspace-state";
import { disposeDocumentMermaid } from "./modules/markdown/mermaid";
import { cancelDocumentPrints } from "./modules/print-document";
import { closeNoteIndex } from "./modules/markdown/note-index";
import { disposeFeatureUpdates } from "./modules/feature-updates";
import {
  registerAttachmentZipCompatibility,
  unregisterAttachmentZipCompatibility,
} from "./modules/attachment-zip-compat";
import {
  createMarkdownAttachment,
  flushAllSessions,
  flushSessionsForWindow,
  injectMarkdownStyles,
  openMarkdownAttachment,
  closeAllMarkdownWindows,
  registerFileOpenInterceptor,
  registerMarkdownTabHooks,
  registerMarkdownTabCloseGuard,
  registerItemContextMenu,
  registerShortcuts,
  unregisterFileOpenInterceptor,
  unregisterMenus,
  unregisterMarkdownTabCloseGuard,
  unregisterItemContextMenu,
  unregisterShortcuts,
} from "./modules/markdown";
import {
  closeAllWhiteboards,
  closeWhiteboardsForWindow,
  ensureTutorialWhiteboard,
  flushAllWhiteboards,
  injectWhiteboardStyles,
  registerWhiteboardFileOpenInterceptor,
  registerWhiteboardMenus,
  registerWhiteboardTabHooks,
  unregisterWhiteboardFileOpenInterceptor,
  unregisterWhiteboardMenus,
} from "./modules/whiteboard";
import { canvasApi } from "./modules/whiteboard/api";
import { markdownApi } from "./modules/markdown/api";
import { artifactApi } from "./modules/artifacts/api";
import { getCapabilities, syncApi } from "./modules/collaboration-api";
import {
  registerArtifactMenus,
  unregisterArtifactMenus,
} from "./modules/artifacts/menu";
import {
  registerArtifactFileOpenInterceptor,
  unregisterArtifactFileOpenInterceptor,
} from "./modules/artifacts/open";
import { slidesApi } from "./modules/slides/api";
import {
  registerSlidesMenus,
  unregisterSlidesMenus,
} from "./modules/slides/menu";
import { closeSlidesWebAccess } from "./modules/slides/web-access";
import { slidesTabSave, closeSlidesViews } from "./modules/slides/view";
import { artifactTabSave, closeArtifactViews } from "./modules/artifacts/view";
import { clearArtifactEdits } from "./modules/artifacts/edit-activity";
import { ensureDOMGlobals } from "./utils/dom";
import { getString, initLocale } from "./utils/locale";
import { bindMarkdownSettingsPreferencePane } from "./modules/markdown/settings";
import { disposeMarkdownRenderer } from "./modules/markdown/async-render";
import {
  clearNoteLibraries,
  registerNoteLibraryObserver,
} from "./modules/markdown/note-library";
import {
  registerAttachmentIcons,
  unregisterAttachmentIcons,
} from "./modules/attachment-icons";
import { runShutdownSteps } from "./utils/shutdown";
import { migrateLegacyPluginSettings } from "./modules/synced-settings-migration";
import { migratePluginStorage } from "./modules/data-directory";
import {
  registerCreationToolbar,
  unregisterCreationToolbar,
  unregisterAllCreationToolbars,
} from "./modules/creation-toolbar";
import {
  localMcpManagement,
  startLocalMcp,
  stopLocalMcp,
} from "./modules/mcp/server";

let tutorialStartup: Promise<void> | undefined;
let storageStartup: Promise<void> | undefined;
let settingsPhase: "pending" | "ready" | "stopped" = "pending";

async function onStartup() {
  const stopped = () => settingsPhase === "stopped";
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  if (stopped()) return;
  initLocale();
  try {
    storageStartup = migratePluginStorage();
    await storageStartup;
  } catch (error) {
    Zotero.logError(error as Error);
    if (stopped()) return;
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({
        text: getString("startup-storage-migration-failed"),
        type: "fail",
      })
      .show();
    return;
  }
  if (stopped()) return;
  try {
    await migrateLegacyPluginSettings();
  } catch (error) {
    Zotero.logError(error as Error);
    if (stopped()) return;
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({
        text: getString("startup-settings-migration-failed"),
        type: "fail",
      })
      .show();
    // Keep the original template setting for retry; Markdown and Canvas remain usable.
  }
  if (stopped()) return;
  settingsPhase = "ready";
  registerWorkspaceQuitObserver();
  registerPrefs();
  registerAttachmentZipCompatibility();
  await registerAttachmentIcons();
  if (stopped()) return;
  registerFileOpenInterceptor();
  registerWhiteboardFileOpenInterceptor();
  registerArtifactFileOpenInterceptor();

  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );

  if (stopped()) return;
  registerNoteLibraryObserver();
  registerItemPane();
  tutorialStartup = ensureTutorialWhiteboard();

  addon.api = {
    version: 8,
    openMarkdown: openMarkdownAttachment,
    createMarkdown: createMarkdownAttachment,
    markdown: markdownApi,
    canvas: canvasApi,
    artifacts: artifactApi,
    slides: slidesApi,
    sync: syncApi,
    mcp: localMcpManagement,
    capabilities: { get: async () => getCapabilities() },
    getString,
  };
  await startLocalMcp().catch(() =>
    ztoolkit.log("The local MCP listener could not start"),
  );
  if (stopped()) return;
  addon.data.initialized = true;
  const mainWindow = Zotero.getMainWindow();
  if (mainWindow)
    void restoreWorkspace(mainWindow).catch((error) =>
      ztoolkit.log("Workspace restoration failed", error),
    );
  ztoolkit.log(`${addon.data.config.addonName} initialized`);
}

const workspaceSerializers = new Map<Window, () => void>();
function unregisterWorkspaceSerializer(win: Window) {
  workspaceSerializers.get(win)?.();
  workspaceSerializers.delete(win);
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  // Bootstrap can deliver new windows while startup is waiting or has failed.
  if (settingsPhase !== "ready") return;
  // Plugin sandbox has no browser `document`; bridge from chrome window
  // so DOM libraries work (also via ztoolkit.getGlobal).
  ensureDOMGlobals(win);
  resumeWorkspaceTracking();

  win.MozXULElement.insertFTLIfNeeded(
    `${addon.data.config.addonRef}-mainWindow.ftl`,
  );

  // Idempotent: KeyboardManager listens on all windows (via Services.wm),
  // so shortcuts must be registered only once per ztoolkit instance.
  registerShortcuts();

  registerMarkdownTabHooks(win);
  registerMarkdownTabCloseGuard(
    win,
    (window, id) => artifactTabSave(window, id) ?? slidesTabSave(window, id),
  );
  registerWhiteboardTabHooks(win);
  if (!workspaceSerializers.has(win))
    workspaceSerializers.set(win, registerWorkspaceTabSerialization(win));
  registerCreationToolbar(win);
  registerItemContextMenu(win);
  registerWhiteboardMenus(win);
  registerArtifactMenus(win);
  registerSlidesMenus(win);
  injectMarkdownStyles(win);
  injectWhiteboardStyles(win);

  const popupWin = new ztoolkit.ProgressWindow(addon.data.config.addonName, {
    closeOnClick: true,
    closeTime: 3000,
  })
    .createLine({
      text: getString("startup-finish"),
      type: "success",
      progress: 100,
    })
    .show();
  popupWin.startCloseTimer(3000);
}

async function onMainWindowUnload(_win: Window): Promise<void> {
  // Do NOT call ztoolkit.unregisterAll() here: it is a global teardown that
  // removes listeners from ALL windows (e.g. KeyboardManager removes every
  // window's keydown listeners), breaking shortcuts in other windows.
  // Per-window cleanup is handled by the toolkit's own Services.wm
  // onCloseWindow callbacks (unInitKeyboardListener for the closing window).
  if (Zotero.getMainWindows().length <= 1) retainWorkspaceOnShutdown();
  await runShutdownSteps(
    [
      ["workspaceSerializer", () => unregisterWorkspaceSerializer(_win)],
      ["documentPrints", () => cancelDocumentPrints(_win)],
      ["creationToolbar", () => unregisterCreationToolbar(_win)],
      ["artifactMenus", () => unregisterArtifactMenus(_win)],
      ["artifactViews", () => closeArtifactViews(_win)],
      ["slidesMenus", () => unregisterSlidesMenus(_win)],
      ["slidesViews", () => closeSlidesViews(_win)],
      ["markdownTabCloseGuard", () => unregisterMarkdownTabCloseGuard(_win)],
      ["markdownSave", () => flushSessionsForWindow(_win)],
      ["itemContextMenu", () => unregisterItemContextMenu(_win)],
      ["whiteboardMenus", () => unregisterWhiteboardMenus(_win)],
      ["itemPane", () => disposeItemPaneForWindow(_win)],
      ["whiteboards", () => closeWhiteboardsForWindow(_win)],
      ["mermaid", () => disposeDocumentMermaid(_win.document)],
    ],
    (step, error) => ztoolkit.log(`Window cleanup failed (${step})`, error),
  );
}

async function onShutdown(isAppShutdown = false): Promise<void> {
  settingsPhase = "stopped";
  // Zotero continues unloading after a rejected shutdown, removing native
  // sections while our sandbox registrations and singleton would remain.
  // Keep each cleanup independent without forcing unsaved editors closed.
  const reportError = (step: string, error: unknown) =>
    ztoolkit.log(`Shutdown cleanup failed (${step})`, error);
  await runShutdownSteps(
    [
      ["slidesWeb", closeSlidesWebAccess],
      ["localMcp", stopLocalMcp],
      ["artifactEdits", clearArtifactEdits],
    ],
    reportError,
  );
  // Startup reports migration failures. Finish its file operations before unload.
  await storageStartup?.catch(() => undefined);
  const noteIndexSteps = [
    ["workspaceQuitObserver", unregisterWorkspaceQuitObserver],
    ["noteLibraries", clearNoteLibraries],
    ["noteIndex", closeNoteIndex],
  ] as const;
  if (isAppShutdown) {
    // Windows may already be destroyed. Drain artifact draft writes and
    // release background resources using state owned by the host.
    await runShutdownSteps(
      [
        ["retainWorkspace", retainWorkspaceOnShutdown],
        ["documentPrints", () => cancelDocumentPrints()],
        [
          "artifactDrafts",
          () => closeArtifactViews(undefined, { closeTabs: false }),
        ],
        [
          "slideDrafts",
          () => closeSlidesViews(undefined, { closeTabs: false }),
        ],
        ...noteIndexSteps,
      ],
      reportError,
    );
    return;
  }
  await runShutdownSteps(
    [
      ["retainWorkspace", retainWorkspaceOnShutdown],
      ["featureUpdates", disposeFeatureUpdates],
      ["attachmentZipCompatibility", unregisterAttachmentZipCompatibility],
      ["attachmentIcons", unregisterAttachmentIcons],
      ["creationToolbar", unregisterAllCreationToolbars],
      [
        "tutorialStartup",
        async () => {
          try {
            if (tutorialStartup) {
              await tutorialStartup;
            }
          } finally {
            tutorialStartup = undefined;
          }
        },
      ],
      [
        "markdownWindows",
        async () => {
          await closeAllMarkdownWindows();
        },
      ],
      [
        "markdownTabCloseGuards",
        () => Zotero.getMainWindows().forEach(unregisterMarkdownTabCloseGuard),
      ],
      ["markdownSave", flushAllSessions],
      [
        "whiteboardSave",
        async () => {
          await flushAllWhiteboards();
        },
      ],
      ["itemPane", unregisterItemPane],
      [
        "whiteboardWindows",
        async () => {
          await closeAllWhiteboards();
        },
      ],
      ["documentPrints", () => cancelDocumentPrints()],
      [
        "mermaid",
        () =>
          Zotero.getMainWindows().forEach((win) =>
            disposeDocumentMermaid(win.document),
          ),
      ],
      [
        "workspaceSerializers",
        () =>
          [...workspaceSerializers.keys()].forEach(
            unregisterWorkspaceSerializer,
          ),
      ],
      ["markdownRenderer", disposeMarkdownRenderer],
      ...noteIndexSteps,
      ["slidesViews", () => closeSlidesViews()],
      [
        "slidesMenus",
        () => Zotero.getMainWindows().forEach(unregisterSlidesMenus),
      ],
      ["artifactViews", () => closeArtifactViews()],
      [
        "artifactMenus",
        () => Zotero.getMainWindows().forEach(unregisterArtifactMenus),
      ],
      ["artifactFileHandler", unregisterArtifactFileOpenInterceptor],
      ["whiteboardFileHandler", unregisterWhiteboardFileOpenInterceptor],
      ["markdownFileHandler", unregisterFileOpenInterceptor],
      [
        "whiteboardMenus",
        async () => {
          await runShutdownSteps(
            Zotero.getMainWindows().map(
              (win, index) =>
                [
                  `whiteboardMenus:window-${index + 1}`,
                  () => unregisterWhiteboardMenus(win),
                ] as const,
            ),
            reportError,
          );
        },
      ],
      ["menus", unregisterMenus],
      ["shortcuts", unregisterShortcuts],
      ["toolkit", () => ztoolkit.unregisterAll()],
      [
        "deactivateAddon",
        () => {
          addon.data.alive = false;
        },
      ],
      [
        "removeAddonInstance",
        () => {
          // @ts-expect-error - Plugin instance is not typed
          delete Zotero[addon.data.config.addonInstance];
        },
      ],
    ],
    reportError,
  );
}

function registerPrefs() {
  Zotero.PreferencePanes.register({
    pluginID: addon.data.config.addonID,
    src: rootURI + "content/preferences.xhtml",
    label: getString("prefs-title"),
    image: `chrome://${addon.data.config.addonRef}/content/icons/scholar-sketch-toolbar.svg`,
  });
}

async function onPrefsEvent(type: string, data: { [key: string]: any }) {
  switch (type) {
    case "load": {
      const doc = data.window.document;
      bindMarkdownSettingsPreferencePane(doc);
      const { bindMcpPreferencePane } = await import("./modules/mcp/prefs");
      if (!data.window.closed) bindMcpPreferencePane(doc);
      break;
    }
    default:
      break;
  }
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
};
