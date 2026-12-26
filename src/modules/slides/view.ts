import { rememberRecentDocument } from "../recent-documents";
import type { ArtifactIdentifier } from "../research-package/schema";
import { requestAttachmentSync } from "../attachment-sync";
import { forgetOpenDocument, rememberDocument } from "../workspace-state";
import { slidesService } from "./service";
import { mountSlidesWorkspace } from "./workspace";

type MainWindow = _ZoteroTypes.MainWindow;
const tabType = "slides";

interface OpenOptions {
  win?: MainWindow;
  select?: boolean;
  tabIndex?: number;
  slideId?: string;
  shouldOpen?: () => boolean;
}

interface SlidesTabData {
  itemID: number;
  slideId?: string;
}

interface TabEntry {
  win: MainWindow;
  itemID: number;
  tabID: string;
  view?: ReturnType<typeof mountSlidesWorkspace>;
}

const windows = new Map<MainWindow, Map<number, TabEntry>>();
const closing = new Map<Promise<void>, MainWindow>();
const generations = new WeakMap<MainWindow, number>();
let shutdownGeneration = 0;

export function registerSlidesTabHooks(win: MainWindow) {
  const tabs = win.Zotero_Tabs as MainWindow["Zotero_Tabs"] & {
    tabHooks?: {
      getTitle?: Record<string, (tab: { title: string }) => Promise<string>>;
      refocus?: Record<string, (tab: { id: string }) => Promise<void>>;
      focusFirst?: Record<string, (tab: { id: string }) => Promise<void>>;
      undoClose?: Record<
        string,
        (
          tab: { data?: Partial<SlidesTabData> },
          index: number,
        ) => Promise<boolean>
      >;
    };
  };
  const hooks = tabs?.tabHooks;
  if (!hooks) return () => {};
  hooks.getTitle ??= {};
  hooks.refocus ??= {};
  hooks.focusFirst ??= {};
  hooks.undoClose ??= {};
  hooks.getTitle[tabType] = async ({ title }) => title;
  const focus = async ({ id }: { id: string }) => {
    findTab(win, id)?.view?.focus();
  };
  hooks.refocus[tabType] = focus;
  hooks.focusFirst[tabType] = focus;
  let running = true;
  hooks.undoClose[tabType] = async ({ data }, index) => {
    if (!data?.itemID || !running) return false;
    try {
      return !!(await openSlidesView(data.itemID, {
        win,
        slideId: data.slideId,
        tabIndex: index,
        select: false,
        shouldOpen: () => running,
      }));
    } catch (error) {
      ztoolkit.log("Reopening slide deck failed", error);
      return false;
    }
  };
  return () => {
    running = false;
    delete hooks.getTitle?.[tabType];
    delete hooks.refocus?.[tabType];
    delete hooks.focusFirst?.[tabType];
    delete hooks.undoClose?.[tabType];
  };
}

function findTab(win: Window, tabID: string) {
  return [...(windows.get(win as MainWindow)?.values() ?? [])].find(
    (entry) => entry.tabID === tabID,
  );
}

export function openSlidesStates(itemID: number) {
  return [...windows.values()].flatMap((entries) => {
    const entry = entries.get(itemID);
    return entry?.view
      ? [{ win: entry.win, ...entry.view.documentState() }]
      : [];
  });
}

export function slidesTabSave(win: Window, id: string) {
  const view = findTab(win, id)?.view;
  return view?.needsSave() ? () => view.flush() : undefined;
}

function dispose(entry: TabEntry) {
  const { itemID, win } = entry;
  const entries = windows.get(win);
  if (entries?.get(itemID) !== entry) return undefined;
  entries.delete(itemID);
  if (!entries.size) windows.delete(win);
  if (![...windows.values()].some((map) => map.has(itemID)))
    forgetOpenDocument(itemID);
  const item = Zotero.Items.get(itemID);
  if (item) requestAttachmentSync(item);
  const done = entry.view?.dispose();
  if (done) {
    closing.set(done, win);
    void done.then(
      () => closing.delete(done),
      (error) => {
        closing.delete(done);
        ztoolkit.log("Closing slide review with an unsaved draft", error);
      },
    );
  }
  return done;
}

export async function closeSlidesViews(win?: Window) {
  if (win) {
    const owner = win as MainWindow;
    generations.set(owner, (generations.get(owner) ?? 0) + 1);
  } else shutdownGeneration++;
  const entries = [...windows.entries()]
    .filter(([owner]) => !win || win === owner)
    .flatMap(([, entries]) => [...entries.values()]);
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.win.closed && entry.view?.needsSave()) {
        try {
          await entry.view.flush();
        } catch (error) {
          ztoolkit.log("Preserving the slide draft during shutdown", error);
        }
      }
    }),
  );
  for (const entry of entries) {
    dispose(entry);
    if (!entry.win.closed) {
      const tabs = entry.win.Zotero_Tabs;
      Reflect.apply(tabs.close, tabs, [
        entry.tabID,
        { skipHistory: true, skipWindowClose: true },
      ]);
    }
  }
  await Promise.allSettled(
    [...closing]
      .filter(([, owner]) => !win || owner === win)
      .map(([task]) => task),
  );
}

export async function openSlidesView(
  target: ArtifactIdentifier,
  options: OpenOptions = {},
): Promise<string | undefined> {
  const win = options.win ?? Zotero.getMainWindow();
  if (!win || win.closed || options.shouldOpen?.() === false) return undefined;
  const generation = generations.get(win);
  const shutdown = shutdownGeneration;
  const current = () =>
    !win.closed &&
    generations.get(win) === generation &&
    shutdown === shutdownGeneration &&
    options.shouldOpen?.() !== false;
  const snapshot = await slidesService.read(target);
  if (!current()) return undefined;
  const itemID = snapshot.itemID;
  const item = await Zotero.Items.getAsync(itemID);
  if (!item || !current()) return undefined;
  let entries = windows.get(win);
  const existing = entries?.get(itemID);
  if (existing) {
    if (options.slideId) existing.view?.goTo(options.slideId);
    if (options.select !== false) {
      win.Zotero_Tabs.select(existing.tabID);
      rememberRecentDocument(itemID);
    }
    return existing.tabID;
  }
  if (!entries) windows.set(win, (entries = new Map()));
  const location: SlidesTabData = { itemID, slideId: options.slideId };
  let tabTitle = snapshot.deck.title;
  const tab = win.Zotero_Tabs.add({
    type: tabType,
    title: tabTitle,
    data: location,
    index: options.tabIndex,
    select: false,
    onClose: () => {
      void dispose(entry);
    },
  });
  const entry: TabEntry = { win, itemID, tabID: tab.id };
  entries.set(itemID, entry);
  rememberDocument(itemID, { kind: "slides", surface: "tab", open: true });
  try {
    entry.view = mountSlidesWorkspace(
      tab.container as unknown as HTMLElement,
      item,
      snapshot,
      options.slideId,
      (slideId, title) => {
        location.slideId = slideId;
        rememberDocument(itemID, { slideId });
        if (tabTitle !== title) {
          tabTitle = title;
          win.Zotero_Tabs.rename(tab.id, title);
        }
      },
      () => win.Zotero_Tabs.selectedID === tab.id,
    );
  } catch (error) {
    dispose(entry);
    Reflect.apply(win.Zotero_Tabs.close, win.Zotero_Tabs, [
      tab.id,
      { skipHistory: true, skipWindowClose: true },
    ]);
    throw error;
  }
  if (options.select !== false) {
    win.Zotero_Tabs.select(tab.id);
    rememberRecentDocument(itemID);
  }
  return tab.id;
}
