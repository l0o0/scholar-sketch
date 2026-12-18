import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { EditorState } from "@codemirror/state";
import { Window } from "happy-dom";
import {
  disposeItemPaneForWindow,
  registerItemPane,
  unregisterItemPane,
} from "../src/modules/item-pane.ts";
import {
  publishAgentStatus,
  clearAgentEdits,
} from "../src/modules/agent-edit-activity.ts";
import { findSidebarSessions } from "../src/modules/markdown/sidebar.ts";
import { SaveCoordinator } from "../src/modules/markdown/save-coordinator.ts";
import {
  computeStats,
  EDITOR_MESSAGE_SOURCE,
  EDITOR_PROTOCOL_VERSION,
  type ParentToEditorMessage,
} from "../src/modules/markdown/editor-protocol.ts";

function fixture(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  const win = new Window({
    url: "https://item-pane.test/",
    settings: { disableIframePageLoading: true },
  });
  const markdown = {
    id: 2,
    key: "MD000002",
    libraryID: 0,
    isAttachment: () => true,
    isRegularItem: () => false,
    isStoredFileAttachment: () => false,
    isEditable: () => true,
    attachmentFilename: "note.md",
    getDisplayTitle: () => "Note",
    getField: () => "Note",
    getFilePathAsync: async (): Promise<string | null> => null,
  };
  const canvas = {
    id: 3,
    isAttachment: () => true,
    isRegularItem: () => false,
    attachmentFilename: "map.canvas",
    getDisplayTitle: () => "Map",
    getField: () => "Map",
  };
  const parent = {
    id: 1,
    isAttachment: () => false,
    isRegularItem: () => true,
    getAttachments: () => [2, 3],
  };
  const items = new Map([
    [2, markdown],
    [3, canvas],
  ] as const);
  const registrations: any[] = [];
  const removals: string[] = [];
  const launched: string[] = [];
  Object.assign(globalThis, {
    addon: { data: { config: { addonID: "test", addonRef: "bamboo" } } },
    ztoolkit: { log() {} },
    Zotero: {
      Attachments: { LINK_MODE_LINKED_URL: 3 },
      Prefs: {
        get: () => undefined,
        registerObserver: () => Symbol(),
        unregisterObserver() {},
      },
      Libraries: { userLibraryID: 0 },
      Search: class {
        addCondition() {}
        async search() {
          return [];
        }
      },
      launchURL: (url: string) => launched.push(url),
      Items: { get: (id: number) => items.get(id) },
      File: { getContentsAsync: async () => "# Original note" },
      getMainWindows: () => [win],
      getMainWindow: () => win,
      ItemPaneManager: {
        registerSection(options: any) {
          registrations.push(options);
          return `test-${options.paneID}`;
        },
        unregisterSection(key: string) {
          removals.push(key);
        },
      },
    },
  });
  registerItemPane();
  const hooks = registrations[0];
  function pane(host = "item-pane") {
    const root = win.document.createElement(host);
    root.innerHTML = `<div class="shell"><div class="sections"><item-pane-custom-section data-pane="test-scholar-sketch"><collapsible-section><div data-type="body"></div></collapsible-section></item-pane-custom-section></div></div><item-pane-sidenav><button class="btn" data-pane="test-scholar-sketch"></button></item-pane-sidenav>`;
    win.document.body.append(root);
    const body = root.querySelector('[data-type="body"]')!;
    let summary = "";
    let enabled = true;
    const result = {
      root,
      body,
      summary: () => summary,
      enabled: () => enabled,
      render(item: unknown, editable = false, tabType = "library") {
        const setEnabled = (value: boolean) => {
          enabled = value;
        };
        hooks.onItemChange({
          body,
          item,
          setEnabled,
          tabType,
          editable,
          setSectionSummary: (value: string) => {
            summary = value;
          },
        });
        if (!enabled) return;
        hooks.onRender({
          tabType,
          body,
          setEnabled,
          item,
          editable,
          setSectionSummary: (value: string) => {
            summary = value;
          },
        });
      },
      panel(kind: "markdown" | "whiteboard") {
        return body.querySelector<HTMLElement>(
          `.scholar-sketch-pane-view[data-view="${kind}"]`,
        );
      },
      destroy() {
        hooks.onDestroy({ doc: win.document, body });
      },
    };
    hooks.onInit({ doc: win.document, body });
    return result;
  }
  t.after(async () => {
    await unregisterItemPane();
    await win.happyDOM.close();
    const globals = globalThis as unknown as Record<string, unknown>;
    for (const key of Object.keys(globals)) {
      if (!Object.hasOwn(previous, key)) delete globals[key];
    }
    for (const [key, descriptor] of Object.entries(previous)) {
      if (Object.getOwnPropertyDescriptor(globalThis, key)?.configurable)
        Object.defineProperty(globalThis, key, descriptor);
    }
  });
  return {
    win,
    markdown,
    canvas,
    parent,
    pane,
    registrations,
    removals,
    launched,
  };
}

