import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import * as paneCompatibility from "../src/compat/zotero-pane.ts";

type NativeWindow = Window & { ZoteroPane: Record<string, unknown> };
type CommandOptions = { win: NativeWindow; shouldOpen: () => boolean };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

function fixture(t: TestContext) {
  const windows: NativeWindow[] = [];
  const libraries = new Map([
    [1, { editable: true, filesEditable: true }],
    [2, { editable: true, filesEditable: true }],
  ]);
  const collections = new Map([
    [101, { libraryID: 1 }],
    [202, { libraryID: 2 }],
  ]);
  const items = new Map<number, Record<string, unknown>>();
  const recent: number[] = [];
  const opened: Array<{
    kind: string;
    item: unknown;
    options: CommandOptions;
  }> = [];
  const generated: CommandOptions[] = [];

  let generating = async () => {};
  let opening = async () => "canvas-tab";
  const open =
    (kind: string) => async (item: unknown, options: CommandOptions) => {
      opened.push({ kind, item, options });
      return opening();
    };
  const context = {
    Zotero: {
      Libraries: { userLibraryID: 1, get: (id: number) => libraries.get(id) },
      Collections: { get: (id: number) => collections.get(id) },
      Attachments: { LINK_MODE_IMPORTED_FILE: 0, LINK_MODE_LINKED_URL: 3 },
      Items: {
        getAsync: async (id: number | number[]) =>
          Array.isArray(id)
            ? id.map((key) => items.get(key)).filter(Boolean)
            : items.get(id),
        loadDataTypes: async () => {},
      },
      Prefs: { get: () => JSON.stringify(recent) },
      getActiveZoteroPane: () => {
        throw new Error("A toolbar command must use its owning pane");
      },
    },
    addon: {
      data: { config: { addonRef: "bamboo", addonName: "Scholar Sketch" } },
    },
    ztoolkit: { log: () => {} },
  };
  const slidesView = {
    openSlidesView: (id: number, options: CommandOptions) =>
      open("slides")(items.get(id), options),
    registerSlidesTabHooks: () => () => {},
  };
  const mocks: Record<string, unknown> = {
    "../compat/zotero-pane": paneCompatibility,
    "../../compat/zotero-pane": paneCompatibility,
    "../utils/locale": { getString: (key: string) => key },
    "../../utils/locale": { getString: (key: string) => key },
    "./markdown/create": { createMarkdownAttachment: async () => null },
    "./markdown/create-manuscript": {
      createManuscriptAttachment: async () => null,
    },
    "./markdown/tab": { openMarkdownTab: open("markdown") },
    "./markdown/transfer": { importMarkdownFile: async () => null },
    "./markdown/export-notes": { exportSelectedNotes: async () => null },
    "./whiteboard/create": { createWhiteboardAttachment: async () => null },
    "./whiteboard/tab": { openWhiteboardTab: open("canvas") },
    "./slides/view": slidesView,
    "./view": slidesView,
    "./from-canvas": {},
    "./outline": {},
    "./service": {},
    "../../package.json": { config: { prefsPrefix: "extensions.test" } },
    "./create": {
      createWhiteboardFromCollection: async (options: CommandOptions) => {
        generated.push(options);
        await generating();
      },
    },
    "./tab": {
      openWhiteboardTab: open("canvas"),
      openWhiteboardWindow: open("canvas"),
    },
    "./tutorial": { createExampleWhiteboard: async () => {} },
    "./canvas-package": {},
    "./file-io": { pickCanvasFile: async () => null },
    "../file-history-ui": {
      registerFileHistoryMenu: (_win: NativeWindow, popup: HTMLElement) => {
        const item = popup.ownerDocument.createElement("menuitem");
        item.id = "canvas-file-history";
        popup.append(item);
        return () => item.remove();
      },
    },
  };
  function load(path: string) {
    const module = { exports: {} as Record<string, unknown> };
    const { outputText } = transpileModule(
      readFileSync(new URL(path, import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ModuleKind.CommonJS,
          target: ScriptTarget.ES2022,
        },
      },
    );
    runInNewContext(outputText, {
      ...context,
      module,
      exports: module.exports,
      require: (name: string) => {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        throw new Error(`Unexpected toolbar menu dependency: ${name}`);
      },
    });
    return module.exports;
  }
  for (const kind of ["markdown", "whiteboard", "slides"]) {
    mocks[`./${kind}/detect`] = load(`../src/modules/${kind}/detect.ts`);
  }
  mocks["./detect"] = mocks["./whiteboard/detect"];
  mocks["../whiteboard/detect"] = mocks["./whiteboard/detect"];
  mocks["./recent-documents"] = load("../src/modules/recent-documents.ts");
  const toolbar = load("../src/modules/creation-toolbar.ts") as {
    registerCreationToolbar(win: NativeWindow): void;
    unregisterCreationToolbar(win: NativeWindow): void;
  };
  mocks["../creation-toolbar"] = toolbar;
  const menu = load("../src/modules/whiteboard/menu.ts") as {
    registerWhiteboardMenus(win: NativeWindow): void;
    unregisterWhiteboardMenus(win: NativeWindow): void;
  };
  const slides = load("../src/modules/slides/menu.ts") as {
    registerSlidesMenus(win: NativeWindow): void;
    unregisterSlidesMenus(win: NativeWindow): void;
  };
  function addFile(id: number, filename: string, title = "") {
    const item = {
      id,
      attachmentFilename: filename,
      attachmentLinkMode: 0,
      isAttachment: () => true,
      deleted: false,
      getField: (key: string) => (key === "title" ? title : ""),
    };
    items.set(id, item);
    return item;
  }
  function makeWindow(libraryID = 1, legacy = false) {
    const win = new Window({ url: "https://zotero.test" }) as NativeWindow;
    windows.push(win);
    const doc = win.document;
    doc.body.innerHTML =
      '<menupopup id="menu_ToolsPopup"><menuitem id="native-tools"></menuitem></menupopup><menupopup id="menu_HelpPopup"></menupopup><menupopup id="zotero-itemmenu"></menupopup><div id="zotero-items-toolbar"><toolbarbutton id="zotero-tb-note-add"></toolbarbutton></div>';
    Object.assign(doc, { createXULElement: doc.createElement.bind(doc) });
    win.ZoteroPane = {
      getSelectedItems: () => [],
      selectItem: async () => {},
      ...(legacy
        ? {
            getSelectedLibraryID: () => libraryID,
            getSelectedCollection: () => (libraryID === 1 ? 101 : 202),
          }
        : {
            getSelectedLibraryIDs: () => [libraryID],
            getSelectedCollections: () => [libraryID === 1 ? 101 : 202],
          }),
    };
    return win;
  }
  const command = (win: NativeWindow, id: string) =>
    win.document.getElementById(id)!.dispatchEvent(new win.Event("command"));
  const popup = (win: NativeWindow) =>
    win.document
      .getElementById("bamboo-create-document")!
      .querySelector("menupopup")!;
  const group = (win: NativeWindow, id: string) =>
    win.document.getElementById(`bamboo-toolbar-${id}`)!.firstElementChild!;
  const show = (win: NativeWindow, element: Element) =>
    element.dispatchEvent(new win.Event("popupshowing", { bubbles: true }));
  t.after(() => {
    for (const win of windows) {
      slides.unregisterSlidesMenus(win);
      menu.unregisterWhiteboardMenus(win);
      toolbar.unregisterCreationToolbar(win);
      win.close();
    }
  });
  return {
    ...toolbar,
    ...menu,
    ...slides,
    group,
    addFile,
    makeWindow,
    command,
    popup,
    show,
    libraries,
    items,
    recent,
    opened,
    generated,
    setGenerating(value: () => Promise<void>) {
      generating = value;
    },
    setOpening(value: () => Promise<string>) {
      opening = value;
    },
  };
}

