import { slideBlockLabel } from "../../../src/modules/slides/block-text";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import { retainSlideSteps } from "../../../src/modules/slides/schema";
import { slidesWebMessages } from "./locale";
import type { SlidesInitial, SlidesPort, SlideCommit } from "./protocol";

export type SaveStatus = "saved" | "dirty" | "saving" | "failed" | "external";

// A patch already names the edited block. For whole-deck replacements, compare
// the accepted versions so unchanged slides never flash.
export function committedSlideBlocks(
  before: SlideDeck,
  after: SlideDeck,
  target: SlideCommit["target"],
) {
  const changed = new Map<string, string[]>();
  if (target?.slideId) {
    changed.set(target.slideId, target.blockId ? [target.blockId] : []);
    return changed;
  }
  const previous = new Map(
    before.slides.map((page, index) => [page.id, { page, index }]),
  );
  for (const [index, page] of after.slides.entries()) {
    const old = previous.get(page.id);
    if (
      old?.index === index &&
      JSON.stringify(old.page) === JSON.stringify(page)
    )
      continue;
    const oldBlocks = new Map(
      old?.page.blocks.map((b) => [b.id, JSON.stringify(b)]),
    );
    changed.set(
      page.id,
      page.blocks
        .filter((b) => oldBlocks.get(b.id) !== JSON.stringify(b))
        .map((b) => b.id),
    );
  }
  return changed;
}

// Page selection belongs to the edit, not to the persisted deck. Navigation
// between the edit and its undo must not change the destination of redo.
type EditPages = { before: string; after: string };
type HistoryEntry = { deck: SlideDeck; pages?: EditPages };

export class SlideEditorState {
  deck: SlideDeck;
  revision: string;
  editRev = 0;
  locked = false;
  status: SaveStatus = "saved";
  changedPages: string[];
  private readonly conflictMessage: string;
  private savedEditRev = 0;
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private group?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private writing?: Promise<void>;
  private generation = 0;
  private active = true;
  private listeners = new Set<() => void>();

