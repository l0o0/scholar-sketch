import assert from "node:assert/strict";
import { config } from "../package.json";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import {
  mountMarkdownEditorSurface,
  closeMarkdownSession,
} from "../src/modules/markdown/tab.ts";
import { clearNoteLibraries } from "../src/modules/markdown/note-library.ts";
import { reviewService } from "../src/modules/markdown/review.ts";
import {
  createReviewAnchor,
  reviewRevision,
  type ReviewThread,
} from "../src/modules/markdown/review-model.ts";
import { getString } from "../src/utils/locale.ts";
import { sessionRegistry } from "../src/modules/markdown/session-registry.ts";
import {
  EDITOR_MESSAGE_SOURCE,
  EDITOR_PROTOCOL_VERSION,
  computeStats,
} from "../src/modules/markdown/editor-protocol.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function uiElement(doc: Document, tag: string, options: any = {}): HTMLElement {
  const node = doc.createElement(tag);
  node.classList.add(...(options.classList || []));
  Object.assign(node.style, options.styles);
  Object.assign(node, options.properties);
  for (const [key, value] of Object.entries(options.attributes || {}))
    node.setAttribute(key, String(value));
  for (const child of options.children || [])
    node.append(uiElement(doc, child.tag, child));
  return node;
}

async function fixture(
  t: TestContext,
  surface: "tab" | "window",
  linkMode = 2,
) {
  const globals = globalThis as any;
  const previous = new Map(
    Reflect.ownKeys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globals, key)!,
    ]),
  );
  const win = new Window({
    url: "https://reading.example/",
    settings: { disableIframePageLoading: true },
  });
  const source = "# Reading\n\nSelected reading sentence.";
  const item: any = {
    id: surface === "tab" ? 7101 : 7102,
    key: surface === "tab" ? "READ0001" : "READ0002",
    libraryID: 1,
    attachmentFilename: "Reading.md",
    attachmentContentType: "text/markdown",
    attachmentLinkMode: linkMode,
    isAttachment: () => true,
    isRegularItem: () => false,
    isNote: () => false,
    isEditable: () => true,
    isStoredFileAttachment: () => linkMode < 2,
    getField: (field: string) => (field === "title" ? "Reading" : ""),
    getFilePathAsync: async () => "/fixture/Reading.md",
  };
  const prefs = new Map<string, unknown>();
  const observers = new Map<number, { notify(...args: any[]): void }>();
  let nextObserver = 0;
  let active = true;
  let currentUser = 42;
  const requests: {
    text: string;
    options: unknown;
    finish(value: unknown): void;
  }[] = [];
  Object.assign(globals, {
    __buildVersion__: "0.2.26",
    __buildTime__: "2026-11-10T00:00:00Z",
    addon: {
      data: { config: { addonRef: "bamboo", addonName: "Scholar Sketch" } },
    },
    ztoolkit: {
      log() {},
      UI: { createElement: uiElement },
      getGlobal: (key: string) => (win as any)[key],
    },
    Zotero: {
      locale: "en-US",
      debug() {},
      logError() {},
      getMainWindow: () => win,
      Prefs: {
        get: (key: string) =>
          key.endsWith("featureUpdatesSeenVersion")
            ? "0.2.26"
            : key.endsWith("markdownToolbarMode")
              ? "always"
              : prefs.get(key),
        set: (key: string, value: unknown) => prefs.set(key, value),
        registerObserver: () => Symbol(),
        unregisterObserver() {},
      },
      Libraries: {
        userLibraryID: 1,
        get: () => ({ editable: true, filesEditable: true }),
      },
      Items: { get: () => item, getAll: async () => [item] },
      Users: {
        getCurrentUserID: () => currentUser,
        getLocalUserKey: () => "LOCALKEY",
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        LINK_MODE_IMPORTED_URL: 1,
        LINK_MODE_LINKED_FILE: 2,
        LINK_MODE_LINKED_URL: 3,
      },
      File: { getContentsAsync: async () => source },
      Notifier: {
        registerObserver: (observer: { notify(...args: any[]): void }) => {
          const id = ++nextObserver;
          observers.set(id, observer);
          return id;
        },
        unregisterObserver: (id: number) => observers.delete(id),
      },
      PDFTranslate: {
        api: {
          getServices: () => [{ id: "cnki", name: "CNKI", type: "sentence" }],
          translate: (text: string, options: unknown) =>
            new Promise((finish) => {
              requests.push({ text, options, finish });
            }),
        },
      },
    },
  });
  const mounted: { session?: ReturnType<typeof mountMarkdownEditorSurface> } =
    {};
  t.after(async () => {
    if (mounted.session) await closeMarkdownSession(mounted.session.tabID);
    clearNoteLibraries();
    await win.happyDOM.close();
    for (const key of Reflect.ownKeys(globals)) {
      if (!previous.has(key)) Reflect.deleteProperty(globals, key);
    }
    for (const [key, descriptor] of previous)
      Object.defineProperty(globals, key, descriptor);
  });
  const host = win.document.createElement("main");
  win.document.body.append(host);
  const session = mountMarkdownEditorSurface({
    sessionID: `reading-${surface}`,
    surface,
    item,
    path: "/fixture/Reading.md",
    content: source,
    storageLabel: "linked",
    win: win as unknown as globalThis.Window,
    container: host as unknown as HTMLElement,
    isActive: () => active,
    updateTitle() {},
  });
  mounted.session = session;
  const frame = session.view!.editorHost.querySelector("iframe")!;
  // Happy DOM does not create a window for a chrome:// iframe. Supply that
  // browser boundary while retaining the production editor message bridge.
  const editorWindow = new Window();
  Object.defineProperties(frame, {
    contentWindow: { configurable: true, value: editorWindow },
    contentDocument: { configurable: true, value: editorWindow.document },
  });
  t.after(() => editorWindow.happyDOM.close());
  const message = (type: string, payload?: unknown) =>
    win.dispatchEvent(
      new win.MessageEvent("message", {
        data: {
          source: EDITOR_MESSAGE_SOURCE,
          v: EDITOR_PROTOCOL_VERSION,
          channel: `${session.tabID}:${item.id}`,
          type,
          ...(payload === undefined ? {} : { payload }),
        },
        source: frame.contentWindow as any,
      }),
    );
  const outbound: Array<{ type: string; payload: any }> = [];
  let revision = 0;
  t.mock.method(frame.contentWindow!, "postMessage", (command: any) => {
    outbound.push(command);
    if (command.type === "requestSnapshot")
      message("snapshot", {
        requestId: command.payload.requestId,
        rev: revision,
        value: session.editor!.getValue(),
        stats: computeStats(session.editor!.getValue()),
      });
  });
  message("ready");
  await session.editor!.ready;
  const mode = async (value: "live" | "source" | "preview") => {
    session
      .view!.root.querySelector<HTMLButtonElement>(
        ".zotero-markdown-mode-toggle",
      )!
      .click();
    session
      .view!.root.querySelector<HTMLButtonElement>(`[data-mode="${value}"]`)!
      .click();
    await flush();
  };
  const select = () => {
    const text = session.view!.previewEl.querySelector("p")!.firstChild!;
    const range = win.document.createRange();
    range.selectNodeContents(text as any);
    const rect = {
      left: 30,
      top: 60,
      right: 200,
      bottom: 82,
      width: 170,
      height: 22,
    };
    t.mock.method(range, "getBoundingClientRect", () => rect as any);
    t.mock.method(range, "getClientRects", () => [rect] as any);
    const selection = win.getSelection()!;
    selection.removeAllRanges();
    win.document.dispatchEvent(new win.Event("selectionchange"));
    selection.addRange(range);
    win.document.dispatchEvent(new win.Event("selectionchange"));
  };
  return {
    win,
    session,
    requests,
    mode,
    select,
    message,
    source,
    outbound,
    change(from: number, to: number, insert: string) {
      message("change", { rev: ++revision, changes: [{ from, to, insert }] });
    },
    setUser: (id: number) => {
      currentUser = id;
    },
    setActive: (value: boolean) => {
      active = value;
      for (const observer of observers.values())
        observer.notify("select", "tab", ["other-tab"]);
    },
  };
}

