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
  onReload?: () => Promise<void>,
  mathCss?: string,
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
      if (op === "reload") return onReload?.();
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
    await act(async () => {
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
    act(async () => {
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
  const type = (
    input: HTMLTextAreaElement | HTMLInputElement,
    value: string,
    caret?: number,
  ) =>
    act(async () => {
      const proto =
        input.tagName === "TEXTAREA"
          ? win.HTMLTextAreaElement.prototype
          : win.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
      if (caret !== undefined) input.setSelectionRange(caret, caret);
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
  await act(async () =>
    root.render(createElement(App, { initial, port, mathCss })),
  );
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
test("inline editing follows a wrapped title and a reflowed table cell without resetting the caret", async (t) => {
  const ui = await mountWorkspace(t, ({ deck }) => {
    deck.slides[0].blocks = [
      { id: "title", type: "heading", text: "Short" },
      {
        id: "table",
        type: "text",
        text: "| X | Y |\n| --- | --- |\n| One | Two |",
      },
    ];
  });
  const { win, stage, click, key, type } = ui;
  // Model layout after an asynchronously replaced page. The edited element
  // moves when a title wraps or a table column changes width.
  const bounds = win.HTMLElement.prototype.getBoundingClientRect;
  t.mock.method(
    win.HTMLElement.prototype,
    "getBoundingClientRect",
    function (this: HTMLElement) {
      if (this.matches("h2,td") && this.textContent?.includes("wrapping"))
        return new win.DOMRect(110, 25, 240, 112);
      return bounds.call(this);
    },
  );
  for (const selector of ["h2", "td:last-child"]) {
    await click(stage(selector));
    const input = stage(".ss-inline-input") as unknown as HTMLTextAreaElement;
    const original = stage(selector);
    const replacement = "A wrapping line";
    await type(input, replacement, 4);
    assert.notEqual(stage(selector), original);
    assert.equal(stage(selector).textContent, replacement);
    assert.equal(win.document.activeElement, input);
    assert.equal(input.selectionStart, 4);
    assert.equal(input.style.left, "110px");
    assert.equal(input.style.top, "25px");
    assert.equal(input.style.width, "240px");
    assert.equal(input.style.height, "112px");
    assert.equal(win.getComputedStyle(stage(selector)).visibility, "hidden");
    assert.notEqual(
      win.getComputedStyle(stage("td:first-child")).visibility,
      "hidden",
    );
    await key("Escape");
    assert.notEqual(win.getComputedStyle(stage(selector)).visibility, "hidden");
  }
});
test("editing preserves theme typography on headings and free text", async (t) => {
  const ui = await mountWorkspace(t, (initial) => {
    initial.styleCss = "h2 { font-style: italic; text-decoration: underline; }";
  });
  const heading = ui.stage("h2");
  await ui.click(heading);
  const field = ui.stage(".ss-inline-input");
  assert.equal(field.style.fontStyle, "italic");
  assert.match(field.style.textDecoration, /underline/);
  await ui.key("Escape");
  const label = ui.stage('[data-overlay-id="label"]');
  // happy-dom doesn't resolve the theme's unitless line height into pixels.
  label.style.fontSize = "32px";
  label.style.lineHeight = "51.2px";
  await ui.click(label);
  const editor = ui.stage(".slides-free-editor");
  assert.equal(editor.style.fontSize, "32px");
  assert.equal(editor.style.lineHeight, "51.2px");
  await ui.key("Escape");
  assert.deepEqual(ui.draft, ui.initial.deck);
});
test("undo and redo return to the relevant slide across page creation", async (t) => {
  const { container, stage, draft, key } = await mountWorkspace(t);
  const go = (name: string) =>
    act(() =>
      container
        .querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
        .click(),
    );
  const current = () => stage(".zmd-slides-page").dataset.slideId;
  await key("End");
  assert.equal(current(), draft.slides[1].id);
  await go("Add slide");
  const added = current();
  assert.ok(added && !draft.slides.some((page) => page.id === added));
  await key("z", true);
  assert.equal(current(), draft.slides[1].id);
  await key("Home");
  await go("Redo");
  assert.equal(current(), added);
});

test("arrow navigation keeps thumbnail focus and stays in the grid until a page opens", async (t) => {
  const { container, win, key, stage } = await mountWorkspace(t);
  const selected = () =>
    container.querySelector<HTMLButtonElement>(
      '.ss-thumb-pick[aria-current="page"]',
    )!;
  await act(() => selected().focus());
  await key("ArrowRight");
  assert.equal(stage(".zmd-slides-page").dataset.slideId, "p2");
  assert.ok(win.document.activeElement === selected());
  await key("g");
  await key("ArrowLeft");
  assert.ok(container.querySelector(".ss-grid"));
  assert.ok(win.document.activeElement === selected());
  await act(() => selected().click());
  assert.equal(container.querySelector(".ss-grid"), null);
  assert.equal(stage(".zmd-slides-page").dataset.slideId, "p");
});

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
    pointer: "cat" as const,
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
  assert.ok(activity.querySelector('[data-agent-pointer="cat"]'));
  const stagePointer = () =>
    ui.container.querySelector(".ss-stage [data-agent-pointer]");
  assert.equal(stagePointer(), null, "the targeted slide is not yet visible");
  await act(async () =>
    [...activity.querySelectorAll("button")]
      .find((b) => b.textContent === "Follow agent")!
      .click(),
  );
  assert.match(
    ui.stage("[data-agent-highlight]").textContent!,
    /Draft heading/,
  );
  assert.ok(stagePointer());
  assert.equal(
    stagePointer()?.closest(".ss-agent-pointer")?.hasAttribute("hidden"),
    false,
  );
  assert.equal(
    ui.container.querySelector(".zmd-slides-page [data-agent-pointer]"),
    null,
    "the pointer stays out of the slide and its thumbnails",
  );
  await ui.emit({
    type: "agentPreview",
    preview: { ...preview, pointer: "fox", page: page("p", "Reworded title") },
  });
  assert.equal(stagePointer()?.getAttribute("data-agent-pointer"), "fox");
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p");
  assert.match(
    ui.stage("[data-agent-highlight]").textContent!,
    /Reworded title/,
  );
  assert.ok(!ui.requests.includes("draft") && !ui.requests.includes("save"));
  const whole = {
    ...preview,
    page: page("p", "Whole page"),
    blockId: undefined,
  };
  await ui.emit({ type: "agentPreview", preview: whole });
  assert.ok(stagePointer()?.closest(".ss-stage[data-agent-page]"));
  assert.equal(ui.stage("[data-agent-highlight]"), null);
  const rendered = ui.stage(".zmd-slides-page");
  const working = {
    agent: preview.agent,
    sessionId: preview.sessionId,
    state: "working" as const,
    sequence: 3,
    updatedAt: 1,
    target: { slideId: "p" },
  };
  await ui.emit({
    type: "agentStatus",
    status: { ...working, pointer: "none" },
  });
  assert.equal(ui.container.querySelector("[data-agent-pointer]"), null);
  assert.match(ui.stage(".zmd-slides-page").textContent!, /Whole page/);
  await ui.emit({
    type: "agentStatus",
    status: { ...working, pointer: "owl" },
  });
  assert.equal(stagePointer()?.getAttribute("data-agent-pointer"), "owl");
  assert.equal(ui.stage(".zmd-slides-page"), rendered);
  await ui.emit({ type: "agentPreview", preview: null });
  assert.equal(stagePointer(), null);
  assert.ok(ui.container.querySelector(".ss-agent-activity"));
  await ui.emit({ type: "agentStatus", status: null });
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
  assert.equal(stagePointer(), null);
  await ui.emit({ type: "agentCommit", revision: "r2", base: "r1" });
  assert.ok(!ui.requests.includes("reload"));
});

test("a titled step can be visited once without following or leaving the preceding receipt on the next preview", async (t) => {
  const ui = await mountWorkspace(t);
  const target = { slideId: "p2", blockId: "h" };
  const status = {
    agent: "Pi",
    pointer: "robot" as const,
    expectedRevision: "r1",
    sessionId: "draft",
    title: "Comparing measurements",
    target,
    state: "working" as const,
    sequence: 1,
    updatedAt: 1,
  };
  const page = {
    id: "p2",
    layout: "content" as const,
    blocks: [{ id: "h", type: "heading" as const, text: "Measurements" }],
  };
  await ui.emit({ type: "agentStatus", status });
  await ui.emit({
    type: "agentPreview",
    preview: { ...status, page, blockId: "h" },
  });
  const targetButton = () =>
    ui.container.querySelector<HTMLButtonElement>(
      '.ss-agent-activity button[aria-label="Slide 2"]',
    );
  assert.ok(targetButton(), "a named step still identifies its page");
  await act(async () => targetButton()!.click());
  assert.equal(ui.stage("[data-agent-highlight]").textContent, "Measurements");
  assert.ok(
    ui.container.querySelector(
      '.ss-agent-pointer [data-agent-pointer="robot"]',
    ),
  );
  assert.equal(
    ui.container.querySelector('.ss-agent-activity [aria-pressed="true"]'),
    null,
  );
  const saved = {
    ...ui.initial,
    revision: "r2",
    deck: { ...ui.initial.deck, slides: [ui.initial.deck.slides[0], page] },
    agentStatus: { ...status, expectedRevision: "r2", state: "done" as const },
  };
  await ui.emit({
    type: "snapshot",
    initial: saved,
    agentCommit: { base: "r1", revision: "r2", target },
  });
  assert.ok(ui.stage("[data-agent-updated]"));
  assert.equal(ui.container.querySelector("[data-agent-pointer]"), null);
  const next = {
    ...status,
    expectedRevision: "r2",
    sequence: 2,
    target: { slideId: "p", blockId: "h" },
  };
  await ui.emit({ type: "agentStatus", status: next });
  await ui.emit({
    type: "agentPreview",
    preview: { ...next, page: { ...page, id: "p" }, blockId: "h" },
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p2");
  assert.equal(ui.container.querySelectorAll("[data-agent-updated]").length, 0);
});

test("slide presence follows page changes through a hot commit and exposes blocked and terminal actions", async (t) => {
  const status = {
    agent: "Codex",
    sessionId: "s",
    expectedRevision: "r1",
    state: "working" as const,
    sequence: 1,
    updatedAt: 1,
    title: "Preparing diagrams",
    progress: 25,
  };
  const ui = await mountWorkspace(t, (initial) => {
    initial.locale = "ja-JP";
    initial.agentStatus = status;
  });
  const bar = () => ui.container.querySelector(".ss-agent-activity")!;
  const press = (label: string) =>
    act(async () =>
      [...bar().querySelectorAll("button")]
        .find(
          (b) =>
            b.textContent === label || b.getAttribute("aria-label") === label,
        )!
        .click(),
    );
  assert.match(bar().textContent!, /Preparing diagrams/);
  assert.equal(bar().querySelector("progress")?.value, 25);
  await press("エージェントを追跡");
  const target = { slideId: "p2", blockId: "h" };
  await ui.emit({
    type: "agentStatus",
    status: { ...status, target, sequence: 2 },
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p2");
  await ui.emit({ type: "agentCommit", base: "r1", revision: "r2", target });
  assert.ok(ui.requests.includes("reload"));
  await ui.emit({
    type: "snapshot",
    initial: {
      ...ui.initial,
      revision: "r2",
      slideId: "p2",
      deck: {
        ...ui.initial.deck,
        slides: ui.initial.deck.slides.map((page) =>
          page.id === target.slideId
            ? {
                ...page,
                blocks: [
                  { id: "h", type: "heading", text: "Committed heading" },
                ],
              }
            : page,
        ),
      },
      agentStatus: null,
    },
    agentCommit: { base: "r1", revision: "r2", target },
  });
  assert.ok(ui.stage('[data-block-id="h"][data-agent-updated]'));
  await ui.emit({
    type: "agentStatus",
    status: {
      ...status,
      target: { slideId: "p" },
      expectedRevision: "r2",
      sequence: 3,
    },
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p");
  await ui.emit({
    type: "agentStatus",
    status: {
      ...status,
      expectedRevision: "r2",
      target,
      sequence: 4,
      state: "blocked",
      kind: "question",
      message: "Retain figure?",
    },
  });
  assert.match(bar().textContent!, /Retain figure/);
  await press("質問を表示");
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p2");
  assert.ok(ui.requests.includes("review"));
  await ui.emit({
    type: "agentStatus",
    status: {
      ...status,
      expectedRevision: "r2",
      state: "error",
      sequence: 5,
      message: "Changed revision",
    },
  });
  await press("閉じる");
  assert.equal(bar(), null);
});

test("a whole-deck commit without a preview reloads a clean workspace and marks only the changed content", async (t) => {
  const ui = await mountWorkspace(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const agentCommit = { base: "r1", revision: "r2" };
  await ui.emit({ type: "agentCommit", ...agentCommit });
  assert.ok(ui.requests.includes("reload"));
  const deck = structuredClone(ui.initial.deck);
  deck.slides[0].blocks[0] = {
    id: "h",
    type: "heading",
    text: "Whole-deck update",
  };
  await ui.emit({
    type: "snapshot",
    initial: { ...ui.initial, revision: "r2", deck },
    agentCommit,
  });
  assert.equal(
    ui.stage('[data-block-id="h"][data-agent-updated]')?.textContent,
    "Whole-deck update",
  );
  assert.equal(
    ui.container.querySelectorAll(".ss-thumb[data-agent-updated]").length,
    1,
  );
  assert.ok(!ui.stage('[data-block-id="photo"][data-agent-updated]'));
  await act(async () => t.mock.timers.tick(1499));
  assert.ok(ui.stage('[data-block-id="h"][data-agent-updated]'));
  await act(async () => t.mock.timers.tick(1));
  assert.equal(ui.container.querySelector("[data-agent-updated]"), null);
});

test("the editor retries the newer agent revision after an in-flight reload", async (t) => {
  let release!: () => void;
  let loads = 0;
  const ui = await mountWorkspace(t, undefined, async () => {
    if (++loads === 1)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
  });
  await ui.emit({ type: "agentCommit", base: "r1", revision: "r2" });
  await ui.emit({ type: "agentCommit", base: "r1", revision: "r3" });
  assert.equal(loads, 1);
  await act(async () => release());
  assert.equal(loads, 2);
});

test("slide question navigation locates its block without focusing it or requesting a second review", async (t) => {
  const ui = await mountWorkspace(t);
  const status = {
    agent: "Solver",
    sessionId: "s",
    sequence: 1,
    state: "blocked" as const,
    kind: "question" as const,
    updatedAt: 42,
    target: { slideId: "p", blockId: "h" },
  };
  await ui.emit({ type: "agentStatus", status });
  const button = ui.container.querySelector<HTMLButtonElement>(
    ".ss-agent-activity button",
  )!;
  await act(async () => button.click());
  await act(async () => {
    button.focus();
    button.click();
  });
  assert.equal(ui.requests.filter((r) => r === "review").length, 2);
  await ui.emit({ type: "goTo", ...status.target, preserveReviewFocus: true });
  assert.ok(ui.stage('[data-block-id="h"][data-located]'));
  assert.equal(ui.win.document.activeElement, button);
  await ui.emit({ type: "goTo", ...status.target });
  assert.equal(ui.win.document.activeElement, ui.stage('[data-block-id="h"]'));
});

test("a paused slide draft can be resumed without following, and errors arriving during human editing remain dismissible", async (t) => {
  const ui = await mountWorkspace(t);
  const preview = {
    agent: "Solver",
    pointer: "panda" as const,
    sessionId: "s",
    expectedRevision: "r1",
    page: {
      ...ui.initial.deck.slides[0],
      blocks: [{ id: "h", type: "heading" as const, text: "Projected" }],
    },
    blockId: "h",
  };
  await ui.emit({ type: "agentPreview", preview });
  const button = (text: string) =>
    [
      ...ui.container.querySelectorAll<HTMLButtonElement>(
        ".ss-agent-activity button",
      ),
    ].find((b) => b.textContent === text)!;
  await act(async () => button("Pause preview").click());
  assert.equal(ui.stage('[data-block-id="h"]').textContent, "Heading");
  assert.equal(
    ui.container.querySelector(".ss-stage [data-agent-pointer]"),
    null,
  );
  assert.ok(button("Resume preview"));
  await act(async () => button("Resume preview").click());
  assert.equal(ui.stage('[data-block-id="h"]').textContent, "Projected");
  assert.ok(
    ui.container.querySelector('.ss-stage [data-agent-pointer="panda"]'),
  );
  assert.equal(button("Follow agent").getAttribute("aria-pressed"), "false");
  await act(async () => button("Pause preview").click());
  await ui.click(ui.stage('[data-block-id="h"] h2'));
  await ui.type(
    ui.win.document.activeElement as unknown as HTMLTextAreaElement,
    "Local edits",
  );
  await ui.emit({
    type: "agentStatus",
    status: {
      agent: "Solver",
      sessionId: "s",
      sequence: 2,
      state: "error",
      message: "Write failed",
      updatedAt: 23,
    },
  });
  assert.match(
    ui.container.querySelector(".ss-agent-activity")?.textContent ?? "",
    /Write failed/,
  );
  await act(async () =>
    ui.container
      .querySelector<HTMLButtonElement>(
        '.ss-agent-activity [aria-label="Close"]',
      )!
      .click(),
  );
  assert.equal(ui.container.querySelector(".ss-agent-activity"), null);
  assert.equal(
    (ui.win.document.activeElement as unknown as HTMLInputElement).value,
    "Local edits",
  );
  await ui.emit({
    type: "agentStatus",
    status: {
      agent: "Solver",
      sessionId: "s",
      sequence: 3,
      state: "done",
      updatedAt: 24,
    },
  });
  await act(async () =>
    ui.container
      .querySelector<HTMLButtonElement>(
        '.ss-agent-activity [aria-label="Close"]',
      )!
      .click(),
  );
  assert.equal(ui.container.querySelector(".ss-agent-activity"), null);
});

test("following respects reduced motion in the thumbnail rail and selecting a canvas element stops the next page change", async (t) => {
  const ui = await mountWorkspace(t);
  const moves: Array<{ label: string | null; behavior?: string }> = [];
  let reduce = false;
  t.mock.method(ui.win, "matchMedia", () => ({ matches: reduce }));
  t.mock.method(
    ui.win.HTMLElement.prototype,
    "scrollIntoView",
    function (this: HTMLElement, options?: ScrollIntoViewOptions) {
      moves.push({
        label: this.getAttribute("aria-label"),
        behavior: options?.behavior,
      });
    },
  );
  const status = {
    agent: "Solver",
    sessionId: "session",
    state: "working" as const,
    sequence: 1,
    updatedAt: 0,
  };
  await ui.emit({ type: "agentStatus", status });
  await act(async () =>
    ui.container
      .querySelector<HTMLButtonElement>(".ss-agent-activity [aria-pressed]")!
      .click(),
  );
  await ui.emit({
    type: "agentStatus",
    status: { ...status, sequence: 2, target: { slideId: "p2" } },
  });
  assert.equal(moves.at(-1)?.behavior, "smooth");
  assert.match(moves.at(-1)?.label ?? "", /^2 · /);
  reduce = true;
  await ui.emit({
    type: "agentStatus",
    status: { ...status, sequence: 3, target: { slideId: "p" } },
  });
  assert.equal(moves.at(-1)?.behavior, "instant");
  assert.match(moves.at(-1)?.label ?? "", /^1 · /);
  const element = ui.stage('[data-overlay-id="label"]');
  const pointer = (type: string, x: number) =>
    new ui.win.PointerEvent(type, {
      bubbles: true,
      isPrimary: true,
      pointerId: 2,
      clientX: x,
      clientY: 220,
    });
  // Happy DOM does not implement pointer capture. Simulate that browser
  // boundary while exercising the actual FreeEditLayer drag handlers.
  const paper = element.closest(".ss-paper")!;
  let captured = false;
  Object.assign(paper, {
    setPointerCapture() {
      captured = true;
    },
    hasPointerCapture() {
      return captured;
    },
    releasePointerCapture() {
      captured = false;
    },
  });
  await act(async () => {
    element.dispatchEvent(pointer("pointerdown", 270));
    element.dispatchEvent(pointer("pointermove", 330));
  });
  assert.ok(captured);
  await ui.emit({
    type: "agentStatus",
    status: { ...status, sequence: 4, target: { slideId: "p2" } },
  });
  assert.equal(ui.stage(".zmd-slides-page").dataset.slideId, "p");
  await ui.emit({ type: "agentCommit", base: "r1", revision: "r2" });
  assert.ok(!ui.requests.includes("reload"));
  await act(async () => {
    element.dispatchEvent(pointer("pointerup", 330));
  });
  assert.equal(captured, false);
  assert.ok(
    !ui.container.querySelector('.ss-agent-activity [aria-pressed="true"]'),
  );
});

test("clicking the audience slide reveals its steps before changing pages, without hijacking links, selections or ink", async (t) => {
  const { container, stage, click, key, win, requests } = await mountWorkspace(
    t,
    ({ deck }) => {
      deck.slides[0].blocks = [
        { id: "h", type: "heading", text: "First" },
        { id: "link", type: "text", text: "[Source](https://example.com/)" },
        { id: "late", type: "text", text: "Result" },
      ];
      deck.slides[0].steps = { late: 1 };
    },
  );
  const page = () => stage(".zmd-slides-page").dataset.slideId;
  const step = () =>
    container.querySelector(".ss-build-progress")?.textContent?.trim();
  await click(container.querySelector('[aria-label="Present"]')!);
  assert.match(step()!, /0\/1/);
  await click(stage("a"));
  assert.ok(requests.includes("openLink"));
  const selection = win.document.getSelection()!;
  selection.selectAllChildren(stage("h2"));
  await click(stage("h2"));
  selection.removeAllRanges();
  const pen = container.querySelector('[aria-label="Pen"]')!;
  await click(pen);
  await act(() => {
    stage(".ss-ink").dispatchEvent(
      new win.MouseEvent("click", { bubbles: true }),
    );
  });
  await click(pen);
  assert.match(step()!, /0\/1/);
  await click(stage("h2"));
  assert.equal(page(), "p");
  assert.match(step()!, /1\/1/);
  await click(stage(".zmd-slides-page"));
  assert.equal(page(), "p2");
  await key("ArrowLeft");
  assert.equal(page(), "p");
  assert.match(step()!, /1\/1/);
});

test("private notes remain in presenter view and never appear on the audience screen", async (t) => {
  const { container, win, click, key } = await mountWorkspace(t, ({ deck }) => {
    deck.slides[0].notes = "Private rehearsal note";
  });
  await click(container.querySelector('[aria-label="Present"]')!);
  await key("n");
  assert.doesNotMatch(
    container.textContent,
    /Private rehearsal note|Speaker notes/,
  );
  await key("Escape");
  await click(container.querySelector('[aria-label="More"]')!);
  await click(
    [...win.document.querySelectorAll('[role="menuitem"]')].find(
      (b) => b.textContent === "Presenter view",
    )!,
  );
  assert.match(container.textContent, /Private rehearsal note/);
});

test("pointer navigation releases the audience controls while keyboard activation retains focus", async (t) => {
  const { container, stage, win, click, key } = await mountWorkspace(
    t,
    ({ deck }) => {
      deck.slides.push({ id: "p3", layout: "content", blocks: [] });
    },
  );
  await click(container.querySelector('[aria-label="Present"]')!);
  await key("End");
  const page = () => stage(".zmd-slides-page").dataset.slideId;
  const previous = container.querySelector('[aria-label="Previous slide"]')!;
  await act(() => {
    previous.focus();
    previous.dispatchEvent(
      new win.MouseEvent("click", { bubbles: true, detail: 1 }),
    );
  });
  assert.equal(page(), "p2");
  assert.ok(
    win.document.activeElement === container.querySelector(".ss-present"),
  );
  await key(" ");
  assert.equal(page(), "p3");
  await act(() => {
    previous.focus();
    previous.click();
  });
  assert.equal(page(), "p2");
  assert.ok(win.document.activeElement === previous);
});

test("the first touch on an idle audience screen wakes controls without changing slides", async (t) => {
  const { container, win, click, stage } = await mountWorkspace(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await click(container.querySelector('[aria-label="Present"]')!);
  await act(async () => t.mock.timers.tick(2800));
  const tap = async (clickTarget = stage("h2")) => {
    await act(() => {
      stage("h2").dispatchEvent(
        new win.PointerEvent("pointerdown", {
          bubbles: true,
          pointerType: "touch",
        }),
      );
    });
    await act(() => {
      clickTarget.dispatchEvent(
        new win.MouseEvent("click", { bubbles: true, detail: 1 }),
      );
    });
  };
  // Chromium retargets the synthetic click if a control appeared under
  // the finger between pointerdown and the end of the tap.
  await tap(container.querySelector('[aria-label="Exit presentation"]')!);
  assert.ok(container.querySelector(".ss-present"));
  await act(async () => t.mock.timers.tick(2800));
  await tap();
  assert.equal(stage(".zmd-slides-page").dataset.slideId, "p");
  assert.ok(!container.querySelector(".ss-idle"));
  await tap();
  assert.equal(stage(".zmd-slides-page").dataset.slideId, "p2");
});

test("speaker notes scroll to the start on page changes but retain position between steps", async (t) => {
  const { container, win, click, key } = await mountWorkspace(t, ({ deck }) => {
    for (const page of deck.slides) page.notes = (page.id + "\n").repeat(80);
    deck.slides[0].steps = { h: 1 };
  });
  await click(container.querySelector('[aria-label="More"]')!);
  await click(
    [...win.document.querySelectorAll('[role="menuitem"]')].find(
      (b) => b.textContent === "Presenter view",
    )!,
  );
  const notes = () => container.querySelector(".ss-presenter aside")!;
  notes().scrollTop = 800;
  await key("ArrowRight");
  assert.equal(notes().scrollTop, 800);
  await key("ArrowRight");
  assert.match(notes().textContent, /p2/);
  assert.equal(notes().scrollTop, 0);
});

test("SlidesApp injects host-provided math CSS when not bundled inline", async (t) => {
  const mathCss =
    '@font-face{font-family:KaTeX_Main;src:url("data:font/woff2;base64,AAAA") format("woff2")}';
  const { container } = await mountWorkspace(t, undefined, undefined, mathCss);
  const styles = [...container.querySelectorAll("style")].map(
    (el) => el.textContent ?? "",
  );
  assert.ok(
    styles.some(
      (css) => css.includes(mathCss) && css.includes(".zmd-slides-page"),
    ),
  );
});