test("the native section shows only the selected supported attachment", async (t) => {
  const f = fixture(t);
  registerItemPane();
  assert.equal(f.registrations.length, 1);
  assert.equal(f.registrations[0].paneID, "scholar-sketch");
  assert.match(f.registrations[0].sidenav.icon, /scholar-sketch-toolbar\.svg$/);
  assert.equal(f.registrations[0].header.icon, f.registrations[0].sidenav.icon);
  const main = f.pane();
  const reader = f.pane("context-pane");
  assert.equal(main.body.children.length, 0, "onInit must not create UI");
  main.render(f.parent);
  await nextTurn();
  assert.equal(main.enabled(), false);
  assert.equal(
    main.body.children.length,
    0,
    "a parent must not open child attachments",
  );
  main.render(f.canvas);
  await nextTurn();
  assert.equal(main.enabled(), true);
  assert.equal(main.panel("markdown"), null);
  assert.equal(main.panel("whiteboard")!.hidden, false);
  assert.equal(main.body.querySelector("select"), null);
  assert.equal(main.body.querySelector("[role=tablist]"), null);
  assert.ok(main.root.querySelector(".scholar-sketch-attachment-section"));
  assert.equal(
    main.body.querySelector("iframe"),
    null,
    "read-only canvas must not mount an editor",
  );
  reader.render(f.markdown);
  assert.ok(reader.root.querySelector(".zmd-sidebar-focus-section"));
  assert.equal(main.root.querySelector(".zmd-sidebar-focus-section"), null);
  reader.render(f.canvas);
  await nextTurn();
  assert.equal(reader.root.querySelector(".zmd-sidebar-focus-section"), null);
  assert.equal(reader.panel("whiteboard")!.hidden, false);
  reader.root
    .querySelector<HTMLButtonElement>("item-pane-sidenav button")!
    .click();
  assert.equal(
    reader.root.querySelector(".zmd-sidebar-focus-section"),
    null,
    "an inactive Markdown controller must not reclaim the pane",
  );
  main.render(f.parent);
  assert.equal(main.enabled(), false);
  assert.equal(main.panel("whiteboard")!.hidden, true);
  assert.equal(
    main.root.querySelector(".scholar-sketch-attachment-section"),
    null,
  );
  assert.equal(reader.panel("whiteboard")!.hidden, false);
  await unregisterItemPane();
  assert.equal(
    reader.root.querySelector(".scholar-sketch-attachment-section"),
    null,
  );
  assert.deepEqual(f.removals, ["test-scholar-sketch"]);
});

