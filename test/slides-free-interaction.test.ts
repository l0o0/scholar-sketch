import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "../packages/slides/node_modules/vite/dist/node/index.js";
import type { SlidesApp } from "../packages/slides/src/app";
import type {
  SlideDraft,
  SlidesInitial,
  SlidesPort,
} from "../packages/slides/src/protocol";

test("canvas selection owns nudge, undo and delete after inline editing, and saving reads pending geometry", async (t) => {
  const win = new Window({ url: "https://example.test" });
  Object.defineProperty(win.document, "compatMode", { value: "CSS1Compat" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: win,
    document: win.document,
    self: win,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    SVGElement: win.SVGElement,
    ResizeObserver: win.ResizeObserver,
    MutationObserver: win.MutationObserver,
    IntersectionObserver: win.IntersectionObserver,
    Node: win.Node,
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    getComputedStyle: win.getComputedStyle.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  // happy-dom has no CSS layout. Keep scale 1 and give measured content a line box.
  const bounds = function (this: HTMLElement) {
    if (this.matches(".ss-paper,.ss-stage,.zmd-slides-page"))
      return new win.DOMRect(0, 0, 1280, 720);
    return new win.DOMRect(parseFloat(this.style.left) || 70, 52, 350, 60);
  };
  t.mock.method(win.HTMLElement.prototype, "getBoundingClientRect", bounds);
  t.mock.getter(
    win.HTMLElement.prototype,
    "clientWidth",
    function (this: HTMLElement) {
      return this.matches(".ss-stage") ? 1280 : 350;
    },
  );
  t.mock.getter(
    win.HTMLElement.prototype,
    "clientHeight",
    function (this: HTMLElement) {
      return this.matches(".ss-stage") ? 720 : 60;
    },
  );
  const server = await createServer({
    root: "packages/slides",
    configFile: false,
    appType: "custom",
    logLevel: "silent",
    define: { __SLIDES_MATH_CSS__: '""' },
    esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false },
  });
  const container = win.document.createElement("main");
  win.document.body.append(container);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container as unknown as HTMLElement);
  const initial: SlidesInitial = {
    deck: {
      schemaVersion: 1,
      title: "Deck",
      slides: [
        {
          id: "p",
          layout: "content",
          blocks: [
            { id: "h", type: "heading", text: "Heading" },
            {
              id: "photo",
              type: "image",
              asset: "assets/" + "0".repeat(64) + ".png",
            },
          ],
          overlays: [
            {
              id: "label",
              type: "text",
              text: "Before",
              x: 200,
              y: 250,
              width: 250,
            },
          ],
        },
        { id: "p2", layout: "content", blocks: [] },
      ],
    },
    revision: "r1",
    editable: true,
    locale: "en-US",
    styleCss: "",
    citations: [],
    pins: [],
    themes: [],
    defaultThemeId: "scholarly",
    canAttachPdf: false,
  };
  const writes: SlideDraft[] = [];
  let draft = initial.deck;
  const port = {
    async request(op: string, body: SlideDraft) {
      if (op === "image")
        return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9FoS8AAAAASUVORK5CYII=";
      if (op === "draft") draft = body.deck;
      if (op === "save") {
        writes.push(body);
        return { revision: "r" + (writes.length + 1) };
      }
    },
    subscribe() {
      return () => {};
    },
    onFlush() {
      return () => {};
    },
  } as SlidesPort;
  const stage = (s: string) =>
    container.querySelector<typeof win.document.body>(".ss-paper " + s)!;
  const click = async (target: ReturnType<typeof stage>) => {
    await act(() => {
      for (const type of ["pointerdown", "pointerup"])
        target.dispatchEvent(
          new win.PointerEvent(type, {
            bubbles: true,
            isPrimary: true,
            pointerId: 2,
          }),
        );
      target.click();
    });
  };
  const key = (key: string, ctrlKey = false) =>
    act(() => {
      win.document.activeElement!.dispatchEvent(
        new win.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key,
          ctrlKey,
        }),
      );
    });
  // React tracks the element's own value setter, while typing calls the native setter.
  const type = (input: HTMLTextAreaElement | HTMLInputElement, value: string) =>
    act(() => {
      const proto =
        input.tagName === "TEXTAREA"
          ? win.HTMLTextAreaElement.prototype
          : win.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
      input.dispatchEvent(
        new win.Event("input", { bubbles: true }) as unknown as Event,
      );
    });
  try {
    const { SlidesApp: App } = (await server.ssrLoadModule("/src/app.tsx")) as {
      SlidesApp: typeof SlidesApp;
    };
    await act(async () => root.render(createElement(App, { initial, port })));
    await click(stage('[data-block-id="h"] h2'));
    assert.equal(win.document.activeElement?.className, "ss-inline-input");
    await key("Escape");
    await key("ArrowRight");
    await key("ArrowRight");
    assert.equal(draft.slides[0].placements?.h.x, 72);
    assert.equal(stage(".zmd-slides-page").dataset.slideId, "p");
    await key("z", true);
    assert.equal(draft.slides[0].placements, undefined);
    await key("Escape");
    assert.equal(container.querySelector(".slides-free-selection"), null);

    await click(stage('[data-block-id="photo"] img'));
    await key("ArrowRight");
    assert.equal(draft.slides[0].placements?.photo.x, 71);
    await key("z", true);
    await key("Escape");

    await click(stage('[data-overlay-id="label"]'));
    const input = win.document.activeElement as unknown as HTMLTextAreaElement;
    assert.equal(input.className, "slides-free-editor");
    await type(input, "First");
    await type(input, "First phrase");
    await key("Escape");
    await key("z", true);
    assert.deepEqual(draft.slides[0].overlays, initial.deck.slides[0].overlays);

    await act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Adjust"]')!
        .click(),
    );
    const x = container.querySelector<HTMLInputElement>(
      ".slides-geometry input",
    )!;
    await act(() => x.focus());
    await type(x, "333");
    await key("s", true);
    const savedLabel = writes.at(-1)?.deck.slides[0].overlays?.[0];
    assert.ok(savedLabel && savedLabel.type === "text");
    assert.equal(savedLabel.x, 333);
    await click(stage('[data-overlay-id="label"]'));
    await key("Escape");
    await key("Backspace");
    assert.deepEqual(draft.slides[0].overlays, []);
  } finally {
    await act(() => root.unmount());
    await server.close();
    await win.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