for (const surface of ["tab", "window"] as const) {
  test(`${surface} Live and Source selections open the translator without changing editor content`, async (t) => {
    const app = await fixture(t, surface);
    const panel = app.win.document.querySelector<HTMLElement>(
      ".zmd-reading-selection-popup",
    )!;
    const button = panel.querySelector<HTMLButtonElement>(
      ".zmd-reading-selection-translate",
    )!;
    const text = "Selected reading sentence.";
    const from = app.source.indexOf(text);
    const selection = {
      rev: 0,
      from,
      to: from + text.length,
      text,
      rect: { left: 30, top: 60, right: 200, bottom: 82 },
    };
    for (const mode of ["live", "source"] as const) {
      await app.mode(mode);
      app.message("textSelection", selection);
      assert.equal(panel.style.display, "block", mode);
      const count = app.requests.length;
      button.click();
      assert.equal(app.requests.length, count + 1);
      assert.equal(app.requests[count].text, text);
      app.requests[count].finish({ status: "success", result: `译文 ${mode}` });
      await flush();
      assert.equal(
        panel.querySelector(".zmd-reading-selection-result")!.textContent,
        `译文 ${mode}`,
      );
      assert.equal(app.session.editor!.getValue(), app.source);
      assert.equal(app.session.save.dirty, false);
      app.message("textSelection", null);
      assert.equal(panel.style.display, "none");
    }
    app.message("textSelection", { ...selection, rev: 99 });
    assert.equal(
      panel.style.display,
      "none",
      "outdated revisions cannot open a popup",
    );
  });

  test(`${surface} reading selection reaches the configured translator and rejects mode/close responses`, async (t) => {
    const app = await fixture(t, surface);
    await app.mode("preview");
    assert.equal(app.session.mode, "preview");
    app.select();
    const button = app.win.document.querySelector<HTMLButtonElement>(
      ".zmd-reading-selection-translate",
    )!;
    assert.ok(button);
    assert.equal(
      app.requests.length,
      0,
      "selecting text alone never calls the provider",
    );
    button.click();
    assert.equal(app.requests.length, 1);
    assert.equal(app.requests[0].text, "Selected reading sentence.");
    assert.deepEqual(app.requests[0].options, {
      pluginID: config.addonID,
    });
    app.requests[0].finish({ status: "success", result: "译文" });
    await flush();
    assert.equal(
      app.win.document.querySelector(".zmd-reading-selection-result")!
        .textContent,
      "译文",
    );

    if (surface === "tab") {
      app.setActive(false);
      assert.equal(
        app.win.document.querySelector<HTMLElement>(
          ".zmd-reading-selection-popup",
        )!.style.display,
        "none",
      );
      app.setActive(true);
    }

    app.select();
    button.click();
    assert.equal(app.requests.length, 2);
    await app.mode("live");
    app.select();
    button.click();
    assert.equal(
      app.requests.length,
      2,
      "editor modes never invoke reading translation",
    );
    app.requests[1].finish({ status: "success", result: "Late mode result" });
    await flush();
    assert.doesNotMatch(app.win.document.body.textContent, /Late mode result/);
    await app.mode("preview");
    app.select();
    button.click();
    assert.equal(app.requests.length, 3);
    await closeMarkdownSession(app.session.tabID);
    app.requests[2].finish({ status: "success", result: "Late closed result" });
    await flush();
    assert.equal(
      app.win.document.querySelector(".zmd-reading-selection-popup"),
      null,
    );
    assert.equal(sessionRegistry.get(app.session.tabID), undefined);
    assert.doesNotMatch(
      app.win.document.body.textContent,
      /Late closed result/,
    );
  });
}

