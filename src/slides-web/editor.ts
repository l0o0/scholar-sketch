import {
  SLIDES_LIMITS,
  type Slide,
  type SlideBlock,
  type SlideDeck,
} from "../modules/slides/schema";
import { SLIDE_WIDTH, slideLayout } from "../modules/slides/styles";
import type { ManuscriptCitation } from "../modules/markdown/paper/citations";
import {
  renderWebSlide,
  slideCitationIds,
} from "../modules/slides/page-render";
import { slidesWebMessages } from "./messages";

export interface SlidesWebInitial {
  deck: SlideDeck;
  revision: string;
  slideId?: string;
  editable: boolean;
  styleCss: string;
  citations?: ManuscriptCitation[];
  locale?: string;
}
export interface SlidesWebPorts {
  save(
    deck: SlideDeck,
    expectedRevision: string,
  ): Promise<{ revision: string }>;
  imageUrl(path: string): string | Promise<string>;
  loadCitations(revision: string): Promise<ManuscriptCitation[]>;
  saveDraftCopy?(json: string): Promise<boolean>;
  onSlideChange?(slideId: string): void;
  onOpenTools?(): void;
  onReload?(): void;
  openCitation?(href: string): void;
  openLink?(href: string): void;
}

const paths = {
  screen: "M3 4h18v13H3z M12 17v4 M8 21h8",
  single: "M3 5h18v14H3z",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  previous: "m14 6-6 6 6 6",
  next: "m10 6 6 6-6 6",
  play: "m7 4 13 8-13 8z",
  exit: "M9 3H4v18h5 M12 8l5 4-5 4 M8 12h13",
  pen: "m4 20 1-5L16 4l4 4L9 19z M14 6l4 4",
  save: "M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-8h8v8",
  close: "m6 6 12 12 M18 6 6 18",
  plus: "M12 4v16 M4 12h16",
  up: "m6 14 6-6 6 6",
  down: "m6 10 6 6 6-6",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 14h10l1-14 M10 10v6 M14 10v6",
  tools: "M3 5h18 M3 12h18 M3 19h18 M8 3v4 M16 10v4 M9 17v4",
};
type Icon = keyof typeof paths;

function copyDeck(deck: SlideDeck): SlideDeck {
  // Decks cross between the Zotero sandbox and the page as portable JSON.
  return JSON.parse(JSON.stringify(deck)) as SlideDeck;
}

