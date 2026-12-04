import { getString } from "../../utils/locale";
import { ArtifactError, type ArtifactIdentifier } from "../artifacts/schema";
import { button, element } from "../artifacts/ui-content";
import {
  bindAttachmentSyncButton,
  requestAttachmentSync,
} from "../attachment-sync";
import { showReviewFileHistory } from "../file-history-ui";
import { writeExclusive } from "../artifacts/repository";
import { navigateDocumentLink } from "../markdown/document-links";
import { forgetOpenDocument, rememberDocument } from "../workspace-state";
import { exportSlidesPdf, SlidePageOverflowError } from "./pdf";
import { applySlideStyle } from "./style-css";
import { mountSlideStage } from "./stage";
import { mountSlidesNavigation } from "./navigation";
import { mountReaderTheme } from "./reader-theme";
import { renderSlide, renderSlideText, slideCitations } from "./render";
import { mountSlidesReview } from "./review-panel";
import {
  slidesReview,
  type SlideReviewLocation,
  type SlideReviewThread,
} from "./review";
import type { SlideBlock } from "./schema";
import { slidesService, type SlidesSnapshot } from "./service";
import { slideLayout, viewStyle } from "./styles";
import { launchSlidesWebEditor } from "./web-access";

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
  view?: ReturnType<typeof mountSlidesView>;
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
    if (options.select !== false) win.Zotero_Tabs.select(existing.tabID);
    return existing.tabID;
  }
  if (!entries) windows.set(win, (entries = new Map()));
  const location: SlidesTabData = { itemID, slideId: options.slideId };
  const tab = win.Zotero_Tabs.add({
    type: tabType,
    title: snapshot.deck.title,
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
    entry.view = mountSlidesView(
      tab.container as unknown as HTMLElement,
      item,
      snapshot,
      options.slideId,
      (slideId, title) => {
        location.slideId = slideId;
        rememberDocument(itemID, { slideId });
        win.Zotero_Tabs.rename(tab.id, title);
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
  if (options.select !== false) win.Zotero_Tabs.select(tab.id);
  return tab.id;
}

export function mountSlidesView(
  host: HTMLElement,
  item: Zotero.Item,
  initial: SlidesSnapshot,
  preferredSlideId: string | undefined,
  onLocation: (slideId: string, title: string) => void,
  isSelected = () => true,
) {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const root = element(doc, "main");
  root.className = "zmd-slides-view";
  const style = element(doc, "style", slideLayout + viewStyle);
  const toolbar = element(doc, "header");
  toolbar.className = "zmd-slides-toolbar";
  const title = element(doc, "h1");
  const banner = element(doc, "div");
  banner.setAttribute("role", "status");
  const main = element(doc, "div");
  main.className = "zmd-slides-main";
  const stage = element(doc, "div");
  stage.className = "zmd-slides-stage";
  stage.tabIndex = 0;
  stage.setAttribute("aria-label", getString("slides-view-preview"));
  const aside = element(doc, "aside");
  aside.className = "zmd-slides-review";
  aside.hidden = true;
  aside.setAttribute("aria-label", getString("markdown-review-title"));
  main.append(stage, aside);
  const footer = element(doc, "footer");
  footer.className = "zmd-slides-footer";
  const position = element(doc, "span");
  position.setAttribute("aria-live", "polite");
  const notes = button(doc, getString("slides-view-notes"), () =>
    setNotes(!notesOpen),
  );
  const notesContent = element(doc, "section");
  notesContent.className = "zmd-slides-notes";
  notesContent.setAttribute("aria-label", getString("slides-view-notes"));
  let notesOpen = false;
  function setNotes(open: boolean) {
    notesOpen = open;
    notes.setAttribute("aria-expanded", String(open));
    notesContent.hidden = !open || notes.hidden;
  }
  setNotes(false);
  const library = Zotero.Libraries.get(item.libraryID);
  const editable = !!(
    item.isEditable() &&
    library &&
    library.editable &&
    library.filesEditable
  );
  let snapshot = initial;
  let latest: SlidesSnapshot | undefined = initial;
  let revisionHistoryRequest = 0;
  let revisionHistory: Awaited<
    ReturnType<typeof slidesService.listSourceRevisions>
  > = [];
  let switchingWork: Promise<void> | undefined;
  let revisionRequest = 0;
  let pageRequest = 0;
  let closed = false;
  let switching = false;
  let exporting = false;
  let index = locateSlide(initial, preferredSlideId);
  let reviewThreads: SlideReviewThread[] = [];
  const overflowMessage = element(doc, "p");
  overflowMessage.className = "zmd-slides-overflow-message";
  overflowMessage.setAttribute("role", "status");
  const sheet = mountSlideStage(stage, (overflow) => {
    overflowMessage.hidden = !overflow;
    overflowMessage.textContent = overflow
      ? getString("slides-view-page-overflow", { args: { page: index + 1 } })
      : "";
  });
  const navigation = mountSlidesNavigation(
    main,
    stage,
    aside,
    (page) => void show(page),
  );
  const theme = mountReaderTheme(doc, {
    snapshot: () => snapshot,
    writable: () =>
      editable &&
      !snapshot.issue &&
      !switching &&
      latest?.revision === snapshot.revision,
    commit: (style) => {
      const expectedRevision = snapshot.revision;
      switchRevision(
        () => slidesService.setStyle(item.id, { expectedRevision, style }),
        true,
        true,
      );
    },
    repaint: (css) => {
      const page = stage.querySelector<HTMLElement>(".zmd-slides-page");
      if (page) {
        applySlideStyle(page, css);
        sheet.measure();
      }
    },
    report,
  });

  function locateSlide(deck: SlidesSnapshot, id?: string) {
    return Math.max(
      0,
      deck.deck.slides.findIndex((slide) => slide.id === id),
    );
  }

  function report(message: string) {
    if (!closed) banner.replaceChildren(doc.createTextNode(message));
  }

  const restore = button(doc, getString("slides-view-load-new"), () =>
    switchRevision(() => latest),
  );
  const historyDetails = element(doc, "details");
  historyDetails.className = "zmd-slides-history zmd-slides-tool-menu";
  historyDetails.append(
    element(doc, "summary", getString("revision-history-title")),
  );
  const historySelector = element(doc, "select");
  historySelector.setAttribute(
    "aria-label",
    getString("revision-history-title"),
  );
  const historyStatus = element(doc, "span");
  historyStatus.setAttribute("role", "status");
  const restoreAsNew = button(
    doc,
    getString("revision-history-restore"),
    () => {
      const revisionId = snapshot.revision;
      const expectedRevision = revisionHistory[0]?.revision;
      if (
        closed ||
        switching ||
        !editable ||
        snapshot.issue ||
        !expectedRevision ||
        revisionId === expectedRevision ||
        !win.confirm(getString("revision-history-confirm"))
      )
        return;
      switchRevision(
        () =>
          slidesService.restoreRevision(item.id, {
            revisionId,
            expectedRevision,
          }),
        true,
      );
    },
  );
  const historyPanel = element(doc, "div");
  historyPanel.append(historySelector, restoreAsNew, historyStatus);
  historyDetails.append(historyPanel);
  historyDetails.addEventListener("toggle", () => {
    if (historyDetails.open) void refreshHistory();
  });
  historySelector.addEventListener("change", () => {
    const revision = historySelector.value;
    historySelector.value = snapshot.revision;
    switchRevision(() => slidesService.readSourceRevision(item.id, revision));
  });

  function historyControls() {
    theme.refresh();
    historyDetails.hidden = !!snapshot.issue;
    historySelector.disabled = switching || !revisionHistory.length;
    restoreAsNew.hidden =
      !editable ||
      !revisionHistory.some(({ revision }) => revision === snapshot.revision) ||
      revisionHistory[0]?.revision === snapshot.revision;
    restoreAsNew.disabled = switching;
    historySelector.value = snapshot.revision;
  }

  async function refreshHistory() {
    const request = ++revisionHistoryRequest;
    try {
      const entries = await slidesService.listSourceRevisions(item.id);
      if (closed || request !== revisionHistoryRequest) return;
      revisionHistory = entries;
      historySelector.replaceChildren(
        ...entries.map(({ revision, createdAt }) => {
          const option = element(
            doc,
            "option",
            getString("artifact-revision-entry", {
              args: {
                revision: revision.slice(0, 8),
                date: new Date(createdAt).toLocaleString(),
              },
            }),
          );
          option.value = revision;
          return option;
        }),
      );
    } catch {
      if (closed || request !== revisionHistoryRequest) return;
      historyStatus.textContent = getString("revision-history-load-failed");
    } finally {
      if (!closed && request === revisionHistoryRequest) historyControls();
    }
  }

  function showIssue() {
    if (snapshot.styleIssue) report(getString("slides-reader-invalid-style"));
    else if (snapshot.issue)
      report(
        getString(
          snapshot.issue === "portable"
            ? "slides-view-portable"
            : "slides-view-damaged",
        ),
      );
  }

  function showLatest() {
    if (!latest || latest.revision === snapshot.revision || closed) return;
    banner.replaceChildren(
      doc.createTextNode(getString("slides-view-newer")),
      restore,
    );
  }

  async function refreshLatest() {
    const request = ++revisionRequest;
    try {
      const result = await slidesService.read(item.id);
      if (closed || request !== revisionRequest) return;
      latest = result;
      theme.refresh();
      if (
        historyDetails.open &&
        !result.issue &&
        revisionHistory[0]?.revision !== result.revision
      )
        void refreshHistory();
      if (result.revision === snapshot.revision) {
        if (result.issue !== snapshot.issue) {
          latest = result;
          banner.replaceChildren(
            doc.createTextNode(
              getString(
                result.issue === "damaged"
                  ? "slides-view-damaged"
                  : "slides-view-newer",
              ),
            ),
            restore,
          );
        } else if (banner.contains(restore)) {
          banner.replaceChildren();
          showIssue();
        }
      } else showLatest();
    } catch (error) {
      if (closed || request !== revisionRequest) return;
      latest = undefined;
      ztoolkit.log("Could not reload slide deck", error);
      report(getString("slides-view-reload-failed"));
      banner.append(
        button(
          doc,
          getString("markdown-review-retry"),
          () => void refreshLatest(),
        ),
      );
    }
  }

  function switchRevision(
    select: () =>
      SlidesSnapshot | undefined | Promise<SlidesSnapshot | undefined>,
    restoring = false,
    changingStyle = false,
  ) {
    if (switching || closed) return;
    switching = true;
    restore.disabled = true;
    historyStatus.textContent = "";
    historyControls();
    const slideId = snapshot.deck.slides[index].id;
    switchingWork = (async () => {
      try {
        await review.flush();
      } catch (error) {
        report(getString("markdown-review-save-failed"));
        banner.append(restore);
        ztoolkit.log(
          "Could not switch slide deck with an unsaved draft",
          error,
        );
        return;
      }
      if (closed) return;
      try {
        const next = await select();
        if (closed || !next) return;
        snapshot = next;
        theme.reset();
        if (restoring) {
          latest = next;
          void refreshLatest();
        }
        banner.replaceChildren();
        showIssue();
        showLatest();
        index = locateSlide(snapshot, slideId);
        await paintPage();
        if (restoring && historyDetails.open) void refreshHistory();
      } catch (error) {
        if (closed) return;
        if (changingStyle) report(getString("slides-reader-style-failed"));
        historyStatus.textContent = getString(
          restoring
            ? error instanceof ArtifactError && error.code === "WRITE_CONFLICT"
              ? "revision-history-stale"
              : "revision-history-failed"
            : "revision-history-load-failed",
        );
        if (restoring && historyDetails.open) void refreshHistory();
      }
    })().finally(() => {
      switching = false;
      switchingWork = undefined;
      restore.disabled = false;
      if (!closed) historyControls();
    });
  }

  function decorateReview() {
    navigation.update(snapshot.deck, index, reviewThreads);
    for (const block of stage.querySelectorAll<HTMLElement>(
      "[data-block-id]",
    )) {
      const reviewed = reviewThreads.some(
        (thread) =>
          !thread.resolved &&
          thread.anchor.slideId === snapshot.deck.slides[index].id &&
          thread.anchor.blockId === block.dataset.blockId,
      );
      block.toggleAttribute("data-reviewed", reviewed);
    }
  }

  function quote(block?: SlideBlock) {
    return (
      (block && (block.type === "image" ? block.caption : block.text)) || ""
    );
  }

  const previous = button(
    doc,
    getString("slides-view-previous"),
    () => void show(index - 1),
  );
  const next = button(
    doc,
    getString("slides-view-next"),
    () => void show(index + 1),
  );
  let preparingPresentation = false;
  let presenting = false;
  let readerNotesOpen = false;
  const present = button(doc, getString("slides-view-present"), () => {
    if (preparingPresentation || presenting || closed) return;
    preparingPresentation = true;
    void root
      .requestFullscreen()
      .catch((error) => {
        ztoolkit.log("Could not present slide deck", error);
        report(getString("slides-view-present-failed"));
      })
      .finally(() => {
        preparingPresentation = false;
      });
  });
  function exitPresentation() {
    if (doc.fullscreenElement !== root) return;
    void doc.exitFullscreen().catch((error) => {
      ztoolkit.log("Could not exit slide presentation", error);
    });
  }

  const finish = button(
    doc,
    getString("slides-view-exit-presentation"),
    exitPresentation,
  );
  finish.hidden = true;

  function presentationChanged() {
    const fullscreen = doc.fullscreenElement === root;
    if (fullscreen === presenting) return;
    presenting = fullscreen;
    finish.hidden = !presenting;
    if (presenting) {
      readerNotesOpen = notesOpen;
      setNotes(false);
      wakeControls();
      stage.focus();
    } else {
      win.clearTimeout(hideControls);
      root.classList.remove("controls-idle");
      if (navigation.isOverview()) navigation.overview(false);
      setNotes(readerNotesOpen);
      if (!closed && isSelected()) present.focus();
    }
  }

  let hideControls: number | undefined;
  function wakeControls() {
    if (!presenting) return;
    root.classList.remove("controls-idle");
    win.clearTimeout(hideControls);
    hideControls = win.setTimeout(
      () => root.classList.add("controls-idle"),
      2500,
    );
  }
  root.addEventListener("pointermove", wakeControls);
  root.addEventListener("focusin", wakeControls);

  function handleSurfaceKey(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if (key === "escape" && navigation.isOverview()) {
      navigation.overview(false);
    } else if (
      event.target instanceof win.Element &&
      event.target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
      )
    )
      return false;
    else if (key === "o" || key === "g")
      navigation.overview(!navigation.isOverview());
    else if (key === "n" && !notes.hidden) {
      setNotes(!notesOpen);
      wakeControls();
    } else return false;
    event.preventDefault();
    return true;
  }

  function onPresentationKey(event: KeyboardEvent) {
    if (
      doc.fullscreenElement !== root ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (handleSurfaceKey(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      exitPresentation();
      return;
    }
    if (
      navigation.isOverview() ||
      (event.target instanceof win.Element &&
        event.target.closest(
          "button, a, summary, input, select, textarea, [contenteditable]",
        ))
    )
      return;
    const page = keyboardPage(event.key, true);
    if (page === undefined) return;
    event.preventDefault();
    void show(page);
  }

  doc.addEventListener("fullscreenchange", presentationChanged);
  doc.addEventListener("keydown", onPresentationKey, true);

  const reviewToggle = button(doc, getString("markdown-review-title"), () => {
    aside.hidden = !aside.hidden;
    syncReviewVisibility();
    if (!aside.hidden) void review.refresh();
  });
  reviewToggle.setAttribute("aria-expanded", "false");
  const addComment = button(doc, getString("slides-view-comment"), () => {
    review.start({ anchor: { slideId: snapshot.deck.slides[index].id } }, "");
  });
  function syncReviewVisibility() {
    root.classList.toggle("review-open", !aside.hidden);
    reviewToggle.setAttribute("aria-expanded", String(!aside.hidden));
    navigation.layout();
    sheet.measure();
  }
  const exportButton = button(
    doc,
    getString("slides-view-export"),
    () => void print(false),
  );
  const attachButton = button(
    doc,
    getString("slides-view-attach"),
    () => void print(true),
  );

  const packageButton = button(
    doc,
    getString("slides-view-export-package"),
    () => {
      void savePackage();
    },
  );

  function setExporting(value: boolean) {
    exporting =
      exportButton.disabled =
      attachButton.disabled =
      packageButton.disabled =
        value;
  }

  async function savePackage() {
    if (exporting || closed || snapshot.issue) return;
    const { revision } = snapshot;
    setExporting(true);
    try {
      const directory = await new ztoolkit.FilePicker(
        getString("slides-view-export-package"),
        "folder",
        [],
        undefined,
        win,
      ).open();
      if (!directory || closed) return;
      await slidesService.exportPackage(item.id, directory, revision);
      report(getString("slides-view-package-exported"));
    } catch (error) {
      ztoolkit.log("Could not export slide package", error);
      report(getString("slides-view-package-failed"));
    } finally {
      setExporting(false);
      if (latest && latest.revision !== snapshot.revision)
        banner.append(restore);
    }
  }

  async function print(attach: boolean) {
    if (exporting || closed) return;
    const printed = snapshot;
    setExporting(true);
    report(getString("slides-view-exporting"));
    try {
      const completed = await exportSlidesPdf(
        win,
        printed,
        () => !closed,
        attach,
        theme.current().css,
      );
      report(
        completed
          ? getString(attach ? "slides-view-attached" : "slides-view-exported")
          : "",
      );
    } catch (error) {
      ztoolkit.log("Could not export slide deck PDF", String(error));
      report(
        error instanceof SlidePageOverflowError ||
          (error instanceof Error &&
            [
              getString("slides-view-pdf-extension"),
              getString("slides-view-print-unavailable"),
            ].includes(error.message))
          ? error.message
          : getString("slides-view-export-fail"),
      );
    } finally {
      setExporting(false);
      if (
        latest &&
        latest.revision !== snapshot.revision &&
        !banner.contains(restore)
      )
        banner.append(restore);
    }
  }

  const review = mountSlidesReview(aside, {
    item,
    editable: () => editable && !snapshot.issue,
    isSelected,
    getSnapshot: () => snapshot,
    getSlideId: () => snapshot.deck.slides[index].id,
    onChanged: (threads, busy) => {
      addComment.disabled = busy;
      for (const control of stage.querySelectorAll<HTMLButtonElement>(
        ".zmd-slides-block-comment",
      ))
        control.disabled = busy;
      reviewThreads = threads;
      decorateReview();
    },
    locate: (location) => void reveal(location),
  });
  const closeReview = aside.querySelector<HTMLButtonElement>("button")!;
  closeReview.addEventListener("click", () => {
    syncReviewVisibility();
    reviewToggle.focus();
  });
  const reviewActions = element(doc, "div");
  const reviewActionStatus = element(doc, "p");
  reviewActionStatus.setAttribute("role", "status");
  let closeFileHistory: (() => void) | undefined;
  let openingFileHistory = false;
  const history = button(doc, getString("file-history-review"), async () => {
    if (openingFileHistory) return;
    openingFileHistory = true;
    try {
      closeFileHistory?.();
      closeFileHistory = await showReviewFileHistory(
        win,
        item,
        "slides",
        () => !closed && isSelected(),
      );
    } catch (error) {
      if (!closed)
        reviewActionStatus.textContent = getString(
          "markdown-review-load-failed",
        );
      ztoolkit.log("Could not open slide review history", error);
    } finally {
      openingFileHistory = false;
    }
  });
  const reviewExport = button(
    doc,
    getString("markdown-review-export"),
    async () => {
      if (reviewExport.disabled) return;
      reviewExport.disabled = true;
      const selected = snapshot;
      const isCurrent = () => !closed && isSelected() && snapshot === selected;
      reviewActionStatus.textContent = "";
      try {
        const path = await new ztoolkit.FilePicker(
          getString("markdown-review-export"),
          "save",
          [["JSON", "*.json"]],
          `slides-feedback-${selected.revision.slice(0, 10)}.json`,
          win,
        ).open();
        if (!path || !isCurrent()) return;
        const bundle = await slidesReview.exportSubmitted(
          item.id,
          selected.revision,
        );
        if (!isCurrent()) return;
        await writeExclusive(
          path,
          new TextEncoder().encode(JSON.stringify(bundle, null, 2) + "\n"),
        );
        if (isCurrent())
          reviewActionStatus.textContent = getString(
            "markdown-review-exported",
          );
      } catch (error) {
        if (isCurrent())
          reviewActionStatus.textContent = getString(
            "artifact-feedback-export-failed",
          );
        ztoolkit.log("Could not export slide feedback", error);
      } finally {
        if (!closed) reviewExport.disabled = false;
      }
    },
  );
  reviewActions.append(history, reviewExport, reviewActionStatus);
  aside.insertBefore(reviewActions, closeReview.nextSibling);
  aside.insertBefore(addComment, closeReview.nextSibling);
  addComment.hidden = !editable;
  const syncButton = element(doc, "button");
  const unbindSync = bindAttachmentSyncButton(syncButton, item, {
    showSaved: true,
    onSynced: () => void review.refresh(),
  });
  const exportsMenu = element(doc, "details");
  exportsMenu.className = "zmd-slides-tool-menu";
  const exportActions = element(doc, "div");
  exportActions.append(exportButton, packageButton);
  exportsMenu.append(
    element(doc, "summary", getString("slides-reader-export")),
    exportActions,
  );
  const web = button(doc, getString("slides-web-open"), () => {
    try {
      launchSlidesWebEditor({
        item,
        revision: snapshot.revision,
        slideId: snapshot.deck.slides[index].id,
        styleCss: theme.current().css,
        writable:
          editable && !snapshot.issue && latest?.revision === snapshot.revision,
      });
    } catch (error) {
      ztoolkit.log("Opening slide web editor failed", error);
      banner.textContent = getString("slides-web-unavailable");
    }
  });
  toolbar.append(
    navigation.toggleRail,
    navigation.toggleGrid,
    title,
    historyDetails,
    theme.menu,
    reviewToggle,
    exportsMenu,
    web,
    syncButton,
    present,
  );
  if (
    editable &&
    item.parentItem &&
    Zotero.ItemTypes.getName(item.parentItem.itemTypeID) === "presentation"
  )
    exportActions.append(attachButton);
  footer.append(previous, position, next, notes, finish);
  theme.refresh();
  root.append(
    style,
    toolbar,
    banner,
    overflowMessage,
    main,
    notesContent,
    footer,
  );
  host.append(root);

  async function paintPage(blockId?: string) {
    const request = ++pageRequest;
    const selected = snapshot;
    const slide = selected.deck.slides[index];
    title.textContent = selected.deck.title;
    historyControls();
    reviewToggle.hidden = packageButton.hidden = !!selected.issue;
    addComment.hidden = !editable || !!selected.issue;
    if (selected.issue && !aside.hidden) {
      aside.hidden = true;
      syncReviewVisibility();
    }
    previous.disabled = index === 0;
    next.disabled = index === selected.deck.slides.length - 1;
    position.textContent = getString("slides-view-position", {
      args: {
        current: String(index + 1).padStart(2, "0"),
        total: String(selected.deck.slides.length).padStart(2, "0"),
      },
    });
    stage.setAttribute("aria-busy", "true");
    sheet.clear();
    navigation.update(selected.deck, index, reviewThreads);
    const speakerNotes = slide.notes;
    notes.hidden = !speakerNotes?.trim();
    setNotes(notesOpen);
    notesContent.replaceChildren();
    onLocation(slide.id, selected.deck.title);
    try {
      const citations = await slideCitations(slide, item.libraryID);
      const controls = {
        openCitation: (href: string) => navigateDocumentLink(item, win, href),
        openLink: (href: string) => Zotero.launchURL(href),
        styleCss: theme.current().css,
        ...(editable && !selected.issue
          ? {
              commentBlock: (block: SlideBlock) => {
                const anchor = { slideId: slide.id, blockId: block.id };
                const control = button(
                  doc,
                  getString("slides-view-comment-block"),
                  () => review.start({ anchor }, quote(block)),
                );
                control.className = "zmd-slides-block-comment";
                control.title = getString("slides-view-comment-block");
                control.setAttribute("aria-label", control.title);
                control.disabled = review.isBusy();
                return control;
              },
            }
          : {}),
      };
      const page = await renderSlide(doc, selected, slide, citations, controls);
      if (closed || request !== pageRequest) return;
      const currentStyle = theme.current().css;
      if (currentStyle !== controls.styleCss)
        applySlideStyle(page, currentStyle);
      sheet.show(page);
      if (speakerNotes)
        renderSlideText(notesContent, speakerNotes, citations, controls);
      review.locationChanged();
      if (blockId)
        [...page.querySelectorAll<HTMLElement>("[data-block-id]")]
          .find((block) => block.dataset.blockId === blockId)
          ?.focus();
    } catch (error) {
      if (closed || request !== pageRequest) return;
      ztoolkit.log("Could not render slide", error);
      stage.append(
        element(doc, "p", getString("slides-view-page-failed")),
        button(doc, getString("markdown-review-retry"), () => void paintPage()),
      );
    } finally {
      if (!closed && request === pageRequest)
        stage.removeAttribute("aria-busy");
    }
  }

  async function show(page: number, blockId?: string) {
    if (closed || switching || page < 0 || page >= snapshot.deck.slides.length)
      return;
    index = page;
    await paintPage(blockId);
  }

  async function reveal({ slideId, blockId }: SlideReviewLocation) {
    const page = snapshot.deck.slides.findIndex(
      (slide) => slide.id === slideId,
    );
    if (page < 0) return;
    if (navigation.isOverview()) navigation.overview(false);
    await show(page, blockId);
    if (!blockId && !closed) stage.focus();
  }

  function keyboardPage(key: string, fullscreen: boolean): number | undefined {
    switch (key) {
      case "ArrowLeft":
        return index - 1;
      case "ArrowRight":
        return index + 1;
      case "Home":
        return 0;
      case "End":
        return snapshot.deck.slides.length - 1;
      case "ArrowUp":
      case "PageUp":
        return fullscreen ? index - 1 : undefined;
      case "ArrowDown":
      case "PageDown":
      case " ":
        return fullscreen ? index + 1 : undefined;
    }
  }

  root.addEventListener("keydown", (event) => {
    if (
      presenting ||
      event.isComposing ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof win.Element)
    )
      return;
    if (
      handleSurfaceKey(event) ||
      navigation.isOverview() ||
      event.target.closest(
        "button, a, summary, input, select, textarea, [contenteditable]",
      )
    )
      return;
    const page = keyboardPage(event.key, false);
    if (page === undefined) return;
    event.preventDefault();
    void show(page);
  });
  const stop = slidesService.subscribe(item.id, () => void refreshLatest());
  const onFocus = () => void refreshLatest();
  win.addEventListener("focus", onFocus);
  const observer = Zotero.Notifier?.registerObserver(
    {
      notify(event, _type, ids) {
        if (event === "modify" && ids.some((id) => Number(id) === item.id))
          void refreshLatest();
      },
    },
    ["item"],
    "scholar-sketch-slides-view",
  );
  showIssue();
  theme.warnIfInvalid();
  void paintPage();
  return {
    goTo: (slideId: string) => void reveal({ slideId }),
    focus: () => stage.focus(),
    needsSave: () => !!switchingWork || review.needsSave(),
    async flush() {
      await switchingWork;
      await review.flush();
    },
    async dispose() {
      if (closed) return;
      closed = true;
      stop();
      win.clearTimeout(hideControls);
      theme.dispose();
      navigation.dispose();
      sheet.dispose();
      unbindSync();
      closeFileHistory?.();
      doc.removeEventListener("fullscreenchange", presentationChanged);
      doc.removeEventListener("keydown", onPresentationKey, true);
      win.removeEventListener("focus", onFocus);
      if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer);
      root.remove();
      await switchingWork;
      await review.dispose();
    },
  };
}