test("switching away cancels a pending Markdown mount without borrowing another body", async (t) => {
  const f = fixture(t);
  let finish!: (path: string) => void;
  f.markdown.getFilePathAsync = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const main = f.pane();
  main.render(f.markdown);
  main.render(f.canvas);
  finish("/note.md");
  await nextTurn();
  assert.equal(main.body.querySelector("iframe"), null);
  assert.deepEqual(findSidebarSessions(2), []);
  assert.equal(main.panel("whiteboard")!.hidden, false);

  const detached = f.pane("context-pane");
  detached.root.remove();
  detached.render(f.markdown);
  assert.equal(main.panel("markdown")!.children.length, 1);
  assert.equal(detached.panel("markdown")!.children.length, 0);
  detached.destroy();
  await disposeItemPaneForWindow(f.win as never);
});

test("switching views keeps the Markdown draft and native destruction remains awaitable", async (t) => {
  const f = fixture(t);
  f.markdown.getFilePathAsync = async () => "/note.md";
  const main = f.pane();
  main.render(f.markdown, true);
  await nextTurn();
  const session = findSidebarSessions(2)[0];
  assert.ok(session, "production Markdown controller registered a live editor");
  const iframe = main.body.querySelector("iframe");
  assert.ok(iframe);
  session.editor.setValue("# Unsaved draft");
  session.save.markChanged();
  // Persistence itself has dedicated tests; hold its existing coordinator
  // boundary to verify ownership and waiting in the native pane lifecycle.
  let finishSave!: () => void;
  const saved: string[] = [];
  let holdSave = false;
  const saveGate = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  t.mock.method(
    SaveCoordinator.prototype,
    "request",
    async function (this: SaveCoordinator) {
      saved.push(session.editor.getValue());
      if (holdSave) await saveGate;
      this.adoptPersistedSnapshot();
    },
  );
  main.render(f.canvas, false);
  await nextTurn();
  const canvasSummary = main.summary();
  session.save.markChanged();
  assert.equal(
    main.summary(),
    canvasSummary,
    "hidden drafts must not overwrite the active summary",
  );
  assert.equal(findSidebarSessions(2)[0].editor, session.editor);
  assert.equal(session.save.dirty, true);
  assert.equal(
    saved.length,
    0,
    "type switches retain the draft without destroying it",
  );
  main.render(f.markdown, true);
  assert.equal(main.body.querySelector("iframe"), iframe);
  assert.equal(findSidebarSessions(2)[0].editor.getValue(), "# Unsaved draft");
  const frame = new Window({ url: "https://item-pane.test/frame" });
  t.after(() => frame.happyDOM.close());
  Object.defineProperty(iframe, "contentWindow", { value: frame });
  Object.defineProperty(iframe, "contentDocument", { value: frame.document });
  const messages: ParentToEditorMessage[] = [];
  frame.postMessage = ((message: ParentToEditorMessage) =>
    messages.push(message)) as typeof frame.postMessage;
  const send = (type: string, payload?: unknown) =>
    f.win.dispatchEvent(
      new f.win.MessageEvent("message", {
        source: frame,
        data: {
          source: EDITOR_MESSAGE_SOURCE,
          v: EDITOR_PROTOCOL_VERSION,
          channel: "pane-2",
          type,
          payload,
        },
      }),
    );
  send("ready");
  send("linkSearch", { requestId: 1, query: "Note", filter: "all" });
  send("openLink", { href: "https://example.com/reference" });
  await nextTurn();
  const results = messages.find(
    (message) => message.type === "linkSearchResults",
  );
  assert.equal(
    results?.type === "linkSearchResults" && results.payload.results[0]?.key,
    f.markdown.key,
    "the reused editor still searches references for its selected attachment",
  );
  assert.deepEqual(f.launched, ["https://example.com/reference"]);
  holdSave = true;
  main.destroy();
  let closed = false;
  const closing = disposeItemPaneForWindow(f.win as never).then(() => {
    closed = true;
  });
  await nextTurn();
  assert.equal(
    closed,
    false,
    "native onDestroy must not lose its pending save",
  );
  finishSave();
  await closing;
  assert.deepEqual(saved, ["# Unsaved draft"]);
  assert.deepEqual(findSidebarSessions(2), []);
});

