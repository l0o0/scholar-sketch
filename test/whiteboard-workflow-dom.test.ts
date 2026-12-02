import { defaultWhiteboardShortcuts } from "../packages/whiteboard/src/model/shortcuts.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import {
  readCanvasArtifact,
  readCanvasQuestion,
  updateCanvasArtifact,
  type CanvasArtifactAction,
  type CanvasArtifactPlacement,
} from "../packages/whiteboard/src/model/artifact.ts";
import { act, createElement } from "react";
import type { StoreCanvasFile } from "../packages/whiteboard/src/whiteboard/file-import";
import { createServer } from "../packages/whiteboard/node_modules/vite/dist/node/index.js";
import type {
  WhiteboardApp,
  WhiteboardRuntime,
} from "../packages/whiteboard/src/whiteboard/app.tsx";
import {
  canvasDocumentToFile,
  canvasFileToDocument,
} from "../packages/whiteboard/src/model/canvas-file.ts";

async function waitForWorkflow(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${description}`);
    // FileReader and React commit on separate turns. Leave each act scope so
    // React can publish the update before checking the runtime/DOM again.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

test("canvas editing keeps toolbars exclusive and preserves creation, history, and grouping", async () => {
  const window = new Window({ url: "https://example.test" });
  window.document.write(
    "<!doctype html><html><head></head><body></body></html>",
  );
  const resizeObservers = new Set<{
    callback: (entries: { target: Element }[]) => void;
    targets: Set<Element>;
  }>();
  class TestResizeObserver {
    targets = new Set<Element>();
    constructor(readonly callback: (entries: { target: Element }[]) => void) {
      resizeObservers.add(this);
    }
    observe(target: Element) {
      this.targets.add(target);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
    }
    disconnect() {
      resizeObservers.delete(this);
    }
  }
  Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
    get: () => 1024,
  });
  Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
    get: () => 768,
  });
  Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", {
    get() {
      return parseFloat(this.style.width) || 1024;
    },
  });
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", {
    get() {
      return parseFloat(this.style.height) || 768;
    },
  });
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains("zmd-board-style-bar")) {
      return new window.DOMRect(0, 0, 400, 40);
    }
    return new window.DOMRect(0, 0, 1024, 768);
  };
  const style = window.document.createElement("style");
  style.textContent =
    readFileSync("node_modules/@xyflow/react/dist/style.css", "utf8") +
    readFileSync("packages/whiteboard/src/whiteboard/board.css", "utf8");
  window.document.head.append(style);
  const previous = new Map<PropertyKey, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window,
    self: window,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    SVGElement: window.SVGElement,
    FileReader: window.FileReader,
    ResizeObserver: TestResizeObserver,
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
    server: { middlewareMode: true, hmr: false },
  });
  const container = window.document.createElement("div");
  window.document.body.append(container);
  // React's input event support must be detected after the DOM is installed.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container);
  let runtime: WhiteboardRuntime;
  let bootstrapped = false;
  const errors: string[] = [];
  const previousConsoleError = console.error;
  console.error = (...args: unknown[]) =>
    errors.push(args.map(String).join(" "));
  try {
    const app = (await server.ssrLoadModule("/src/whiteboard/app.tsx")) as {
      WhiteboardApp: typeof WhiteboardApp;
    };
    const noop = () => {};
    const exportedFiles: { format: string; text?: string }[] = [];
    const openedItems: unknown[] = [];
    const openedFiles: unknown[] = [];
    const artifactActions: CanvasArtifactAction[] = [];
    const openedSources: unknown[] = [];
    const pickedSources: [string, string][] = [];
    let pinnedPaste:
      | {
          request: import("../packages/whiteboard/src/model/protocol.ts").CanvasPinnedPaste;
          resolve(ok: boolean): void;
        }
      | undefined;
    const fileImports: { store?: StoreCanvasFile } = {};
    const revisions: number[] = [];
    await act(async () =>
      root.render(
        createElement(app.WhiteboardApp, {
          theme: "light",
          appearance: { fontFamily: "system", backgroundColor: "" },
          initialSnapshot: {
            version: 2,
            nodes: [
              {
                id: "note",
                kind: "note",
                content: "Existing",
                position: { x: 200, y: 200 },
                width: 240,
                height: 140,
              },
            ],
            connections: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
          onReady: (api) => {
            runtime = api;
            if (!bootstrapped) {
              bootstrapped = true;
              api.setTheme("dark");
              api.setAppearance({
                fontFamily: "serif",
                backgroundColor: "#123456",
              });
            }
          },
          onChange: (revision) => revisions.push(revision),
          onSave: noop,
          getFileStore: () => fileImports.store,
          onPastePins: (request) =>
            new Promise((resolve) => {
              pinnedPaste = { request, resolve };
            }),
          onPickAcademicSource: (requestId, nodeId) =>
            pickedSources.push([requestId, nodeId]),
          onOpenItem: (payload) => openedItems.push(payload),
          onOpenFile: (payload) => openedFiles.push(payload),
          onArtifactAction: (payload) => artifactActions.push(payload),
          onOpenAcademicSource: (_requestId, _nodeId, source) =>
            openedSources.push(source),
          onDropAcademicSources: noop,
          onRefreshZoteroNote: noop,
          onExportFile: (payload) => exportedFiles.push(payload),
        }),
      ),
    );
    // React Flow invokes onInit on the next timer turn after initializing pan/zoom.
    await waitForWorkflow(() => bootstrapped, "React Flow initialization");
    const boardHost = container.querySelector<HTMLElement>(".zmd-board-host")!;
    assert.equal(boardHost.style.getPropertyValue("--zmd-board-bg"), "#123456");
    assert.match(
      boardHost.style.getPropertyValue("--zmd-board-font-family"),
      /Georgia/,
    );
    assert.ok(container.querySelector(".react-flow.dark"));
    const unchanged = runtime!.getSnapshot();
    await act(async () => {
      runtime!.setTheme("light");
      runtime!.setAppearance({ fontFamily: "system", backgroundColor: "" });
    });
    assert.deepEqual(
      runtime!.getSnapshot(),
      unchanged,
      "display settings must not modify the canvas document",
    );
    assert.equal(boardHost.style.getPropertyValue("--zmd-board-bg"), "#fbfbfc");
    const pane = container.querySelector(".react-flow__pane")!;
    // OS file drags expose only the type until drop (protected data store).
    const fileTransfer = { types: ["Files"], files: [], dropEffect: "none" };
    const fileDrag = new window.Event("dragover", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(fileDrag, "dataTransfer", { value: fileTransfer });
    await act(async () => {
      pane.dispatchEvent(fileDrag);
    });
    assert.equal(fileDrag.defaultPrevented, true);
    assert.equal(fileTransfer.dropEffect, "copy");
    const dispatch = async (
      target: Element,
      type: string,
      options: Record<string, unknown> = {},
    ) => {
      await act(async () =>
        target.dispatchEvent(
          new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: 300,
            clientY: 300,
            ...options,
          }),
        ),
      );
    };
    const expectToolbar = (
      mode: "text" | "shape" | "selection",
      detailsOpen = false,
    ) => {
      assert.equal(
        container.querySelectorAll(".zmd-board-properties").length,
        detailsOpen ? 1 : 0,
        "the details panel must yield to the active editor",
      );
      assert.equal(
        container.querySelectorAll(".zmd-board-style-bar.is-text").length,
        mode === "text" ? 1 : 0,
      );
      assert.equal(
        container.querySelectorAll(".zmd-board-style-bar.is-selection").length,
        mode === "text" ? 0 : 1,
      );
    };
    const exitTextEditing = async () => {
      await act(async () =>
        container.querySelector("textarea")!.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
      expectToolbar("selection");
    };
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "click",
    );
    expectToolbar("selection");
    const selectionBar = container.querySelector<HTMLElement>(
      ".zmd-board-style-bar.is-selection",
    )!;
    const editButton = selectionBar.querySelector<HTMLButtonElement>(
      ".zmd-board-selection-edit",
    )!;
    assert.equal(editButton.getAttribute("aria-label"), "Edit body");
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "dblclick",
    );
    assert.equal(
      runtime!.getSnapshot().nodes.length,
      1,
      "editing a card must not also create a card",
    );
    assert.ok(container.querySelector("textarea"));
    expectToolbar("text");
    await exitTextEditing();
    await dispatch(
      container.querySelector<HTMLButtonElement>(".zmd-board-selection-edit")!,
      "click",
    );
    expectToolbar("text");
    await exitTextEditing();
    const detailsButton = container.querySelector<HTMLButtonElement>(
      ".zmd-board-selection-details",
    )!;
    await dispatch(detailsButton, "click");
    assert.ok(container.querySelector(".zmd-board-properties.is-expanded"));
    assert.equal(
      window.document.activeElement,
      container.querySelector(".zmd-board-properties-close"),
      "opening details must move keyboard focus into the panel",
    );
    expectToolbar("selection", true);
    await dispatch(
      container.querySelector<HTMLButtonElement>(
        ".zmd-board-properties-close",
      )!,
      "click",
    );
    assert.equal(container.querySelector(".zmd-board-properties"), null);
    assert.equal(window.document.activeElement, detailsButton);
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "dblclick",
    );
    expectToolbar("text");
    await exitTextEditing();
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "dblclick",
      { clientX: 201, clientY: 270 },
    );
    expectToolbar("shape");

    // React Flow opens the pane menu on right-button release when right-drag
    // panning is enabled, rather than on the contextmenu event itself.
    for (const type of ["mousedown", "mouseup"]) {
      await dispatch(container.querySelector(".react-flow__pane")!, type, {
        button: 2,
        clientX: 600,
        clientY: 400,
      });
    }
    const createNote = Array.from(
      container.querySelectorAll(".zmd-board-context-menu button"),
    ).find((button) => button.textContent?.trim() === "Note");
    assert.ok(
      createNote,
      container.querySelector(".zmd-board-context-menu")?.textContent ??
        "missing context menu",
    );
    await dispatch(createNote, "click");
    expectToolbar("text");
    await exitTextEditing();
    await act(async () => runtime!.undo());
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    await act(async () => runtime!.loadSnapshot(runtime!.getSnapshot()));
    const edge = window.document.createElement("div");
    edge.className = "react-flow__edge";
    pane.append(edge);
    await dispatch(edge, "dblclick");
    assert.equal(
      runtime!.getSnapshot().nodes.length,
      1,
      "edge double click must not reach blank creation",
    );
    edge.remove();
    await dispatch(pane, "dblclick", { clientX: 600, clientY: 400 });
    assert.equal(runtime!.getSnapshot().nodes.length, 2);
    assert.ok(
      container.querySelector("textarea"),
      "blank creation starts editing",
    );
    await act(async () => runtime!.undo());
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    assert.equal(container.querySelector("textarea"), null);
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "click",
    );
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "contextmenu",
    );
    const group = Array.from(
      container.querySelectorAll(".zmd-board-context-menu button"),
    ).find((button) => button.textContent?.includes("Group selection"));
    assert.ok(group, "selected card offers grouping");
    await dispatch(group, "click");
    const grouped = runtime!.getSnapshot();
    const frame = grouped.nodes.find((node) => node.kind === "frame");
    assert.ok(frame);
    const member = grouped.nodes.find((node) => node.id === "note")!;
    assert.equal("frameId" in member && member.frameId, frame.id);
    assert.deepEqual(member.position, { x: 200, y: 200 });
    await act(async () => runtime!.undo());
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    assert.ok(!("frameId" in runtime!.getSnapshot().nodes[0]!));
    await act(async () => runtime!.redo());
    assert.equal(runtime!.getSnapshot().nodes.length, 2);
    await dispatch(
      container.querySelector(`.react-flow__node[data-id="${frame.id}"]`)!,
      "contextmenu",
    );
    const ungroup = Array.from(
      container.querySelectorAll(".zmd-board-context-menu button"),
    ).find((button) => button.textContent === "Ungroup");
    assert.ok(ungroup, "frame offers explicit ungroup action");
    await dispatch(ungroup, "click");
    const ungrouped = runtime!.getSnapshot();
    assert.equal(ungrouped.nodes.length, 1);
    assert.equal(ungrouped.nodes[0].id, "note");
    assert.deepEqual(ungrouped.nodes[0].position, member.position);
    assert.ok(!("frameId" in ungrouped.nodes[0]));
    assert.deepEqual(ungrouped.connections, grouped.connections);
    await act(async () => runtime!.undo());
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      grouped.nodes,
      "one undo restores frame and membership",
    );
    const loaded = canvasFileToDocument(
      canvasDocumentToFile(runtime!.getSnapshot()),
    ).document;
    await act(async () => runtime!.loadSnapshot(loaded));
    assert.deepEqual(runtime!.getSnapshot().nodes, loaded.nodes);
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "click",
    );
    await dispatch(
      container.querySelector('.react-flow__node[data-id="note"]')!,
      "contextmenu",
    );
    const remove = Array.from(
      container.querySelectorAll(".zmd-board-context-menu button"),
    ).find((button) => button.textContent?.includes("Remove from group"));
    assert.ok(remove);
    await dispatch(remove, "click");
    assert.ok(
      !(
        "frameId" in
        runtime!.getSnapshot().nodes.find((node) => node.id === "note")!
      ),
    );
    assert.equal(
      runtime!.getSnapshot().nodes.length,
      2,
      "removing membership retains the frame and card",
    );
    const twoCardDocument = {
      version: 2 as const,
      nodes: [
        {
          id: "style-a",
          kind: "note" as const,
          content: "Style A",
          position: { x: 160, y: 180 },
          width: 220,
          height: 120,
          style: { stroke: "#111111" },
        },
        {
          id: "style-b",
          kind: "note" as const,
          content: "Style B",
          position: { x: 560, y: 180 },
          width: 320,
          height: 160,
          style: { stroke: "#222222" },
        },
      ],
      connections: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    await act(async () => runtime!.loadSnapshot(twoCardDocument));
    const styleA = container.querySelector<HTMLElement>(
      '.react-flow__node[data-id="style-a"]',
    )!;
    const styleB = container.querySelector<HTMLElement>(
      '.react-flow__node[data-id="style-b"]',
    )!;
    await dispatch(styleA, "click", { clientX: 200, clientY: 220 });
    await dispatch(styleA, "dblclick", { clientX: 161, clientY: 220 });
    expectToolbar("shape");
    const styleBar = container.querySelector<HTMLElement>(
      ".zmd-board-style-bar.is-selection",
    )!;
    const styleBarLeft = styleBar.style.left;
    await dispatch(
      styleBar.querySelector('[data-color-target="stroke"]')!,
      "click",
    );
    assert.ok(container.querySelector(".zmd-board-popover"));

    await dispatch(styleB, "click", { clientX: 600, clientY: 220 });
    const switchedStyleBar = container.querySelector<HTMLElement>(
      ".zmd-board-style-bar:not(.is-text)",
    )!;
    assert.notEqual(
      switchedStyleBar.style.left,
      styleBarLeft,
      "style toolbar anchor must follow the newly selected card",
    );
    assert.equal(
      container.querySelector(".zmd-board-popover"),
      null,
      "switching cards must reset an open color popover",
    );
    assert.equal(switchedStyleBar.querySelector('input[type="number"]'), null);
    await dispatch(
      switchedStyleBar.querySelector('[aria-label="Size and position"]')!,
      "click",
    );
    assert.deepEqual(
      Array.from(
        switchedStyleBar.querySelectorAll<HTMLInputElement>(
          'input[type="number"]',
        ),
      )
        .slice(0, 2)
        .map((input) => input.value),
      ["320", "160"],
      "geometry flyout shows the newly selected card dimensions",
    );
    const xInput = switchedStyleBar.querySelector<HTMLInputElement>(
      '[aria-label="Horizontal position"]',
    )!;
    await act(async () => {
      xInput.value = "0";
      xInput.dispatchEvent(
        new window.FocusEvent("focusout", { bubbles: true }),
      );
    });
    assert.equal(
      runtime!.getSnapshot().nodes.find((node) => node.id === "style-b")
        ?.position.x,
      0,
    );
    await dispatch(
      switchedStyleBar.querySelector('[aria-label="Line style"]')!,
      "click",
    );
    await dispatch(
      switchedStyleBar.querySelector(
        '[data-style-option][aria-label="Dashed"]',
      )!,
      "click",
    );
    const styledSnapshot = runtime!.getSnapshot();
    assert.equal(
      styledSnapshot.nodes.find((node) => node.id === "style-a")?.style?.stroke,
      "#111111",
    );
    assert.equal(
      styledSnapshot.nodes.find((node) => node.id === "style-b")?.style
        ?.strokeStyle,
      "dashed",
    );

    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Control",
          ctrlKey: true,
          bubbles: true,
        }),
      ),
    );
    await dispatch(styleA, "click", {
      clientX: 200,
      clientY: 220,
      ctrlKey: true,
    });
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keyup", {
          key: "Control",
          bubbles: true,
        }),
      ),
    );
    assert.equal(
      container.querySelectorAll(".zmd-board-style-bar.is-selection").length,
      0,
      "multi-selection must leave style mode",
    );
    const nodeBatch = container.querySelector(".zmd-board-batch-style")!;
    await dispatch(
      nodeBatch.querySelector('button[aria-haspopup="dialog"]')!,
      "click",
    );
    const beforeNodeBatch = runtime!.getSnapshot();
    const strokeSwatch = (color: string) =>
      nodeBatch.querySelector<HTMLButtonElement>(
        `button[aria-label="${color}"]`,
      )!;
    assert.equal(
      strokeSwatch("#ed5736").getAttribute("aria-pressed"),
      "false",
      "batch color starts at the first selected card's actual color",
    );
    await act(async () => strokeSwatch("#ed5736").click());
    const firstBatchNodes = runtime!.getSnapshot().nodes;
    await act(async () => strokeSwatch("#f2be45").click());
    const batchNodes = runtime!.getSnapshot().nodes;
    for (const id of ["style-a", "style-b"]) {
      assert.equal(
        batchNodes.find((node) => node.id === id)?.style?.stroke,
        "#f2be45",
      );
    }
    for (const node of beforeNodeBatch.nodes.filter(
      (node) => !["style-a", "style-b"].includes(node.id),
    )) {
      assert.deepEqual(
        batchNodes.find((current) => current.id === node.id),
        node,
        "unselected nodes remain unchanged",
      );
    }
    await act(async () => runtime!.undo());
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      firstBatchNodes,
      "a second palette color choice has its own undo entry",
    );
    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot().nodes, beforeNodeBatch.nodes);
    await dispatch(
      container.querySelector('.react-flow__node[data-id="style-a"]')!,
      "click",
    );
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Control",
          ctrlKey: true,
          bubbles: true,
        }),
      ),
    );
    await dispatch(
      container.querySelector('.react-flow__node[data-id="style-b"]')!,
      "click",
      { ctrlKey: true },
    );
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keyup", {
          key: "Control",
          bubbles: true,
        }),
      ),
    );
    const restoredBatch = container.querySelector(".zmd-board-batch-style")!;
    await dispatch(
      restoredBatch.querySelector('button[aria-haspopup="dialog"]')!,
      "click",
    );
    assert.equal(
      restoredBatch
        .querySelector<HTMLButtonElement>('button[aria-label="#ed5736"]')!
        .getAttribute("aria-pressed"),
      "false",
      "undo restores the batch color display",
    );
    // In marquee mode React Flow clears selection on pointer-up, not click.
    for (const type of ["pointerdown", "pointerup"]) {
      await act(async () =>
        container.querySelector(".react-flow__pane")!.dispatchEvent(
          new window.PointerEvent(type, {
            bubbles: true,
            isPrimary: true,
            pointerId: 1,
            pointerType: "mouse",
            button: 0,
            clientX: 900,
            clientY: 600,
          }),
        ),
      );
    }
    assert.equal(
      container.querySelectorAll(".react-flow__node.selected").length,
      0,
    );
    assert.equal(
      container.querySelectorAll(".zmd-board-style-bar.is-selection").length,
      0,
      "empty selection must leave style mode",
    );

    await dispatch(styleB, "click", { clientX: 40, clientY: 220 });
    assert.deepEqual(
      Array.from(container.querySelectorAll(".react-flow__node.selected")).map(
        (node) => node.getAttribute("data-id"),
      ),
      ["style-b"],
    );
    expectToolbar("shape");
    await dispatch(styleB, "dblclick", { clientX: 40, clientY: 240 });
    expectToolbar("text");
    await exitTextEditing();
    for (const theme of ["dark", "light", "dark"] as const) {
      await act(async () => runtime!.setTheme(theme));
      assert.ok(
        container.querySelector(`.react-flow.${theme}`),
        "native canvas controls must follow runtime theme changes",
      );
    }
    const textDocument = {
      version: 2 as const,
      nodes: [
        {
          id: "text",
          kind: "text" as const,
          position: { x: 200, y: 200 },
          width: 320,
          height: 180,
          data: { title: "Title\n第二行" },
          style: { fontSize: 24, strokeWidth: 2 },
        },
      ],
      connections: [],
      viewport: { x: 0, y: 0, zoom: 0.5 },
    };
    await act(async () => runtime!.loadSnapshot(textDocument));
    await dispatch(
      container.querySelector('.react-flow__node[data-id="text"]')!,
      "click",
      { clientX: 150, clientY: 140 },
    );
    await dispatch(
      container.querySelector('.react-flow__node[data-id="text"]')!,
      "dblclick",
      { clientX: 150, clientY: 140 },
    );
    expectToolbar("text");
    const editor = container.querySelector<HTMLElement>(".zmd-board-editor")!;
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    assert.ok(editor.closest(".react-flow__viewport"));
    assert.equal(editor.style.left, "200px");
    assert.equal(editor.style.width, "320px");
    assert.equal(editor.style.borderWidth, "2px");
    assert.equal(textarea.style.fontSize, "24px");
    assert.equal(textarea.value, "Title\n第二行");
    assert.equal(
      container.querySelector(".zmd-board-edit-measure")?.textContent,
      "Title\n第二行\u200b",
      "editor sizing must use the full multiline draft",
    );
    assert.equal(
      window.getComputedStyle(
        container.querySelector(
          ".zmd-board-card.is-text .zmd-board-card-title",
        )!,
      ).whiteSpace,
      "pre-wrap",
    );
    await exitTextEditing();
    assert.deepEqual(runtime!.getSnapshot().nodes, textDocument.nodes);
    await act(async () =>
      runtime!.loadSnapshot({
        version: 2,
        nodes: [
          {
            id: "adaptive-rect",
            kind: "rect",
            position: { x: 200, y: 200 },
            width: 480,
            height: 240,
            data: { title: "Title" },
          },
        ],
        connections: [],
        viewport: { x: 0, y: 0, zoom: 0.5 },
      }),
    );
    const adaptiveRect = container.querySelector<HTMLElement>(
      '.react-flow__node[data-id="adaptive-rect"]',
    )!;
    assert.equal(
      adaptiveRect.querySelector<HTMLElement>(".zmd-board-shape span")!.style
        .fontSize,
      "48px",
      "shape typography uses canvas dimensions independently of zoom",
    );
    await dispatch(adaptiveRect, "click", { clientX: 200, clientY: 150 });
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    expectToolbar("text");
    const shapeEditor = container.querySelector<HTMLTextAreaElement>(
      ".zmd-board-editor textarea",
    )!;
    assert.equal(shapeEditor.style.fontSize, "48px");
    const fontSizeSelect = container.querySelector<HTMLSelectElement>(
      '.zmd-board-style-bar.is-text select[aria-label="Size"]',
    )!;
    assert.equal(fontSizeSelect.value, "auto");
    assert.match(fontSizeSelect.selectedOptions[0].textContent ?? "", /48/);
    const draft = "Draft 图形";
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(shapeEditor, draft);
      shapeEditor.dispatchEvent(new window.Event("input", { bubbles: true }));
      shapeEditor.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    const chooseFontSize = async (value: string) => {
      await dispatch(fontSizeSelect, "pointerdown");
      await act(async () => {
        fontSizeSelect.value = value;
        fontSizeSelect.dispatchEvent(
          new window.Event("change", { bubbles: true }),
        );
      });
    };
    await chooseFontSize("24");
    assert.equal(shapeEditor.style.fontSize, "24px");
    assert.equal(shapeEditor.value, draft);
    assert.equal(runtime!.getSnapshot().nodes[0]?.style?.fontSize, 24);
    await chooseFontSize("auto");
    assert.equal(shapeEditor.style.fontSize, "48px");
    assert.equal(shapeEditor.value, draft);
    assert.equal(runtime!.getSnapshot().nodes[0]?.style?.fontSize, undefined);
    await exitTextEditing();
    const editedShape = runtime!.getSnapshot().nodes[0]!;
    assert.equal(editedShape.kind, "rect");
    assert.equal(editedShape.kind === "rect" && editedShape.data.title, draft);
    assert.equal(
      adaptiveRect.querySelector<HTMLElement>(".zmd-board-shape span")!.style
        .fontSize,
      "48px",
      "committing a draft keeps the same automatic size as the editor",
    );
    const reloadedShape = canvasFileToDocument(
      canvasDocumentToFile(runtime!.getSnapshot()),
    ).document.nodes[0]!;
    assert.equal(reloadedShape.style?.fontSize, undefined);
    const edgeDocument = {
      version: 2 as const,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: ["a", "b", "c"].map((id, index) => ({
        id,
        kind: "note" as const,
        position: { x: 100 + index * 300, y: 220 },
        width: 180,
        height: 120,
        content: `Endpoint ${id}`,
      })),
      connections: [
        {
          id: "edge-a",
          kind: "basic" as const,
          source: "a",
          target: "b",
          color: "#111111",
        },
        {
          id: "edge-b",
          kind: "academic" as const,
          relation: "supports" as const,
          source: "b",
          target: "c",
          color: "#222222",
          dashed: true,
          arrow: false,
        },
      ],
    };
    await act(async () => runtime!.loadSnapshot(edgeDocument));
    // Happy DOM has no layout notifications; supply the measured node handles.
    const measureObservedElements = () =>
      act(async () => {
        for (const observer of resizeObservers) {
          observer.callback(
            [...observer.targets].map((target) => ({
              target,
              contentRect: target.getBoundingClientRect(),
            })),
          );
        }
      });
    await measureObservedElements();
    const edgeElement = (id: string) =>
      container.querySelector(`[data-id="${id}"].react-flow__edge`)!;
    await dispatch(edgeElement("edge-a"), "click");
    assert.equal(
      container.querySelectorAll(".zmd-board-style-bar.is-edge").length,
      1,
      "one click exposes connection styles",
    );
    assert.equal(
      container.querySelector(".zmd-board-style-bar.is-selection"),
      null,
    );
    assert.equal(container.querySelector(".zmd-board-connection-editor"), null);
    const chooseEdgeStyle = async (label: string, option: string) => {
      await dispatch(
        container.querySelector(`.is-edge button[aria-label="${label}"]`)!,
        "click",
      );
      await dispatch(
        container.querySelector(
          `.is-edge [data-style-option][aria-label="${option}"]`,
        )!,
        "click",
      );
    };
    await chooseEdgeStyle("Arrows", "Both ends");
    await chooseEdgeStyle("Line style", "Dashed");
    let changedEdge = runtime!
      .getSnapshot()
      .connections.find((edge) => edge.id === "edge-a")!;
    assert.equal(changedEdge.arrow, true);
    assert.equal(changedEdge.startArrow, true);
    assert.equal(changedEdge.dashed, true);
    await dispatch(
      container.querySelector('button[title^="Undo ("]')!,
      "click",
    );
    assert.equal(runtime!.getSnapshot().connections[0].dashed, false);
    assert.equal(runtime!.getSnapshot().connections[0].startArrow, true);
    await dispatch(
      container.querySelector('button[title^="Redo ("]')!,
      "click",
    );
    assert.equal(runtime!.getSnapshot().connections[0].dashed, true);
    await measureObservedElements();
    await dispatch(edgeElement("edge-a"), "click");
    await dispatch(
      container.querySelector('.is-edge [aria-label="Edge color"]')!,
      "click",
    );
    assert.ok(container.querySelector('.is-edge [role="dialog"]'));
    await dispatch(edgeElement("edge-b"), "click");
    assert.equal(
      container.querySelector('.is-edge [role="dialog"]'),
      null,
      "changing the selected edge closes its old picker",
    );
    await dispatch(
      container.querySelector('.is-edge button[aria-label="Arrows"]')!,
      "click",
    );
    assert.equal(
      container
        .querySelector('.is-edge [aria-label="None"]')!
        .getAttribute("aria-pressed"),
      "true",
    );
    await dispatch(
      container.querySelector('.is-edge button[aria-label="Arrows"]')!,
      "click",
    );
    await chooseEdgeStyle("Arrows", "Reverse");
    changedEdge = runtime!
      .getSnapshot()
      .connections.find((edge) => edge.id === "edge-b")!;
    assert.equal(changedEdge.arrow, false);
    assert.equal(changedEdge.startArrow, true);
    assert.equal(
      changedEdge.kind === "academic" && changedEdge.relation,
      "supports",
    );
    assert.equal(
      runtime!.getSnapshot().connections[0].arrow,
      true,
      "editing edge B must preserve edge A",
    );
    await dispatch(
      container.querySelector('.is-edge [aria-label="Connection text"]')!,
      "click",
    );
    assert.ok(container.querySelector(".zmd-board-connection-editor"));
    assert.equal(
      container.querySelector(".zmd-board-style-bar.is-edge"),
      null,
      "label editor and style menu must be exclusive",
    );
    await act(async () =>
      container
        .querySelector(".zmd-board-connection-editor textarea")!
        .dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        ),
    );
    assert.ok(container.querySelector(".zmd-board-style-bar.is-edge"));
    const persistedEdges = runtime!.getSnapshot();
    await act(async () =>
      runtime!.loadSnapshot(
        canvasFileToDocument(canvasDocumentToFile(persistedEdges)).document,
      ),
    );
    assert.deepEqual(
      runtime!.getSnapshot().connections,
      persistedEdges.connections,
      "line style and both endpoints persist through save/reload",
    );
    await measureObservedElements();
    await dispatch(edgeElement("edge-a"), "click");
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Control",
          ctrlKey: true,
          bubbles: true,
        }),
      ),
    );
    await dispatch(edgeElement("edge-b"), "click", { ctrlKey: true });
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keyup", { key: "Control", bubbles: true }),
      ),
    );
    assert.equal(
      container.querySelector(".zmd-board-style-bar.is-edge"),
      null,
      "multi-selection must not show a toolbar for an arbitrary first edge",
    );
    const batch = container.querySelector(".zmd-board-batch-style")!;
    assert.ok(batch, "multi-selection has its own style menu");
    await dispatch(
      batch.querySelector('button[aria-haspopup="dialog"]')!,
      "click",
    );
    const batchButton = (name: string) =>
      Array.from(batch.querySelectorAll("button")).find(
        (button) =>
          button.textContent === name ||
          button.getAttribute("aria-label") === name,
      )!;
    await act(async () =>
      batch
        .querySelector<HTMLButtonElement>('button[aria-label="#ed5736"]')!
        .click(),
    );
    assert.ok(
      runtime!
        .getSnapshot()
        .connections.every((edge) => edge.color === "#ed5736"),
      "color selection immediately applies to all selected edges",
    );
    await dispatch(batchButton("Solid"), "click");
    assert.ok(runtime!.getSnapshot().connections.every((edge) => !edge.dashed));
    const beforeBatch = runtime!.getSnapshot().connections;
    await dispatch(batchButton("Both ends"), "click");
    assert.ok(
      runtime!
        .getSnapshot()
        .connections.every((edge) => edge.arrow && edge.startArrow),
      "both selected edges receive the same explicit arrows",
    );
    await act(async () => runtime!.undo());
    assert.deepEqual(
      runtime!.getSnapshot().connections,
      beforeBatch,
      "batch styling undoes in one step",
    );
    await act(async () => runtime!.redo());
    assert.ok(
      runtime!
        .getSnapshot()
        .connections.every((edge) => edge.arrow && edge.startArrow),
    );
    await act(async () => runtime!.loadSnapshot(persistedEdges));
    await dispatch(
      container.querySelector('.react-flow__node[data-id="a"]')!,
      "click",
    );
    assert.ok(container.querySelector(".zmd-board-style-bar.is-selection"));
    assert.equal(container.querySelector(".zmd-board-style-bar.is-edge"), null);
    // Native clipboard transfer into a different (empty) board must keep the
    // whole selection and its internal connections, and undo as one operation.
    await dispatch(
      container.querySelector('.react-flow__node[data-id="a"]')!,
      "click",
    );
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Control",
          ctrlKey: true,
          bubbles: true,
        }),
      ),
    );
    await dispatch(
      container.querySelector('.react-flow__node[data-id="b"]')!,
      "click",
      { ctrlKey: true },
    );
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keyup", { key: "Control", bubbles: true }),
      ),
    );
    const clipboard = new Map<string, string>();
    const clipboardEvent = async (type: string) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", {
        value: {
          setData: (type: string, value: string) => clipboard.set(type, value),
          getData: (type: string) => clipboard.get(type) || "",
        },
      });
      await act(async () => window.dispatchEvent(event));
      return event.defaultPrevented;
    };
    assert.equal(await clipboardEvent("copy"), true);
    const copied = JSON.parse(clipboard.get("text/plain")!);
    assert.equal(copied.document.nodes.length, 2);
    assert.ok(copied.document.connections.length);
    await act(async () =>
      runtime!.loadSnapshot({ version: 2, nodes: [], connections: [] }),
    );
    assert.equal(await clipboardEvent("paste"), true);
    const pasted = runtime!.getSnapshot();
    assert.equal(pasted.nodes.length, 2);
    assert.equal(pasted.connections.length, copied.document.connections.length);
    assert.ok(
      pasted.connections.every(
        (edge) =>
          pasted.nodes.some((n) => n.id === edge.source) &&
          pasted.nodes.some((n) => n.id === edge.target),
      ),
    );
    assert.ok(pasted.nodes.every((n) => !["a", "b"].includes(n.id)));
    await act(async () => runtime!.undo());
    assert.equal(runtime!.getSnapshot().nodes.length, 0);
    await act(async () => runtime!.redo());
    assert.equal(runtime!.getSnapshot().nodes.length, 2);

    const imageData = "data:image/png;base64,aGVsbG8=";
    await act(async () =>
      runtime!.loadSnapshot({
        version: 2,
        nodes: [
          {
            id: "image",
            kind: "attachment",
            position: { x: 200, y: 200 },
            width: 240,
            height: 160,
            data: {
              title: "Image",
              contentType: "image/png",
              fileData: imageData,
            },
          },
        ],
        connections: [],
      }),
    );
    const imageNode = container.querySelector<HTMLElement>(
      '.react-flow__node[data-id="image"]',
    )!;
    await act(async () => imageNode.focus());
    await dispatch(imageNode.querySelector("img")!, "click");
    const viewerClose = container.querySelector<HTMLButtonElement>(
      ".zmd-board-image-viewer-close",
    )!;
    assert.ok(viewerClose);
    assert.equal(window.document.activeElement, viewerClose);
    const previewSnapshot = runtime!.getSnapshot();
    for (const key of ["Delete", "ArrowRight", "z"]) {
      await act(async () =>
        window.document.body.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key,
            ctrlKey: key === "z",
            bubbles: true,
            cancelable: true,
          }),
        ),
      );
    }
    assert.deepEqual(
      runtime!.getSnapshot(),
      previewSnapshot,
      "preview must isolate canvas shortcuts",
    );
    assert.equal(await clipboardEvent("copy"), false);
    assert.equal(await clipboardEvent("paste"), false);
    assert.deepEqual(runtime!.getSnapshot(), previewSnapshot);
    await act(async () =>
      viewerClose.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(window.document.activeElement, viewerClose);
    await act(async () =>
      viewerClose.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(
      container.querySelector(".zmd-board-image-viewer-backdrop"),
      null,
    );
    assert.equal(window.document.activeElement, imageNode);

    const source = {
      library: { type: "user" as const },
      attachmentKey: "PDFKEY01",
    };
    for (const data of [
      { title: "PDF", image: imageData, source },
      { title: "PDF", image: imageData, attachmentID: 42, pdfPage: 3 },
    ]) {
      await act(async () =>
        runtime!.loadSnapshot({
          version: 2,
          nodes: [
            {
              id: "pdf",
              kind: "pdf",
              position: { x: 200, y: 200 },
              width: 240,
              height: 180,
              data,
            },
          ],
          connections: [],
        }),
      );
      await dispatch(
        container.querySelector('.react-flow__node[data-id="pdf"]')!,
        "contextmenu",
      );
      const open = Array.from(
        container.querySelectorAll(".zmd-board-context-menu button"),
      ).find((button) =>
        ["Open source", "Open item"].includes(button.textContent?.trim() ?? ""),
      )!;
      assert.ok(open);
      await dispatch(open, "click");
      assert.equal(
        container.querySelector(".zmd-board-image-viewer-backdrop"),
        null,
      );
    }
    assert.deepEqual(openedSources, [{ kind: "attachment", source }]);
    assert.deepEqual(openedItems, [{ attachmentID: 42, pdfPage: 3 }]);

    for (const kind of ["text", "rect", "frame", "note"] as const) {
      await act(async () =>
        runtime!.loadSnapshot({
          version: 2,
          nodes: [
            {
              id: "editable",
              kind,
              position: { x: 200, y: 200 },
              width: 240,
              height: 160,
              ...(kind === "note"
                ? { content: "" }
                : kind === "frame"
                  ? { title: "" }
                  : { data: { title: "" } }),
            } as Parameters<
              WhiteboardRuntime["loadSnapshot"]
            >[0]["nodes"][number],
          ],
          connections: [],
        }),
      );
      await dispatch(
        container.querySelector('.react-flow__node[data-id="editable"]')!,
        "click",
      );
      await dispatch(
        container.querySelector(".zmd-board-selection-edit")!,
        "click",
      );
      assert.equal(
        container.querySelector(
          '.zmd-board-style-bar [aria-label="Attach file"]',
        ),
        null,
      );
      if (kind === "frame") {
        const frameEditor = container.querySelector<HTMLElement>(
          '.zmd-board-editor[data-kind="frame"]',
        )!;
        assert.equal(window.getComputedStyle(frameEditor).paddingLeft, "35px");
        assert.equal(window.getComputedStyle(frameEditor).paddingTop, "10px");
        assert.equal(
          Number(
            container.querySelector<HTMLTextAreaElement>("textarea")!.rows,
          ),
          1,
        );
        assert.ok(container.querySelector(".zmd-board-frame-title > svg"));
      }
      const file = new window.File(["image"], "paste.png", {
        type: "image/png",
      });
      const paste = new window.Event("paste", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(paste, "clipboardData", {
        value: {
          items: [{ type: "image/png", getAsFile: () => file }],
        },
      });
      const pasteTarget =
        container.querySelector<HTMLTextAreaElement>("textarea")!;
      const beforePaste = pasteTarget.value;
      await act(async () => pasteTarget.dispatchEvent(paste));
      if (kind === "note")
        await waitForWorkflow(
          () => pasteTarget.value !== beforePaste,
          "pasted image to reach the note editor",
        );
      assert.equal(paste.defaultPrevented, kind === "note");
      const text =
        container.querySelector<HTMLTextAreaElement>("textarea")!.value;
      if (kind === "note")
        assert.match(text, /^!\[paste\.png\]\(data:image\/png;base64,/);
      else
        assert.equal(
          text,
          "",
          "plain text editors must not receive image data URLs",
        );
    }
    // A mixed file drop belongs to the targeted note and is a single undo step.
    const editingContentBeforeImport =
      container.querySelector<HTMLTextAreaElement>("textarea")!.value;
    const topFileButton = container.querySelector(
      '.zmd-board-top-island [aria-label="File"]',
    )!;
    assert.ok(topFileButton);
    await dispatch(topFileButton, "click");
    const noteFileInput =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(noteFileInput, "files", {
      configurable: true,
      value: [
        new window.File(["Hi"], "inside-note.txt", { type: "text/plain" }),
      ],
    });
    await act(async () => {
      noteFileInput.dispatchEvent(
        new window.Event("change", { bubbles: true }),
      );
    });
    await waitForWorkflow(() => {
      const note = runtime!.getSnapshot().nodes[0];
      return note.kind === "note" && !!note.attachments?.length;
    }, "selected file to reach the edited note");
    const noteWithFile = runtime!.getSnapshot().nodes[0];
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    assert.equal(
      noteWithFile.kind === "note" && noteWithFile.attachments?.[0].title,
      "inside-note.txt",
    );
    assert.equal(
      container.querySelector<HTMLTextAreaElement>("textarea")!.value,
      editingContentBeforeImport,
    );

    // Both Zotero entry points attach references to the currently edited note.
    const notePicker = container.querySelector(
      '.zmd-board-style-bar.is-text [aria-label="Add Zotero materials"]',
    )!;
    assert.ok(notePicker);
    await dispatch(notePicker, "click");
    const [referenceRequest, referenceNode] = pickedSources.at(-1)!;
    await act(async () =>
      runtime!.resolveAcademicAcquisitionBatch(
        referenceRequest,
        referenceNode,
        [
          {
            index: 0,
            acquisition: {
              kind: "literature",
              source: { library: { type: "user" }, itemKey: "ITEM1234" },
              snapshot: { title: "Paper", creators: "Author", year: "2026" },
            },
          },
          {
            index: 1,
            acquisition: {
              kind: "attachment",
              source: { library: { type: "user" }, attachmentKey: "FILE1234" },
              snapshot: {
                title: "Full text",
                filename: "stored.pdf",
                availability: "available",
              },
            },
          },
        ],
        [],
      ),
    );
    let referenced = runtime!.getSnapshot().nodes[0];
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    assert.equal(referenced.kind, "note");
    if (referenced.kind !== "note") throw new Error("Expected note");
    assert.equal(referenced.references?.length, 2);
    assert.equal(referenced.references?.[1].title, "Full text");
    assert.ok(
      container.querySelector("textarea"),
      "reference import keeps editing active",
    );
    await dispatch(
      container.querySelector(
        '.zmd-board-top-island [aria-label="Add Zotero materials"]',
      )!,
      "click",
    );
    const [cancelledRequest, cancelledNode] = pickedSources.at(-1)!;
    assert.equal(cancelledNode, referenceNode);
    await act(async () =>
      runtime!.rejectAcademicRequest(
        cancelledRequest,
        cancelledNode,
        "picker-cancelled",
      ),
    );
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    await exitTextEditing();
    await dispatch(
      container.querySelector("[data-zmd-note-reference]")!,
      "click",
    );
    assert.deepEqual(openedSources.at(-1), {
      kind: "literature",
      source: { library: { type: "user" }, itemKey: "ITEM1234" },
    });
    await act(async () => runtime!.undo());
    referenced = runtime!.getSnapshot().nodes[0];
    assert.equal(
      referenced.kind === "note" && !!referenced.references?.length,
      false,
    );

    await act(async () =>
      runtime!.loadSnapshot({
        version: 2,
        nodes: [
          {
            id: "attachment-note",
            kind: "note",
            content: "Original",
            position: { x: 200, y: 200 },
            width: 260,
            height: 180,
          },
        ],
        connections: [],
      }),
    );
    const dropFiles = async (target: Element, nodeId: string) => {
      const before = runtime!
        .getSnapshot()
        .nodes.find((node) => node.id === nodeId);
      if (before?.kind !== "note") throw new Error("Expected drop target note");
      const editor =
        target.tagName.toLowerCase() === "textarea"
          ? (target as HTMLTextAreaElement)
          : null;
      const beforeEditorValue = editor?.value;
      const event = new window.Event("drop", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "dataTransfer", {
        value: {
          types: ["Files"],
          files: [
            new window.File(["Hi"], "notes.txt", { type: "text/plain" }),
            new window.File(["image"], "chart.png", { type: "image/png" }),
          ],
        },
      });
      Object.defineProperties(event, {
        clientX: { value: 250 },
        clientY: { value: 250 },
      });
      await act(async () => target.dispatchEvent(event));
      await waitForWorkflow(() => {
        const note = runtime!
          .getSnapshot()
          .nodes.find((node) => node.id === nodeId);
        return (
          note?.kind === "note" &&
          (note.attachments?.length ?? 0) > (before.attachments?.length ?? 0) &&
          (editor
            ? editor.value !== beforeEditorValue
            : note.content !== before.content)
        );
      }, `file and image import into ${nodeId}`);
    };
    await dropFiles(
      container.querySelector('.react-flow__node[data-id="attachment-note"]')!,
      "attachment-note",
    );
    let imported = runtime!.getSnapshot().nodes[0];
    assert.equal(runtime!.getSnapshot().nodes.length, 1);
    assert.equal(imported.kind, "note");
    if (imported.kind !== "note") throw new Error("Expected note");
    assert.equal(imported.attachments?.[0].title, "notes.txt");
    assert.match(imported.content, /!\[chart\.png\]\(data:image\/png;base64,/);
    const attachmentId = imported.attachments![0].id;
    await dispatch(
      container.querySelector("[data-zmd-note-attachment]")!,
      "click",
    );
    assert.deepEqual(openedFiles.at(-1), {
      nodeId: "attachment-note",
      attachmentId,
    });
    await act(async () => runtime!.undo());
    assert.equal(runtime!.getSnapshot().nodes[0].kind, "note");
    assert.deepEqual(runtime!.getSnapshot().nodes[0], {
      id: "attachment-note",
      kind: "note",
      content: "Original",
      position: { x: 200, y: 200 },
      width: 260,
      height: 180,
    });
    await dispatch(
      container.querySelector('.react-flow__node[data-id="attachment-note"]')!,
      "click",
    );
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    await dropFiles(container.querySelector("textarea")!, "attachment-note");
    imported = runtime!.getSnapshot().nodes[0];
    assert.equal(
      runtime!.getSnapshot().nodes.length,
      1,
      "editor overlay drop must not create standalone files",
    );
    assert.equal(imported.kind, "note");
    if (imported.kind !== "note") throw new Error("Expected note");
    assert.equal(imported.attachments?.[0].title, "notes.txt");
    assert.match(
      container.querySelector<HTMLTextAreaElement>("textarea")!.value,
      /chart\.png/,
    );
    assert.ok(
      container
        .querySelector("[data-zmd-note-attachment]")
        ?.closest(".zmd-board-card-footer"),
    );
    assert.equal(
      container.querySelector(
        ".zmd-board-card-body [data-zmd-note-attachment]",
      ),
      null,
    );

    await act(async () =>
      runtime!.loadSnapshot({
        version: 2,
        nodes: [
          {
            id: "switch-a",
            kind: "note",
            content: "First",
            position: { x: 100, y: 100 },
            width: 260,
            height: 180,
          },
          {
            id: "switch-b",
            kind: "note",
            content: "Second",
            position: { x: 450, y: 100 },
            width: 260,
            height: 180,
          },
        ],
        connections: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      }),
    );
    await dispatch(container.querySelector('[data-id="switch-a"]')!, "click");
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    await dropFiles(container.querySelector("textarea")!, "switch-a");
    // No textarea blur: focus may already have moved into a floating toolbar.
    await dispatch(
      container.querySelector('[data-id="switch-b"]')!,
      "pointerdown",
    );
    await dispatch(container.querySelector('[data-id="switch-b"]')!, "click");
    assert.equal(container.querySelector(".zmd-board-style-bar.is-text"), null);
    assert.equal(container.querySelector(".zmd-board-editor"), null);
    const savedFirst = runtime!
      .getSnapshot()
      .nodes.find((node) => node.id === "switch-a")!;
    assert.equal(savedFirst.kind, "note");
    if (savedFirst.kind !== "note") throw new Error("Expected note");
    assert.match(savedFirst.content, /chart\.png/);
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    assert.equal(
      container.querySelector<HTMLTextAreaElement>("textarea")!.value,
      "Second",
    );
    assert.deepEqual(
      errors,
      [],
      "existing workflow must render without React errors",
    );
    const groupDocument = {
      version: 2 as const,
      nodes: [
        {
          id: "member-a",
          kind: "note" as const,
          content: "First",
          position: { x: 100, y: 100 },
          width: 260,
          height: 152,
        },
        {
          id: "member-b",
          kind: "note" as const,
          content: "Second",
          position: { x: 400, y: 100 },
          width: 260,
          height: 152,
        },
        {
          id: "existing-frame",
          kind: "frame" as const,
          title: "Research",
          position: { x: 600, y: 400 },
          width: 200,
          height: 160,
        },
      ],
      connections: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    const ungroupedDocument = {
      ...groupDocument,
      nodes: groupDocument.nodes.filter((node) => node.kind !== "frame"),
    };
    await act(async () => runtime!.loadSnapshot(ungroupedDocument));
    const revisionsBeforeEmptyJoin = [...revisions];
    for (const entry of ["details", "context"] as const) {
      await dispatch(container.querySelector('[data-id="member-a"]')!, "click");
      if (entry === "details") {
        await dispatch(
          container.querySelector(".zmd-board-selection-details")!,
          "click",
        );
      } else {
        await dispatch(
          container.querySelector('[data-id="member-a"]')!,
          "contextmenu",
        );
      }
      const actions = container.querySelectorAll(
        entry === "details"
          ? ".zmd-board-properties-actions button"
          : ".zmd-board-context-menu button",
      );
      await dispatch(
        Array.from(actions).find(
          (button) => button.textContent === "Join group",
        )!,
        "click",
      );
      assert.equal(
        Boolean(
          container.querySelector('[role="dialog"][aria-label="Join group"]'),
        ),
        false,
        "an empty group list must not open a blocking picker",
      );
      assert.equal(container.querySelector(".zmd-board-properties"), null);
      assert.equal(container.querySelector(".zmd-board-context-menu"), null);
      const notice = container.querySelector(
        '.zmd-board-notice[data-tone="info"]',
      );
      assert.equal(
        notice?.querySelector('[role="status"]')?.textContent,
        "Create a group first",
      );
      assert.equal(window.document.activeElement, boardHost);
      await dispatch(container.querySelector('[data-id="member-b"]')!, "click");
      assert.ok(
        container.querySelector('[data-id="member-b"].selected'),
        "the notice must leave canvas selection usable",
      );
      assert.deepEqual(runtime!.getSnapshot(), ungroupedDocument);
      assert.deepEqual(revisions, revisionsBeforeEmptyJoin);
      await dispatch(
        notice!.querySelector('button[aria-label="Close"]')!,
        "click",
      );
      assert.equal(
        container.querySelector('.zmd-board-notice[data-tone="info"]'),
        null,
      );
    }
    await act(async () => runtime!.loadSnapshot(groupDocument));
    await dispatch(container.querySelector('[data-id="member-a"]')!, "click");
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Control",
          code: "ControlLeft",
          bubbles: true,
        }),
      ),
    );
    await dispatch(container.querySelector('[data-id="member-b"]')!, "click");
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keyup", {
          key: "Control",
          code: "ControlLeft",
          bubbles: true,
        }),
      ),
    );
    const selectedBeforeJoin = Array.from(
      container.querySelectorAll(".react-flow__node.selected"),
      (node) => node.getAttribute("data-id"),
    );
    assert.deepEqual(selectedBeforeJoin.sort(), ["member-a", "member-b"]);
    await dispatch(
      container.querySelector('[data-id="member-a"]')!,
      "contextmenu",
    );
    await dispatch(
      Array.from(
        container.querySelectorAll(".zmd-board-context-menu button"),
      ).find((button) => button.textContent === "Join group")!,
      "click",
    );
    assert.ok(
      container.querySelector('[role="dialog"][aria-label="Join group"]'),
    );
    assert.ok(
      container.querySelector('[data-id="existing-frame"].is-group-target'),
      "keyboard focus previews the target frame",
    );
    await dispatch(
      container.querySelector('[data-group-choice="existing-frame"]')!,
      "click",
    );
    const joinedExistingGroup = runtime!.getSnapshot();
    for (const id of ["member-a", "member-b"]) {
      const member = joinedExistingGroup.nodes.find((node) => node.id === id)!;
      assert.equal(member.kind !== "frame" && member.frameId, "existing-frame");
      assert.deepEqual(
        member.position,
        groupDocument.nodes.find((node) => node.id === id)!.position,
      );
    }
    assert.deepEqual(
      Array.from(
        container.querySelectorAll(".react-flow__node.selected"),
        (node) => node.getAttribute("data-id"),
      ).sort(),
      selectedBeforeJoin,
    );
    assert.match(
      container.querySelector('[role="status"]')!.textContent!,
      /Joined Research/,
    );
    await act(async () => runtime!.undo());
    assert.deepEqual(
      runtime!.getSnapshot(),
      groupDocument,
      "joining the existing group undoes as one operation",
    );
    await act(async () => runtime!.setEditable(false));
    await dispatch(
      container.querySelector('[data-id="member-a"]')!,
      "contextmenu",
    );
    const readonlyJoin = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        ".zmd-board-context-menu button",
      ),
    ).find((button) => button.textContent === "Join group")!;
    assert.equal(readonlyJoin.disabled, true);
    await dispatch(readonlyJoin, "click");
    assert.equal(
      container.querySelector(".zmd-board-group-picker-backdrop"),
      null,
    );
    await act(async () => runtime!.setEditable(true));

    const quoteDocument = {
      version: 2 as const,
      nodes: [
        {
          id: "quote",
          kind: "quote" as const,
          position: { x: 100, y: 100 },
          width: 280,
          height: 192,
          source: {
            library: { type: "user" as const },
            itemKey: "PAPER123",
            attachmentKey: "PDF12345",
            annotationKey: "QUOTE123",
          },
          snapshot: { text: "A useful finding", citation: "Smith 2026" },
        },
      ],
      connections: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    await act(async () => runtime!.loadSnapshot(quoteDocument));
    await dispatch(
      container.querySelector('[data-id="quote"]')!,
      "contextmenu",
    );
    await dispatch(
      Array.from(
        container.querySelectorAll(".zmd-board-context-menu button"),
      ).find((button) => button.textContent === "Create a viewpoint")!,
      "click",
    );
    const fromQuote = runtime!.getSnapshot();
    assert.equal(fromQuote.nodes.length, 2);
    const viewpoint = fromQuote.nodes.find((node) => node.id !== "quote")!;
    assert.equal(viewpoint.kind, "note");
    if (viewpoint.kind !== "note") throw new Error("Expected viewpoint note");
    assert.equal(viewpoint.noteType, "claim");
    assert.equal(viewpoint.references?.[0].source.itemKey, "PAPER123");
    assert.equal(
      fromQuote.connections[0].kind,
      "basic",
      "a user's interpretation must not be classified automatically",
    );
    assert.equal(
      container.querySelector<HTMLTextAreaElement>(
        ".zmd-board-editor textarea",
      )!.value,
      "",
    );
    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot(), quoteDocument);

    const continuationDocument = {
      version: 2 as const,
      nodes: [groupDocument.nodes[0]],
      connections: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    await act(async () => runtime!.loadSnapshot(continuationDocument));
    const pointHit = window.document.elementFromPoint;
    window.document.elementFromPoint = () => pane;
    try {
      const dragFromHandle = async (
        cancel: boolean | "blur" | "pointercancel" | "touchcancel" = false,
        touch = false,
      ) => {
        const handle = container.querySelector(
          '[data-id="member-a"] .react-flow__handle-right',
        )!;
        if (touch) {
          for (const [target, type, x, y] of [
            [handle, "touchstart", 360, 176],
            [pane, "touchmove", 640, 390],
            [handle, "touchend", 640, 390],
          ] as const) {
            const event = new window.Event(type, {
              bubbles: true,
              cancelable: true,
            });
            Object.defineProperties(event, {
              touches: {
                value: type === "touchend" ? [] : [{ clientX: x, clientY: y }],
              },
              changedTouches: { value: [{ clientX: x, clientY: y }] },
            });
            await act(async () => target.dispatchEvent(event));
          }
        } else {
          await dispatch(handle, "mousedown", {
            button: 0,
            buttons: 1,
            clientX: 360,
            clientY: 176,
          });
          await dispatch(pane, "mousemove", {
            buttons: 1,
            clientX: 640,
            clientY: 390,
          });
          if (cancel === true)
            await act(async () =>
              window.dispatchEvent(
                new window.KeyboardEvent("keydown", {
                  key: "Escape",
                  bubbles: true,
                }),
              ),
            );
          else if (cancel)
            await act(async () =>
              (cancel === "blur" ? window : pane).dispatchEvent(
                new window.Event(cancel, { bubbles: true }),
              ),
            );
          await dispatch(pane, "mouseup", {
            button: 0,
            clientX: 640,
            clientY: 390,
          });
        }
      };
      await act(async () => {
        await dragFromHandle();
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      const continued = runtime!.getSnapshot();
      assert.equal(continued.nodes.length, 2);
      assert.equal(continued.connections.length, 1);
      assert.equal(continued.connections[0].source, "member-a");
      assert.equal(continued.connections[0].sourceHandle, "right");
      assert.ok(
        container.querySelector(".zmd-board-editor textarea"),
        "handle continuation immediately accepts input",
      );
      await act(async () => runtime!.undo());
      assert.deepEqual(
        runtime!.getSnapshot(),
        continuationDocument,
        "the new card and connection undo together",
      );
      await act(async () => {
        await dragFromHandle(true);
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      assert.deepEqual(
        runtime!.getSnapshot(),
        continuationDocument,
        "Escape cancels continuation without an undo entry",
      );
      for (const cancel of ["blur", "pointercancel", "touchcancel"] as const) {
        await act(async () => {
          await dragFromHandle(cancel);
        });
        assert.deepEqual(
          runtime!.getSnapshot(),
          continuationDocument,
          `${cancel} cannot finish an old continuation later`,
        );
      }
      await act(async () => {
        await dragFromHandle(false, true);
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      assert.equal(
        runtime!.getSnapshot().nodes.length,
        2,
        "touchend uses changedTouches and the actual drop hit",
      );
      await act(async () => runtime!.undo());
      assert.deepEqual(runtime!.getSnapshot(), continuationDocument);
      const reconnectDocument = {
        ...continuationDocument,
        nodes: [
          groupDocument.nodes[0],
          groupDocument.nodes[1],
          {
            ...groupDocument.nodes[1],
            id: "member-c",
            position: { x: 700, y: 100 },
          },
        ],
        connections: [
          {
            id: "reconnect-edge",
            kind: "basic" as const,
            source: "member-a",
            target: "member-b",
            sourceHandle: "right",
            targetHandle: "left",
            arrow: true,
            color: "#9ca3af",
            dashed: false,
          },
        ],
      };
      await act(async () => runtime!.loadSnapshot(reconnectDocument));
      await measureObservedElements();
      window.document.elementFromPoint = () =>
        container.querySelector(
          '[data-id="member-c"] .react-flow__handle-left',
        )!;
      for (const cancel of ["Escape", "readonly", "snapshot"] as const) {
        const anchor = container.querySelector(
          '[data-id="reconnect-edge"] .react-flow__edgeupdater-target',
        )!;
        assert.ok(anchor);
        await dispatch(anchor, "mousedown", {
          button: 0,
          buttons: 1,
          clientX: 400,
          clientY: 176,
        });
        await dispatch(pane, "mousemove", {
          buttons: 1,
          clientX: 700,
          clientY: 176,
        });
        if (cancel === "Escape")
          await act(async () =>
            window.dispatchEvent(
              new window.KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
              }),
            ),
          );
        if (cancel === "readonly")
          await act(async () => runtime!.setEditable(false));
        if (cancel === "snapshot")
          await act(async () => runtime!.loadSnapshot(reconnectDocument));
        await dispatch(pane, "mouseup", {
          button: 0,
          clientX: 700,
          clientY: 176,
        });
        assert.deepEqual(
          runtime!.getSnapshot(),
          reconnectDocument,
          `${cancel} prevents native reconnection from modifying the document`,
        );
        await act(async () => runtime!.setEditable(true));
      }
      const anchor = container.querySelector(
        '[data-id="reconnect-edge"] .react-flow__edgeupdater-target',
      )!;
      await dispatch(anchor, "mousedown", {
        button: 0,
        buttons: 1,
        clientX: 400,
        clientY: 176,
      });
      await dispatch(pane, "mousemove", {
        buttons: 1,
        clientX: 700,
        clientY: 176,
      });
      await dispatch(pane, "mouseup", {
        button: 0,
        clientX: 700,
        clientY: 176,
      });
      assert.equal(
        runtime!.getSnapshot().connections[0].target,
        "member-c",
        "the same native drag succeeds when not canceled",
      );
      await act(async () => runtime!.undo());
      assert.deepEqual(runtime!.getSnapshot(), reconnectDocument);
      await act(async () =>
        runtime!.loadSnapshot({ ...reconnectDocument, connections: [] }),
      );
      window.document.elementFromPoint = () =>
        container.querySelector('[data-id="member-b"]')!;
      await act(async () => dragFromHandle());
      assert.equal(
        runtime!.getSnapshot().nodes.length,
        3,
        "dropping onto an existing card body cannot create a continuation",
      );
      assert.equal(runtime!.getSnapshot().connections.length, 0);
    } finally {
      window.document.elementFromPoint = pointHit;
    }
    const exportDocument: Parameters<WhiteboardRuntime["loadSnapshot"]>[0] = {
      version: 2,
      nodes: [
        {
          id: "export-group",
          kind: "frame",
          title: "Methods",
          position: { x: 0, y: 0 },
          width: 700,
          height: 800,
        },
        {
          id: "export-a",
          kind: "note",
          badge: "First",
          content: "Evidence A\nCurrent draft",
          frameId: "export-group",
          position: { x: 40, y: 70 },
          width: 220,
          height: 160,
        },
        {
          id: "export-b",
          kind: "note",
          badge: "Second",
          content: "Evidence B",
          frameId: "export-group",
          position: { x: 340, y: 70 },
          width: 220,
          height: 160,
        },
        {
          id: "export-outside",
          kind: "note",
          content: "Outside note",
          position: { x: 900, y: 70 },
          width: 220,
          height: 160,
        },
      ],
      connections: [],
    };
    await act(async () => runtime!.loadSnapshot(exportDocument));
    await act(async () =>
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "f",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    const searchInput = container.querySelector<HTMLInputElement>(
      ".zmd-board-search input",
    )!;
    assert.ok(searchInput, "Ctrl+F opens the production search panel");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!.call(searchInput, "Evidence");
      searchInput.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    const searchResults = container.querySelectorAll<HTMLElement>(
      '.zmd-board-search [role="option"]',
    );
    assert.equal(searchResults.length, 2);
    await dispatch(searchResults[0], "click");
    assert.equal(
      container
        .querySelector(".react-flow__node.selected")
        ?.getAttribute("data-id"),
      "export-a",
      "search click selects the actual card",
    );
    await act(async () =>
      searchInput.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    assert.equal(container.querySelector(".zmd-board-search"), null);

    const openExportDialog = async () => {
      await dispatch(container.querySelector('[aria-label="More"]')!, "click");
      const exportButton = Array.from(
        container.querySelectorAll(".zmd-board-more-menu button"),
      ).find((button) => button.textContent?.trim() === "Export Markdown")!;
      await dispatch(exportButton, "click");
      assert.ok(container.querySelector(".zmd-board-export-dialog"));
    };
    await openExportDialog();
    const groupOption = container.querySelector<HTMLInputElement>(
      'input[name="export-scope"][value="group"]',
    )!;
    assert.equal(
      groupOption.disabled,
      false,
      "the selected card exposes its owning group",
    );
    await act(async () => groupOption.click());
    await act(async () =>
      container
        .querySelector("form.zmd-board-export-dialog")!
        .dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(exportedFiles.length, 1);
    assert.equal(exportedFiles[0].format, "md");
    assert.match(exportedFiles[0].text!, /## Methods/);
    assert.match(exportedFiles[0].text!, /Evidence A\nCurrent draft/);
    assert.match(exportedFiles[0].text!, /Evidence B/);
    assert.doesNotMatch(exportedFiles[0].text!, /Outside note/);
    assert.equal(container.querySelector(".zmd-board-export-dialog"), null);
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      exportDocument.nodes,
      "export leaves cards unchanged",
    );

    await openExportDialog();
    await act(async () =>
      container
        .querySelector<HTMLInputElement>(
          'input[name="export-scope"][value="selection"]',
        )!
        .click(),
    );
    await act(async () =>
      container
        .querySelector("form.zmd-board-export-dialog")!
        .dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.match(exportedFiles[1].text!, /Evidence A/);
    assert.doesNotMatch(
      exportedFiles[1].text!,
      /Evidence B|Outside note|## Methods/,
    );

    await openExportDialog();
    const exportDialog = container.querySelector(
      "form.zmd-board-export-dialog",
    )!;
    const beforeModalInput = runtime!.getSnapshot();
    const exportSubmit = exportDialog.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    exportSubmit.focus();
    const pasteEvent = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        items: [],
        getData: () =>
          JSON.stringify({
            type: "scholar-canvas-selection",
            document: exportDocument,
          }),
      },
    });
    await act(async () => exportSubmit.dispatchEvent(pasteEvent));
    assert.deepEqual(
      runtime!.getSnapshot(),
      beforeModalInput,
      "pasting into the export dialog cannot paste cards onto the background canvas",
    );
    const dropEvent = new window.Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(dropEvent, "dataTransfer", {
      value: {
        types: ["Files"],
        files: [
          new window.File(["modal guard"], "modal-guard.txt", {
            type: "text/plain",
          }),
        ],
      },
    });
    let dropReachedCanvas = false;
    const observeDrop = () => {
      dropReachedCanvas = true;
    };
    window.addEventListener("drop", observeDrop);
    try {
      await act(async () => exportSubmit.dispatchEvent(dropEvent));
    } finally {
      window.removeEventListener("drop", observeDrop);
    }
    assert.equal(dropEvent.defaultPrevented, true);
    assert.equal(dropReachedCanvas, false);
    assert.deepEqual(
      runtime!.getSnapshot(),
      beforeModalInput,
      "dropping a file onto the export dialog cannot import it onto the background canvas",
    );

    assert.equal(
      container.querySelector<HTMLElement>(".react-flow")!.inert,
      true,
    );
    await act(async () =>
      exportDialog.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(container.querySelector(".zmd-board-export-dialog"), null);
    assert.equal(
      container.querySelector<HTMLElement>(".react-flow")!.inert,
      false,
    );
    assert.equal(
      exportedFiles.length,
      2,
      "cancel does not export or modify the document",
    );
    assert.equal(
      window.document.activeElement,
      boardHost,
      "closing export returns keyboard focus to the canvas",
    );
    const defaults = defaultWhiteboardShortcuts(window.navigator.platform);
    const custom = {
      ...defaults,
      rect: "P",
      frame: "F8",
      pan: "F6",
      nudgeRight: "shift,J",
    };
    const pressCanvasKey = async (
      key: string,
      type = "keydown",
      options: Record<string, unknown> = {},
      target: EventTarget = window,
    ) => {
      await act(async () =>
        target.dispatchEvent(
          new window.KeyboardEvent(type, {
            key,
            bubbles: true,
            cancelable: true,
            ...options,
          }),
        ),
      );
    };
    await act(async () => runtime!.setShortcuts(custom));
    assert.ok(
      container.querySelector('button[title="Frame (F8)"]'),
      "toolbar shortcut updates without remounting the canvas",
    );
    await pressCanvasKey("r");
    assert.equal(
      boardHost.classList.contains("is-draw"),
      false,
      "old tool shortcut is disabled",
    );
    await pressCanvasKey("p");
    assert.equal(boardHost.classList.contains("is-draw"), true);
    await pressCanvasKey("Escape");
    await pressCanvasKey(" ");
    assert.equal(
      boardHost.classList.contains("is-hand"),
      false,
      "old Space pan shortcut is disabled",
    );
    await pressCanvasKey("F6");
    assert.equal(boardHost.classList.contains("is-hand"), true);
    await pressCanvasKey("F6", "keyup");
    assert.equal(boardHost.classList.contains("is-hand"), false);
    await pressCanvasKey("F6");
    await act(async () => window.dispatchEvent(new window.Event("blur")));
    assert.equal(
      boardHost.classList.contains("is-hand"),
      false,
      "blur releases the temporary tool",
    );
    await pressCanvasKey("F6");
    await act(async () => runtime!.setShortcuts({ ...custom, pan: "F7" }));
    assert.equal(
      boardHost.classList.contains("is-hand"),
      false,
      "reconfiguration releases keys from the previous binding",
    );
    await dispatch(
      container.querySelector('[data-id="export-a"].react-flow__node')!,
      "click",
    );
    const beforeNudge = runtime!
      .getSnapshot()
      .nodes.find((node) => node.id === "export-a")!.position.x;
    const focusedCard = container.querySelector(
      '[data-id="export-a"].react-flow__node',
    )!;
    await pressCanvasKey("ArrowRight", "keydown", {}, focusedCard);
    assert.equal(
      runtime!.getSnapshot().nodes.find((node) => node.id === "export-a")!
        .position.x,
      beforeNudge,
      "focused React Flow node cannot bypass a reassigned arrow binding",
    );
    await pressCanvasKey("J", "keydown", { shiftKey: true }, focusedCard);
    assert.equal(
      runtime!.getSnapshot().nodes.find((node) => node.id === "export-a")!
        .position.x,
      beforeNudge + 1,
    );
    await act(async () => runtime!.setShortcuts(defaults));
    await pressCanvasKey(" ");
    assert.equal(
      boardHost.classList.contains("is-hand"),
      true,
      "restoring defaults affects the same running canvas",
    );
    await pressCanvasKey(" ", "keyup");
    await act(async () => runtime!.undo());
    assert.equal(
      runtime!.getSnapshot().nodes.find((node) => node.id === "export-a")!
        .position.x,
      beforeNudge,
      "shortcut updates preserve canvas undo history",
    );
    const placement: CanvasArtifactPlacement = {
      nodeIds: ["artifact-report", "artifact-protocol"],
      frameId: "export-group",
      items: [
        {
          ref: { library: { type: "user" }, key: "REPORT01" },
          snapshot: {
            revisionId: "published-r1",
            title: "Evidence matrix",
            preview: "Compared four cohorts",
            sourceCount: 4,
            unresolvedCount: 2,
          },
        },
        {
          ref: { library: { type: "group", groupID: 1 }, key: "REPORT02" },
          snapshot: {
            revisionId: "published-r2",
            title: "Protocol notes",
            preview: "Original protocol",
            sourceCount: 1,
            unresolvedCount: 0,
          },
          pinned: true,
        },
      ],
    };
    const oldGeneration = runtime!.getArtifactState().generation;
    await act(async () => runtime!.loadSnapshot(runtime!.getSnapshot()));
    const generation = runtime!.getArtifactState().generation;
    assert.notEqual(generation, oldGeneration);
    assert.deepEqual(
      runtime!.applyArtifactCommand(oldGeneration, {
        command: "place",
        placement,
      }),
      { status: "failed", code: "CANVAS_CHANGED" },
    );
    await dispatch(
      container.querySelector('[data-id="export-a"].react-flow__node')!,
      "click",
    );
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    const inProgress = container.querySelector<HTMLTextAreaElement>(
      ".zmd-board-editor textarea",
    )!;
    assert.ok(inProgress);
    const newText = "An existing unpublished note draft";
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(inProgress, newText);
      inProgress.dispatchEvent(new window.Event("input", { bubbles: true }));
      inProgress.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    const beforePlacement = runtime!.getSnapshot();
    const edited = beforePlacement.nodes.find((node) => node.id === "export-a");
    assert.equal(edited?.kind === "note" && edited.content, newText);
    const countBeforePlacement = revisions.length;
    let placed:
      ReturnType<WhiteboardRuntime["applyArtifactCommand"]> | undefined;
    await act(async () => {
      placed = runtime!.applyArtifactCommand(generation, {
        command: "place",
        placement,
      });
    });
    assert.ok(placed?.status === "placed");
    assert.equal(revisions.length, countBeforePlacement + 1);
    assert.equal(
      container.querySelector(".zmd-board-editor textarea"),
      inProgress,
      "placing cards does not remount the current editor",
    );
    const added = runtime!.getSnapshot();
    assert.deepEqual(
      added.nodes.slice(0, beforePlacement.nodes.length),
      beforePlacement.nodes,
    );
    const [report, protocol] = added.nodes.slice(-2);
    assert.equal(report.frameId, "export-group");
    assert.equal(protocol.frameId, "export-group");
    assert.deepEqual(readCanvasArtifact(report), placement.items[0]);
    const reportCard = container.querySelector(`[data-id="${report.id}"]`)!;
    assert.match(reportCard.textContent!, /Evidence matrix/);
    assert.match(reportCard.textContent!, /Compared four cohorts/);
    assert.match(reportCard.textContent!, /Sources · 4/);
    assert.match(reportCard.textContent!, /Open comments · 2/);
    const reportButton = reportCard.querySelector("button")!;
    await dispatch(reportButton, "click");
    assert.deepEqual(artifactActions.at(-1), {
      action: "open",
      nodeId: report.id,
      generation,
    });

    await act(async () => {
      for (const card of placement.items) {
        runtime!.updateArtifactPreview({
          generation,
          ref: card.ref,
          preview: {
            ...card.snapshot,
            revisionId: "latest",
            preview: "New preview",
          },
        });
      }
    });
    assert.match(reportCard.textContent!, /New preview/);
    assert.ok(reportCard.querySelector('[aria-label="New revision"]'));
    const pinnedCard = container.querySelector(`[data-id="${protocol.id}"]`)!;
    assert.match(pinnedCard.textContent!, /Original protocol/);
    assert.ok(!pinnedCard.querySelector('[aria-label="New revision"]'));
    assert.deepEqual(
      runtime!.getSnapshot(),
      added,
      "preview updates preserve persisted geometry and references",
    );

    await dispatch(reportCard, "contextmenu");
    const pinButton = [
      ...container.querySelectorAll(".zmd-board-context-menu button"),
    ].find(
      (button) => button.textContent?.trim() === "Pin displayed revision",
    )!;
    await dispatch(pinButton, "click");
    const pin = artifactActions.at(-1);
    assert.ok(pin?.action === "pin");
    assert.equal(pin.preview.revisionId, "latest");
    assert.deepEqual(runtime!.getSnapshot(), added);
    await act(async () => {
      assert.deepEqual(
        runtime!.applyArtifactCommand(pin.generation, {
          command: "pin",
          nodeId: pin.nodeId,
          ref: pin.ref,
          preview: pin.preview,
        }),
        { status: "placed", nodeIds: [report.id] },
      );
    });
    const pinnedReport = () =>
      readCanvasArtifact(
        runtime!.getSnapshot().nodes.find(({ id }) => id === report.id)!,
      );
    assert.equal(pinnedReport()?.pinned, true);
    assert.equal(pinnedReport()?.snapshot.revisionId, "latest");
    await act(async () => runtime!.undo());
    assert.equal(pinnedReport()?.pinned, undefined);
    assert.equal(runtime!.getArtifactState().restorablePins, undefined);
    assert.ok(
      runtime!
        .getArtifactState(true)
        .restorablePins?.some(
          ({ ref, revisionId }) =>
            ref.key === pin.ref.key && revisionId === pin.preview.revisionId,
        ),
    );
    await act(async () => runtime!.redo());
    assert.equal(pinnedReport()?.snapshot.revisionId, "latest");
    await act(async () => runtime!.undo());

    const serialized = canvasDocumentToFile(added);
    assert.equal(serialized.nodes.at(-1)?.bamboo?.node?.kind, "text");
    assert.equal(serialized.bamboo.extensions?.artifactPlacements, undefined);
    const reopened = canvasFileToDocument(serialized);
    assert.deepEqual(reopened.issues, []);
    assert.deepEqual(
      readCanvasArtifact(reopened.document.nodes.at(-1)!),
      placement.items[1],
    );

    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot().nodes, beforePlacement.nodes);
    const reused = runtime!.applyArtifactCommand(generation, {
      command: "place",
      placement,
    });
    assert.deepEqual(reused, { status: "reused", nodeIds: placed.nodeIds });
    assert.equal(
      runtime!.getSnapshot().nodes.length,
      beforePlacement.nodes.length,
    );
    await act(async () => runtime!.redo());
    assert.deepEqual(runtime!.getSnapshot().nodes, added.nodes);

    const selectedCard = container.querySelector(
      '[data-id="export-a"].react-flow__node',
    )!;
    await dispatch(selectedCard, "click");
    assert.deepEqual(runtime!.getArtifactState().selectedNodeIds, ["export-a"]);
    await dispatch(selectedCard, "contextmenu");
    const askButton = [
      ...container.querySelectorAll(".zmd-board-context-menu button"),
    ].find((button) => button.textContent?.trim() === "Ask about cards")!;
    await dispatch(askButton, "click");
    assert.deepEqual(artifactActions.at(-1), {
      action: "ask",
      generation,
      nodeIds: ["export-a"],
    });
    await act(async () => {
      runtime!.applyArtifactCommand(generation, {
        command: "ask",
        question: "Which cohort was largest?",
        nodeIds: ["export-a"],
      });
    });
    const question = runtime!.getSnapshot().nodes.at(-1)!;
    assert.equal("frameId" in question && question.frameId, "export-group");
    assert.deepEqual(readCanvasQuestion(question), {
      id: question.id,
      question: "Which cohort was largest?",
      nodeIds: ["export-a"],
    });
    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot().nodes, added.nodes);
    assert.equal(protocol.kind, "text");
    const fixedRevision = "a".repeat(64);
    const fixedNode = updateCanvasArtifact(
      { ...protocol, frameId: undefined },
      {
        ...placement.items[1],
        snapshot: { ...placement.items[1].snapshot, revisionId: fixedRevision },
      },
    );
    const fixedClipping = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(fixedClipping, "clipboardData", {
      value: {
        items: [],
        getData: () =>
          JSON.stringify({
            type: "scholar-canvas-selection",
            document: { version: 2, nodes: [fixedNode], connections: [] },
          }),
      },
    });
    await act(async () => boardHost.dispatchEvent(fixedClipping));
    assert.equal(fixedClipping.defaultPrevented, true);
    assert.deepEqual(runtime!.getSnapshot().nodes, added.nodes);
    assert.equal(pinnedPaste?.request.pins[0].revisionId, fixedRevision);
    await act(async () => pinnedPaste!.resolve(false));
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      added.nodes,
      "the rejected clipboard revision never enters the active document",
    );
    await act(async () => boardHost.dispatchEvent(fixedClipping));
    const { requestId, generation: pasteGeneration } = pinnedPaste!.request;
    await act(async () => {
      assert.deepEqual(
        runtime!.applyArtifactCommand(pasteGeneration, {
          command: "paste",
          pasteId: requestId,
          expiresAt: 0,
        }),
        { status: "failed", code: "CANVAS_CHANGED" },
      );
      assert.equal(
        runtime!.applyArtifactCommand(pasteGeneration, {
          command: "paste",
          pasteId: requestId,
          expiresAt: Date.now() + 1000,
        }).status,
        "placed",
      );
      assert.equal(runtime!.getSnapshot().nodes.length, added.nodes.length + 1);
      pinnedPaste!.resolve(true);
    });
    await act(async () => runtime!.undo());
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      added.nodes,
      "a guarded paste is one ordinary undo step",
    );
    const attachment = {
      id: "copied-file",
      kind: "attachment",
      position: { x: 20, y: 20 },
      width: 200,
      height: 100,
      data: {
        title: "copied.txt",
        contentType: "text/plain",
        fileAsset: "assets/f-" + "a".repeat(64) + ".txt",
      },
    };
    const mixed = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(mixed, "clipboardData", {
      value: {
        items: [],
        getData: () =>
          JSON.stringify({
            type: "scholar-canvas-selection",
            assetToken: "mixed-board",
            document: {
              version: 2,
              nodes: [fixedNode, attachment],
              connections: [],
            },
          }),
      },
    });
    await act(async () => boardHost.dispatchEvent(mixed));
    assert.deepEqual(pinnedPaste?.request.assets, {
      token: "mixed-board",
      paths: [attachment.data.fileAsset],
    });
    assert.deepEqual(runtime!.getSnapshot().nodes, added.nodes);
    await act(async () => {
      assert.equal(
        runtime!.applyArtifactCommand(pinnedPaste!.request.generation, {
          command: "paste",
          pasteId: pinnedPaste!.request.requestId,
          expiresAt: Date.now() + 1000,
        }).status,
        "placed",
      );
      assert.equal(runtime!.getSnapshot().nodes.length, added.nodes.length + 2);
      pinnedPaste!.resolve(true);
    });
    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot().nodes, added.nodes);
    const paste = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(paste, "clipboardData", {
      value: {
        items: [],
        getData: () =>
          JSON.stringify({
            type: "scholar-canvas-selection",
            assetToken: "from-another-board",
            document: { version: 2, nodes: [attachment], connections: [] },
          }),
      },
    });
    const beforePaste = runtime!.getSnapshot();
    await act(async () => boardHost.dispatchEvent(paste));
    assert.equal(paste.defaultPrevented, true);
    assert.deepEqual(runtime!.getSnapshot().nodes, beforePaste.nodes);
    assert.deepEqual(pinnedPaste?.request.assets, {
      token: "from-another-board",
      paths: [attachment.data.fileAsset],
    });
    const applyPaste = (request: NonNullable<typeof pinnedPaste>) =>
      runtime!.applyArtifactCommand(request.request.generation, {
        command: "paste",
        pasteId: request.request.requestId,
        expiresAt: Date.now() + 1000,
      });
    await act(async () => {
      assert.equal(applyPaste(pinnedPaste!).status, "placed");
      pinnedPaste!.resolve(true);
    });
    const pastedFile = runtime!.getSnapshot().nodes.at(-1)!;
    assert.ok(
      pastedFile.kind === "attachment" &&
        pastedFile.data.fileAsset === attachment.data.fileAsset,
    );
    await act(async () => runtime!.undo());
    assert.deepEqual(runtime!.getSnapshot().nodes, beforePaste.nodes);
    await act(async () => boardHost.dispatchEvent(paste));
    await act(async () =>
      runtime!.loadSnapshot({ version: 2, nodes: [], connections: [] }),
    );
    await act(async () => {
      assert.deepEqual(applyPaste(pinnedPaste!), {
        status: "failed",
        code: "CANVAS_CHANGED",
      });
      pinnedPaste!.resolve(false);
    });
    assert.deepEqual(
      runtime!.getSnapshot().nodes,
      [],
      "an old paste cannot write cards into a replacement document",
    );
    const existingFiles = Array.from({ length: 100 }, (_, i) => ({
      id: "file-" + i,
      title: "old.txt",
      size: 1,
      contentType: "text/plain",
      fileData: "data:text/plain;base64,eA==",
    }));
    const noteWith = (count: number) => ({
      version: 2 as const,
      connections: [],
      nodes: [
        {
          id: "drop-note",
          kind: "note" as const,
          content: "Draft",
          position: { x: 100, y: 100 },
          width: 240,
          height: 160,
          attachments: existingFiles.slice(0, count),
        },
      ],
    });
    const dropOnNote = async (file: File) => {
      const event = new window.Event("drop", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "dataTransfer", {
        value: { types: ["Files"], files: [file] },
      });
      await act(async () =>
        container.querySelector('[data-id="drop-note"]')!.dispatchEvent(event),
      );
    };
    let attempts = 0;
    let acceptDrop: (() => boolean) | undefined;
    const managedImage = "assets/f-" + "d".repeat(64) + ".png";
    fileImports.store = async (entries, accept) => {
      attempts++;
      assert.equal(entries[0].thumbnail, undefined);
      const result =
        entries[0].file.type === "application/pdf"
          ? {
              source: {
                library: { type: "user" as const },
                attachmentKey: "PAPER123",
              },
            }
          : { fileAsset: managedImage };
      await new Promise<void>((resolve) => {
        acceptDrop = () => {
          const ok = accept([result]);
          resolve();
          return ok;
        };
      });
    };
    await act(async () => runtime!.loadSnapshot(noteWith(100)));
    const pdf = new window.File(["%PDF"], "sample.pdf", {
      type: "application/pdf",
    });
    await dropOnNote(pdf);
    assert.equal(
      attempts,
      0,
      "a full note rejects files before asking Zotero to create attachments",
    );
    await dropOnNote(
      new window.File(["image"], "photo.png", { type: "image/png" }),
    );
    assert.equal(attempts, 1, "a full note still accepts inline images");
    await act(async () => {
      assert.equal(acceptDrop!(), true);
    });
    const withPhoto = runtime!.getSnapshot().nodes[0];
    assert.ok(
      withPhoto.kind === "note" &&
        withPhoto.content.includes(managedImage) &&
        withPhoto.attachments?.length === 100,
    );
    await act(async () => runtime!.loadSnapshot(noteWith(99)));
    await dropOnNote(pdf);
    await dispatch(
      container.querySelector('.react-flow__node[data-id="drop-note"]')!,
      "click",
    );
    await dispatch(
      container.querySelector(".zmd-board-selection-edit")!,
      "click",
    );
    assert.ok(container.querySelector(".zmd-board-editor textarea"));
    await act(async () => {
      assert.equal(acceptDrop!(), false);
    });
    const pendingDropNote = runtime!.getSnapshot().nodes[0];
    assert.ok(
      pendingDropNote.kind === "note" &&
        pendingDropNote.attachments?.length === 99,
      "changing the edit target rejects a pending import",
    );
    await act(async () => runtime!.loadSnapshot(noteWith(99)));
    await dropOnNote(pdf);
    await act(async () => {
      assert.equal(acceptDrop!(), true);
    });
    const complete = runtime!.getSnapshot().nodes[0];
    assert.ok(
      complete.kind === "note" &&
        complete.attachments?.at(-1)?.source?.attachmentKey === "PAPER123",
    );
    await act(async () =>
      runtime!.loadSnapshot({ version: 2, nodes: [], connections: [] }),
    );
    const excerptGeneration = runtime!.getArtifactState().generation;
    await act(async () => {
      assert.deepEqual(
        runtime!.applyArtifactCommand(excerptGeneration, {
          command: "place",
          placement: {
            nodeIds: ["excerpt"],
            items: [
              {
                noteType: "evidence",
                excerpt: {
                  ref: { library: { type: "user" }, key: "REPORT01" },
                  revisionId: "1".repeat(64),
                  quote: "Quoted evidence",
                  title: "Source report",
                  anchor: {
                    type: "row",
                    blockId: "observations",
                    rowId: "cohortA",
                  },
                },
              },
            ],
          },
        }),
        { status: "placed", nodeIds: ["excerpt"] },
      );
    });
    const sourceButton = container.querySelector(
      '[data-id="excerpt"] button[title="Source report"]',
    )!;
    await dispatch(sourceButton, "click");
    assert.deepEqual(artifactActions.at(-1), {
      action: "open-excerpt",
      nodeId: "excerpt",
      generation: excerptGeneration,
    });
    assert.deepEqual(errors, [], "workflow must render without React errors");
  } finally {
    console.error = previousConsoleError;
    await act(async () => root.unmount());
    await server.close();
    window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