test("the library menu lists each create command directly before the transfer and recent submenus", (t) => {
  const f = fixture(t);
  const win = f.makeWindow();
  f.registerCreationToolbar(win);
  for (let i = 0; i < 2; i++) {
    f.registerWhiteboardMenus(win);
    f.registerSlidesMenus(win);
  }
  const ids = (group: Element) => Array.from(group.children, (item) => item.id);
  assert.deepEqual(
    Array.from(f.popup(win).children, (node) =>
      node.localName === "menuseparator"
        ? node.localName
        : `${node.localName}#${node.id}`,
    ),
    [
      "menuitem#bamboo-create-markdown",
      "menuitem#bamboo-create-daily",
      "menuitem#bamboo-create-manuscript",
      "menuitem#bamboo-create-whiteboard",
      "menuitem#bamboo-slides-new",
      "menuitem#bamboo-toolbar-whiteboard-collection",
      "menuseparator",
      "menu#bamboo-toolbar-transfer",
      "menu#bamboo-toolbar-recent",
    ],
  );
  assert.deepEqual(ids(f.group(win, "transfer")), [
    "bamboo-import-markdown",
    "bamboo-toolbar-whiteboard-import",
    "bamboo-slides-import",
    "bamboo-markdown-transfer-separator",
    "bamboo-export-markdown",
  ]);
  assert.deepEqual(ids(win.document.getElementById("menu_ToolsPopup")!), [
    "native-tools",
  ]);
  assert.equal(
    win.document.querySelectorAll("#menu_HelpPopup > menuitem").length,
    1,
  );
  assert.ok(win.document.getElementById("canvas-file-history"));
  assert.ok(win.document.getElementById("bamboo-item-open-canvas"));
  assert.ok(win.document.getElementById("bamboo-item-open-canvas-window"));
  f.unregisterWhiteboardMenus(win);
  assert.equal(
    win.document.getElementById("bamboo-toolbar-whiteboard-collection"),
    null,
  );
  assert.equal(
    win.document.getElementById("bamboo-toolbar-whiteboard-import"),
    null,
  );
  assert.ok(win.document.getElementById("bamboo-slides-new"));
  assert.equal(
    win.document.getElementById("menu_HelpPopup")!.children.length,
    0,
  );
  assert.equal(
    win.document.getElementById("zotero-itemmenu")!.children.length,
    0,
  );
});