test("an unsupported item hides retained references and restores them with the draft", async (t) => {
  const f = fixture(t);
  f.markdown.getFilePathAsync = async () => "/note.md";
  t.mock.method(
    SaveCoordinator.prototype,
    "request",
    async function (this: SaveCoordinator) {
      this.adoptPersistedSnapshot();
    },
  );
  const main = f.pane();
  main.render(f.markdown, true);
  await nextTurn();
  const references = main.body.querySelector<HTMLElement>(".zmd-backlinks");
  assert.ok(references);
  assert.equal(references.hidden, false);
  const session = findSidebarSessions(2)[0];
  session.editor.setValue("# Retained draft");
  session.save.markChanged();

  main.render(f.canvas);
  main.render({ ...f.parent, id: 4, getAttachments: () => [3] });
  assert.equal(main.enabled(), false);
  assert.equal(main.panel("markdown")!.hidden, true);
  assert.equal(main.panel("whiteboard")!.hidden, true);
  assert.equal(
    references.closest<HTMLElement>(".scholar-sketch-pane-view")!.hidden,
    true,
    "an unrelated item must not display the previous note's references",
  );
  assert.equal(findSidebarSessions(2)[0].editor, session.editor);
  assert.equal(session.save.dirty, true);

  main.render(f.markdown, true);
  assert.equal(main.body.querySelector(".zmd-backlinks"), references);
  assert.equal(references.hidden, false);
  assert.equal(findSidebarSessions(2)[0].editor.getValue(), "# Retained draft");
});

