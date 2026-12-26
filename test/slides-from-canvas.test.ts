import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { handleCanvasCardAction } from "../src/modules/whiteboard/card-actions.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";
import { closeSlidesViews } from "../src/modules/slides/view.ts";
import { setupSlides } from "./helpers/slides-fixture.ts";
import { renderWebSlide } from "../src/modules/slides/page-render.ts";
import { parseSlideDeck } from "../src/modules/slides/schema.ts";
import { deckFromCanvas } from "../src/modules/slides/from-canvas.ts";

const card = { position: { x: 0, y: 0 }, width: 260, height: 152 };

test("a frame and its cards keep separate Markdown boundaries and portable sources on stage", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  const doc = emptyCanvasDocument();
  doc.nodes = [
    { ...card, id: "a", kind: "frame", title: "Study" },
    { ...card, id: "b", kind: "frame", title: "Method" },
    {
      ...card,
      id: "code",
      frameId: "b",
      kind: "note",
      content: "First\n## Subheading\n~~~js\nconst n = 2;",
    },
    {
      ...card,
      id: "quote",
      frameId: "b",
      kind: "quote",
      source: {
        library: { type: "user" },
        attachmentKey: "ATTACH01",
        annotationKey: "ANNOT001",
      },
      snapshot: { text: "Later excerpt", citation: "Study, 2026" },
    },
    {
      ...card,
      id: "file",
      kind: "pdf",
      data: {
        title: "Study PDF",
        source: { library: { type: "user" }, attachmentKey: "ATTACH01" },
      },
    },
  ];
  const deck = parseSlideDeck(deckFromCanvas("Study", doc));
  assert.equal(deck.slides.length, 3);
  assert.equal(
    deck.slides[0].blocks[0].type === "heading" &&
      deck.slides[0].blocks[0].text,
    "Study",
  );
  assert.equal(deck.slides[1].blocks.length, 3);
  const opened: string[] = [];
  for (const slide of deck.slides.slice(1)) {
    const render = (live: boolean) =>
      renderWebSlide(win.document as unknown as Document, deck, slide, {
        browserLinks: false,
        openCitation: live ? (href) => opened.push(href) : undefined,
        imageUrl: () => "",
        missingImage: "",
        missingCitation: "",
      });
    const stage = await render(true);
    for (const link of stage.querySelectorAll<HTMLAnchorElement>("a"))
      link.click();
    const output = await render(false);
    assert.doesNotMatch(output.outerHTML, /zotero:|ATTACH01|ANNOT001/);
    if (slide === deck.slides[1])
      assert.match(output.textContent ?? "", /Later excerpt/);
  }
  assert.deepEqual(opened, [
    "zotero://open-pdf/library/items/ATTACH01?annotation=ANNOT001",
    "zotero://select/library/items/ATTACH01",
  ]);
});

test("indented code and image captions cannot turn the attached note source into literal code", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  for (const content of [
    "    ~~~js\n    print(7)",
    "![~~~js](assets/img.png)",
    '![](assets/img.png "Street temperatures")',
  ]) {
    const doc = emptyCanvasDocument();
    doc.nodes = [
      {
        ...card,
        kind: "note",
        id: "n",
        content,
        source: { library: { type: "user" }, noteKey: "NOTE0001" },
      },
    ];
    const deck = deckFromCanvas("Study", doc);
    const page = await renderWebSlide(
      win.document as unknown as Document,
      deck,
      deck.slides[0],
      { imageUrl: () => "", missingImage: "", missingCitation: "" },
    );
    assert.doesNotMatch(page.outerHTML, /zotero:|NOTE0001|assets\/img/);
    assert.equal(page.querySelectorAll(".zmd-slides-citation").length, 1);
    if (content.includes("Street"))
      assert.match(page.textContent ?? "", /Street temperatures/);
    if (content.startsWith("    "))
      assert.match(page.querySelector("pre")?.textContent ?? "", /~~~js/);
  }
});