test("deferred and recreated toolbars retain their commands and remove the Tools fallback", async (t) => {
  const f = fixture(t);
  const win = f.makeWindow();
  f.registerWhiteboardMenus(win);
  f.registerSlidesMenus(win);
  assert.ok(
    win.document.querySelector("#menu_ToolsPopup > #bamboo-slides-new"),
  );
  for (let i = 0; i < 2; i++) {
    f.registerCreationToolbar(win);
    await setImmediate();
    assert.equal(win.document.querySelectorAll("#bamboo-slides-new").length, 1);
    for (const id of [
      "bamboo-slides-new",
      "bamboo-toolbar-whiteboard-collection",
    ]) {
      assert.equal(
        win.document.getElementById(id)?.parentElement,
        f.popup(win),
      );
    }
    assert.ok(
      f
        .group(win, "transfer")
        .querySelector("#bamboo-toolbar-whiteboard-import"),
    );
    assert.equal(
      win.document.getElementById("menu_ToolsPopup")!.children.length,
      1,
    );
  }
  f.unregisterCreationToolbar(win);
  f.unregisterWhiteboardMenus(win);
  f.unregisterSlidesMenus(win);
  f.registerCreationToolbar(win);
  await setImmediate();
  assert.equal(
    win.document.getElementById("bamboo-create-whiteboard")?.parentElement,
    f.popup(win),
  );
  assert.equal(win.document.getElementById("bamboo-slides-new"), null);
  assert.equal(
    win.document.getElementById("bamboo-toolbar-whiteboard-collection"),
    null,
  );
});

test("collection commands use each window's selection and disable readonly libraries", async (t) => {
  const f = fixture(t);
  const first = f.makeWindow(1);
  const second = f.makeWindow(2, true);
  for (const win of [first, second]) {
    f.registerCreationToolbar(win);
    f.registerWhiteboardMenus(win);
    f.show(win, f.popup(win));
    f.command(win, "bamboo-toolbar-whiteboard-collection");
  }
  await setImmediate();
  assert.equal(f.generated.length, 2);
  assert.equal(f.generated[0].win, first);
  assert.equal(f.generated[1].win, second);
  f.libraries.get(2)!.filesEditable = false;
  f.show(second, f.popup(second));
  assert.equal(
    second.document
      .getElementById("bamboo-toolbar-whiteboard-collection")!
      .getAttribute("disabled"),
    "true",
  );
  f.command(second, "bamboo-toolbar-whiteboard-collection");
  assert.equal(f.generated.length, 2);
});