export function mountSlidesWeb(
  root: HTMLElement,
  initial: SlidesWebInitial,
  ports: SlidesWebPorts,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const locale = initial.locale ?? win.navigator.language;
  const msg = slidesWebMessages(locale);
  const citations = new Map(
    initial.citations?.map((entry) => [entry.id, entry]),
  );
  const deck = copyDeck(initial.deck);
  let styleCss = initial.styleCss;
  let revision = initial.revision;
  let selected = Math.max(
    0,
    deck.slides.findIndex((s) => s.id === initial.slideId),
  );
  let overview = false;
  let editing = false;
  let presenting = false;
  let disposed = false;
  let generation = 0;
  let persisted = 0;
  let pendingSave: Promise<boolean> | undefined;
  let reportedSlide: string | undefined;
  let error = "";
  let copyStatus = "";
  let stageRequest = 0;
  const page = () => deck.slides[selected];

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    text = "",
  ) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function icon(name: Icon) {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("ssw-icon");
    const path = doc.createElementNS(svg.namespaceURI!, "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    return svg;
  }
  function button(
    label: string,
    click: () => void,
    glyph?: Icon,
    visible = true,
  ) {
    const node = el("button");
    node.type = "button";
    node.title = label;
    node.setAttribute("aria-label", label);
    if (glyph) node.append(icon(glyph));
    if (visible) node.append(el("span", "", label));
    node.addEventListener("click", click);
    return node;
  }
  const shell = el("div", "ssw");
  const rules = el("style", "", slideLayout);
  const top = el("header", "ssw-toolbar");
  const identity = el("div", "ssw-name");
  identity.append(icon("screen"));
  const name = el("strong", "", deck.title);
  identity.append(name);
  const views = el("div", "ssw-switch");
  const single = button(msg.single, () => changeMode(false), "single");
  const grid = button(msg.grid, () => changeMode(true), "grid");
  views.append(single, grid);
  const pager = el("div", "ssw-pager");
  const prev = button(
    msg.previous,
    () => select(selected - 1),
    "previous",
    false,
  );
  const next = button(msg.next, () => select(selected + 1), "next", false);
  const count = el("span");
  pager.append(prev, count, next);
  const edit = button(msg.edit, () => setEditor(!editing), "pen");
  const save = button(msg.save, () => void persist(), "save");
  const play = button(msg.present, () => void startShow(), "play");
  play.className = "ssw-primary";
  top.append(identity, views, pager, edit, save);
  if (ports.onOpenTools)
    top.append(button(msg.tools, ports.onOpenTools, "tools"));
  top.append(play);

  const body = el("div", "ssw-body");
  const stage = el("div", "ssw-stage");
  stage.tabIndex = -1;
  const frame = el("div", "ssw-frame");
  stage.append(frame);
  const inspector = el("aside", "ssw-inspector");
  inspector.setAttribute("aria-label", msg.editor);
  body.append(stage, inspector);
  const pages = el("nav", "ssw-pages");
  pages.setAttribute("aria-label", msg.pages);
  const notice = el("div", "ssw-notice");
  const status = el("span");
  status.setAttribute("role", "status");
  const copy = button(msg.copy, downloadDraft);
  notice.append(status, copy);
  const reload = ports.onReload && button(msg.reload, ports.onReload);
  if (reload) notice.append(reload);
  const showControls = el("div", "ssw-show-controls");
  const leave = button(msg.exit, stopShow, "exit", false);
  const showPrev = button(
    msg.previous,
    () => select(selected - 1),
    "previous",
    false,
  );
  const showNext = button(msg.next, () => select(selected + 1), "next", false);
  const showCount = el("span");
  showControls.append(showPrev, showCount, showNext, leave);
  shell.append(rules, top, body, pages, notice, showControls);
  root.replaceChildren(shell);
  doc.documentElement.lang = locale;
  type Thumb = {
    node: HTMLButtonElement;
    sheet: HTMLSpanElement;
    visible: boolean;
    painted: boolean;
    request: number;
  };
  const thumbs = new Map<string, Thumb>();
  const scale = new win.ResizeObserver((entries) => {
    for (const entry of entries) {
      (entry.target as HTMLElement).style.setProperty(
        "--ssw-scale",
        String(entry.contentRect.width / SLIDE_WIDTH),
      );
    }
  });
  scale.observe(frame);
  const visible = new win.IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.thumb!;
        const thumb = thumbs.get(id);
        if (thumb?.node !== entry.target) continue;
        thumb.visible = entry.isIntersecting;
        if (thumb.visible) {
          const slide = deck.slides.find((candidate) => candidate.id === id)!;
          void paintThumb(slide);
        }
      }
    },
    { root: pages, rootMargin: "160px" },
  );

  function draw(slide: Slide) {
    return renderWebSlide(doc, deck, slide, {
      styleCss,
      citations,
      imageUrl: ports.imageUrl,
      openCitation: ports.openCitation,
      openLink: ports.openLink,
      missingImage: msg.missingImage,
      missingCitation: msg.missingCitation,
    });
  }
  async function drawStage() {
    const request = ++stageRequest;
    try {
      const content = await draw(page());
      if (!disposed && request === stageRequest) frame.replaceChildren(content);
    } catch {
      if (!disposed && request === stageRequest)
        frame.textContent = msg.renderFailed;
    }
  }
  function title(slide: Slide) {
    const block =
      slide.blocks.find((b) => b.type === "heading") ??
      slide.blocks.find((b) => b.type === "text");
    return (
      (block && block.type !== "image" && block.text.trim()) || msg.noTitle
    );
  }
  async function paintThumb(slide: Slide) {
    const thumb = thumbs.get(slide.id);
    if (!thumb || thumb.painted) return;
    thumb.painted = true;
    const request = ++thumb.request;
    try {
      const node = await draw(slide);
      if (
        !disposed &&
        thumbs.get(slide.id) === thumb &&
        thumb.request === request
      )
        thumb.sheet.replaceChildren(node);
    } catch {
      if (!disposed && thumb.request === request)
        thumb.sheet.textContent = title(slide);
    }
  }
  function syncThumbs() {
    visible.disconnect();
    for (const thumb of thumbs.values()) scale.unobserve(thumb.sheet);
    thumbs.clear();
    pages.replaceChildren();
    deck.slides.forEach((slide, index) => {
      const sheet = el("span", "ssw-thumb-frame");
      sheet.inert = true;
      sheet.setAttribute("aria-hidden", "true");
      const number = el("span", "ssw-thumb-number", String(index + 1));
      const node = button(title(slide), () => {
        select(index);
        changeMode(false);
        stage.focus();
      });
      node.replaceChildren(sheet, number);
      node.className = "ssw-thumb";
      node.dataset.thumb = slide.id;
      pages.append(node);
      thumbs.set(slide.id, {
        node,
        sheet,
        visible: false,
        painted: false,
        request: 0,
      });
      scale.observe(sheet);
      visible.observe(node);
    });
    updatePage();
  }
  function refreshToolbar() {
    name.textContent = deck.title;
    name.title = deck.title;
    doc.title = deck.title || msg.noTitle;
    const dirty = generation !== persisted;
    edit.hidden = save.hidden = !initial.editable;
    save.disabled = !dirty || !!pendingSave;
    save.classList.toggle("ssw-unsaved", dirty);
    let stateLabel = "";
    if (!initial.editable) stateLabel = msg.readOnly;
    else if (pendingSave) stateLabel = msg.saving;
    else if (dirty) stateLabel = msg.pending;
    else if (persisted) stateLabel = msg.saved;
    status.textContent = error ? copyStatus || error : stateLabel;
    copy.hidden = !error || !dirty;
    if (reload) reload.hidden = copy.hidden;
    notice.hidden = !status.textContent || presenting;
    notice.classList.toggle("ssw-error", !!error);
    edit.setAttribute("aria-expanded", String(editing));
    single.setAttribute("aria-pressed", String(!overview));
    grid.setAttribute("aria-pressed", String(overview));
  }
  function updatePage() {
    if (reportedSlide !== page().id) {
      reportedSlide = page().id;
      ports.onSlideChange?.(reportedSlide);
    }
    const display = selected + 1 + " / " + deck.slides.length;
    count.textContent = showCount.textContent = display;
    prev.disabled = showPrev.disabled = selected === 0;
    next.disabled = showNext.disabled = selected === deck.slides.length - 1;
    for (const [id, thumb] of thumbs)
      thumb.node.setAttribute(
        "aria-current",
        id === page().id ? "page" : "false",
      );
    const active = thumbs.get(page().id);
    if (active) {
      active.node.title = title(page());
      active.node.setAttribute(
        "aria-label",
        selected + 1 + " · " + title(page()),
      );
      active.node.scrollIntoView({ block: "nearest", inline: "nearest" });
      void paintThumb(page());
    }
    void drawStage();
    refreshToolbar();
  }
  function select(index: number) {
    if (index < 0 || index >= deck.slides.length) return;
    selected = index;
    updatePage();
    if (editing) buildInspector();
  }
  function redrawDeck() {
    for (const slide of deck.slides) {
      const thumb = thumbs.get(slide.id)!;
      thumb.painted = false;
      if (thumb.visible) void paintThumb(slide);
    }
    void drawStage();
  }
  function changed(refreshPage = true) {
    copyStatus = "";
    generation++;
    if (!refreshPage) {
      refreshToolbar();
      return;
    }
    const active = thumbs.get(page().id);
    if (active) active.painted = false;
    updatePage();
  }
  function changeMode(gridView: boolean) {
    overview = gridView;
    if (overview) setEditor(false);
    shell.classList.toggle("ssw-grid-view", overview);
    refreshToolbar();
    if (overview) thumbs.get(page().id)?.node.focus();
  }
  function setEditor(open: boolean, blockId?: string) {
    if (!initial.editable && open) return;
    editing = open;
    shell.classList.toggle("ssw-editing", open);
    inspector.hidden = !open;
    if (open) {
      if (overview) changeMode(false);
      buildInspector();
      const field = Array.from(inspector.querySelectorAll("textarea")).find(
        (input) => input.dataset.block === blockId,
      );
      (field ?? inspector.querySelector<HTMLElement>("input"))?.focus();
    }
    refreshToolbar();
  }

  function field(label: string, input: HTMLElement) {
    const wrap = el("label", "ssw-field");
    wrap.append(el("span", "", label), input);
    return wrap;
  }
  function buildInspector() {
    const slide = page();
    const header = el("header", "ssw-panel-heading");
    header.append(
      el("h2", "", msg.editor),
      button(
        msg.close,
        () => {
          setEditor(false);
          edit.focus();
        },
        "close",
        false,
      ),
    );
    const controls = el("div", "ssw-page-ops");
    const addPage = button(
      msg.addSlide,
      () => {
        const id = newId("slide");
        deck.slides.splice(++selected, 0, {
          id,
          layout: "content",
          blocks: [
            { id: newId("heading"), type: "heading", text: msg.newSlide },
          ],
        });
        structuralChange();
      },
      "plus",
    );
    addPage.disabled = deck.slides.length >= SLIDES_LIMITS.slides;
    const earlier = button(
      msg.moveEarlier,
      () => movePage(-1),
      "previous",
      false,
    );
    earlier.disabled = selected === 0;
    const later = button(msg.moveLater, () => movePage(1), "next", false);
    later.disabled = selected === deck.slides.length - 1;
    const remove = button(
      msg.removeSlide,
      () => {
        if (!win.confirm(msg.removeSlideQuestion)) return;
        deck.slides.splice(selected, 1);
        selected = Math.min(selected, deck.slides.length - 1);
        structuralChange();
      },
      "trash",
      false,
    );
    remove.disabled = deck.slides.length === 1;
    controls.append(addPage, earlier, later, remove);
    const deckTitle = el("input");
    deckTitle.value = deck.title;
    deckTitle.maxLength = 300;
    deckTitle.addEventListener("input", () => {
      deck.title = deckTitle.value;
      // Every rendered footer reflects the presentation title.
      changed(false);
      redrawDeck();
    });
    const layout = el("select");
    const labels = {
      title: msg.titleLayout,
      content: msg.content,
      section: msg.section,
      "two-column": msg.columns,
      blank: msg.blank,
    };
    for (const [value, label] of Object.entries(labels)) {
      const option = el("option", "", label);
      option.value = value;
      layout.append(option);
    }
    layout.value = slide.layout;
    layout.addEventListener("change", () => {
      slide.layout = layout.value as Slide["layout"];
      changed();
    });
    inspector.replaceChildren(
      header,
      controls,
      field(msg.deckTitle, deckTitle),
      field(msg.layout, layout),
    );
    const blocks = el("section", "ssw-fields");
    blocks.setAttribute("aria-label", msg.blocks);
    for (const [index, block] of slide.blocks.entries()) {
      const row = el("div", "ssw-block-field");
      const id = "ssw-block-" + block.id;
      const label = el(
        "label",
        "",
        block.type === "heading"
          ? msg.heading
          : block.type === "text"
            ? msg.text
            : msg.caption,
      );
      label.htmlFor = id;
      const actions = el("div", "ssw-block-ops");
      const moveBlock = (offset: number) => {
        slide.blocks.splice(index, 1);
        slide.blocks.splice(index + offset, 0, block);
        changeBlocks(block.id);
      };
      const up = button(msg.moveUp, () => moveBlock(-1), "up", false);
      const down = button(msg.moveDown, () => moveBlock(1), "down", false);
      const removeBlock = button(
        msg.removeBlock,
        () => {
          if (!win.confirm(msg.removeBlockQuestion)) return;
          slide.blocks.splice(index, 1);
          changeBlocks(
            slide.blocks[Math.min(index, slide.blocks.length - 1)]?.id,
          );
        },
        "trash",
        false,
      );
      up.disabled = index === 0;
      down.disabled = index === slide.blocks.length - 1;
      actions.append(label, up, down, removeBlock);
      const input = el("textarea");
      input.id = id;
      input.dataset.block = block.id;
      input.rows = block.type === "text" ? 5 : 2;
      input.value = block.type === "image" ? (block.caption ?? "") : block.text;
      input.maxLength = SLIDES_LIMITS.text;
      input.addEventListener("input", () => {
        if (block.type === "image") block.caption = input.value;
        else block.text = input.value;
        changed();
      });
      row.append(actions, input);
      blocks.append(row);
    }
    const addBlocks = el("div", "ssw-add-blocks");
    function add(type: "text" | "heading", label: string) {
      const btn = button(
        label,
        () => {
          const block: SlideBlock = { type, id: newId(type), text: "" };
          slide.blocks.push(block);
          changeBlocks(block.id);
        },
        "plus",
      );
      btn.disabled = slide.blocks.length >= SLIDES_LIMITS.blocksPerSlide;
      return btn;
    }
    addBlocks.append(add("heading", msg.addHeading), add("text", msg.addText));
    const notes = el("textarea");
    notes.value = slide.notes ?? "";
    notes.rows = 3;
    notes.maxLength = SLIDES_LIMITS.text;
    notes.addEventListener("input", () => {
      slide.notes = notes.value;
      changed(false);
    });
    inspector.append(blocks, addBlocks, field(msg.notes, notes));
  }
  function newId(prefix: string) {
    return prefix + "-" + win.crypto.randomUUID();
  }
  function movePage(offset: number) {
    const slide = page();
    deck.slides.splice(selected, 1);
    selected += offset;
    deck.slides.splice(selected, 0, slide);
    structuralChange();
  }
  function structuralChange() {
    changed(false);
    syncThumbs();
    buildInspector();
  }
  function changeBlocks(id?: string) {
    changed();
    buildInspector();
    if (id) doc.getElementById("ssw-block-" + id)?.focus();
  }
  async function refreshNewCitations(saved: SlideDeck, at: string) {
    if (
      !saved.slides.some((s) =>
        slideCitationIds(s).some((id) => !citations.has(id)),
      )
    )
      return;
    try {
      const entries = await ports.loadCitations(at);
      if (disposed || revision !== at) return;
      for (const entry of entries) citations.set(entry.id, entry);
      redrawDeck();
    } catch {
      // The deck is saved. Unresolved references keep their visible citation key.
    }
  }
  function persist(): Promise<boolean> {
    if (pendingSave) return pendingSave;
    if (generation === persisted) return Promise.resolve(true);
    if (disposed || !initial.editable) return Promise.resolve(false);
    copyStatus = "";
    if (!deck.title.trim()) {
      error = msg.emptyTitle;
      refreshToolbar();
      return Promise.resolve(false);
    }
    error = "";
    pendingSave = writeRevision(generation).finally(() => {
      pendingSave = undefined;
      if (!disposed) refreshToolbar();
    });
    refreshToolbar();
    return pendingSave;
  }
  async function writeRevision(requested: number) {
    try {
      const snapshot = copyDeck(deck);
      const result = await ports.save(snapshot, revision);
      if (disposed) return false;
      revision = result.revision;
      persisted = requested;
      void refreshNewCitations(snapshot, revision);
      return true;
    } catch (problem) {
      if (disposed) return false;
      const code =
        problem && typeof problem === "object" && "code" in problem
          ? problem.code
          : "";
      const detail = problem instanceof Error ? problem.message : "";
      error =
        code === "WRITE_CONFLICT" || detail.includes("WRITE_CONFLICT")
          ? msg.conflict
          : msg.saveError;
      return false;
    }
  }
  async function downloadDraft() {
    if (copy.disabled) return;
    copy.disabled = true;
    const copying = generation;
    try {
      const json = JSON.stringify(deck, null, 2);
      if (ports.saveDraftCopy) {
        if (
          (await ports.saveDraftCopy(json)) &&
          !disposed &&
          copying === generation
        )
          copyStatus = msg.copySaved;
      } else {
        const object = win.URL.createObjectURL(
          new win.Blob([json], { type: "application/json" }),
        );
        const link = el("a");
        link.href = object;
        link.download = "deck.slides.json";
        link.click();
        win.setTimeout(() => win.URL.revokeObjectURL(object), 0);
      }
    } catch {
      if (!disposed && copying === generation) copyStatus = msg.copyFailed;
    } finally {
      if (!disposed) {
        copy.disabled = false;
        refreshToolbar();
      }
    }
  }
  function presentView(on: boolean) {
    presenting = on;
    shell.classList.toggle("ssw-show", on);
    showControls.hidden = !on;
    refreshToolbar();
    if (on) stage.focus();
    else play.focus();
  }
  async function startShow() {
    changeMode(false);
    presentView(true);
    if (shell.requestFullscreen) {
      try {
        await shell.requestFullscreen();
      } catch {
        /* In-tab presentation stays usable when fullscreen is unavailable. */
      }
    }
  }
  function stopShow() {
    if (doc.fullscreenElement === shell)
      void doc.exitFullscreen().catch(() => presentView(false));
    presentView(false);
  }
  function fullscreenChange() {
    if (!doc.fullscreenElement && presenting) presentView(false);
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void persist();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      if (presenting) stopShow();
      else if (editing) {
        setEditor(false);
        edit.focus();
      } else if (overview) {
        changeMode(false);
        stage.focus();
      }
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest("input,textarea,select,[contenteditable=true]")) return;
    if (!presenting && event.key.toLowerCase() === "g") changeMode(!overview);
    else if (
      ["ArrowRight", "PageDown"].includes(event.key) ||
      (presenting && event.key === " " && !target?.closest("button"))
    ) {
      event.preventDefault();
      select(selected + 1);
    } else if (["ArrowLeft", "PageUp"].includes(event.key)) {
      event.preventDefault();
      select(selected - 1);
    } else if (presenting && ["Home", "End"].includes(event.key)) {
      event.preventDefault();
      select(event.key === "Home" ? 0 : deck.slides.length - 1);
    }
  }
  stage.addEventListener("dblclick", (event) => {
    if (!presenting && !overview && initial.editable) {
      const target = event.target as HTMLElement;
      const block = target.closest<HTMLElement>("[data-block-id]");
      if (block && !target.closest("a,button"))
        setEditor(true, block.dataset.blockId);
    }
  });
  const unload = (event: BeforeUnloadEvent) => {
    if (generation !== persisted) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  doc.addEventListener("keydown", keydown);
  doc.addEventListener("fullscreenchange", fullscreenChange);
  win.addEventListener("beforeunload", unload);
  inspector.hidden = showControls.hidden = true;
  syncThumbs();
  return {
    currentSlideId: () => page().id,
    isDirty: () => generation !== persisted,
    waitForPendingSave: async () => {
      await pendingSave;
    },
    snapshotDraft: () => copyDeck(deck),
    focus: () => stage.focus(),
    selectSlide(slideId: string) {
      const index = deck.slides.findIndex((slide) => slide.id === slideId);
      if (index >= 0 && index !== selected) select(index);
    },
    setStyle(css: string) {
      if (styleCss === css) return;
      styleCss = css;
      redrawDeck();
    },
    async save(): Promise<boolean> {
      // Closing a Zotero tab must also cover edits made while a save is pending.
      while (!disposed && generation !== persisted) {
        if (!(await persist())) return false;
      }
      return !disposed;
    },
    dispose() {
      disposed = true;
      visible.disconnect();
      scale.disconnect();
      doc.removeEventListener("keydown", keydown);
      doc.removeEventListener("fullscreenchange", fullscreenChange);
      win.removeEventListener("beforeunload", unload);
      shell.remove();
    },
  };
}
