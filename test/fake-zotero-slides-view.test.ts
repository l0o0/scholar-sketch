import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  cancelDocumentPrints,
  renderDocumentPdf,
} from "../src/modules/print-document.ts";
import { openSlidesAttachment } from "../src/modules/slides/open.ts";
import { openTestWorkspace } from "./helpers/slides-workspace-client.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";
import {
  renderSlideText,
  slideCitations,
} from "../src/modules/slides/render.ts";
import { slidesReview } from "../src/modules/slides/review.ts";
import type { SaveSlideReviewDraft } from "../src/modules/slides/review.ts";
import {
  slidesService,
  type SlidesSnapshot,
} from "../src/modules/slides/service.ts";
import {
  publishAgentEdit,
  publishAgentStatus,
  beginAgentEditCommit,
  clearAgentEdits,
} from "../src/modules/agent-edit-activity";
import { getString } from "../src/utils/locale.ts";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("slide Markdown renders citations and leaves HTML, remote images, and code inert", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const root = win.document.createElement("div") as unknown as HTMLElement;
  const clicked: string[] = [];
  const navigated: string[] = [];
  // Mimic Zotero's strict XHTML fragment setter, which rejects HTML void tags.
  Object.defineProperty(root, "innerHTML", {
    set() {
      throw new Error("Invalid XHTML fragment");
    },
  });
  renderSlideText(
    root,
    [
      "# 中文标题",
      "---",
      "Line one  \nLine two",
      "**Evidence** [@zotero-user-ABCD1234; @zotero-user-NONE1234]",
      "`[@zotero-user-ABCD1234]`",
      '<script src="https://example.test/test.js"></script>',
      "![Figure](https://example.test/figure.png) [unsafe](javascript:alert(1))",
    ].join("\n\n"),
    new Map([
      [
        "zotero-user-ABCD1234",
        {
          id: "zotero-user-ABCD1234",
          exists: true,
          title: "Actual library record",
          creators: "Lin",
          year: "2025",
          href: "zotero://select/library/items/ABCD1234",
        },
      ],
    ]),
    {
      openCitation: (href) => clicked.push(href),
      openLink: (href) => navigated.push(href),
    },
  );
  assert.equal(root.querySelector("h1")?.textContent, "中文标题");
  assert.equal(root.querySelector("strong")?.textContent, "Evidence");
  assert.ok(root.querySelector("hr"));
  assert.ok(root.querySelector("br"));
  assert.equal(
    root.querySelector("code")?.textContent,
    "[@zotero-user-ABCD1234]",
  );
  assert.equal(
    root.querySelector("img,script,a:not(.zmd-slides-citation)"),
    null,
  );
  assert.equal(
    root.querySelector("[data-slides-missing-citation]")?.textContent,
    "@zotero-user-NONE1234",
  );
  const reference = root.querySelector<HTMLAnchorElement>(
    "a.zmd-slides-citation",
  )!;
  assert.equal(reference.textContent, "Lin 2025");
  reference.click();
  assert.deepEqual(clicked, ["zotero://select/library/items/ABCD1234"]);
  renderSlideText(root, "[source](https://example.test/)", new Map(), {
    openLink: (href) => navigated.push(href),
  });
  const middleClick = new win.MouseEvent("auxclick", {
    button: 1,
    cancelable: true,
  });
  root.querySelector("a")!.dispatchEvent(middleClick);
  assert.equal(middleClick.defaultPrevented, true);
  assert.deepEqual(navigated, ["https://example.test/"]);
});

test("group slides resolve citations from their own library across content and notes", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const lookedUp: [number, string][] = [];
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Libraries: { userLibraryID: 1 },
      Groups: { get: (id: number) => ({ libraryID: id + 10 }) },
      Items: {
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) => {
          lookedUp.push([libraryID, key]);
          return {
            key,
            libraryID,
            isRegularItem: () => true,
            getField: () => "Reference",
          };
        },
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "Zotero", original);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const refs = await slideCitations(
    {
      id: "content",
      layout: "content",
      blocks: [
        {
          id: "body",
          type: "text",
          text: "[@zotero-user-PRIVATE1; @zotero-group-3-GROUPREF]",
        },
      ],
      notes: "[@zotero-group-7-OTHERLIB]",
    },
    13,
  );
  assert.deepEqual(lookedUp, [[13, "GROUPREF"]]);
  assert.equal(refs.get("zotero-user-PRIVATE1")?.exists, false);
  assert.equal(refs.get("zotero-group-7-OTHERLIB")?.exists, false);
  assert.equal(refs.get("zotero-group-3-GROUPREF")?.title, "Reference");
});

