import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createServer } from "../packages/slides/node_modules/vite/dist/node/index.js";
import type { SlidesApp } from "../packages/slides/src/app";
import type {
  SlideDraft,
  SlidesInitial,
  SlidesEvent,
  SlidesPort,
} from "../packages/slides/src/protocol";

async function mountWorkspace(
  t: TestContext,
  prepare?: (initial: SlidesInitial) => void,
) {
  const win = new Window({ url: "https://example.test" });
  Object.defineProperty(win.document, "compatMode", { value: "CSS1Compat" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: win,
    document: win.document,
    self: win,
    Element: win.Element,
    CSS: win.CSS,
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
  prepare?.(initial);
  const writes: SlideDraft[] = [];
  const requests: string[] = [];
  let listener: ((event: SlidesEvent) => void) | undefined;
  let draft = initial.deck;
  const port = {
    async request(op: string, body: SlideDraft) {
      requests.push(op);
      if (op === "image")
        return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9FoS8AAAAASUVORK5CYII=";
      if (op === "draft") draft = body.deck;
      if (op === "save") {
        writes.push(body);
        return { revision: "r" + (writes.length + 1) };
      }
    },
    subscribe(cb: (event: SlidesEvent) => void) {
      listener = cb;
      return () => {
        listener = undefined;
      };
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
  t.after(async () => {
    await act(() => root.unmount());
    await server.close();
    await win.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const { SlidesApp: App } = (await server.ssrLoadModule("/src/app.tsx")) as {
    SlidesApp: typeof SlidesApp;
  };
  await act(async () => root.render(createElement(App, { initial, port })));
  return {
    win,
    container,
    initial,
    writes,
    requests,
    get draft() {
      return draft;
    },
    stage,
    click,
    key,
    type,
    emit: (event: SlidesEvent) => act(async () => listener?.(event)),
  };
}
test("canvas selection owns nudge, undo and delete after inline editing, and saving reads pending geometry", async (t) => {
  const ui = await mountWorkspace(t);
  const { win, container, initial, writes, stage, click, key, type } = ui;
  await click(stage('[data-block-id="h"] h2'));
  assert.equal(win.document.activeElement?.className, "ss-inline-input");
  await key("Escape");
  await key("ArrowRight");
  await key("ArrowRight");
  assert.equal(ui.draft.slides[0].placements?.h.x, 72);
  assert.equal(stage(".zmd-slides-page").dataset.slideId, "p");
  await key("z", true);
  assert.equal(ui.draft.slides[0].placements, undefined);
  await key("Escape");
  assert.equal(container.querySelector(".slides-free-selection"), null);

  await click(stage('[data-block-id="photo"] img'));
  await key("ArrowRight");
  assert.equal(ui.draft.slides[0].placements?.photo.x, 71);
  await key("z", true);
  await key("Escape");

  await click(stage('[data-overlay-id="label"]'));
  const input = win.document.activeElement as unknown as HTMLTextAreaElement;
  assert.equal(input.className, "slides-free-editor");
  await type(input, "First");
  await type(input, "First phrase");
  await key("Escape");
  await key("z", true);
  assert.deepEqual(
    ui.draft.slides[0].overlays,
    initial.deck.slides[0].overlays,
  );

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
  assert.deepEqual(ui.draft.slides[0].overlays, []);
});

test("live agent slides highlight streamed blocks, follow on request and leave the editable deck untouched", async (t) => {
  const page = (id: string, value: string) => ({
    id,
    layout: "content" as const,
    blocks: [{ id: "h", type: "heading" as const, text: value }],
  });
  const preview = {
    agent: "Copilot",
    sessionId: "session",
    expectedRevision: "r1",
    page: page("p2", "Draft heading"),
    blockId: "h",
  };
  const ui = await mountWorkspace(t, (initial) => {
    initial.agentPreview = preview;
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p");
  assert.equal(
    ui.container.querySelector(".ss-thumb[data-agent-page] .ss-thumb-caption")
      ?.textContent,
    "02",
  );
  const activity = ui.container.querySelector(".ss-agent-activity")!;
  assert.match(activity.textContent!, /Copilot is editing slide 2/);
  await act(async () =>
    [...activity.querySelectorAll("button")]
      .find((b) => b.textContent === "Follow agent")!
      .click(),
  );
  assert.match(
    ui.stage("[data-agent-highlight]").textContent!,
    /Draft heading/,
  );
  await ui.emit({
    type: "agentPreview",
    preview: { ...preview, page: page("p", "Reworded title") },
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p");
  assert.match(
    ui.stage("[data-agent-highlight]").textContent!,
    /Reworded title/,
  );
  assert.ok(!ui.requests.includes("draft") && !ui.requests.includes("save"));
  await ui.emit({ type: "agentPreview", preview: null });
  assert.equal(ui.container.querySelector(".ss-agent-activity"), null);
  assert.match(ui.stage('[data-block-id="h"]').textContent!, /Heading/);
  assert.ok(!ui.stage("[data-agent-highlight]"));
  await ui.click(ui.stage('[data-block-id="h"] h2'));
  const field = ui.win.document.activeElement as unknown as HTMLTextAreaElement;
  await ui.type(field, "Human input");
  await ui.emit({
    type: "agentPreview",
    preview: { ...preview, page: page("p", "Agent concurrent edit") },
  });
  assert.equal(field.value, "Human input");
  assert.ok(!ui.stage("[data-agent-highlight]"));
  await ui.emit({ type: "agentCommit", revision: "r2", base: "r1" });
  assert.ok(!ui.requests.includes("reload"));
});