test("a connected board presents only complete comparisons together and preserves dissent and sources", async (t) => {
  const strings = Object.fromEntries(
    [
      ...readFileSync(
        new URL("../addon/locale/en-US/addon.ftl", import.meta.url),
        "utf8",
      ).matchAll(/^([\w-]+) = (.+)$/gm),
    ].map((m) => ["bamboo-" + m[1], m[2]]),
  );
  const prev = Object.getOwnPropertyDescriptor(globalThis, "addon");
  Object.defineProperty(globalThis, "addon", {
    configurable: true,
    value: {
      data: {
        locale: {
          current: {
            formatMessagesSync: ([{ id }]: { id: string }[]) => [
              { value: strings[id] },
            ],
          },
        },
      },
    },
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "addon", prev);
    else Reflect.deleteProperty(globalThis, "addon");
  });
  const doc = emptyCanvasDocument();
  doc.nodes = [
    {
      ...card,
      id: "north",
      kind: "note",
      noteType: "evidence",
      content:
        "North 2.4 °C [p. 2](zotero://open-pdf/library/items/ATTACH01?page=2)",
    },
    {
      ...card,
      id: "ask",
      kind: "note",
      noteType: "question",
      content: "How much cooler?",
      position: { x: 20, y: 110 },
    },
    {
      ...card,
      id: "claim",
      kind: "note",
      noteType: "claim",
      content: "Both streets showed the same difference.",
      position: { x: 760, y: 110 },
    },
    {
      ...card,
      id: "south",
      kind: "note",
      noteType: "evidence",
      content: "South 1.1 °C",
      position: { x: 390, y: 240 },
    },
  ];
  doc.connections = [
    { id: "a", kind: "basic", source: "ask", target: "north" },
    { id: "b", kind: "basic", source: "ask", target: "south" },
    {
      id: "c",
      kind: "academic",
      relation: "contradicts",
      label: "Unequal",
      source: "south",
      target: "claim",
    },
  ];
  const deck = parseSlideDeck(deckFromCanvas("Study", doc));
  assert.match(JSON.stringify(deck.slides[0]), /How much cooler/);
  const pair = deck.slides.find((s) => s.layout === "two-column");
  assert.ok(pair);
  assert.match(JSON.stringify(pair.blocks[1]), /North 2.4/);
  assert.match(JSON.stringify(pair.blocks[2]), /South 1.1/);
  const last = JSON.stringify(deck.slides.at(-1));
  assert.match(last, /Unequal/);
  assert.match(last, /Contradicts/);
  assert.doesNotMatch(last, /ATTACH01|Both streets showed the same difference/);
  assert.equal(JSON.stringify(deck).split("ATTACH01").length, 2);
  doc.connections.push({
    id: "d",
    kind: "basic",
    source: "north",
    target: "claim",
  });
  const full = parseSlideDeck(deckFromCanvas("Study", doc));
  assert.equal(full.slides.length, 1);
  const page = full.slides[0];
  assert.equal(page.layout, "two-column");
  assert.equal(page.blocks.length, 4);
  const win = new Window();
  t.after(() => win.close());
  const output = await renderWebSlide(
    win.document as unknown as Document,
    full,
    page,
    { imageUrl: () => "", missingImage: "", missingCitation: "" },
  );
  assert.doesNotMatch(output.outerHTML, /ATTACH01|zotero:/);
  for (const content of [
    "How much cooler?",
    "North 2.4 °C",
    "p. 2",
    "South 1.1 °C",
    "Unequal",
    "Contradicts",
    "Both streets showed the same difference.",
  ])
    assert.ok(output.textContent?.includes(content), content);
  doc.connections[0].arrow = false;
  assert.ok(deckFromCanvas("Study", doc).slides.length > 1);
});