test("the service menu reaches the public provider with a request-local override", async (t) => {
  const app = await fixture(t, "tab");
  await app.mode("preview");
  app.select();
  const panel = app.win.document.querySelector<HTMLElement>(
    ".zmd-reading-selection-popup",
  )!;
  panel
    .querySelector<HTMLButtonElement>(".zmd-reading-selection-services")!
    .click();
  const cnki = panel.querySelector<HTMLButtonElement>(
    '[data-service-id="cnki"]',
  )!;
  assert.equal(cnki.textContent, "CNKI");
  assert.equal(app.requests.length, 0);
  cnki.click();
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].text, "Selected reading sentence.");
  assert.deepEqual(app.requests[0].options, {
    pluginID: config.addonID,
    service: "cnki",
  });
  app.requests[0].finish({ status: "success", result: "所选服务的译文" });
  await flush();
  assert.equal(
    panel.querySelector(".zmd-reading-selection-result")!.textContent,
    "所选服务的译文",
  );
  assert.equal(app.session.editor!.getValue(), app.source);
  assert.equal(app.session.save.dirty, false);
});

test("a failed standalone close hides stale results while retaining the translation surface", async (t) => {
  const app = await fixture(t, "window");
  await app.mode("preview");
  app.select();
  app.win.document
    .querySelector<HTMLButtonElement>(".zmd-reading-selection-translate")!
    .click();
  const request = t.mock.method(app.session.save, "request", async () => {
    throw new Error("Fixture save failed");
  });
  await assert.rejects(
    closeMarkdownSession(app.session.tabID, {
      flush: true,
      throwOnSaveError: true,
    }),
    /Fixture save failed/,
  );
  request.mock.restore();
  assert.equal(sessionRegistry.get(app.session.tabID), app.session);
  assert.equal(app.session.closing, false);
  const panel = app.win.document.querySelector<HTMLElement>(
    ".zmd-reading-selection-popup",
  )!;
  assert.ok(panel.isConnected);
  assert.equal(panel.style.display, "none");
  app.requests[0].finish({ status: "success", result: "Stale close result" });
  await flush();
  assert.doesNotMatch(panel.textContent, /Stale close result/);
  app.select();
  assert.equal(panel.style.display, "block");
});

