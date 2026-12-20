import { whiteboardCss } from "./helpers/whiteboard-css";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "../packages/whiteboard/node_modules/vite/dist/node/index.js";
import type { WhiteboardApp } from "../packages/whiteboard/src/whiteboard/app.tsx";

test("frames are presented in reading order and the board is left as it was", async () => {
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
    const noop = () => {};
    let changes = 0;
    await act(async () => {
      root.render(
        createElement(app.WhiteboardApp, {
          theme: "light",
          initialSnapshot: {
            version: 2,
            nodes: [
              {
                id: "second",
                kind: "frame",
                title: "Methods",
                position: { x: 0, y: 600 },
                width: 400,
                height: 300,
              },
              {
                id: "first",
                kind: "frame",
                title: "Question",
                position: { x: 500, y: 0 },
                width: 400,
                height: 300,
              },
              {
                id: "card",
                kind: "note",
                content: "Evidence",
                position: { x: 540, y: 40 },
                width: 200,
                height: 120,
                frameId: "first",
              },
            ],
            connections: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          onReady: noop,
          onChange: () => void changes++,
          onSave: noop,
          onPickAcademicSource: noop,
          onOpenItem: noop,
          onDropAcademicSources: noop,
          onRefreshZoteroNote: noop,
          onExportFile: noop,
        }),
      );
    });
    const bar = () =>
      container.querySelector(".zmd-board-presentation-bar span")?.textContent;
    const key = (name: string, init: Record<string, boolean> = {}) =>
      act(async () => {
        window.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: name,
            cancelable: true,
            bubbles: true,
            ...init,
          }),
        );
      });
    const nodes = () => container.querySelectorAll(".react-flow__node").length;
    // Select the card first, as someone would before presenting.
    const card = container.querySelector<HTMLElement>(
      '.react-flow__node[data-id="card"]',
    );
    assert.ok(card);
    await act(async () => {
      card!.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }) as unknown as Event,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.ok(card!.classList.contains("selected"), "the card is selected");
    const present = container.querySelector<HTMLButtonElement>(
      ".zmd-board-present-toggle",
    );
    assert.ok(present && !present.disabled);
    await act(async () => present!.click());
    assert.equal(bar(), "1 / 2 · Question");
    await key("ArrowRight");
    assert.equal(bar(), "2 / 2 · Methods");
    await key("ArrowRight");
    assert.equal(bar(), "2 / 2 · Methods", "the last frame stays put");
    await key("Home");
    assert.equal(bar(), "1 / 2 · Question");
    // Moving between frames only changes the view; measure after it.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const before = { nodes: nodes(), changes };
    await key("Delete");
    await key("Backspace");
    await key("z", { metaKey: true });
    await key("z", { ctrlKey: true });
    await key("d", { metaKey: true });
    const focused = (window.document.activeElement ??
      window.document.body) as unknown as EventTarget;
    await act(async () => {
      const paste = new window.Event("paste", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(paste, "clipboardData", {
        value: {
          items: [],
          files: [],
          types: ["text/plain"],
          getData: (type: string) =>
            type === "text/plain" ? "https://example.org" : "",
        },
      });
      focused.dispatchEvent(paste as unknown as Event);
    });
    assert.equal(
      nodes(),
      before.nodes,
      "board shortcuts are inert while presenting",
    );
    assert.equal(changes, before.changes, "presenting changes nothing");
    await key("Escape");
    assert.equal(container.querySelector(".zmd-board-presentation"), null);
    assert.equal(nodes(), 3, "every card is still there afterwards");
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
