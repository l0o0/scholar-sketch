import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import { canvasQuestionNode } from "../packages/whiteboard/src/model/questions.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { targetURI, type McpGrant } from "../src/modules/mcp/contract.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import {
  setupSlides,
  sampleDeck,
  sampleSource,
} from "./helpers/slides-fixture.ts";

test("MCP read and whole-deck write round-trip a bound deck without sending or erasing its CSS", async (t) => {
  await setupSlides(t);
  const initial = await slidesApi.create({ deck: sampleDeck });
  const bound = await slidesService.setStyle(initial.ref, {
    expectedRevision: initial.revision,
    style: {
      presetId: "scholarly",
      name: "Scholarly",
      css: ":root { --zmd-slide-accent: #123456; }",
    },
  });
  const target = { kind: "slides", ref: initial.ref } as const;
  const call = (name: string, args: Record<string, unknown> = {}) =>
    dispatchMcp(
      {
        id: "author",
        name: "Author",
        targets: [target],
        scopes: ["read", "write"],
      },
      {
        operation: "tool",
        name,
        arguments: { uri: targetURI(target), ...args },
      },
      () => {},
    );
  const read = (await call("research_read")) as {
    revision: string;
    deck: typeof sampleDeck;
    styleSummary: unknown;
  };
  assert.deepEqual(read.styleSummary, {
    presetId: "scholarly",
    name: "Scholarly",
  });
  assert.equal("style" in read.deck, false);
  assert.ok(!JSON.stringify(read).includes("--zmd-slide-"));
  await call("slides_update", {
    expectedRevision: read.revision,
    source: sampleSource,
    deck: { ...read.deck, title: "Revised title" },
  });
  const next = await slidesApi.read(initial.ref);
  assert.equal(next.deck.title, "Revised title");
  assert.deepEqual(next.deck.style, bound.deck.style);
});

test("research_read distinguishes portable slides from a damaged preview", async (t) => {
  const host = await setupSlides(t);
  const saved = await slidesApi.create({ deck: sampleDeck });
  const path = await host.item(saved.itemID).getFilePathAsync();
  const target = { kind: "slides", ref: saved.ref } as const;
  const grant: McpGrant = {
    id: "reader",
    name: "Reader",
    targets: [target],
    scopes: ["read"],
  };
  const call = () =>
    dispatchMcp(
      grant,
      {
        operation: "tool",
        name: "research_read",
        arguments: { uri: targetURI(target) },
      },
      () => {},
    );
  await fs.writeFile(path, JSON.stringify(sampleDeck));
  const portable = (await call()) as { issue: string; deck: unknown };
  assert.equal(portable.issue, "portable");
  assert.deepEqual(portable.deck, sampleDeck);
  const broken = structuredClone(sampleDeck);
  Object.assign(broken.slides[0].blocks[0], { text: { corrupt: true } });
  await fs.writeFile(path, JSON.stringify(broken));
  await assert.rejects(call(), { code: "INCOMPLETE_PACKAGE" });
});

test("a canvas grant reads saved questions and live selected cards, with synchronization reserved for writable target types", async (t) => {
  const f = await setupSlides(t);
  Object.assign(Zotero.Items, { get: (id: number) => f.items.get(id) });
  const board = new Zotero.Item("attachment");
  board.attachmentFilename = "Questions.canvas";
  board.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const doc = emptyCanvasDocument();
  doc.nodes = [
    {
      id: "evidence",
      kind: "note",
      noteType: "evidence",
      content: "Eight observations",
      position: { x: 0, y: 0 },
      width: 200,
      height: 100,
    },
    canvasQuestionNode("question", "How many?", ["evidence"], { x: 220, y: 0 }),
  ];
  const dir = Zotero.Attachments.getStorageDirectory(board).path;
  await fs.mkdir(dir, { recursive: true });
  const file = await board.getFilePathAsync();
  assert.ok(file);
  await fs.writeFile(file, serializeCanvasDocument(doc));
  const target = {
    kind: "canvas",
    ref: { library: { type: "user" }, key: board.key },
  } as const;
  const grant: McpGrant = {
    id: "board-reader",
    name: "Researcher",
    targets: [target],
    scopes: ["read", "write"],
  };
  const call = (name: string) =>
    dispatchMcp(
      grant,
      { operation: "tool", name, arguments: { uri: targetURI(target) } },
      () => {},
    );
  const card = { id: "evidence", kind: "note", text: "Eight observations" };
  const json = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(json(await call("canvas_questions")), [
    {
      id: "question",
      question: "How many?",
      nodeIds: ["evidence"],
      cards: [card],
    },
  ]);
  await assert.rejects(call("canvas_selection"), { code: "CANVAS_CHANGED" });
  await assert.rejects(call("research_finish_batch"), { code: "SCOPE_DENIED" });
  const session = {
    itemID: board.id,
    tabID: "canvas-question-test",
    canvasId: "test",
    win: { closed: false },
    path: file,
    title: "Questions",
    editor: {
      requestSnapshot: async () => ({
        snapshot: doc,
        selectionState: { selectedNodeIds: ["evidence"], generation: 4 },
        rev: 1,
      }),
    },
  } as unknown as WhiteboardSession;
  whiteboardRegistry.register(session);
  t.after(() => whiteboardRegistry.unregister(session.tabID));
  assert.deepEqual(json(await call("canvas_selection")), { cards: [card] });
});
