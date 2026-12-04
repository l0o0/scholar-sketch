import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  cancelDocumentPrints,
  renderDocumentPdf,
} from "../src/modules/print-document.ts";
import { openSlidesAttachment } from "../src/modules/slides/open.ts";
import { mountSlidesReviewView } from "../src/modules/slides/review-view.ts";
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

test("native view owns its visible revision and carries unsaved review into a revision switch", async (t) => {
  const win = new Window();
  const zotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const toolkit = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    writable: true,
    value: {
      Prefs: { get: () => undefined },
      Libraries: { get: () => ({ editable: true, filesEditable: true }) },
      Users: { getCurrentUserID: () => 42 },
      ItemTypes: { getName: () => "presentation" },
    },
  });
  Object.defineProperty(globalThis, "ztoolkit", {
    configurable: true,
    writable: true,
    value: { log() {} },
  });
  t.after(async () => {
    await view.dispose();
    if (zotero) Object.defineProperty(globalThis, "Zotero", zotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
    if (toolkit) Object.defineProperty(globalThis, "ztoolkit", toolkit);
    else Reflect.deleteProperty(globalThis, "ztoolkit");
    await win.happyDOM.close();
  });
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
  const host = win.document.body as unknown as HTMLElement;
  const selected: string[] = [];
  const view = mountSlidesReviewView(
    host,
    {
      id: 7,
      libraryID: 1,
      isEditable: () => true,
      parentItem: false,
    } as unknown as Zotero.Item,
    snapshot,
    "title",
    (id) => selected.push(id),
  );
  await settle();
  const stage = host.querySelector<HTMLElement>(".zmd-slides-stage")!;
  assert.equal(
    stage.querySelector("[data-slide-id]")?.getAttribute("data-slide-id"),
    "title",
  );
  assert.ok(
    host
      .querySelector(".zmd-slides-notes")
      ?.textContent?.includes("First page notes"),
  );
  stage.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }) as unknown as KeyboardEvent,
  );
  await settle();
  assert.match(stage.textContent!, /Original claim/);
  assert.match(stage.textContent!, /slides-view-missing-image/);
  const action = (id: Parameters<typeof getString>[0]) =>
    [...host.querySelectorAll("button")].find(
      (node) => node.textContent === getString(id),
    );
  action("markdown-review-title")!.click();
  action("slides-view-comment-block")!.click();
  const input = host.querySelector("textarea")!;
  input.value = "Unsubmitted evidence query";
  input.dispatchEvent(
    new win.Event("input", { bubbles: true }) as unknown as Event,
  );
  listener();
  await settle();
  assert.match(stage.textContent!, /Original claim/);
  assert.equal(input.value, "Unsubmitted evidence query");
  action("slides-view-load-new")!.click();
  await settle();
  assert.match(stage.textContent!, /Original claim/);
  assert.equal(input.value, "Unsubmitted evidence query");
  assert.equal(view.needsSave(), true);
  refuse = false;
  action("slides-view-load-new")!.click();
  await settle();
  assert.match(stage.textContent!, /Revised claim/);
  assert.deepEqual(writes, [
    {
      allowPrevious: true,
      expectedRevision: snapshot.revision,
      body: "Unsubmitted evidence query",
      anchor: { slideId: "middle", blockId: "claim" },
    },
  ]);
  assert.equal(selected.at(-1), "middle");
  assert.equal(view.needsSave(), false);

  const history = host.querySelector(".zmd-slides-history")!;
  const select = history.querySelector("select")!;
  history.open = true;
  history.dispatchEvent(new win.Event("toggle") as unknown as Event);
  await settle();
  assert.equal(select.options.length, 2);
  select.value = snapshot.revision;
  select.dispatchEvent(new win.Event("change") as unknown as Event);
  await settle();
  assert.match(stage.textContent!, /Original claim/);
  const publish = action("revision-history-restore")!;
  assert.equal(publish.hidden, false);
  let approved = false;
  Object.defineProperty(win, "confirm", { value: () => approved });
  publish.click();
  assert.equal(restore.mock.callCount(), 0);
  approved = true;
  publish.click();
  await settle();
  assert.equal(restore.mock.callCount(), 1);
  assert.equal(select.value, current.revision);
  assert.equal(select.options.length, 3);
  assert.equal(publish.hidden, true);
});