  constructor(
    private port: SlidesPort,
    initial: SlidesInitial,
  ) {
    this.deck = initial.deck;
    this.revision = initial.revision;
    this.changedPages = initial.visualReviewSlideIds ?? [];
    this.conflictMessage = slidesWebMessages(initial.locale).conflict;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private notify() {
    for (const listener of this.listeners) listener();
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  get dirty() {
    return this.editRev !== this.savedEditRev;
  }
  endGroup() {
    this.group = undefined;
  }
  commit(deck: SlideDeck, group?: string, pages?: EditPages) {
    if (this.locked || deck === this.deck) return;
    if (!group || this.group !== group) {
      this.past.push({ deck: this.deck, pages });
      if (this.past.length > 100) this.past.shift();
    }
    this.group = group;
    this.future = [];
    this.change(deck);
  }
  private restore(from: HistoryEntry[], to: HistoryEntry[]) {
    if (this.locked) return;
    const entry = from.pop();
    if (!entry) return;
    to.push({ deck: this.deck, pages: entry.pages });
    this.endGroup();
    this.change(entry.deck);
    return entry.pages;
  }
  undo() {
    return this.restore(this.past, this.future)?.before;
  }
  redo() {
    return this.restore(this.future, this.past)?.after;
  }
  private change(deck: SlideDeck) {
    this.deck = deck;
    const editRev = ++this.editRev;
    void this.port
      .request("draft", { deck, editRev, expectedRevision: this.revision })
      .catch(() => {
        if (editRev === this.editRev && this.dirty && this.status === "dirty") {
          this.status = "failed";
          this.notify();
        }
      });
    clearTimeout(this.timer);
    if (this.status !== "external") {
      this.status = "dirty";
      this.timer = setTimeout(() => {
        void this.flush().catch(() => {});
      }, 800);
    }
    this.notify();
  }
  flush = async (): Promise<void> => {
    clearTimeout(this.timer);
    if (!this.dirty) return;
    if (this.status === "external")
      throw Object.assign(new Error(this.conflictMessage), {
        code: "WRITE_CONFLICT",
      });
    if (this.writing) {
      await this.writing;
      return this.flush();
    }
    const editRev = this.editRev,
      generation = this.generation;
    this.status = "saving";
    this.notify();
    this.writing = this.port
      .request("save", {
        deck: this.deck,
        expectedRevision: this.revision,
        editRev,
      })
      .then(({ revision, visualReviewSlideIds }) => {
        if (this.generation !== generation || !this.active) return;
        this.revision = revision;
        this.savedEditRev = editRev;
        if (this.status !== "external") {
          this.changedPages = visualReviewSlideIds ?? [];
          this.status = this.dirty ? "dirty" : "saved";
        }
      })
      .catch((err: unknown) => {
        if (this.generation !== generation || !this.active) return;
        if (this.status !== "external") {
          this.status =
            (err as { code?: string })?.code === "WRITE_CONFLICT"
              ? "external"
              : "failed";
        }
        throw err;
      })
      .finally(() => {
        if (this.generation !== generation) return;
        this.writing = undefined;
        this.notify();
      });
    await this.writing;
    if (this.active && this.dirty) await this.flush();
  };
  async revisionAction(action: () => Promise<void>, flushFirst = true) {
    if (this.locked) return;
    this.locked = true;
    this.notify();
    try {
      if (flushFirst) await this.flush();
      await action();
    } finally {
      this.locked = false;
      this.notify();
    }
  }
  external(revision: string, pages: string[]) {
    if (revision === this.revision) return;
    this.status = "external";
    this.changedPages = pages;
    clearTimeout(this.timer);
    this.notify();
  }
  reset(initial: SlidesInitial, expectedEditRev?: number) {
    if (expectedEditRev !== undefined && this.editRev !== expectedEditRev) {
      clearTimeout(this.timer);
      this.status = "external";
      this.changedPages = initial.visualReviewSlideIds ?? [];
      this.notify();
      return false;
    }
    ++this.generation;
    this.writing = undefined;
    clearTimeout(this.timer);
    this.deck = initial.deck;
    this.revision = initial.revision;
    this.savedEditRev = this.editRev;
    this.past = [];
    this.future = [];
    this.group = undefined;
    this.changedPages = initial.visualReviewSlideIds ?? [];
    this.status = "saved";
    this.notify();
    return true;
  }
  activate() {
    this.active = true;
  }
  dispose() {
    this.active = false;
    clearTimeout(this.timer);
    this.listeners.clear();
  }
}

export function sid() {
  // The sandboxed Zotero iframe exposes getRandomValues even with an opaque origin.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
export function pageTitle(slide: Slide, fallback: string) {
  const block =
    slide.blocks.find((b) => b.type === "heading") ??
    slide.blocks.find((b) => b.type === "text");
  return (block && slideBlockLabel(slide, block).trim()) || fallback;
}
export function replaceSlide(deck: SlideDeck, slide: Slide): SlideDeck {
  return {
    ...deck,
    slides: deck.slides.map((s) => (s.id === slide.id ? slide : s)),
  };
}
export function splitSlide(slide: Slide): [Slide, Slide] {
  const at = Math.max(1, Math.ceil(slide.blocks.length / 2));
  const first = slide.blocks.slice(0, at),
    rest = slide.blocks.slice(at);
  // A single long Markdown block can be the source of a page overflow.
  // Keep table headers and delimiters on both pages when splitting table rows.
  if (!rest.length && first.length === 1 && first[0].type === "text") {
    const block = first[0];
    const rows = block.text.split("\n");
    let left: string, right: string;
    if (
      rows.length > 3 &&
      /^\s*\|?\s*:?-{3,}/u.test(rows[1]) &&
      rows.slice(2).every((line) => line.includes("|"))
    ) {
      const cut = 2 + Math.ceil((rows.length - 2) / 2);
      left = rows.slice(0, cut).join("\n");
      right = [...rows.slice(0, 2), ...rows.slice(cut)].join("\n");
    } else {
      const text = block.text,
        mid = text.length / 2;
      const boundaries = [
        ...text.matchAll(/\n\s*\n|\n|[。！？.!?](?=\s)|\s+/gu),
      ]
        .map((m) => m.index! + m[0].length)
        .filter((i) => i > 0 && i < text.length);
      const cut = boundaries.sort(
        (a, b) => Math.abs(a - mid) - Math.abs(b - mid),
      )[0];
      left = cut === undefined ? text : text.slice(0, cut);
      right = cut === undefined ? "" : text.slice(cut);
    }
    if (right.trim()) {
      first[0] = { ...block, text: left };
      rest.push({ ...block, id: sid(), text: right });
    }
  }
  const coordinates = (blocks: Slide["blocks"]) => {
    if (!slide.placements) return {};
    const ids = new Set(blocks.map((b) => b.id));
    return {
      placements: Object.fromEntries(
        Object.entries(slide.placements).filter(([k]) => ids.has(k)),
      ),
    };
  };
  // Overlays stay on the first page, so only its build steps keep them.
  const firstSteps = retainSlideSteps(slide.steps, {
    blocks: first,
    overlays: slide.overlays,
  });
  const restSteps = retainSlideSteps(slide.steps, { blocks: rest });
  return [
    {
      ...slide,
      blocks: first,
      ...coordinates(first),
      steps: firstSteps,
    },
    {
      id: sid(),
      layout: slide.layout,
      positioning: slide.positioning,
      columnRatio: slide.columnRatio,
      blocks: rest,
      ...coordinates(rest),
      ...(restSteps ? { steps: restSteps } : {}),
    },
  ];
}
