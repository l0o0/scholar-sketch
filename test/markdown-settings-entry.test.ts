import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { GITHUB_URL } from "../src/modules/help";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";

const preferences = readFileSync(
  new URL("../addon/content/preferences.xhtml", import.meta.url),
  "utf8",
);

function preferenceWindow(t: TestContext) {
  const win = new Window();
  t.after(() => win.close());
  win.document.body.innerHTML = preferences
    .replaceAll("html:", "")
    .replace(/\s+onload="[^"]*"/, "");
  return win;
}

test("Zotero has one Open Settings button, project links and version information", (t) => {
  const win = preferenceWindow(t);
  const pane = win.document.getElementById("zotero-markdown-preferences")!;
  assert.deepEqual(
    Array.from(pane.querySelectorAll("[data-l10n-id]"), (el) =>
      el.getAttribute("data-l10n-id"),
    ).sort(),
    [
      "pref-github",
      "pref-help",
      "pref-issues",
      "pref-open-settings",
      "pref-releases",
      "pref-settings-title",
    ],
  );
  const version = pane.querySelector('[data-l10n-id="pref-help"]')!;
  assert.equal(
    JSON.parse(version.getAttribute("data-l10n-args")!).version,
    "__buildVersion__",
  );
  const controls = pane.querySelectorAll(
    "button, input, select, textarea, [preference]",
  );
  assert.equal(controls.length, 1);
  assert.equal(controls[0].localName, "button");
  assert.equal(controls[0].id, "zotero-markdown-open-settings");
  assert.equal(controls[0].getAttribute("data-l10n-id"), "pref-open-settings");
});

test("passes the same about metadata to tab settings", () => {
  const source = readFileSync(
    new URL("../src/modules/markdown/tab.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /about:\s*markdownSettingsAbout\(\)/);
});

function preferencePaneFixture(t: TestContext) {
  const win = preferenceWindow(t);
  const mainWindow = new Window();
  t.after(() => mainWindow.close());
  const actions: string[] = [];
  mainWindow.focus = () => {
    actions.push("focus");
  };
  const exports: {
    closeStandaloneSettings?: () => void;
    bindMarkdownSettingsPreferencePane?: (doc: unknown) => () => void;
  } = {};
  const mocks: Record<string, unknown> = {
    "../help": { GITHUB_URL },
    "./editor": { resolveEditorTheme: () => "light" },
    "./modal": {
      createMarkdownModalController: (
        doc: unknown,
        _callbacks: unknown,
        options: {
          about: { name: string; version: string };
          initialSettingsPage?: string;
        },
      ) => {
        assert.equal(doc, mainWindow.document);
        assert.equal(options.about.name, "Scholar Sketch");
        assert.equal(options.about.version, "0.2.6");
        assert.equal(options.initialSettingsPage, undefined);
        return {
          open: (kind: string) => actions.push(kind),
          selectSettingsPage: (page: string) => actions.push(page),
          destroy: () => actions.push("destroy"),
        };
      },
    },
    "./styles": { injectMarkdownStyles: () => {} },
  };
  const source = readFileSync(
    new URL("../src/modules/markdown/settings.ts", import.meta.url),
    "utf8",
  );
  const { outputText } = transpileModule(source, {
    compilerOptions: {
      module: ModuleKind.CommonJS,
      target: ScriptTarget.ES2022,
    },
  });
  runInNewContext(outputText, {
    exports,
    require: (name: string) => {
      assert.ok(name in mocks, `Unexpected import: ${name}`);
      return mocks[name];
    },
    addon: { data: { config: { addonName: "Scholar Sketch" } } },
    __buildVersion__: "0.2.6",
    __buildTime__: "test",
    Zotero: {
      getMainWindow: () => mainWindow,
      launchURL: (url: string) => actions.push(url),
    },
  });
  const bind = exports.bindMarkdownSettingsPreferencePane;
  assert.ok(bind);
  return {
    win,
    actions,
    bind: () => bind(win.document),
    mainWindow,
    closeStandaloneSettings: () => exports.closeStandaloneSettings!(),
    button: win.document.getElementById("zotero-markdown-open-settings")!,
    pane: win.document.getElementById("zotero-markdown-preferences")!,
  };
}

test("opening from Zotero focuses the main window and opens settings once after rebinding", (t) => {
  const fixture = preferencePaneFixture(t);
  const oldCleanup = fixture.bind();
  const cleanup = fixture.bind();
  oldCleanup();
  fixture.button.click();
  assert.deepEqual(fixture.actions, ["focus", "settings"]);
  fixture.button.click();
  assert.deepEqual(fixture.actions, ["focus", "settings", "focus"]);

  cleanup();
  cleanup();
  fixture.button.click();
  assert.deepEqual(fixture.actions, ["focus", "settings", "focus"]);
});

test("plugin shutdown removes the open settings host and disposes its controller once", (t) => {
  const fixture = preferencePaneFixture(t);
  fixture.bind();
  fixture.button.click();
  const host = fixture.mainWindow.document.querySelector(
    ".zotero-markdown-settings-host",
  );
  assert.ok(host?.isConnected);
  fixture.closeStandaloneSettings();
  fixture.closeStandaloneSettings();
  assert.equal(host.isConnected, false);
  assert.deepEqual(fixture.actions, ["focus", "settings", "destroy"]);
});

test("the settings button detaches when Zotero unloads the pane or window", (t) => {
  const fixture = preferencePaneFixture(t);
  fixture.bind();
  fixture.pane.dispatchEvent(new fixture.win.Event("unload"));
  fixture.button.click();
  assert.deepEqual(fixture.actions, []);

  fixture.bind();
  fixture.button.click();
  assert.deepEqual(fixture.actions, ["focus", "settings"]);
  fixture.win.dispatchEvent(new fixture.win.Event("unload"));
  fixture.button.click();
  assert.deepEqual(fixture.actions, ["focus", "settings"]);
});

test("project links launch each GitHub destination once without opening settings", (t) => {
  const fixture = preferencePaneFixture(t);
  fixture.bind();
  fixture.bind();
  const links = [...fixture.pane.querySelectorAll("a")];
  const urls = [GITHUB_URL, GITHUB_URL + "/releases", GITHUB_URL + "/issues"];
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    urls,
  );
  for (const link of links) {
    const click = new fixture.win.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    link.dispatchEvent(click);
    assert.ok(click.defaultPrevented);
  }
  assert.deepEqual(fixture.actions, urls);
  fixture.pane.dispatchEvent(new fixture.win.Event("unload"));
  for (const link of links) {
    link.removeAttribute("href");
    link.click();
  }
  assert.deepEqual(fixture.actions, urls);
});