test("Markdown review shares selection, draft, question and lost-anchor controls with the document surface", async (t) => {
  const threads: ReviewThread[] = [];
  const human = {
    agent: "human",
    sessionId: "local",
    at: new Date().toISOString(),
  };
  let notify: (() => void) | undefined;
  t.mock.method(reviewService, "subscribe", (_itemID, changed) => {
    notify = changed;
    return () => {
      notify = undefined;
    };
  });
  t.mock.method(reviewService, "listLocal", async () =>
    structuredClone(threads),
  );
  const created = t.mock.method(
    reviewService,
    "createDraft",
    async (_itemID, input) => {
      const thread: ReviewThread = {
        id: "comment",
        kind: "comment",
        resolved: false,
        anchor: input.anchor,
        baseRevision: input.baseRevision,
        messages: [
          {
            id: "draft",
            body: input.body,
            source: human,
            author: "zotero:42",
            state: "draft",
          },
        ],
      };
      threads.push(thread);
      notify?.();
      return thread;
    },
  );
  const submitted = t.mock.method(
    reviewService,
    "submit",
    async (_itemID, threadID, messageID) => {
      const thread = threads.find(({ id }) => id === threadID)!;
      const message = thread.messages.find(({ id }) => id === messageID)!;
      message.state = "submitted";
      notify?.();
      return thread;
    },
  );
  const withdrawn = t.mock.method(
    reviewService,
    "withdraw",
    async (_itemID, threadID, messageID) => {
      const thread = threads.find(({ id }) => id === threadID)!;
      thread.messages.find(({ id }) => id === messageID)!.state = "draft";
      notify?.();
      return thread;
    },
  );
  let failDraftSave = false;
  const replied = t.mock.method(
    reviewService,
    "addDraft",
    async (_itemID, threadID, body) => {
      if (failDraftSave) throw new Error("Fixture review write failed");
      const thread = threads.find(({ id }) => id === threadID)!;
      thread.messages.push({
        id: "answer",
        body,
        source: human,
        author: "zotero:42",
        state: "draft",
      });
      notify?.();
      return thread;
    },
  );
  const app = await fixture(t, "tab", 0);
  const review = app.win.document.querySelector(".zmd-review-sidebar")!;
  const toolbarToggle = app.win.document.querySelector<HTMLButtonElement>(
    ".zotero-markdown-backlinks-toggle",
  )!;
  const referencesTab = app.win.document.querySelector<HTMLButtonElement>(
    ".zmd-references-tab",
  )!;
  const reviewTab =
    app.win.document.querySelector<HTMLButtonElement>(".zmd-review-tab")!;
  const text = "Selected reading sentence.";
  const from = app.source.indexOf(text);
  const to = from + text.length;
  const findButton = (
    label: Parameters<typeof getString>[0],
    context = review,
  ) =>
    [...context.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === getString(label),
    )!;
  const reviewSettled = () =>
    new Promise<void>((resolve) => {
      const observer = new app.win.MutationObserver(() => {
        if (review.hasAttribute("aria-busy")) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(review, {
        attributes: true,
        attributeFilter: ["aria-busy"],
      });
      if (!review.hasAttribute("aria-busy")) {
        observer.disconnect();
        resolve();
      }
    });
  const saveDraft = async (body: string) => {
    review.querySelector<HTMLTextAreaElement>("textarea")!.value = body;
    review
      .querySelector("form")!
      .dispatchEvent(
        new app.win.Event("submit", { bubbles: true, cancelable: true }),
      );
    await reviewSettled();
  };

  await app.mode("source");
  referencesTab.click();
  toolbarToggle.click();
  assert.equal(toolbarToggle.getAttribute("aria-expanded"), "false");
  app.message("textSelection", {
    rev: 0,
    from,
    to,
    text,
    rect: { left: 30, top: 60, right: 200, bottom: 82 },
  });
  app.win.document
    .querySelector<HTMLButtonElement>(".zmd-reading-selection-comment")!
    .click();
  assert.equal(review.hasAttribute("hidden"), false);
  assert.equal(toolbarToggle.getAttribute("aria-expanded"), "true");
  assert.equal(reviewTab.getAttribute("aria-selected"), "true");
  const composer = review.querySelector<HTMLTextAreaElement>("textarea")!;
  assert.equal(app.win.document.activeElement, composer);
  composer.value = "Check this statement";
  referencesTab.click();
  assert.equal(review.hasAttribute("hidden"), true);
  reviewTab.click();
  assert.equal(review.querySelector("textarea")!.value, "Check this statement");
  assert.equal(created.mock.callCount(), 0);
  await saveDraft("Check this statement");
  assert.equal(created.mock.callCount(), 1);
  assert.equal(submitted.mock.callCount(), 0);
  assert.equal(created.mock.calls[0].arguments[1].anchor.quote, text);
  assert.equal(
    created.mock.calls[0].arguments[1].baseRevision,
    await reviewRevision(app.source),
  );
  assert.match(review.textContent!, /Check this statement/);
  assert.deepEqual(
    app.outbound.findLast(({ type }) => type === "setReviewRanges")?.payload
      .ranges,
    [{ from, to }],
  );
  findButton("markdown-review-submit").click();
  await reviewSettled();
  assert.equal(submitted.mock.callCount(), 1);
  app.setUser(53);
  notify?.();
  await flush();
  assert.equal(findButton("markdown-review-withdraw"), undefined);
  assert.ok(
    review.textContent?.includes(getString("markdown-review-researcher")),
  );
  app.setUser(42);
  notify?.();
  await flush();
  assert.ok(findButton("markdown-review-withdraw"));

  const heading = "New paragraph.\n\n";
  app.change(0, 0, heading);
  findButton("markdown-review-locate").click();
  assert.equal(
    app.outbound.findLast(({ type }) => type === "revealPosition")?.payload
      .position,
    from + heading.length,
  );
  await app.mode("preview");
  const mark = app.session.view!.previewEl.querySelector(
    "mark[data-zmd-review]",
  );
  assert.equal(mark?.textContent, text);

  const current = app.session.editor!.getValue();
  threads.push({
    id: "question",
    kind: "question",
    resolved: false,
    anchor: createReviewAnchor(current, 0, "New paragraph.".length)!,
    baseRevision: await reviewRevision(current),
    messages: [
      {
        id: "question-message",
        body: "How many samples?",
        source: { ...human, agent: "Research tool", sessionId: "tool-session" },
        state: "submitted",
      },
    ],
  });
  notify?.();
  await flush();
  const question = review.querySelector('[data-thread-id="question"]')!;
  assert.match(question.textContent!, /How many samples\?/);
  findButton("markdown-review-answer", question).click();
  await saveDraft("Thirty samples");
  assert.equal(replied.mock.callCount(), 1);
  assert.equal(submitted.mock.callCount(), 1, "a draft answer stays private");
  findButton(
    "markdown-review-submit",
    review.querySelector('[data-thread-id="question"]')!,
  ).click();
  await reviewSettled();
  assert.equal(submitted.mock.calls[1].arguments[2], "answer");
  findButton(
    "markdown-review-withdraw",
    review.querySelector('[data-thread-id="question"]')!,
  ).click();
  await reviewSettled();
  assert.equal(withdrawn.mock.calls[0].arguments[2], "answer");

  await app.mode("live");
  app.change(
    from + heading.length,
    to + heading.length,
    "Completely rewritten.",
  );
  const comment = review.querySelector('[data-thread-id="comment"]')!;
  assert.equal(comment.querySelector("blockquote")?.textContent, text);
  assert.ok(
    comment.textContent?.includes(getString("markdown-review-location-lost")),
  );
  assert.equal(findButton("markdown-review-locate", comment), undefined);

  findButton(
    "markdown-review-answer",
    review.querySelector('[data-thread-id="question"]')!,
  ).click();
  const draftInput = review.querySelector<HTMLTextAreaElement>("textarea")!;
  draftInput.value = "Unfinished reply";
  referencesTab.click();
  failDraftSave = true;
  t.mock.method(app.session.save, "request", async () => {});
  const userClose = () =>
    closeMarkdownSession(app.session.tabID, {
      flush: true,
      throwOnSaveError: true,
    });
  await assert.rejects(userClose(), {
    message: getString("markdown-review-save-failed"),
  });
  assert.equal(reviewTab.getAttribute("aria-selected"), "true");
  assert.equal(review.hasAttribute("hidden"), false);
  assert.equal(draftInput.value, "Unfinished reply");
  assert.equal(sessionRegistry.get(app.session.tabID), app.session);
  assert.equal(app.session.closing, false);
  failDraftSave = false;
  await userClose();
  assert.equal(replied.mock.calls.at(-1)?.arguments[2], "Unfinished reply");
  assert.equal(
    submitted.mock.callCount(),
    2,
    "closing only saves a private draft",
  );
  assert.equal(sessionRegistry.get(app.session.tabID), undefined);
  assert.equal(notify, undefined, "closing unregisters the review observer");
});

test("the standalone right sidebar shares accessible References and Review tabs, preserving review restrictions on a URL import", async (t) => {
  const app = await fixture(t, "window", 1);
  const doc = app.win.document;
  const toggle = doc.querySelector<HTMLButtonElement>(
    ".zotero-markdown-backlinks-toggle",
  )!;
  const sidebar = doc.getElementById(toggle.getAttribute("aria-controls")!)!;
  const tabs = sidebar.querySelector('[role="tablist"]')!;
  const [referencesTab, reviewTab] =
    tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  const [references, review] = [referencesTab, reviewTab].map((tab) => {
    const panel = doc.getElementById(tab.getAttribute("aria-controls")!)!;
    assert.equal(panel.getAttribute("role"), "tabpanel");
    assert.equal(panel.getAttribute("aria-labelledby"), tab.id);
    assert.ok(sidebar.contains(panel));
    return panel;
  });
  assert.equal(referencesTab.textContent, getString("note-references-title"));
  assert.equal(reviewTab.textContent, getString("markdown-review-title"));
  const icon = (button: HTMLButtonElement) =>
    button
      .querySelector<HTMLElement>(".zmd-icon")!
      .style.getPropertyValue("--zmd-icon-url");
  const insertAnnotation = doc.querySelector<HTMLButtonElement>(
    '[data-action="annotation"]',
  )!;
  assert.ok(icon(insertAnnotation) && icon(reviewTab));
  assert.notEqual(icon(insertAnnotation), icon(reviewTab));
  assert.equal(references.hidden, false);
  assert.equal(review.hidden, true);
  referencesTab.focus();
  referencesTab.dispatchEvent(
    new app.win.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(doc.activeElement, reviewTab);
  assert.equal(reviewTab.getAttribute("aria-selected"), "true");
  assert.equal(referencesTab.tabIndex, -1);
  assert.equal(reviewTab.tabIndex, 0);
  assert.equal(references.hidden, true);
  assert.equal(review.hidden, false);
  assert.ok(review.textContent?.includes(getString("markdown-review-linked")));
  toggle.click();
  assert.equal(sidebar.hidden, true);
  toggle.click();
  assert.equal(sidebar.hidden, false);
  assert.equal(review.hidden, false);
  assert.equal(references.hidden, true);
  assert.equal(
    app.win.document.querySelector(".zmd-reading-selection-comment"),
    null,
  );
  assert.equal(app.session.editor!.getValue(), app.source);
});

for (const beforeSignIn of [false, true]) {
  const name = beforeSignIn
    ? "the first account binding preserves and saves a local review composer"
    : "account changes hide unsaved review comments, and switching back restores them before close";
  test(name, async (t) => {
    let notify: (() => void) | undefined;
    t.mock.method(reviewService, "subscribe", (_itemID, listener) => {
      notify = listener;
      return () => {
        notify = undefined;
      };
    });
    t.mock.method(reviewService, "listLocal", async () => []);
    const saved: Array<{ author: number; body: string }> = [];
    const created = t.mock.method(
      reviewService,
      "createDraft",
      async (_itemID, payload) => {
        saved.push({
          author: Zotero.Users.getCurrentUserID(),
          body: payload.body,
        });
        return {
          ...payload,
          id: "private",
          kind: "comment",
          resolved: false,
          messages: [],
        };
      },
    );
    const app = await fixture(t, "tab", 0);
    if (beforeSignIn) app.setUser(0);
    const text = "Selected reading sentence.";
    const from = app.source.indexOf(text);
    await app.mode("source");
    app.message("textSelection", {
      rev: 0,
      from,
      to: from + text.length,
      text,
      rect: { left: 30, top: 60, right: 200, bottom: 82 },
    });
    app.win.document
      .querySelector<HTMLButtonElement>(".zmd-reading-selection-comment")!
      .click();
    await flush();
    const panel = app.win.document.querySelector(".zmd-review-sidebar")!;
    const form = panel.querySelector("form")!;
    const input = panel.querySelector("textarea")!;
    input.value = "  Unfinished private comment\n";
    t.mock.method(app.session.save, "request", async () => {});
    const userClose = () =>
      closeMarkdownSession(app.session.tabID, {
        flush: true,
        throwOnSaveError: true,
      });

    if (!beforeSignIn) {
      app.setUser(53);
      notify?.();
      await flush();
      assert.equal(form.hasAttribute("hidden"), true);
      assert.equal(input.value, "");
      assert.equal(form.querySelector("blockquote")?.textContent, "");
      form.dispatchEvent(new app.win.Event("submit", { cancelable: true }));
      await flush();
      assert.equal(created.mock.callCount(), 0);
      await assert.rejects(userClose(), {
        message: getString("markdown-review-account-draft"),
      });
      assert.equal(sessionRegistry.get(app.session.tabID), app.session);
      assert.equal(input.value, "");
      assert.equal(created.mock.callCount(), 0);
    }

    app.setUser(42);
    app.win.dispatchEvent(new app.win.Event("focus"));
    await flush();
    assert.equal(form.hasAttribute("hidden"), false);
    assert.equal(input.value, "  Unfinished private comment\n");
    assert.equal(form.querySelector("blockquote")?.textContent, text);
    await userClose();
    assert.deepEqual(saved, [
      { author: 42, body: "Unfinished private comment" },
    ]);
    assert.equal(sessionRegistry.get(app.session.tabID), undefined);
  });
}