test("switching Markdown attachments keeps a draft when history is unwritable and retries the save", async (t) => {
  const f = fixture(t);
  const firstPath = "/note.md";
  const secondPath = "/second.md";
  const original = "Original note";
  const draft = "Unsaved Markdown";
  const files = new Map([
    [firstPath, original],
    [secondPath, "Second note"],
  ]);
  const second = {
    ...f.markdown,
    id: 4,
    key: "MD000004",
    attachmentFilename: "second.md",
    getFilePathAsync: async () => secondPath,
  };
  f.markdown.getFilePathAsync = async () => firstPath;
  t.mock.method(Zotero.File, "getContentsAsync", async (path: string) => {
    assert.ok(files.has(path), `Unexpected read: ${path}`);
    return files.get(path)!;
  });
  let denyHistory = true;
  let historyAttempts = 0;
  const historyFailure = Object.assign(new Error("History directory denied"), {
    code: "EACCES",
  });
  const directories = new Set<string>();
  Object.assign(Zotero, { DataDirectory: { dir: "/test-data" } });
  Object.assign(globalThis, {
    PathUtils: { join: posix.join, parent: posix.dirname },
    IOUtils: {
      exists: async (path: string) => directories.has(path) || files.has(path),
      getChildren: async (path: string) =>
        [...files.keys()].filter((entry) => posix.dirname(entry) === path),
      makeDirectory: async (path: string) => {
        historyAttempts++;
        if (denyHistory) throw historyFailure;
        directories.add(path);
      },
      readUTF8: async (path: string) => files.get(path),
      writeUTF8: async (path: string, value: string) => {
        files.set(path, value);
      },
    },
  });

  const main = f.pane();
  main.render(f.markdown, true);
  await nextTurn();
  const session = findSidebarSessions(f.markdown.id)[0];
  assert.ok(session);
  const iframe = main.body.querySelector("iframe");
  assert.ok(iframe);
  const frame = new Window({ url: "https://item-pane.test/draft" });
  t.after(() => frame.happyDOM.close());
  Object.defineProperties(iframe, {
    contentWindow: { value: frame },
    contentDocument: { value: frame.document },
  });
  const send = (type: string, payload?: unknown) =>
    f.win.dispatchEvent(
      new f.win.MessageEvent("message", {
        source: frame,
        data: {
          source: EDITOR_MESSAGE_SOURCE,
          v: EDITOR_PROTOCOL_VERSION,
          channel: "pane-2",
          type,
          payload,
        },
      }),
    );
  t.mock.method(frame, "postMessage", (command: ParentToEditorMessage) => {
    if (command.type === "requestSnapshot")
      send("snapshot", {
        requestId: command.payload.requestId,
        rev: 1,
        value: draft,
        stats: computeStats(draft),
      });
  });
  send("ready");
  await session.editor.ready;
  send("change", {
    rev: 1,
    changes: [{ from: 0, to: original.length, insert: draft }],
  });
  assert.equal(session.editor.getValue(), draft);

  const notices: string[] = [];
  Object.assign(ztoolkit, {
    ProgressWindow: class {
      createLine({ text }: { text: string }) {
        notices.push(text);
        return this;
      }

      show() {}
    },
  });
  const more = main.body.querySelector<HTMLButtonElement>(
    '[data-action="more"]',
  );
  assert.ok(more);
  for (const action of ["open-tab", "open-window"]) {
    more.click();
    const button = main.body.querySelector<HTMLButtonElement>(
      `[data-sidebar-menu-action="${action}"]`,
    );
    assert.ok(button && !button.closest<HTMLElement>('[role="menu"]')?.hidden);
    button.click();
    await nextTurn();
    assert.equal(main.body.querySelector("iframe"), iframe);
  }
  assert.deepEqual(notices, [
    "bamboo-sidebar-save-failed",
    "bamboo-sidebar-save-failed",
  ]);

  main.render(second, true);
  await nextTurn();
  assert.equal(historyAttempts, 3);
  assert.equal(files.get(firstPath), original);
  assert.equal(files.get(secondPath), "Second note");
  assert.equal(findSidebarSessions(second.id).length, 0);
  assert.equal(findSidebarSessions(f.markdown.id)[0]?.editor, session.editor);
  assert.equal(session.editor.getValue(), draft);
  assert.equal(session.save.dirty, true);
  assert.equal(main.body.querySelector("iframe"), iframe);
  assert.equal(
    main.body.querySelector<HTMLElement>(".zmd-sidebar-editor-host")?.hidden,
    true,
  );
  assert.equal(main.summary(), "bamboo-sidebar-save-failed");
  const retry = main.body.querySelector<HTMLButtonElement>(
    '[data-action="retry-save"]',
  );
  assert.ok(retry && !retry.closest<HTMLElement>(".zmd-sidebar-hint")?.hidden);

  denyHistory = false;
  retry.click();
  await nextTurn();
  assert.equal(historyAttempts, 4);
  assert.equal(files.get(firstPath), draft);
  assert.equal(files.get(secondPath), "Second note");
  assert.equal(findSidebarSessions(f.markdown.id).length, 0);
  assert.equal(
    findSidebarSessions(second.id)[0]?.editor.getValue(),
    "Second note",
  );
  assert.notEqual(main.body.querySelector("iframe"), iframe);
  assert.equal(retry.closest<HTMLElement>(".zmd-sidebar-hint")?.hidden, true);
});

test("a selected presentation shows planning before its first attachment exists", (t) => {
  const f = fixture(t);
  t.after(() => clearAgentEdits());
  const pane = f.pane();
  pane.render({ ...f.parent, itemType: "presentation" });
  assert.equal(pane.enabled(), false);
  publishAgentStatus(
    f.parent.id,
    {
      agent: "Editor",
      sessionId: "deck",
      state: "working",
      title: "Planning the introduction",
      progress: 25,
      sequence: 1,
    },
    "writer",
  );
  assert.equal(pane.enabled(), true);
  assert.match(
    pane.body.querySelector('[role="status"]')?.textContent ?? "",
    /Planning the introduction.*25%/,
  );
  pane.render(f.parent);
  assert.equal(pane.body.querySelector('[role="status"]'), null);
  clearAgentEdits("writer");
  assert.equal(pane.enabled(), false);
});

