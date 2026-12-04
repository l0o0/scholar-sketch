import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Page, PageContext } from "../packages/slides/src/stage";
import type { Slide, SlideDeck } from "../src/modules/slides/schema";
import {
  SlideEditorState,
  splitSlide,
} from "../packages/slides/src/editor-state.ts";
import type {
  SlideDraft,
  SlidesInitial,
  SlidesPort,
} from "../packages/slides/src/protocol.ts";

const initial: SlidesInitial = {
  deck: {
    schemaVersion: 1,
    title: "Original",
    slides: [{ id: "page", layout: "content", blocks: [] }],
  },
  revision: "initial",
  editable: true,
  locale: "en-US",
  styleCss: "",
  citations: [],
  themes: [],
  defaultThemeId: "scholarly",
  pins: [],
  canAttachPdf: false,
};
function client(
  save: (draft: SlideDraft) => Promise<{ revision: string }>,
  draft: (change: SlideDraft) => void = () => {},
) {
  return new SlideEditorState(
    {
      request(op: string, input: SlideDraft) {
        if (op === "save") return save(input);
        if (op === "draft") draft(input);
        return Promise.resolve();
      },
    } as SlidesPort,
    initial,
  );
}
test("flush during an autosave writes later edits against the acknowledged revision", async (t) => {
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const published: SlideDraft[] = [],
    drafts: SlideDraft[] = [];
  const editor = client(
    async (edit) => {
      published.push(edit);
      if (published.length === 1) {
        entered.resolve();
        await release.promise;
      }
      return { revision: "saved-" + edit.editRev };
    },
    (d) => drafts.push(d),
  );
  t.after(() => editor.dispose());
  editor.commit({ ...initial.deck, title: "One" }, "title");
  await entered.promise;
  editor.commit({ ...initial.deck, title: "Two" }, "title");
  const flush = editor.flush();
  assert.deepEqual(
    drafts.map((d) => d.deck.title),
    ["One", "Two"],
  );
  release.resolve();
  await flush;
  assert.deepEqual(
    published.map(({ deck, expectedRevision }) => [
      deck.title,
      expectedRevision,
    ]),
    [
      ["One", "initial"],
      ["Two", "saved-1"],
    ],
  );
  assert.equal(editor.dirty, false);
  editor.undo();
  assert.equal(editor.deck.title, "Original");
  editor.redo();
  assert.equal(editor.deck.title, "Two");
});
test("failure preserves the latest local deck and external conflicts require an explicit reload", async (t) => {
  let fail = true;
  const writes: SlideDraft[] = [];
  const editor = client(async (d) => {
    writes.push(d);
    if (fail) throw new Error("storage unavailable");
    return { revision: "saved" };
  });
  t.after(() => editor.dispose());
  editor.commit({ ...initial.deck, title: "Unsaved" });
  await assert.rejects(editor.flush(), /storage unavailable/);
  assert.equal(editor.deck.title, "Unsaved");
  assert.equal(editor.status, "failed");
  editor.external("elsewhere", ["page"]);
  fail = false;
  await assert.rejects(editor.flush(), {
    code: "WRITE_CONFLICT",
    message: /keep a copy/i,
  });
  assert.equal(writes.length, 1);
  editor.reset({
    ...initial,
    revision: "elsewhere",
    deck: { ...initial.deck, title: "Remote" },
  });
  assert.equal(editor.deck.title, "Remote");
  assert.equal(editor.canUndo, false);
  editor.commit({ ...initial.deck, title: "Merged" });
  await editor.flush();
  assert.equal(writes[1].expectedRevision, "elsewhere");
});
test("reloading detaches the previous save while keeping later edits in a single write queue", async (t) => {
  const old = Promise.withResolvers<{ revision: string }>();
  const current = Promise.withResolvers<{ revision: string }>();
  const writes: SlideDraft[] = [];
  const editor = client(async (value) => {
    writes.push(value);
    return value.expectedRevision === "initial" ? old.promise : current.promise;
  });
  t.after(() => editor.dispose());
  editor.commit({ ...initial.deck, title: "Before reload" });
  const staleFlush = editor.flush();
  editor.reset({ ...initial, revision: "remote" });
  editor.commit({ ...initial.deck, title: "After reload" });
  const newFlush = editor.flush();
  assert.deepEqual(
    writes.map((d) => d.expectedRevision),
    ["initial", "remote"],
  );
  old.reject(
    Object.assign(new Error("Stale revision"), { code: "WRITE_CONFLICT" }),
  );
  current.resolve({ revision: "latest" });
  await Promise.all([staleFlush, newFlush]);
  assert.equal(writes.length, 2);
  assert.equal(editor.revision, "latest");
  assert.equal(editor.status, "saved");
  assert.equal(editor.deck.title, "After reload");
});
test("splitting a free slide keeps each block's own geometry and places notes and overlays only once", () => {
  const slide = {
    id: "p",
    layout: "blank" as const,
    positioning: "free" as const,
    notes: "Speaker",
    blocks: [
      { id: "a", type: "heading" as const, text: "A" },
      { id: "b", type: "text" as const, text: "B" },
    ],
    placements: {
      a: { x: 0, y: 10, width: 100 },
      b: { x: 20, y: 80, width: 200 },
    },
    overlays: [
      {
        id: "mark",
        type: "rect" as const,
        x: 15,
        y: 12,
        width: 50,
        height: 50,
      },
    ],
  };
  const [first, later] = splitSlide(slide);
  assert.deepEqual(first.placements, { a: slide.placements.a });
  assert.deepEqual(later.placements, { b: slide.placements.b });
  assert.equal(first.notes, slide.notes);
  assert.equal(later.notes, undefined);
  assert.deepEqual(first.overlays, slide.overlays);
  assert.equal(later.overlays, undefined);
});
test("an overflowing table splits into separately addressable pages and blocks in the sandboxed editor", (t) => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.getter(globalThis, "crypto", () => ({ getRandomValues }) as Crypto);
  const table =
    "| Group | N |\n| --- | ---: |\n| A | 10 |\n| B | 16 |\n| C | 30 |";
  const [first, later] = splitSlide({
    id: "table-page",
    layout: "content",
    blocks: [{ id: "cohorts", type: "text", text: table }],
  });
  assert.notEqual(first.id, later.id);
  assert.notEqual(first.blocks[0].id, later.blocks[0].id);
  assert.notEqual(later.id, later.blocks[0].id);
  assert.deepEqual(first.blocks, [
    {
      id: "cohorts",
      type: "text",
      text: table.slice(0, table.lastIndexOf("\n")),
    },
  ]);
  assert.equal(
    later.blocks[0].type === "text" && later.blocks[0].text,
    "| Group | N |\n| --- | ---: |\n| C | 30 |",
  );
});
test("a revision operation freezes edits through its flush and host reply; rejected or late snapshots keep the local deck", async (t) => {
  const write = Promise.withResolvers<{ revision: string }>(),
    reply = Promise.withResolvers<void>(),
    entered = Promise.withResolvers<void>();
  const editor = client(() => write.promise);
  t.after(() => editor.dispose());
  editor.commit({ ...initial.deck, title: "First" });
  const switching = editor.revisionAction(() => {
    entered.resolve();
    return reply.promise;
  });
  editor.commit({ ...initial.deck, title: "During flush" });
  editor.undo();
  assert.equal(editor.deck.title, "First");
  assert.equal(editor.editRev, 1);
  write.resolve({ revision: "first" });
  await entered.promise;
  editor.commit({ ...initial.deck, title: "During request" });
  assert.equal(editor.deck.title, "First");
  reply.reject(new Error("Unable to load"));
  await assert.rejects(switching, /Unable to load/);
  assert.equal(editor.locked, false);
  editor.commit({ ...initial.deck, title: "New local edits" });
  assert.equal(editor.editRev, 2);
  assert.equal(
    editor.reset({ ...initial, revision: "stale-response" }, 1),
    false,
  );
  assert.equal(editor.status, "external");
  assert.equal(editor.deck.title, "New local edits");
  assert.equal(editor.revision, "first");
  assert.equal(
    editor.reset({ ...initial, revision: "accepted-latest" }, 2),
    true,
  );
  assert.equal(editor.deck.title, "Original");
  assert.equal(editor.dirty, false);
});

