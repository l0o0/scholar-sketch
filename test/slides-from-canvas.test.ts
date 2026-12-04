import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { handleCanvasCardAction } from "../src/modules/whiteboard/card-actions.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";
import { closeSlidesViews } from "../src/modules/slides/view.ts";
import { setupSlides } from "./helpers/slides-fixture.ts";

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