function readerFixture(t: TestContext, standalone = false) {
  const f = fixture(t);
  const reader = f.pane("context-pane");
  const details = f.win.document.createElement("item-details");
  const sidenav = reader.root.querySelector("item-pane-sidenav")!;
  details.dataset.tabId = "pdf-1";
  reader.root.prepend(details);
  details.append(reader.root.querySelector(".shell")!);
  Object.assign(details, { sidenav });
  Object.assign(sidenav, { container: details });
  const info = f.win.document.createElement("button");
  info.className = "btn";
  info.dataset.pane = "info";
  sidenav.append(info);
  const parent = {
    ...f.parent,
    libraryID: 1,
    getField: () => "Ocean currents",
    isEditable: () => true,
  };
  const other = { ...parent, id: 4, getField: () => "Soil science" };
  const pdf = {
    ...f.markdown,
    id: 5,
    libraryID: 1,
    attachmentFilename: "source.pdf",
    isPDFAttachment: () => true,
    parentID: standalone ? false : parent.id,
    parentItemID: standalone ? false : parent.id,
    parentItem: standalone ? undefined : parent,
  };
  const reads: number[] = [];
  const makeNote = (id: number, title: string, owner?: typeof parent) => ({
    ...f.markdown,
    id,
    key: "KEY" + id,
    libraryID: 1,
    dateModified: "2026-12-01 11:12:13",
    parentItemID: owner?.id,
    parentItem: owner,
    attachmentFilename: title + ".md",
    getField: () => title,
    getFilePathAsync: async () => {
      reads.push(id);
      return "/" + id + ".md";
    },
  });
  const own = makeNote(2, "Reading", parent);
  const remote = makeNote(6, "Review", other);
  const independent = makeNote(7, "Ideas");
  const items = [
    parent,
    other,
    pdf,
    own,
    remote,
    independent,
    { ...makeNote(8, "Secret"), libraryID: 2 },
    { ...makeNote(9, "Trash"), deleted: true },
  ];
  const library = { editable: true, filesEditable: true };
  Object.assign(Zotero.Libraries, { userLibraryID: 1, get: () => library });
  Object.assign(Zotero.Items, {
    get: (id: number) => items.find((x) => x.id === id),
    getAll: async () => items,
  });
  Object.assign(f.win, {
    Zotero_Tabs: {
      selectedID: "unrelated",
      getTabInfo: (id: string) => ({
        data: { itemID: id === "pdf-1" ? pdf.id : 99 },
      }),
    },
  });
  const render = () => reader.render(standalone ? pdf : parent, true, "reader");
  render();
  const show = () => sidenav.querySelector("button")!.click();
  const groups = () =>
    Array.from(reader.body.querySelectorAll(".zmd-reader-cards"));
  const cards = () =>
    groups().map((group) =>
      Array.from(
        group.querySelectorAll("strong"),
        (title) => title.textContent,
      ),
    );
  return {
    ...f,
    reader,
    show,
    info,
    groups,
    cards,
    pdf,
    render,
    reads,
    library,
    remote,
  };
}

