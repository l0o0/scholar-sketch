import { whiteboardCss } from "./helpers/whiteboard-css";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "../packages/whiteboard/node_modules/vite/dist/node/index.js";
import type { WhiteboardApp } from "../packages/whiteboard/src/whiteboard/app.tsx";
import type * as NotePreview from "../packages/whiteboard/src/whiteboard/note-preview.tsx";

test("a Markdown note card on an ordinary board reads its note and offers editing", async () => {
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
  const root = createRoot(container);
  try {
    const app = (await server.ssrLoadModule("/src/whiteboard/app.tsx")) as {
      WhiteboardApp: typeof WhiteboardApp;
    };
    const preview = (await server.ssrLoadModule(
      "/src/whiteboard/note-preview.tsx",
    )) as typeof NotePreview;
    const noop = () => {};
    let reads = 0;
    const notes = new Map([
      ["NOTEKEY1", "# Findings\n\nEffect was small."],
      ["EMPTYKEY", ""],
    ]);
    const reader: NotePreview.NotePreviewReader = async (source) => {
      reads++;
      return notes.get(source.attachmentKey) ?? null;
    };
    const editor: NotePreview.NoteEditor = async () => ({
      status: "ok",
      markdown: "",
    });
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
          { value: reader },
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
                ],
                connections: [],
                viewport: { x: 0, y: 0, zoom: 1 },
              },
              onReady: noop,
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
    const before = reads;
    await act(async () => {
      window.dispatchEvent(new window.Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.ok(reads > before, "returning to the board reads the notes again");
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