test("timed out and cancelled print jobs remove their browser and cannot print later", async (t) => {
  const win = new Window();
  const original = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { locale: "en-US" },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "Zotero", original);
    else Reflect.deleteProperty(globalThis, "Zotero");
    return win.happyDOM.close();
  });
  let onTimeout: (() => void) | undefined;
  let prints = 0;
  const loadedDocument =
    win.document.implementation.createHTMLDocument("Print");
  Object.defineProperties(loadedDocument, {
    documentURI: {
      get: () =>
        win.document.querySelector(".print-browser")?.getAttribute("src"),
    },
    readyState: { value: "complete" },
  });
  let viewportWidth = 0;
  let onResize: (() => void) | undefined;
  Object.defineProperty(loadedDocument.documentElement, "clientWidth", {
    get: () => viewportWidth,
  });
  Object.defineProperty(win, "ResizeObserver", {
    value: class {
      constructor(private readonly callback: () => void) {}
      observe() {
        onResize = this.callback;
      }
      disconnect() {
        onResize = undefined;
      }
    },
  });
  const createBrowser = () => {
    const element = win.document.createElement("div");
    element.className = "print-browser";
    Object.defineProperties(element, {
      contentDocument: { configurable: true, value: win.document },
      browsingContext: {
        value: {
          print: () => {
            prints++;
          },
        },
      },
    });
    return element;
  };
  Object.defineProperty(win.document, "createXULElement", {
    value: createBrowser,
  });
  const owner = win as unknown as Window;
  const timeout = t.mock.method(owner, "setTimeout", (callback: () => void) => {
    onTimeout = callback;
    return 1;
  });
  const timerCleanup = t.mock.method(owner, "clearTimeout", () => {});
  for (const cancel of [
    () => onTimeout!(),
    () => cancelDocumentPrints(owner),
  ]) {
    viewportWidth = 0;
    let finishPreparation!: () => void;
    const preparation = new Promise<void>((resolve) => {
      finishPreparation = resolve;
    });
    let prepared: Document | undefined;
    const job = renderDocumentPdf(
      owner,
      "Title",
      "/unused.pdf",
      "slides",
      async (document) => {
        prepared = document;
        await preparation;
      },
    );
    const frame = win.document.querySelector(".print-browser")!;
    frame.dispatchEvent(new win.Event("load"));
    await settle();
    assert.equal(prepared, undefined);
    Object.defineProperty(frame, "contentDocument", { value: loadedDocument });
    frame.dispatchEvent(new win.Event("load"));
    await settle();
    assert.equal(prepared, undefined);
    viewportWidth = 1280;
    onResize!();
    await settle();
    assert.equal(prepared, loadedDocument);
    cancel();
    await assert.rejects(job);
    assert.equal(win.document.querySelector(".print-browser"), null);
    finishPreparation();
    await settle();
    assert.equal(prints, 0);
  }
  assert.equal(timerCleanup.mock.callCount(), 2);
  timeout.mock.restore();
  timerCleanup.mock.restore();
});