test("two unrelated questions never put their evidence on one comparison page", () => {
  const doc = emptyCanvasDocument();
  for (const id of ["North", "South"]) {
    doc.nodes.push(
      { ...card, id, kind: "note", noteType: "question", content: id + "?" },
      {
        ...card,
        id: id + "-e",
        kind: "note",
        noteType: "evidence",
        content: id + " data",
      },
    );
    doc.connections.push({
      kind: "basic",
      id: id + "-link",
      source: id,
      target: id + "-e",
    });
  }
  const deck = deckFromCanvas("Study", doc);
  const north = deck.slides.find((s) =>
    JSON.stringify(s).includes("North data"),
  );
  assert.ok(north);
  assert.doesNotMatch(JSON.stringify(north), /South data/);
});

test("small unframed cards share pages without dropping any when the card count exceeds 200", () => {
  const doc = emptyCanvasDocument();
  doc.nodes = Array.from({ length: 201 }, (_, i) => ({
    ...card,
    id: "n" + i,
    position: { x: 0, y: i * 200 },
    kind: "note",
    content: "Entry " + i,
  }));
  const deck = parseSlideDeck(deckFromCanvas("Study", doc));
  const text = deck.slides.flatMap((s) =>
    s.blocks.filter((b) => b.type === "text"),
  );
  assert.equal(text.length, 201);
  assert.match(JSON.stringify(text.at(-1)), /Entry 200/);
});

test("the outline action ignores an obsolete selection and opens the created deck in its originating library window", async (t) => {
  const f = await setupSlides(t);
  Object.assign(Zotero.Items, { get: (id: number) => f.items.get(id) });
  const board = new Zotero.Item("attachment");
  board.setField("title", "Experiment");
  board.attachmentFilename = "Experiment.canvas";
  board.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const doc = emptyCanvasDocument();
  doc.nodes = [
    {
      id: "observation",
      kind: "note",
      noteType: "evidence",
      content: "Smooth surface.",
      position: { x: 0, y: 0 },
      width: 200,
      height: 100,
    },
  ];
  const owner = new Window({ settings: { disableIframePageLoading: true } });
  const origin = owner as unknown as _ZoteroTypes.MainWindow;
  const primary = { closed: false } as _ZoteroTypes.MainWindow;
  Object.assign(Zotero, {
    getMainWindows: () => [primary, origin],
    getMainWindow: () => primary,
  });
  const opened: string[] = [];
  const selected: string[] = [];
  Object.assign(owner, {
    prompt: () => "Outline deck",
    Zotero_Tabs: {
      add({ title }: { title: string }) {
        opened.push(title);
        const container = owner.document.createElement("div");
        owner.document.body.append(container);
        return { id: "outline-slides", container };
      },
      select(id: string) {
        selected.push(id);
      },
      close() {},
    },
  });
  const prev = Object.getOwnPropertyDescriptor(globalThis, "addon");
  Object.defineProperty(globalThis, "addon", {
    configurable: true,
    value: { data: { config: { addonRef: "bamboo" } } },
  });
  t.after(async () => {
    await owner.happyDOM.close();
    if (prev) Object.defineProperty(globalThis, "addon", prev);
    else Reflect.deleteProperty(globalThis, "addon");
  });
  const session = {
    itemID: board.id,
    tabID: "outline-canvas",
    canvasId: "test",
    win: origin,
    path: "",
    title: "Experiment",
    editor: {
      requestSnapshot: async () => ({
        snapshot: doc,
        selectionState: { generation: 2, selectedNodeIds: [] },
        rev: 1,
      }),
    },
  } as unknown as WhiteboardSession;
  whiteboardRegistry.register(session);
  t.after(() => whiteboardRegistry.unregister(session.tabID));
  const messages: string[] = [];
  const create = (generation: number) =>
    handleCanvasCardAction(
      session,
      { action: "create-slides", generation },
      (msg) => messages.push(msg),
    );
  try {
    await create(1);
    assert.deepEqual(opened, []);
    await create(2);
    assert.deepEqual(messages, []);
    assert.deepEqual(opened, ["Outline deck"]);
    assert.deepEqual(selected, ["outline-slides"]);
    assert.ok(owner.document.querySelector('iframe[sandbox="allow-scripts"]'));
  } finally {
    await closeSlidesViews(origin);
  }
});
