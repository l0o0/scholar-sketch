import { whiteboardCss } from "./helpers/whiteboard-css";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createServer } from "../packages/whiteboard/node_modules/vite/dist/node/index.js";
import type { WhiteboardApp } from "../packages/whiteboard/src/whiteboard/app.tsx";

test("the pen draws a stroke that becomes a saved ink card", async () => {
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
    const changes: { nodes: unknown[] }[] = [];
    await act(async () => {
      root.render(
        createElement(app.WhiteboardApp, {
          theme: "light",
          initialSnapshot: {
            version: 2,
            nodes: [
              {
                id: "note",
                kind: "note",
                content: "A note",
                position: { x: 200, y: 200 },
                width: 240,
                height: 140,
              },
            ],
            connections: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          onReady: noop,
          onChange: (document: { nodes: unknown[] }) => changes.push(document),
          onSave: noop,
          onPickAcademicSource: noop,
          onOpenItem: noop,
          onDropAcademicSources: noop,
          onRefreshZoteroNote: noop,
          onExportFile: noop,
        }),
      );
    });
    const host = container.querySelector(".zmd-board-host")!;
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(".zmd-board-draw-tools > button")!
        .click(),
    );
    const pen = container.querySelector<HTMLButtonElement>(
      '.zmd-board-draw-menu button[aria-label="Pen"]',
    );
    assert.ok(pen, "the pen sits with the drawing tools");
    await act(async () => pen!.click());
    assert.ok(host.classList.contains("is-pen"));
    const pane = container.querySelector(".react-flow__pane")!;
    const pointer = (type: string, x: number, y: number, target: EventTarget) =>
      act(async () => {
        target.dispatchEvent(
          new window.PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerId: 7,
            clientX: x,
            clientY: y,
          }),
        );
      });
    await pointer("pointerdown", 40, 40, pane);
    await pointer("pointermove", 80, 60, window);
    assert.ok(
      container.querySelector(".zmd-board-ink-live path")?.getAttribute("d"),
      "the stroke is previewed while drawing",
    );
    await pointer("pointermove", 120, 50, window);
    await pointer("pointerup", 120, 50, window);
    assert.equal(container.querySelector(".zmd-board-ink-live"), null);
    const ink = container.querySelector(".zmd-board-ink path");
    assert.match(ink?.getAttribute("d") ?? "", /^M8 8 /);
    assert.ok(host.classList.contains("is-pen"), "the pen stays active");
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