test("PDF sidebar groups current and library Markdown, searches parent titles and returns to the filtered list", async (t) => {
  const f = readerFixture(t);
  assert.equal(f.reader.enabled(), true);
  assert.equal(f.reader.root.querySelector(".zmd-sidebar-focus-section"), null);
  f.show();
  await nextTurn();
  assert.ok(f.reader.root.querySelector(".zmd-sidebar-focus-section"));
  assert.deepEqual(f.cards(), [["Reading"], ["Ideas", "Review", "Reading"]]);
  assert.deepEqual(f.reads, []);
  assert.equal(
    f.groups()[1].querySelector(".zmd-reader-parent")?.textContent,
    "Soil science",
  );
  const input = f.reader.body.querySelector("input")!;
  input.value = "SOIL";
  input.dispatchEvent(new f.win.Event("input"));
  assert.deepEqual(f.cards(), [[], ["Review"]]);
  const groupButton = f.reader.body.querySelector(".zmd-reader-group button")!;
  groupButton.click();
  assert.ok(f.groups()[0].hidden);
  assert.equal(f.groups()[1].hidden, false);
  f.groups()[1].querySelector("button")!.click();
  await nextTurn();
  assert.deepEqual(f.reads, [6]);
  const session = findSidebarSessions(6)[0];
  assert.ok(session);
  f.render();
  assert.equal(findSidebarSessions(6)[0].editor, session.editor);
  const back = f.reader.body.querySelector(".zmd-reader-header button")!;
  const save = t.mock.method(session.save, "request", async () => {
    throw new Error("disk full");
  });
  back.click();
  await nextTurn();
  assert.equal(findSidebarSessions(6)[0].editor, session.editor);
  assert.equal(f.reader.body.querySelector(".zmd-reader-list")?.hidden, true);
  save.mock.mockImplementation(async () => {});
  back.click();
  await nextTurn();
  assert.equal(findSidebarSessions(6).length, 0);
  assert.equal(f.reader.body.querySelector(".zmd-reader-list")?.hidden, false);
  assert.deepEqual(f.cards(), [[], ["Review"]]);
  assert.ok(f.groups()[0].hidden);
  f.info.click();
  assert.equal(f.reader.root.querySelector(".zmd-sidebar-focus-section"), null);
});

test("standalone PDF has no item notes, supports library notes, and respects file permissions", async (t) => {
  const f = readerFixture(t, true);
  f.show();
  await nextTurn();
  const add = Array.from(
    f.reader.body.querySelectorAll(".zmd-reader-group button:nth-child(2)"),
  );
  assert.deepEqual(f.cards(), [[], ["Ideas", "Review", "Reading"]]);
  assert.deepEqual(
    add.map((button) => button.disabled),
    [true, false],
  );
  f.library.filesEditable = false;
  f.render();
  assert.deepEqual(
    add.map((button) => button.disabled),
    [true, true],
  );
  f.pdf.isPDFAttachment = () => false;
  f.render();
  assert.equal(f.reader.enabled(), false);
  assert.equal(f.reader.root.querySelector(".zmd-sidebar-focus-section"), null);
});

test("a late note read cannot mount an editor after PDF closure", async (t) => {
  const f = readerFixture(t);
  f.show();
  await nextTurn();
  let finish!: (path: string) => void;
  f.remote.getFilePathAsync = () =>
    new Promise<string>((resolve) => {
      finish = resolve;
    });
  f.groups()[1].querySelectorAll("button")[1].click();
  f.reader.destroy();
  finish("/6.md");
  await nextTurn();
  assert.deepEqual(findSidebarSessions(6), []);
  assert.equal(f.reader.body.querySelector("iframe"), null);
});

test("leaving a read-only PDF note with CRLF does not try to rewrite the file or sync its title", async (t) => {
  const f = readerFixture(t);
  const onDisk = "# Original note\r\n\r\ntext\r\n";
  t.mock.method(Zotero.File, "getContentsAsync", async () => onDisk);
  f.library.filesEditable = false;
  f.render();
  f.show();
  await nextTurn();
  f.groups()[1].querySelector("button")!.click();
  await nextTurn();
  const session = findSidebarSessions(7)[0];
  assert.ok(session);
  t.mock.method(session.editor, "requestSnapshot", async () =>
    EditorState.create({ doc: onDisk }).doc.toString(),
  );
  f.reader.body.querySelector(".zmd-reader-header button")!.click();
  await nextTurn();
  assert.deepEqual(f.reads, [7]);
  assert.equal(findSidebarSessions(7).length, 0);
});

test("returning to the PDF note list picks up a renamed paper without reading note files", async (t) => {
  const f = readerFixture(t);
  f.show();
  await nextTurn();
  f.info.click();
  f.remote.parentItem!.getField = () => "Climate";
  f.show();
  await nextTurn();
  assert.equal(
    f.groups()[1].querySelector(".zmd-reader-parent")?.textContent,
    "Climate",
  );
  assert.deepEqual(f.reads, []);
});
