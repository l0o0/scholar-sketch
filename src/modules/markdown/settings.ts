import { applyMarkdownEditorPreferences, resolveEditorTheme } from "./editor";
import {
  createMarkdownModalController,
  applySettings,
  type SettingsModalData,
} from "./modal";
import { injectMarkdownStyles } from "./styles";
import { GITHUB_URL } from "../help";
import type { SettingsPageID } from "./settings-pages";

let activeSettings: {
  window: _ZoteroTypes.MainWindow;
  selectPage: (page: SettingsPageID) => void;
  destroy: () => void;
} | null = null;
const preferencePaneBindings = new WeakMap<Document, () => void>();

export function markdownSettingsAbout() {
  return {
    name: addon.data.config.addonName,
    version: __buildVersion__,
    buildTime: __buildTime__,
  };
}

export async function saveMarkdownSettings(
  settings: SettingsModalData,
  platform: string,
): Promise<void> {
  applySettings(settings, platform);
  applyMarkdownEditorPreferences();
  const { applyMarkdownToolbarPreferences } = await import("./tab");
  applyMarkdownToolbarPreferences();
  const { registerShortcuts } = await import("./menu");
  registerShortcuts();
  const { applyWhiteboardSettings } = await import("../whiteboard/tab");
  applyWhiteboardSettings();
}

export function closeStandaloneSettings(): void {
  activeSettings?.destroy();
}

export function openMarkdownSettings(
  win?: _ZoteroTypes.MainWindow,
  page?: SettingsPageID,
): void {
  const target =
    win ||
    (Zotero.getMainWindow() as _ZoteroTypes.MainWindow | undefined) ||
    Zotero.getMainWindows().find((candidate) => !candidate.closed);
  if (!target) return;

  target.focus();
  // Reopening from Zotero's preferences must not discard an unfinished draft.
  if (activeSettings?.window === target) {
    if (page) activeSettings.selectPage(page);
    return;
  }
  closeStandaloneSettings();
  injectMarkdownStyles(target);
  const host = target.document.createElement("div");
  host.className = "zotero-markdown-root zotero-markdown-settings-host";
  host.classList.toggle("theme-dark", resolveEditorTheme(target) === "dark");
  target.document.documentElement.appendChild(host);

  const destroy = () => {
    target.removeEventListener("unload", destroy);
    if (activeSettings?.destroy === destroy) activeSettings = null;
    controller.destroy();
    host.remove();
  };
  const controller = createMarkdownModalController(
    target.document,
    {
      async onSettings(settings) {
        await saveMarkdownSettings(settings, target.navigator.platform);
      },
      onClose() {
        if (activeSettings?.destroy !== destroy) return;
        activeSettings = null;
        target.setTimeout(destroy, 0);
      },
    },
    {
      mount: host,
      about: markdownSettingsAbout(),
      initialSettingsPage: page,
    },
  );
  activeSettings = {
    window: target,
    selectPage: controller.selectSettingsPage,
    destroy,
  };
  target.addEventListener("unload", destroy);
  controller.open("settings");
}

export function bindMarkdownSettingsPreferencePane(doc: Document): () => void {
  preferencePaneBindings.get(doc)?.();
  const entry = doc.getElementById("zotero-markdown-open-settings");
  if (!entry) return () => {};
  const pane = doc.getElementById("zotero-markdown-preferences");
  const projectLinks = {
    github: GITHUB_URL,
    releases: GITHUB_URL + "/releases",
    issues: GITHUB_URL + "/issues",
  };
  const cleanups: Array<() => void> = [];
  const bindClick = (node: HTMLElement, handle: (event: Event) => void) => {
    node.addEventListener("click", handle);
    cleanups.push(() => node.removeEventListener("click", handle));
  };
  bindClick(entry, () => openMarkdownSettings());
  for (const [name, url] of Object.entries(projectLinks)) {
    const link = doc.getElementById("zotero-markdown-" + name);
    if (!link) continue;
    link.setAttribute("href", url);
    bindClick(link, (event) => {
      event.preventDefault();
      Zotero.launchURL(url);
    });
  }
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    for (const cleanup of cleanups) cleanup();
    pane?.removeEventListener("unload", destroy);
    doc.defaultView?.removeEventListener("unload", destroy);
    preferencePaneBindings.delete(doc);
  };
  pane?.addEventListener("unload", destroy);
  doc.defaultView?.addEventListener("unload", destroy);
  preferencePaneBindings.set(doc, destroy);
  return destroy;
}