test("inserting and saving a slide updates the page numbers without remounting existing thumbnail content", async (t) => {
  const win = new Window();
  const globals = {
    window: win,
    document: win.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const app = win.document.createElement("main");
  win.document.body.append(app);
  const root = createRoot(app as unknown as HTMLElement);
  const slide: Slide = {
    ...initial.deck.slides[0],
    blocks: [{ id: "heading", type: "heading", text: "Original page" }],
  };
  const writes: SlideDeck[] = [];
  const editor = client(async ({ deck }) => {
    writes.push(deck);
    return { revision: "saved" };
  });
  const options = {
    locale: "en-US",
    styleCss: "",
    citations: new Map(),
    thumbnailCache: new Map(),
    imageUrl: async () => "",
    openLink() {},
  };
  const render = () =>
    root.render(
      createElement(PageContext.Provider, {
        value: options,
        children: createElement(Page, {
          deck: editor.deck,
          slide,
          thumbnail: true,
        }),
      }),
    );
  try {
    editor.commit({ ...initial.deck, slides: [slide] });
    editor.subscribe(render);
    await act(render);
    const page = app.querySelector(".zmd-slides-page")!;
    const heading = page.querySelector("h2")!;
    assert.equal(heading.textContent, "Original page");
    assert.equal(
      page.querySelector("footer span:last-child")?.textContent,
      "01 / 01",
    );

    await act(async () => {
      editor.commit({
        ...editor.deck,
        slides: [{ id: "added", layout: "blank", blocks: [] }, slide],
      });
      await editor.flush();
    });
    assert.equal(writes.at(-1)?.slides.length, 2);
    assert.ok(
      heading.isConnected,
      "existing thumbnail content must stay mounted",
    );
    assert.equal(
      page.querySelector("footer span:last-child")?.textContent,
      "02 / 02",
    );
    assert.equal(
      page.querySelector<HTMLElement>(".zmd-slides-progress")?.style.width,
      "100%",
    );

    // Scroll a preview out of view, change the deck footer, then revisit it.
    await act(() => root.render(null));
    assert.equal(heading.isConnected, false);
    await act(() => editor.commit({ ...editor.deck, title: "Renamed deck" }));
    assert.equal(app.querySelector("h2"), heading);
    assert.equal(
      page.querySelector("footer span")?.textContent,
      "Renamed deck",
    );
  } finally {
    editor.dispose();
    await act(() => root.unmount());
    await win.happyDOM.close();
  }
});