test("repeated collection commands are blocked while creating and cannot reopen after cleanup", async (t) => {
  const f = fixture(t);
  const wait = deferred();
  f.setGenerating(() => wait.promise);
  const win = f.makeWindow();
  f.registerCreationToolbar(win);
  f.registerWhiteboardMenus(win);
  f.command(win, "bamboo-toolbar-whiteboard-collection");
  f.command(win, "bamboo-toolbar-whiteboard-collection");
  assert.equal(f.generated.length, 1);
  assert.equal(f.generated[0].shouldOpen(), true);
  f.unregisterWhiteboardMenus(win);
  assert.equal(f.generated[0].shouldOpen(), false);
  wait.resolve();
  await setImmediate();
  assert.equal(
    win.document.getElementById("bamboo-toolbar-whiteboard-collection"),
    null,
  );
});

test("recent documents show titles and type icons, reopen in their window, and skip stale targets", async (t) => {
  const f = fixture(t);
  const first = f.makeWindow();
  const second = f.makeWindow(2, true);
  const canvas = f.addFile(10, "Research.canvas");
  const markdown = f.addFile(11, "Note.md", "Reading notes");
  const slides = f.addFile(12, "generated.slides.json", "My deck");
  f.addFile(13, "Deleted.canvas").deleted = true;
  f.addFile(14, "Paper.pdf");
  f.recent.push(12, 11, 10, 13, 14, 99);
  for (const win of [first, second]) {
    f.registerCreationToolbar(win);
    const popup = f.group(win, "recent");
    f.show(win, popup);
    await setImmediate();
    assert.deepEqual(
      Array.from(popup.children, (row) => row.getAttribute("label")),
      ["My deck", "Reading notes", "Research.canvas"],
    );
    assert.deepEqual(
      Array.from(popup.children, (row) =>
        row.getAttribute("image")?.split("/").pop(),
      ),
      ["presentation.svg", "attachment-markdown.svg", "attachment-canvas.svg"],
    );
    for (const row of popup.children)
      row.dispatchEvent(new win.Event("command", { bubbles: true }));
    await setImmediate();
  }
  assert.deepEqual(
    f.opened.map((entry) => entry.kind),
    ["slides", "markdown", "canvas", "slides", "markdown", "canvas"],
  );
  assert.deepEqual(
    f.opened.map((entry) => entry.item),
    [slides, markdown, canvas, slides, markdown, canvas],
  );
  assert.deepEqual(
    f.opened.map((entry) => entry.options.win),
    [first, first, first, second, second, second],
  );
  canvas.deleted = true;
  const recent = f.group(second, "recent");
  recent.lastElementChild!.dispatchEvent(
    new second.Event("command", { bubbles: true }),
  );
  await setImmediate();
  assert.equal(f.opened.length, 6);
  assert.equal(recent.children.length, 2);
  f.recent.length = 0;
  f.show(second, recent);
  await setImmediate();
  assert.equal(recent.children.length, 1);
  assert.equal(
    recent.firstElementChild!.getAttribute("label"),
    "toolbar-recent-empty",
  );
  assert.equal(recent.firstElementChild!.getAttribute("disabled"), "true");
});

test("pending recent document opens inherit toolbar disposal cancellation", async (t) => {
  const f = fixture(t);
  const wait = deferred();
  f.setOpening(async () => {
    await wait.promise;
    return "canvas-tab";
  });
  const win = f.makeWindow();
  f.addFile(10, "Research.canvas");
  f.recent.push(10);
  f.registerCreationToolbar(win);
  const popup = f.group(win, "recent");
  f.show(win, popup);
  await setImmediate();
  popup.firstElementChild!.dispatchEvent(
    new win.Event("command", { bubbles: true }),
  );
  await setImmediate();
  f.unregisterCreationToolbar(win);
  assert.equal(f.opened[0].options.shouldOpen(), false);
  wait.resolve();
  await setImmediate();
});