test("opening a linked slides attachment claims the route and shows the unsupported notice", async (t) => {
  const notices: string[] = [];
  for (const [name, value] of Object.entries({
    Zotero: {
      Attachments: { LINK_MODE_IMPORTED_FILE: 0, LINK_MODE_LINKED_URL: 3 },
    },
    addon: { data: { config: { addonName: "Scholar Sketch" } } },
    ztoolkit: {
      ProgressWindow: class {
        createLine(entry: { text: string }) {
          notices.push(entry.text);
          return this;
        }
        show() {}
      },
    },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const linkedSlides = {
    isAttachment: () => true,
    attachmentFilename: "Talk.slides.json",
    attachmentLinkMode: 2,
  } as unknown as Zotero.Item;
  assert.equal(await openSlidesAttachment(linkedSlides), true);
  assert.deepEqual(notices, [getString("slides-linked")]);
});

async function setupSlideView(t: test.TestContext) {
  let workspace: Awaited<ReturnType<typeof openTestWorkspace>> | undefined;
  // Node runs after hooks in registration order. Close the view before the
  // fake host removes its files and globals while a review refresh is in flight.
  t.after(() => workspace?.view.dispose());
  const host = await setupSlides(t);
  async function open(
    win: Window,
    item: Zotero.Item,
    snapshot: SlidesSnapshot,
    onLocation?: (id: string) => void,
  ) {
    workspace = await openTestWorkspace(t, win, item, snapshot, onLocation);
    return workspace;
  }
  return { host, open };
}

test("the workspace keeps review drafts across external and historical revisions", async (t) => {
  const { open } = await setupSlideView(t);
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const snapshot: SlidesSnapshot = {
    itemID: 7,
    ref: { key: "SLIDES01", library: { type: "user" }, type: "slides" },
    revision: "a".repeat(64),
    createdAt: "2026-12-02T00:00:00Z",
    deck: {
      schemaVersion: 1,
      title: "Slides",
      slides: [
        {
          id: "title",
          layout: "title",
          blocks: [{ id: "h1", type: "heading", text: "Welcome" }],
          notes: "First page notes",
        },
        {
          id: "middle",
          layout: "content",
          blocks: [
            { id: "claim", type: "text", text: "Original claim" },
            { id: "figure", type: "image", asset: "assets/lost.png" },
          ],
        },
      ],
    },
    feedbackIds: [],
  };
  const newer: SlidesSnapshot = {
    ...snapshot,
    revision: "b".repeat(64),
    deck: {
      ...snapshot.deck,
      slides: [
        snapshot.deck.slides[0],
        {
          ...snapshot.deck.slides[1],
          blocks: [{ id: "claim", type: "text", text: "Revised claim" }],
        },
      ],
    },
  };
  let listener: () => void = () => {};
  t.mock.method(slidesService, "subscribe", (_itemID, changed) => {
    listener = changed;
    return () => {};
  });
  let current = newer;
  t.mock.method(slidesService, "read", async (_itemID, revision) =>
    revision === snapshot.revision ? snapshot : current,
  );
  t.mock.method(slidesService, "readSourceRevision", async (_id, revision) =>
    revision === snapshot.revision ? snapshot : current,
  );
  t.mock.method(slidesService, "listSourceRevisions", async () =>
    current.revision === newer.revision
      ? [newer, snapshot]
      : [current, newer, snapshot],
  );
  const restore = t.mock.method(
    slidesService,
    "restoreRevision",
    async (_itemID, options) => {
      assert.deepEqual(options, {
        revisionId: snapshot.revision,
        expectedRevision: newer.revision,
      });
      current = {
        ...snapshot,
        revision: "c".repeat(64),
        parentRevision: newer.revision,
      };
      return current;
    },
  );
  t.mock.method(slidesService, "getAsset", async () => {
    throw new Error("Missing figure");
  });
  t.mock.method(slidesReview, "list", async () => ({
    target: snapshot.ref,
    revision: snapshot.revision,
    threads: [],
  }));
  const writes: SaveSlideReviewDraft[] = [];
  let refuse = true;
  t.mock.method(slidesReview, "saveDraft", async (_id, draft) => {
    if (refuse) throw new Error("Rejected write");
    writes.push(structuredClone(draft));
  });
  const selected: string[] = [];
  const tab = await open(
    win,
    {
      id: 7,
      key: "SLIDES01",
      libraryID: 1,
      isEditable: () => true,
      parentItem: false,
    } as unknown as Zotero.Item,
    snapshot,
    (id) => selected.push(id),
  );
  assert.equal(tab.initial().slideId, "title");
  assert.equal(tab.initial().deck.slides[0].notes, "First page notes");
  await tab.request("select", { slideId: "middle" });
  await assert.rejects(
    tab.request("image", { asset: "assets/lost.png" }),
    /Missing figure/,
  );
  await tab.request("review", {
    open: true,
    slideId: "middle",
    blockId: "claim",
    pin: { x: 100, y: 120 },
    compose: true,
  });
  const input = tab.host.querySelector("textarea")!;
  input.value = "Unsubmitted evidence query";
  input.dispatchEvent(
    new win.Event("input", { bubbles: true }) as unknown as Event,
  );
  listener();
  await t.waitFor(() =>
    assert.ok(
      tab.events.some(
        (e) => e.type === "external" && e.revision === newer.revision,
      ),
    ),
  );
  assert.equal(tab.initial().revision, snapshot.revision);
  await assert.rejects(tab.request("reload", {}));
  assert.equal(input.value, "Unsubmitted evidence query");
  assert.equal(tab.initial().revision, snapshot.revision);
  refuse = false;
  await tab.request("reload", {});
  assert.equal(tab.initial().revision, newer.revision);
  assert.equal(tab.initial().slideId, "middle");
  assert.deepEqual(writes, [
    {
      allowPrevious: true,
      expectedRevision: snapshot.revision,
      body: "Unsubmitted evidence query",
      anchor: { slideId: "middle", blockId: "claim", pin: { x: 100, y: 120 } },
    },
  ]);
  assert.equal(selected.at(-1), "middle");

  async function history() {
    await tab.request("history", {});
    const dialog = tab.host.querySelector("dialog")!;
    const select = dialog.querySelector("select")!;
    select.value = snapshot.revision;
    select.dispatchEvent(new win.Event("change") as unknown as Event);
    const button = (key: Parameters<typeof getString>[0]) =>
      [...dialog.querySelectorAll("button")].find(
        (b) => b.textContent === getString(key),
      )!;
    return { select, button };
  }
  const past = await history();
  assert.equal(past.select.options.length, 2);
  past.button("slides-view-preview").click();
  await t.waitFor(() =>
    assert.equal(tab.initial().revision, snapshot.revision),
  );
  assert.equal(tab.initial().editable, false);
  await assert.rejects(
    tab.request("draft", {
      deck: snapshot.deck,
      expectedRevision: snapshot.revision,
      editRev: 1,
    }),
    { code: "READ_ONLY" },
  );
  const restoreDialog = await history();
  let approved = false;
  Object.defineProperty(win, "confirm", { value: () => approved });
  restoreDialog.button("revision-history-restore").click();
  assert.equal(restore.mock.callCount(), 0);
  approved = true;
  restoreDialog.button("revision-history-restore").click();
  await t.waitFor(() => assert.equal(tab.initial().revision, current.revision));
  assert.equal(restore.mock.callCount(), 1);
  assert.equal(tab.initial().editable, true);
  const latest = await history();
  assert.equal(latest.select.options.length, 3);
});

function exportWindow(
  t: test.TestContext,
  destination: string,
  browsingContext: object,
) {
  const win = new Window(),
    content = new Window();
  t.after(async () => {
    await win.close();
    await content.close();
  });
  Object.assign(ztoolkit, {
    FilePicker: class {
      async open() {
        return destination;
      }
    },
  });
  Object.defineProperty(content.document.documentElement, "clientWidth", {
    value: 1280,
  });
  Object.defineProperty(content.document, "documentURI", {
    value: "about:blank?scholar-sketch-print",
  });
  Object.defineProperty(content.document, "readyState", { value: "complete" });
  Object.defineProperty(content.document, "fonts", {
    value: { ready: Promise.resolve() },
  });
  Object.defineProperty(win.document, "createXULElement", {
    value: () => {
      const frame = win.document.createElement("div");
      Object.defineProperties(frame, {
        contentDocument: { value: content.document },
        browsingContext: { value: browsingContext },
      });
      queueMicrotask(() => frame.dispatchEvent(new win.Event("load")));
      return frame;
    },
  });
  return { win, content };
}

test("PDF export reports a conflict to the workspace and preserves the replacement file", async (t) => {
  const fs = await import("node:fs/promises"),
    path = await import("node:path");
  const { host, open } = await setupSlideView(t);
  const snapshot = await slidesService.create({ deck: sampleDeck });
  const target = path.join(host.root, "talk.pdf");
  await fs.writeFile(target, "mine");
  const before = new Set(await fs.readdir(host.root));
  Object.assign(Zotero, { getTempDirectory: () => ({ path: host.root }) });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Components");
  Object.defineProperty(globalThis, "Components", {
    configurable: true,
    value: {
      classes: {
        "@mozilla.org/gfx/printsettings-service;1": {
          getService: () => ({ createNewPrintSettings: () => ({}) }),
        },
      },
      interfaces: { nsIPrintSettings: {} },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Components", previous);
    else Reflect.deleteProperty(globalThis, "Components");
  });
  const { win } = exportWindow(t, target, {
    async print({ toFileName }: { toFileName: string }) {
      await fs.writeFile(toFileName, "%PDF-test");
      await fs.writeFile(target, "next");
    },
  });
  const tab = await open(win, host.item(snapshot.itemID), snapshot);
  await assert.rejects(
    tab.request("export", { format: "pdf", styleCss: tab.style() }),
    { message: getString("slides-view-export-conflict") },
  );
  assert.equal(await fs.readFile(target, "utf8"), "next");
  assert.deepEqual(new Set(await fs.readdir(host.root)), before);
});

test("PNG export captures each logical page at 2× and publishes the numbered set only on success", async (t) => {
  const fs = await import("node:fs/promises"),
    path = await import("node:path");
  const { exportSlidesPng } = await import("../src/modules/slides/png.ts");
  const host = await setupSlides(t);
  const snapshot = await slidesService.create({
    deck: {
      ...sampleDeck,
      title: "Test pages",
      slides: [sampleDeck.slides[0], { ...sampleDeck.slides[0], id: "second" }],
    },
  });
  const parent = path.join(host.root, "exports");
  await fs.mkdir(parent);
  let current = true,
    stopOnSecond = false;
  let overflow = false;
  let sampled = "";
  const { win, content } = exportWindow(t, parent, {
    currentWindowGlobal: {
      drawSnapshot: async (rect: DOMRect, scale: number) => {
        assert.deepEqual(
          [rect.x, rect.y, rect.width, rect.height, scale],
          [0, 0, 1280, 720, 2],
        );
        const pages = content.document.querySelectorAll(".zmd-slides-page");
        assert.equal(pages.length, 1);
        const page = pages[0].getAttribute("data-slide-id")!;
        if (stopOnSecond && page === "second") current = false;
        return { page, close() {} };
      },
    },
  });
  const measurements = (height: boolean) =>
    function (this: HTMLElement) {
      return this.classList.contains("zmd-slides-blocks")
        ? height
          ? 600
          : 1120
        : 0;
    };
  Object.defineProperties(content.HTMLElement.prototype, {
    clientWidth: { get: measurements(false), configurable: true },
    clientHeight: { get: measurements(true), configurable: true },
    scrollHeight: {
      get: function (this: HTMLElement) {
        return this.classList.contains("zmd-slides-blocks") &&
          overflow &&
          this.parentElement?.dataset.slideId === "second"
          ? 790
          : 0;
      },
      configurable: true,
    },
  });
  t.mock.method(win.HTMLCanvasElement.prototype, "getContext", function (
    this: HTMLCanvasElement,
  ) {
    assert.deepEqual([this.width, this.height], [2560, 1440]);
    return {
      drawImage: (bitmap: { page: string }) => {
        sampled = bitmap.page;
      },
    };
  } as never);
  t.mock.method(
    win.HTMLCanvasElement.prototype,
    "toBlob",
    (callback: (blob: Blob) => void, type: string) => {
      assert.equal(type, "image/png");
      callback(new Blob([sampled], { type }));
    },
  );
  const run = () =>
    exportSlidesPng(win as unknown as Window, snapshot, () => current);
  stopOnSecond = true;
  await assert.rejects(run(), /cancelled/);
  assert.deepEqual(await fs.readdir(parent), []);
  current = true;
  stopOnSecond = false;
  overflow = true;
  await assert.rejects(
    run(),
    (error: unknown) =>
      error instanceof Error && "page" in error && error.page === 2,
  );
  assert.deepEqual(await fs.readdir(parent), []);
  overflow = false;
  const dir = path.join(parent, "Test pages - PNG");
  const move = IOUtils.move;
  const race = t.mock.method(IOUtils, "move", async (source, dest, options) => {
    if (dest !== dir) return move(source, dest, options);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "other-export"), "keep");
    // IOUtils treats an existing directory as a parent, including with noOverwrite.
    await fs.rename(source, path.join(dir, path.basename(source)));
  });
  await assert.rejects(run(), /destination-exists/);
  assert.deepEqual(await fs.readdir(dir), ["other-export"]);
  assert.equal(
    await fs.readFile(path.join(dir, "other-export"), "utf8"),
    "keep",
  );
  race.mock.restore();
  await fs.rm(dir, { recursive: true });
  assert.equal(await run(), true);
  assert.deepEqual(await fs.readdir(dir), ["001.png", "002.png"]);
  assert.equal(await fs.readFile(path.join(dir, "001.png"), "utf8"), "s-one");
  assert.equal(await fs.readFile(path.join(dir, "002.png"), "utf8"), "second");
  await assert.rejects(run(), /destination-exists/);
  assert.deepEqual(await fs.readdir(parent), ["Test pages - PNG"]);
});

test("opening in the middle of a slide preview replays the patch and only adopts the exact clean commit", async (t) => {
  const { open } = await setupSlideView(t);
  const owner = "slides-preview-test";
  t.after(() => clearAgentEdits(owner));
  const initial = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const item = await Zotero.Items.getAsync(initial.itemID);
  const base = {
    agent: sampleSource.agent,
    sessionId: sampleSource.sessionId,
    expectedRevision: initial.revision,
    kind: "slides" as const,
  };
  const patch = (text: string) => ({
    slideId: "s-one",
    blockId: "heading",
    value: { id: "heading", type: "heading" as const, text },
  });
  publishAgentEdit(
    item.id,
    { ...base, sequence: 1, patch: patch("Typing") },
    owner,
  );
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const tab = await open(win, item, initial);
  const shown = tab.initial();
  assert.equal(shown.agentStatus?.state, "working");
  assert.equal(shown.agentStatus?.target?.blockId, "heading");
  assert.equal(shown.agentPreview?.page.blocks[0].id, "heading");
  assert.deepEqual(shown.agentPreview?.page.blocks[0], patch("Typing").value);
  assert.deepEqual(shown.deck, sampleDeck);
  publishAgentEdit(
    item.id,
    { ...base, sequence: 2, patch: patch("Rendered") },
    owner,
  );
  await t.waitFor(() =>
    assert.ok(
      tab.events.some(
        (e) =>
          e.type === "agentPreview" &&
          e.preview?.page.blocks.some(
            (b) => b.type === "heading" && b.text === "Rendered",
          ),
      ),
    ),
  );
  assert.deepEqual((await slidesService.read(item.id)).deck, sampleDeck);
  const finish = beginAgentEditCommit(item.id, base, owner);
  const saved = await slidesService.update(item.id, {
    expectedRevision: initial.revision,
    source: sampleSource,
    patch: patch("Committed"),
  });
  const target = { slideId: "s-one", blockId: "heading" };
  finish(saved.revision, target);
  await t.waitFor(() =>
    assert.ok(
      tab.events.some(
        (e) => e.type === "agentCommit" && e.revision === saved.revision,
      ),
    ),
  );
  await tab.request("reload", {
    agentCommit: { base: initial.revision, revision: "other" },
  });
  assert.equal(tab.initial().revision, initial.revision);
  await tab.request("reload", {
    agentCommit: { base: initial.revision, revision: saved.revision, target },
  });
  assert.equal(tab.initial().revision, saved.revision);
  assert.deepEqual(
    tab.events.findLast((e) => e.type === "snapshot")?.agentCommit?.target,
    target,
  );
  assert.equal(tab.initial().agentStatus?.state, "done");
  publishAgentStatus(
    item.id,
    {
      ...base,
      expectedRevision: saved.revision,
      sequence: 3,
      state: "blocked",
      kind: "question",
      target,
    },
    owner,
  );
  await t.waitFor(() =>
    assert.ok(
      tab.events.some(
        (e) => e.type === "agentStatus" && e.status?.kind === "question",
      ),
    ),
  );
  clearAgentEdits(owner);
  await t.waitFor(() =>
    assert.ok(
      tab.events.some((e) => e.type === "agentStatus" && e.status === null),
    ),
  );
  assert.equal(tab.initial().agentPreview, null);
  assert.deepEqual(
    tab.initial().deck.slides[0].blocks[0],
    patch("Committed").value,
  );
});

test("two agent revisions arriving before reload can be adopted together without admitting an unrelated revision", async (t) => {
  const { open } = await setupSlideView(t);
  const lateReview = Promise.withResolvers<void>();
  t.after(async () => {
    lateReview.resolve();
    await settle();
  });
  const owner = "slides-fast-agent";
  t.after(() => clearAgentEdits(owner));
  const initial = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const item = await Zotero.Items.getAsync(initial.itemID);
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const tab = await open(win, item, initial);
  async function patch(base: string, text: string) {
    const target = { slideId: "s-one", blockId: "heading" };
    const finish = beginAgentEditCommit(
      item.id,
      { ...sampleSource, expectedRevision: base },
      owner,
    );
    const saved = await slidesService.update(item.id, {
      expectedRevision: base,
      source: sampleSource,
      patch: { ...target, value: { id: "heading", type: "heading", text } },
    });
    finish(saved.revision, target);
    return saved.revision;
  }
  const first = await patch(initial.revision, "Step 1");
  const second = await patch(first, "Step 2");
  await t.waitFor(() =>
    assert.ok(
      tab.events.some(
        (e) =>
          e.type === "agentCommit" &&
          e.base === initial.revision &&
          e.revision === second,
      ),
    ),
  );
  await tab.request("reload", {
    agentCommit: { base: initial.revision, revision: first },
  });
  assert.equal(tab.initial().revision, initial.revision);
  // The revision can arrive before its review data. Deliver a failed read
  // after host teardown to exercise the outstanding refresh on close.
  t.mock.method(slidesReview, "list", async () => {
    await lateReview.promise;
    throw new Error("Review data removed with the host");
  });
  await tab.request("reload", {
    agentCommit: { base: initial.revision, revision: second },
  });
  assert.equal(tab.initial().revision, second);
  assert.deepEqual(tab.initial().deck.slides[0].blocks[0], {
    id: "heading",
    type: "heading",
    text: "Step 2",
  });
});

test("viewing a blocked slide question focuses the matching review thread and locates the block without moving focus to the iframe", async (t) => {
  const { open } = await setupSlideView(t);
  const initial = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const anchor = { slideId: "s-one", blockId: "heading" };
  const requested = await slidesReview.postQuestion(initial.itemID, {
    source: sampleSource,
    expectedRevision: initial.revision,
    anchor,
    body: "Question for this session",
  });
  await slidesReview.postQuestion(initial.itemID, {
    source: { ...sampleSource, sessionId: "other-session" },
    expectedRevision: initial.revision,
    anchor,
    body: "Different session",
  });
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const item = await Zotero.Items.getAsync(initial.itemID);
  const tab = await open(win, item, initial);
  await tab.request("review", {
    open: true,
    slideId: anchor.slideId,
    question: { sessionId: sampleSource.sessionId, target: anchor },
  });
  const thread = win.document.activeElement;
  assert.equal(thread?.getAttribute("data-thread-id"), requested.id);
  assert.match(thread?.textContent ?? "", /Question for this session/);
  assert.ok(
    tab.events.some(
      (e) =>
        e.type === "goTo" &&
        e.slideId === anchor.slideId &&
        e.blockId === anchor.blockId &&
        e.preserveReviewFocus,
    ),
  );
});
