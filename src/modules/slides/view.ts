import { getString } from "../../utils/locale";
import type { ArtifactIdentifier } from "../artifacts/schema";
import { button, element } from "../artifacts/ui-content";
import { requestAttachmentSync } from "../attachment-sync";
import { navigateDocumentLink } from "../markdown/document-links";
import {
  forgetOpenDocument,
  rememberDocument,
  registerWorkspaceTabSerialization,
} from "../workspace-state";
import { exportSlidesPdf } from "./pdf";
import { renderSlide, renderSlideText, slideCitations } from "./render";
import { mountSlidesReview } from "./review-panel";
import type { SlideReviewLocation, SlideReviewThread } from "./review";
import type { SlideBlock } from "./schema";
import { slidesService, type SlidesSnapshot } from "./service";
import { slideLayout, viewStyle } from "./styles";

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
  const unregisterState = registerWorkspaceTabSerialization(win);
  const hooks = tabs?.tabHooks;
  if (!hooks) return unregisterState;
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
    unregisterState();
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
  const notes = element(doc, "details");
  const notesContent = element(doc, "div");
  notes.append(
    element(doc, "summary", getString("slides-view-notes")),
    notesContent,
  );
  const library = Zotero.Libraries.get(item.libraryID);
  const editable = !!(
    item.isEditable() &&
    library &&
    library.editable &&
    library.filesEditable
  );
  let snapshot = initial;
  let latest: SlidesSnapshot | undefined;
  let revisionRequest = 0;
  let pageRequest = 0;
  let closed = false;
  let switching = false;
  let exporting = false;
  let index = locateSlide(initial, preferredSlideId);
  let reviewThreads: SlideReviewThread[] = [];

  function locateSlide(deck: SlidesSnapshot, id?: string) {
    return Math.max(
      0,
      deck.deck.slides.findIndex((slide) => slide.id === id),
    );
  }

  function report(message: string) {
    if (!closed) banner.replaceChildren(doc.createTextNode(message));
  }

  const restore = button(
    doc,
    getString("slides-view-load-new"),
    () => void adoptLatest(),
  );
  function showIssue() {
    if (snapshot.issue)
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

  async function adoptLatest() {
    if (switching || !latest || closed) return;
    switching = true;
    restore.disabled = true;
    const slideId = snapshot.deck.slides[index].id;
    try {
      await review.flush();
      if (closed || !latest) return;
      snapshot = latest;
      banner.replaceChildren();
      showIssue();
      index = locateSlide(snapshot, slideId);
      await paintPage();
    } catch (error) {
      report(getString("markdown-review-save-failed"));
      banner.append(restore);
      ztoolkit.log("Could not switch slide deck with an unsaved draft", error);
    } finally {
      switching = false;
      restore.disabled = false;
    }
  }

  function decorateReview() {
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
  const reviewToggle = button(doc, getString("markdown-review-title"), () => {
    aside.hidden = !aside.hidden;
    root.classList.toggle("review-open", !aside.hidden);
    reviewToggle.setAttribute("aria-expanded", String(!aside.hidden));
    if (!aside.hidden) void review.refresh();
  });
  reviewToggle.setAttribute("aria-expanded", "false");
  const addComment = button(doc, getString("slides-view-comment"), () => {
    review.start({ anchor: { slideId: snapshot.deck.slides[index].id } }, "");
  });
  function syncReviewVisibility() {
    root.classList.toggle("review-open", !aside.hidden);
    reviewToggle.setAttribute("aria-expanded", String(!aside.hidden));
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
      );
      report(
        completed
          ? getString(attach ? "slides-view-attached" : "slides-view-exported")
          : "",
      );
    } catch (error) {
      ztoolkit.log("Could not export slide deck PDF", String(error));
      report(
        error instanceof Error &&
          [
            getString("slides-view-pdf-extension"),
            getString("slides-view-print-unavailable"),
            getString("slides-view-print-overflow"),
          ].includes(error.message)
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
    itemID: item.id,
    editable: () => editable && !snapshot.issue,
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
  aside.insertBefore(addComment, closeReview.nextSibling);
  addComment.hidden = !editable;
  toolbar.append(title, reviewToggle, packageButton, exportButton);
  if (
    editable &&
    item.parentItem &&
    Zotero.ItemTypes.getName(item.parentItem.itemTypeID) === "presentation"
  )
    toolbar.append(attachButton);
  footer.append(previous, position, next, notes);
  root.append(style, toolbar, banner, main, footer);
  host.append(root);

  async function paintPage(blockId?: string) {
    const request = ++pageRequest;
    const selected = snapshot;
    const slide = selected.deck.slides[index];
    title.textContent = selected.deck.title;
    reviewToggle.hidden = packageButton.hidden = !!selected.issue;
    addComment.hidden = !editable || !!selected.issue;
    if (selected.issue && !aside.hidden) {
      aside.hidden = true;
      syncReviewVisibility();
    }
    previous.disabled = index === 0;
    next.disabled = index === selected.deck.slides.length - 1;
    position.textContent = getString("slides-view-position", {
      args: { current: index + 1, total: selected.deck.slides.length },
    });
    stage.setAttribute("aria-busy", "true");
    stage.replaceChildren();
    const speakerNotes = slide.notes;
    notes.hidden = !speakerNotes?.trim();
    notesContent.replaceChildren();
    onLocation(slide.id, selected.deck.title);
    try {
      const citations = await slideCitations(slide);
      const controls = {
        openCitation: (href: string) => navigateDocumentLink(item, win, href),
        openLink: (href: string) => Zotero.launchURL(href),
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
                control.disabled = review.isBusy();
                return control;
              },
            }
          : {}),
      };
      const page = await renderSlide(doc, selected, slide, citations, controls);
      if (closed || request !== pageRequest) return;
      stage.replaceChildren(page);
      stage.scrollTop = 0;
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
    await show(page, blockId);
    if (!blockId && !closed) stage.focus();
  }

  root.addEventListener("keydown", (event) => {
    if (
      event.isComposing ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(event.target instanceof win.Element) ||
      event.target.closest(
        "button, a, summary, input, select, textarea, [contenteditable]",
      )
    )
      return;
    const page = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: snapshot.deck.slides.length - 1,
    }[event.key];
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
  void paintPage();
  return {
    goTo: (slideId: string) => void reveal({ slideId }),
    focus: () => stage.focus(),
    needsSave: review.needsSave,
    flush: review.flush,
    async dispose() {
      if (closed) return;
      closed = true;
      stop();
      win.removeEventListener("focus", onFocus);
      if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer);
      root.remove();
      await review.dispose();
    },
  };
}
