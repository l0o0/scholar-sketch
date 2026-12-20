import { whiteboardCss } from "./helpers/whiteboard-css";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "../packages/whiteboard/node_modules/vite/dist/node/index.js";
import { readNotePreview } from "../src/modules/whiteboard/note-preview.ts";
import type {
  WhiteboardApp,
  WhiteboardRuntime,
} from "../packages/whiteboard/src/whiteboard/app.tsx";
import type * as NotePreview from "../packages/whiteboard/src/whiteboard/note-preview.tsx";

test("Markdown cards preserve their drafts and conflict baselines across zoom and preview refreshes", async () => {
  const window = new Window({ url: "https://example.test" });
  const style = window.document.createElement("style");
  style.textContent =
    readFileSync("node_modules/@xyflow/react/dist/style.css", "utf8") +
    whiteboardCss;
  window.document.head.append(style);
  const previous = new Map<PropertyKey, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window,
    self: window,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    ResizeObserver: window.ResizeObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  const server = await createServer({
    root: "packages/whiteboard",
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true },
  });
  const container = window.document.createElement("div");
  window.document.body.append(container);
  // React DOM checks input event support when loaded.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container);
  try {
    const app = (await server.ssrLoadModule("/src/whiteboard/app.tsx")) as {
      WhiteboardApp: typeof WhiteboardApp;
    };
    const preview = (await server.ssrLoadModule(
      "/src/whiteboard/note-preview.tsx",
    )) as typeof NotePreview;
    const noop = () => {};
    let board!: WhiteboardRuntime;
    let reads = 0;
    const notes = new Map([
      ["NOTEKEY1", "# Findings\n\nEffect was small."],
      ["EMPTYKEY", ""],
    ]);
    let delayNext = false;
    let delayed: string | undefined;
    const client = preview.createNotePreviewClient((id, source) => {
      reads++;
      if (delayNext && source.attachmentKey === "NOTEKEY1") {
        delayNext = false;
        delayed = id;
        return;
      }
      void readNotePreview(source, {
        libraryID: () => 1,
        getItem: async () => ({ deleted: false }) as Zotero.Item,
        isMarkdown: () => true,
        read: async () => notes.get(source.attachmentKey) ?? null,
      }).then((markdown) => client.accept(id, markdown));
    });
    const writes: Parameters<NotePreview.NoteEditor>[0][] = [];
    const editor: NotePreview.NoteEditor = async (request) => {
      const key = request.source.attachmentKey;
      const current = notes.get(key) ?? null;
      if (request.action === "read") return { status: "ok", markdown: current };
      writes.push(request);
      if (current !== request.expected)
        return { status: "conflict", markdown: current };
      notes.set(key, request.markdown);
      return { status: "ok", markdown: request.markdown };
    };
    const card = (id: string, key: string, x: number) => ({
      id,
      kind: "attachment",
      position: { x, y: 0 },
      width: 280,
      height: 220,
      data: {
        title: `${id}.md`,
        source: { library: { type: "user" }, attachmentKey: key },
        contentType: "text/markdown",
        availability: "available",
      },
    });
    await act(async () => {
      root.render(
        createElement(
          preview.NotePreviewReaderContext.Provider,
          { value: client.read },
          createElement(
            preview.NoteEditorContext.Provider,
            { value: editor },
            createElement(app.WhiteboardApp, {
              theme: "light",
              initialSnapshot: {
                version: 2,
                nodes: [
                  card("Paper", "NOTEKEY1", 0),
                  card("Blank", "EMPTYKEY", 400),
                  card("Gone", "MISSING1", 800),
                  card("Peer", "NOTEKEY1", 1200),
                ],
                connections: [],
                viewport: { x: 0, y: 0, zoom: 1 },
              },
              onReady: (runtime: WhiteboardRuntime) => {
                board = runtime;
              },
              onChange: noop,
              onSave: noop,
              onPickAcademicSource: noop,
              onOpenItem: noop,
              onDropAcademicSources: noop,
              onRefreshZoteroNote: noop,
              onExportFile: noop,
            } as never),
          ),
        ),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const node = (id: string) =>
      container.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${id}"]`,
      )!;
    assert.ok(reads >= 3, "every mounted note card reads its note");
    assert.match(node("Paper").textContent!, /Effect was small/);
    assert.ok(
      node("Paper").querySelector(".zmd-board-note-edit-start"),
      "a read note can be edited from its card",
    );
    assert.ok(
      node("Blank").querySelector(".zmd-board-note-edit-start"),
      "an empty note can be edited too",
    );
    assert.equal(
      node("Gone").querySelector(".zmd-board-note-edit-start"),
      null,
      "a note that cannot be read offers no editor",
    );
    const focus = () =>
      act(async () => {
        window.dispatchEvent(new window.Event("focus"));
      });
    const click = (selector: string) =>
      act(async () => {
        container.querySelector<HTMLButtonElement>(selector)!.click();
      });
    const draft = () => node("Paper").querySelector("textarea");
    const type = (text: string) =>
      act(async () => {
        const area = draft()!;
        Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        )!.set!.call(area, text);
        area.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    const originalCards = board.getSnapshot().nodes;
    await click('[data-id="Paper"] .zmd-board-note-edit-start');
    const original = notes.get("NOTEKEY1");
    assert.equal(draft()?.value, original);
    await type("Unsaved");
    assert.equal(draft()?.value, "Unsaved");
    for (let i = 0; i < 6; i++) await click(".react-flow__controls-zoomout");
    assert.ok(node("Blank").querySelector(".zmd-board-card-summary"));
    await click(".react-flow__controls-zoomin");
    assert.equal(
      draft()?.value,
      "Unsaved",
      "zooming keeps an unselected draft",
    );

    const before = reads;
    notes.delete("NOTEKEY1");
    await focus();
    assert.ok(reads > before, "returning to the board reads the notes again");
    assert.equal(draft()?.value, "Unsaved", "a failed preview keeps the draft");
    assert.ok(node("Paper").querySelector('[role="alert"]'));
    notes.set("NOTEKEY1", "External revision");
    await focus();
    assert.equal(node("Paper").querySelector('[role="alert"]'), null);
    assert.equal(
      draft()?.value,
      "Unsaved",
      "a fresh preview cannot replace the draft",
    );
    assert.equal(writes.length, 0);
    assert.deepEqual(board.getSnapshot().nodes, originalCards);
    await click('[data-id="Paper"] .zmd-board-note-editor .is-primary');
    assert.deepEqual(writes, [
      {
        action: "write",
        source: { library: { type: "user" }, attachmentKey: "NOTEKEY1" },
        markdown: "Unsaved",
        expected: original,
      },
    ]);
    assert.ok(node("Paper").querySelector('[role="alert"]'));
    assert.equal(draft()?.value, "Unsaved");
    assert.equal(notes.get("NOTEKEY1"), "External revision");

    await act(async () => {
      draft()!.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      board.setSelection([]);
    });
    await click(".react-flow__controls-zoomout");
    assert.ok(
      node("Paper").querySelector(".zmd-board-card-summary"),
      "cancelling releases the card",
    );

    // A focus read started before saving must not supply the saved preview.
    await click(".react-flow__controls-zoomin");
    await click('[data-id="Paper"] .zmd-board-note-edit-start');
    await type("---\ntitle: Hidden title\n---\n\nSaved body");
    delayNext = true;
    await focus();
    assert.ok(delayed);
    const beforeSave = reads;
    await click('[data-id="Paper"] .zmd-board-note-editor .is-primary');
    assert.equal(
      reads,
      beforeSave + 1,
      "only cards for this note share a fresh read",
    );
    assert.match(node("Paper").textContent!, /Saved body/);
    await act(async () => client.accept(delayed!, "External revision"));
    for (const id of ["Paper", "Peer"]) {
      assert.match(node(id).textContent!, /Saved body/);
      assert.doesNotMatch(
        node(id).textContent!,
        /Hidden title|External revision/,
      );
    }
  } finally {
    await act(async () => root.unmount());
    await server.close();
    window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
