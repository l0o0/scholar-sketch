import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  formatModalBytes,
  formatModalDate,
  applySettings,
  modalTitle,
  normalizeMarkdownFilename,
  prefsFromSettings,
  settingsFromPrefs,
} from "../src/modules/markdown/modal.ts";
import {
  createMarkdownStyleSettings,
  BUILTIN_CSS_PRESETS,
} from "../src/modules/markdown/style-settings.ts";
import { markdownModalCSS } from "../src/modules/markdown/styles.ts";
import { config, version } from "../package.json";
import { releaseHighlights } from "../src/modules/release-highlights.ts";
import { resolveMarkdownToolbarMode } from "../src/modules/markdown/preferences.ts";
import {
  DEFAULT_MARKDOWN_INSERT_SHORTCUTS,
  MARKDOWN_INSERT_COMMANDS,
  shortcutKeycaps,
  type MarkdownInsertCommand,
} from "../src/modules/markdown/shortcut.ts";
import {
  MARKDOWN_COMMAND_ACTIONS,
  defaultMarkdownCommandShortcuts,
  type MarkdownCommandAction,
} from "../src/modules/markdown/markdown-command-shortcuts.ts";
import {
  WHITEBOARD_SHORTCUT_ACTIONS,
  defaultWhiteboardShortcuts,
  type WhiteboardShortcutAction,
} from "../packages/whiteboard/src/model/shortcuts.ts";

test("About shows installed release highlights and opens help links once across repeated visits", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const launched: string[] = [];
  const stored = new Map<string, unknown>();
  for (const [key, value] of Object.entries({
    __buildVersion__: version,
    Zotero: {
      locale: "en-US",
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
      launchURL: (url: string) => launched.push(url),
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    {},
    {
      initialSettingsPage: "about",
      about: { name: "Scholar Sketch", version, buildTime: "test build" },
    },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
  });
  const click = (action: string) => {
    const button = win.document.querySelector<HTMLButtonElement>(
      `[data-modal-action="${action}"]`,
    );
    assert.ok(button, `Missing ${action} action`);
    button.click();
    return button;
  };
  controller.open("settings");
  assert.deepEqual(
    [
      ...win.document.querySelectorAll(".zotero-markdown-settings-about dd"),
    ].map((element) => element.textContent),
    ["Scholar Sketch", version, "test build"],
  );
  const features = releaseHighlights(version)!.features;
  assert.deepEqual(
    [
      ...win.document.querySelectorAll(
        ".zotero-markdown-settings-release-highlights li",
      ),
    ].map((element) => element.textContent),
    features.map((feature) => `bamboo-${feature.title}bamboo-${feature.body}`),
  );
  assert.match(win.document.body.textContent, /bamboo-settings-about-star/);
  assert.equal(
    launched.length,
    0,
    "Opening About must not open external pages",
  );
  click("release-notes");
  const oldGuide = click("about-user-guide");
  click("project-repository");
  assert.deepEqual(launched, [
    `https://github.com/l0o0/scholar-sketch/releases/tag/v${version}`,
    "https://github.com/l0o0/scholar-sketch/blob/main/docs/user-guide.en.md",
    "https://github.com/l0o0/scholar-sketch",
  ]);
  assert.equal(
    stored.size,
    0,
    "Reading About must not consume the automatic notice",
  );
  win.document
    .querySelector<HTMLButtonElement>('[data-settings-page="general"]')!
    .click();
  win.document
    .querySelector<HTMLButtonElement>('[data-settings-page="about"]')!
    .click();
  oldGuide.click();
  assert.equal(launched.length, 3, "Removed page actions must be detached");
  click("project-repository");
  controller.close();
  controller.open("settings");
  const lastAction = click("project-repository");
  assert.equal(launched.length, 5);
  controller.destroy();
  lastAction.click();
  assert.equal(launched.length, 5, "Destroyed settings must not launch pages");
});

test("About does not present another release's highlights for an unknown version", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { Prefs: { get: () => undefined } },
  });
  t.after(() => {
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    {},
    { about: { name: "Scholar Sketch", version: "99.0.0", buildTime: "test" } },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
  });
  controller.open("settings", {}, "about");
  assert.equal(
    win.document.querySelector(".zotero-markdown-settings-release-highlights"),
    null,
  );
  assert.match(
    win.document.body.textContent,
    /bamboo-settings-about-release-fallback/,
  );
  assert.ok(win.document.querySelector('[data-modal-action="release-notes"]'));
});

test("Garden questions use the optional draft API and preserve unconfirmed settings", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  type Draft = { contentMarkdown: string; topicType: "QUESTION" };
  type DraftResult =
    | { ok: true; draftId: string }
    | { ok: false; reason: "BUSY" | "INVALID_CONTENT" };
  let garden:
    | { api?: { openForumPostDraft: (input: Draft) => DraftResult } }
    | undefined = undefined;
  let result: DraftResult | Error = { ok: true, draftId: "question-draft" };
  const requests: Draft[] = [];
  const launched: string[] = [];
  let downloadDecision = 1;
  const prompts: Array<{
    parent: unknown;
    title: string;
    text: string;
    flags: number;
    download: string | null;
  }> = [];
  const prompt = {
    BUTTON_POS_0: 1,
    BUTTON_POS_1: 256,
    BUTTON_TITLE_IS_STRING: 127,
    BUTTON_TITLE_CANCEL: 2,
    confirmEx(
      parent: unknown,
      title: string,
      text: string,
      flags: number,
      download: string | null,
    ) {
      prompts.push({ parent, title, text, flags, download });
      return downloadDecision;
    },
  };
  const stored = new Map<string, unknown>();
  let mainWindowFocuses = 0;
  const ftl = readFileSync("addon/locale/en-US/addon.ftl", "utf8");
  const messages = new Map(
    [...ftl.matchAll(/^([\w-]+) = (.+)$/gm)].map((match) => [
      `bamboo-${match[1]}`,
      match[2],
    ]),
  );
  messages.set(
    "bamboo-garden-question-template",
    ftl
      .match(/^garden-question-template =\n((?:(?: {4}.*)?\n)+)/m)![1]
      .replace(/^ {4}/gm, "")
      .trim(),
  );
  // Only host preferences, localization, prompts and the optional Garden API are mocked.
  for (const [key, value] of Object.entries({
    __buildVersion__: version,
    Zotero: {
      version: "11.0-test",
      get Garden() {
        return garden;
      },
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
      getMainWindow: () => ({ focus: () => mainWindowFocuses++ }),
      launchURL: (url: string) => launched.push(url),
    },
    ztoolkit: {
      log() {},
      getGlobal(name: string) {
        assert.equal(name, "Services");
        return { prompt };
      },
    },
    addon: {
      data: {
        locale: {
          current: {
            formatMessagesSync: (
              input: Array<{ id: string; args?: Record<string, unknown> }>,
            ) =>
              input.map(({ id, args }) => ({
                value: (messages.get(id) ?? id).replace(
                  /\{ \$(\w+) \}/g,
                  (_match, key) => String(args?.[key] ?? ""),
                ),
                attributes: null,
              })),
          },
        },
      },
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    {},
    { initialSettingsPage: "about" },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
  });
  const questionButton = () =>
    win.document.querySelector<HTMLButtonElement>(
      '[data-modal-action="garden-question"]',
    );
  const backdrop = () =>
    win.document.querySelector<HTMLElement>(".zotero-markdown-modal-backdrop")!;
  const error = () =>
    win.document.querySelector<HTMLElement>("[data-modal-error]")!;
  const page = (id: string) =>
    win.document
      .querySelector<HTMLButtonElement>(`[data-settings-page="${id}"]`)!
      .click();
  controller.open("settings");
  assert.equal(questionButton()!.textContent, "Feedback");
  questionButton()!.click();
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].parent, win);
  assert.equal(prompts[0].title, "Feedback");
  assert.equal(
    prompts[0].text,
    "Install the Garden plugin to post feedback on the Garden forum.",
  );
  assert.equal(prompts[0].download, "Download Garden");
  assert.equal(
    prompts[0].flags & (0xff * prompt.BUTTON_POS_1),
    prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL,
    "The native prompt must provide Cancel",
  );
  assert.deepEqual(launched, [], "Cancel must not open the download page");
  assert.equal(backdrop().hidden, false);
  downloadDecision = 0;
  questionButton()!.click();
  assert.equal(prompts.length, 2);
  assert.deepEqual(launched, [
    "https://ftp.zotero-chinese.com/addons/Garden-for-Zotero/",
  ]);
  assert.equal(backdrop().hidden, false);
  assert.equal(requests.length, 0);
  assert.equal(mainWindowFocuses, 0);
  garden = {};
  controller.open("settings");
  assert.equal(questionButton()!.textContent, "Feedback");
  questionButton()!.click();
  assert.equal(error().hidden, false);
  assert.match(error().textContent!, /Enable or update Garden/);
  assert.equal(backdrop().hidden, false);
  assert.equal(requests.length, 0);

  garden.api = {
    openForumPostDraft(input) {
      requests.push(input);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  const availableGarden = garden;
  controller.open("settings");
  questionButton()!.click();
  assert.equal(requests.length, 1);
  assert.deepEqual(Object.keys(requests[0]).sort(), [
    "contentMarkdown",
    "topicType",
  ]);
  assert.equal(requests[0].topicType, "QUESTION");
  assert.match(requests[0].contentMarkdown, /## Problem description/);
  assert.match(requests[0].contentMarkdown, /## Steps to reproduce/);
  assert.ok(requests[0].contentMarkdown.includes(`Scholar Sketch: ${version}`));
  assert.match(requests[0].contentMarkdown, /Zotero: 11\.0-test/);
  assert.equal(backdrop().hidden, true);
  assert.equal(mainWindowFocuses, 1);

  result = { ok: false, reason: "BUSY" };
  controller.open("settings");
  questionButton()!.click();
  assert.equal(requests.length, 2, "BUSY must not trigger a retry");
  assert.equal(backdrop().hidden, true);
  assert.equal(mainWindowFocuses, 2);
  for (const failure of [
    { ok: false, reason: "INVALID_CONTENT" } as const,
    new Error("Garden tab failed"),
  ]) {
    result = failure;
    controller.open("settings");
    questionButton()!.click();
    assert.equal(backdrop().hidden, false);
    assert.equal(error().hidden, false);
    assert.match(
      error().textContent!,
      /Could not open the Garden question draft/,
    );
    assert.equal(mainWindowFocuses, 2);
  }

  result = { ok: true, draftId: "next-draft" };
  controller.open("settings");
  page("general");
  const theme = win.document.querySelector<HTMLSelectElement>(
    'select[name="theme"]',
  )!;
  theme.value = "dark";
  theme.dispatchEvent(new win.Event("change", { bubbles: true }));
  page("about");
  const beforeUnsaved = requests.length;
  questionButton()!.click();
  assert.equal(requests.length, beforeUnsaved);
  assert.equal(backdrop().hidden, false);
  assert.match(error().textContent!, /Save or discard your settings changes/);
  page("general");
  assert.equal(
    win.document.querySelector<HTMLSelectElement>('select[name="theme"]')!
      .value,
    "dark",
  );
  assert.equal(stored.size, 0, "Asking must not silently save preferences");
  page("about");
  assert.equal(questionButton()!.textContent, "Feedback");
  garden = undefined;
  questionButton()!.click();
  assert.equal(
    prompts.length,
    3,
    "Missing Garden must prompt even with settings changes",
  );
  assert.deepEqual(launched, [
    "https://ftp.zotero-chinese.com/addons/Garden-for-Zotero/",
    "https://ftp.zotero-chinese.com/addons/Garden-for-Zotero/",
  ]);
  assert.equal(requests.length, beforeUnsaved);
  assert.equal(backdrop().hidden, false);
  page("general");
  assert.equal(
    win.document.querySelector<HTMLSelectElement>('select[name="theme"]')!
      .value,
    "dark",
    "Downloading Garden must preserve the unsaved settings draft",
  );
  assert.equal(stored.size, 0);
  garden = availableGarden;
  controller.close();
  controller.open("settings");
  const detachedButton = questionButton()!;
  controller.destroy();
  detachedButton.click();
  assert.equal(requests.length, beforeUnsaved);
});

test("normalizes Markdown filenames without losing the extension", () => {
  assert.equal(
    normalizeMarkdownFilename("  Meeting notes  "),
    "Meeting-notes.md",
  );
  assert.equal(
    normalizeMarkdownFilename("Meeting notes.md"),
    "Meeting-notes.md",
  );
  assert.equal(normalizeMarkdownFilename("报告.md"), "报告.md");
});

test("formats document metadata values for the modal", () => {
  assert.equal(formatModalBytes(0), "0 B");
  assert.equal(formatModalBytes(1536), "1.5 KB");
  assert.equal(formatModalBytes(null), "—");
  assert.equal(
    formatModalDate("2026-08-22T10:00:00.000Z", "en-US"),
    "8/22/2026",
  );
  assert.equal(formatModalDate(null, "en-US"), "—");
});

test("maps plugin preferences to independent settings drafts", () => {
  const markdownStyles = createMarkdownStyleSettings();
  markdownStyles.presets.push({
    id: "custom-test",
    name: "Reading",
    css: BUILTIN_CSS_PRESETS[0].css,
  });
  markdownStyles.selectedId = "custom-test";
  const input = {
    enable: true,
    frontmatter: false,
    markdownStyles,
    slideStyles: { version: 1 as const, selectedId: "scholarly", presets: [] },
    theme: "system" as const,
    markdownToolbarMode: "always" as const,
    markdownSlashSearchLanguage: "auto" as const,
    markdownVimMode: true,
    markdownPdfLinkPreviewEnabled: true,
    shortcutNewStandaloneMd: "accel,shift,M",
    markdownInsertShortcuts: { ...DEFAULT_MARKDOWN_INSERT_SHORTCUTS },
    markdownCommandShortcuts: defaultMarkdownCommandShortcuts(),
    whiteboardShortcuts: defaultWhiteboardShortcuts(),
    whiteboardColorScheme: "traditional" as const,
    whiteboardFontFamily: "system" as const,
    whiteboardBackgroundColor: "",
  };
  const settings = settingsFromPrefs(input);
  assert.deepEqual(settings, input);
  settings.markdownStyles.presets[0].css =
    ".markdown { --zmd-style-size: 18px; }";
  assert.equal(input.markdownStyles.presets[0].css, BUILTIN_CSS_PRESETS[0].css);
  settings.markdownInsertShortcuts.table = "accel,alt,R";
  assert.equal(input.markdownInsertShortcuts.table, "accel,alt,shift,T");
  settings.markdownCommandShortcuts.bold = "accel,alt,B";
  settings.whiteboardShortcuts.rect = "shift,R";
  assert.equal(input.markdownCommandShortcuts.bold, "accel,B");
  assert.equal(input.whiteboardShortcuts.rect, "R");
  assert.deepEqual(prefsFromSettings(settings), settings);
  assert.notEqual(
    prefsFromSettings(settings).markdownStyles.presets[0],
    settings.markdownStyles.presets[0],
  );
  assert.notEqual(
    prefsFromSettings(settings).markdownInsertShortcuts,
    settings.markdownInsertShortcuts,
  );
  assert.equal(
    settingsFromPrefs({
      ...input,
      whiteboardColorScheme: "unsupported" as never,
    }).whiteboardColorScheme,
    "traditional",
  );
});

test("agent cursor choices are local drafts until Done and reset one agent at a time", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const { agentPointerFor, subscribeAgentPointers } =
    await import("../src/modules/agent-pointer-settings.ts");
  const win = new Window();
  const saved = new Map<string, unknown>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => saved.get(key),
        set: (key: string, value: unknown) => saved.set(key, value),
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
    { initialSettingsPage: "agents" },
  );
  const updates: string[] = [];
  const stop = subscribeAgentPointers(() =>
    updates.push(agentPointerFor("Pi")),
  );
  t.after(async () => {
    stop();
    controller.destroy();
    await win.happyDOM.close();
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const click = (q: string) =>
    win.document.querySelector<HTMLButtonElement>(q)!.click();
  const save = async () => {
    click('[data-modal-action="save-settings"]');
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const selectPi = () => click('.zmd-pointer-names [title="Pi"]');
  const initial = agentPointerFor("Pi");
  const other = agentPointerFor("Codex");
  assert.notEqual(initial, other);
  controller.open("settings");
  selectPi();
  click('[data-pointer="robot"]');
  controller.close();
  assert.equal(agentPointerFor("Pi"), initial);
  assert.deepEqual(updates, []);

  controller.open("settings");
  selectPi();
  click('[data-pointer="robot"]');
  const input = win.document.querySelector<HTMLInputElement>(
    'input[name="agentName"]',
  )!;
  input.value = "  我的助手  ";
  input.dispatchEvent(new win.Event("input"));
  click('[data-pointer="none"]');
  click('[data-settings-page="general"]');
  click('[data-settings-page="agents"]');
  selectPi();
  assert.ok(
    win.document.querySelector(
      '[data-pointer="robot"][aria-pressed="true"] svg',
    ),
  );
  await save();
  assert.equal(agentPointerFor(" pi "), "robot");
  assert.equal(agentPointerFor("我的助手"), "none");
  assert.equal(agentPointerFor("Codex"), other);
  assert.deepEqual(updates, ["robot"]);
  controller.open("settings");
  selectPi();
  click(".zmd-pointer-field button");
  await save();
  assert.equal(agentPointerFor("Pi"), initial);
  assert.equal(agentPointerFor("我的助手"), "none");
});

test("local Agent settings validate drafts and save only edited preferences", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const { posix } = await import("node:path");
  const win = new Window();
  const executorKey = `${config.prefsPrefix}.agentTaskExecutor`;
  const piKey = `${config.prefsPrefix}.piExecutable`;
  const ompKey = `${config.prefsPrefix}.ompExecutable`;
  const stored = new Map<string, unknown>([
    [executorKey, "Pi"],
    [piKey, "/opt/pi"],
    [ompKey, ""],
  ]);
  const initial = new Map(stored);
  for (const [key, value] of Object.entries({
    PathUtils: { isAbsolute: posix.isAbsolute },
    Zotero: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
    { initialSettingsPage: "agents" },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
  });
  const field = (name: string) => {
    const tag = name === "agentTaskExecutor" ? "select" : "input";
    const input = win.document.querySelector<
      HTMLInputElement | HTMLSelectElement
    >(`${tag}[name="${name}"]`);
    assert.ok(input, `Missing ${name} field`);
    return input;
  };
  const change = (name: string, value: string) => {
    const input = field(name);
    input.value = value;
    input.dispatchEvent(
      new win.Event(input.localName === "select" ? "change" : "input"),
    );
  };
  const page = (id: string) =>
    win.document
      .querySelector<HTMLButtonElement>(`[data-settings-page="${id}"]`)!
      .click();
  const save = async () => {
    win.document
      .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
      .click();
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  controller.open("settings");
  assert.equal(field("agentTaskExecutor").value, "Pi");
  change("agentTaskExecutor", "OMP");
  change("piExecutable", "/other/pi");
  controller.close();
  assert.deepEqual(stored, initial);

  controller.open("settings");
  assert.equal(field("piExecutable").value, "/opt/pi");
  change("agentTaskExecutor", "OMP");
  change("ompExecutable", "bin/omp");
  page("general");
  await save();
  assert.deepEqual(stored, initial);
  assert.ok(win.document.activeElement === field("ompExecutable"));
  assert.equal(field("ompExecutable").value, "bin/omp");
  assert.equal(field("agentTaskExecutor").value, "OMP");

  change("ompExecutable", "/opt/Agent Tools/omp");
  page("general");
  page("agents");
  assert.equal(field("ompExecutable").value, "/opt/Agent Tools/omp");
  stored.set(piKey, "/another-window/pi");
  await save();
  assert.equal(stored.get(executorKey), "OMP");
  assert.equal(stored.get(ompKey), "/opt/Agent Tools/omp");
  assert.equal(stored.get(piKey), "/another-window/pi");

  controller.open("settings");
  assert.equal(field("agentTaskExecutor").value, "OMP");
  assert.equal(field("ompExecutable").value, "/opt/Agent Tools/omp");
  assert.equal(field("piExecutable").value, "/another-window/pi");
  change("piExecutable", "   ");
  await save();
  assert.equal(stored.get(piKey), "");
  assert.equal(stored.get(ompKey), "/opt/Agent Tools/omp");
});

test("PDF hover preview is enabled by default and settings save the checkbox value", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const stored = new Map<string, unknown>();
  const pref = `${config.prefsPrefix}.markdown.linkPreview.pdfEnabled`;
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
    { initialSettingsPage: "editor" },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const checkbox = () =>
    win.document.querySelector<HTMLInputElement>(
      'input[name="markdownPdfLinkPreviewEnabled"]',
    )!;
  controller.open("settings");
  assert.equal(checkbox().checked, true);
  checkbox().click();
  assert.equal(checkbox().checked, false);
  controller.close();
  assert.equal(stored.has(pref), false);

  controller.open("settings");
  assert.equal(checkbox().checked, true);
  checkbox().click();
  win.document
    .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
    .click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(stored.get(pref), false);

  controller.open("settings");
  assert.equal(checkbox().checked, false);
});

test("slash search segmented settings support keyboard selection, cancellation and persistence", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController, applySettings } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const stored = new Map<string, unknown>();
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const radios = () => [
    ...win.document.querySelectorAll<HTMLButtonElement>(
      "[data-slash-search-language]",
    ),
  ];
  const assertSelection = (language: string) => {
    assert.equal(radios().length, 3);
    for (const option of radios()) {
      const selected = option.dataset.slashSearchLanguage === language;
      assert.equal(option.getAttribute("aria-checked"), String(selected));
      assert.equal(option.tabIndex, selected ? 0 : -1);
    }
  };
  controller.open("settings", undefined, "editor");
  assertSelection("auto");
  radios()[2].click();
  assertSelection("pinyin");
  controller.close();
  assert.equal(stored.size, 0, "cancelled edits do not change preferences");
  controller.open("settings", undefined, "editor");
  assertSelection("auto");
  radios()[0].focus();
  radios()[0].dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }),
  );
  assertSelection("english");
  assert.equal(win.document.activeElement, radios()[1]);
  win.document
    .querySelector<HTMLButtonElement>('[data-settings-page="general"]')!
    .click();
  win.document
    .querySelector<HTMLButtonElement>('[data-settings-page="editor"]')!
    .click();
  assertSelection("english");
  win.document
    .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
    .click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    stored.get("extensions.zotero.bamboo.markdownSlashSearchLanguage"),
    "english",
  );
  controller.open("settings", undefined, "editor");
  assertSelection("english");
  radios()[1].dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "End",
      bubbles: true,
      cancelable: true,
    }),
  );
  assertSelection("pinyin");
  radios()[2].dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Home",
      bubbles: true,
      cancelable: true,
    }),
  );
  assertSelection("auto");
  win.document
    .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
    .click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    stored.get("extensions.zotero.bamboo.markdownSlashSearchLanguage"),
    "auto",
  );
  stored.set("extensions.zotero.bamboo.markdownSlashSearchLanguage", "unknown");
  controller.open("settings", undefined, "editor");
  assertSelection("auto");
});

test("the Vim key bindings checkbox is off by default and saves its preference", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController, applySettings } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const stored = new Map<string, unknown>();
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const checkbox = () =>
    win.document.querySelector<HTMLInputElement>(
      'input[name="markdownVimMode"]',
    )!;
  const key = "extensions.zotero.bamboo.markdownVimMode";
  controller.open("settings", undefined, "editor");
  assert.equal(checkbox().checked, false);
  checkbox().click();
  win.document
    .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
    .click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(stored.get(key), true);
  controller.open("settings", undefined, "editor");
  assert.equal(checkbox().checked, true);
});

test("toolbar mode preserves legacy visibility until a valid mode is saved", () => {
  for (const value of [undefined, "", "unsupported"]) {
    assert.equal(resolveMarkdownToolbarMode(value, false), "hidden");
    assert.equal(resolveMarkdownToolbarMode(value, true), "always");
    assert.equal(resolveMarkdownToolbarMode(value, undefined), "always");
  }
  for (const mode of ["always", "auto", "hidden"] as const) {
    assert.equal(resolveMarkdownToolbarMode(mode, false), mode);
    assert.equal(resolveMarkdownToolbarMode(mode, true), mode);
  }
});

test("toolbar mode supports legacy settings, cancellation and saving all three choices", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController, applySettings } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const stored = new Map<string, unknown>();
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const mode = () =>
    win.document.querySelector<HTMLSelectElement>(
      'select[name="markdownToolbarMode"]',
    )!;
  const selectMode = (value: string) => {
    mode().value = value;
    mode().dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const save = async () => {
    win.document
      .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
      .click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  controller.open("settings", undefined, "editor");
  assert.equal(mode().value, "always");
  assert.deepEqual(
    [...mode().options].map((option) => option.value),
    ["always", "auto", "hidden"],
  );
  selectMode("auto");
  controller.close();
  assert.equal(stored.size, 0);
  stored.set("extensions.zotero.bamboo.markdownToolbarVisible", false);
  stored.set("extensions.zotero.bamboo.markdownToolbarMode", "");
  controller.open("settings", undefined, "editor");
  assert.equal(mode().value, "hidden");
  selectMode("auto");
  controller.close();
  controller.open("settings", undefined, "editor");
  assert.equal(mode().value, "hidden", "Cancellation preserves old settings");
  for (const choice of ["auto", "always", "hidden"]) {
    selectMode(choice);
    await save();
    assert.equal(
      stored.get("extensions.zotero.bamboo.markdownToolbarMode"),
      choice,
    );
    assert.equal(
      stored.get("extensions.zotero.bamboo.markdownToolbarVisible"),
      false,
      "Saving the mode must not rewrite the legacy preference",
    );
    controller.open("settings", undefined, "editor");
    assert.equal(mode().value, choice);
  }
});

test("provides stable modal titles via localized keys", () => {
  // Without a Zotero window, getString falls back to the prefixed Fluent id.
  assert.equal(modalTitle("document-info"), "bamboo-more-document-info");
  assert.equal(modalTitle("rename"), "bamboo-more-rename");
  assert.equal(modalTitle("settings"), "bamboo-more-settings");
});

test("defines a centered accessible modal surface", () => {
  const css = markdownModalCSS();
  assert.match(css, /\.zotero-markdown-modal-backdrop/);
  assert.match(css, /align-items:\s*center/);
  assert.match(css, /justify-content:\s*center/);
  assert.match(css, /\.zotero-markdown-modal-button\.is-primary/);
});

test("allows document information to be selected and copied", () => {
  const css = markdownModalCSS();
  assert.match(
    css,
    /\.zotero-markdown-modal-info\s*\{[^}]*user-select:\s*text/s,
  );
});

test("defines a responsive settings workspace without changing compact dialogs", () => {
  const css = markdownModalCSS();
  assert.match(css, /\.zotero-markdown-modal\.is-settings/);
  assert.match(css, /grid-template-columns:\s*152px minmax\(0, 1fr\)/);
  assert.match(
    css,
    /zotero-markdown-settings-nav-item\[aria-selected="true"\]/,
  );
  assert.match(css, /zotero-markdown-settings-footer/);
  assert.match(css, /@media \(max-width:\s*560px\)/);
});

test("supports a tab-root mount without relying on document.body", () => {
  const source = readFileSync(
    new URL("../src/modules/markdown/modal.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /options\.mount \|\| doc\.body \|\| doc\.documentElement/,
  );
  assert.match(source, /mount\.appendChild\(backdrop\)/);
});

test("defines editor and shortcut settings controls", () => {
  const css = markdownModalCSS();
  assert.match(css, /zotero-markdown-settings-row/);
  assert.match(css, /zotero-markdown-settings-shortcut-row/);
  assert.match(css, /zotero-markdown-modal-shortcut-control/);
  const source = readFileSync(
    new URL("../src/modules/markdown/modal.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /getString\("settings-shortcut-edit"\)/);
  assert.match(source, /zotero-markdown-settings-workspace/);
  assert.match(source, /zotero-markdown-settings-navigation/);
  assert.match(source, /aria-selected/);
  assert.match(source, /SETTINGS_PAGES/);
  assert.match(source, /getString\("modal-done"\)/);
  assert.match(source, /shortcut-overflow/);
  assert.doesNotMatch(source, /button\(doc, "清除", "clear-shortcut"\)/);
  assert.doesNotMatch(source, /button\(doc, "恢复默认", "restore-shortcut"\)/);
  assert.match(source, /shortcutNewStandaloneMd/);
  assert.doesNotMatch(source, /打开 Zotero 设置/);
  assert.doesNotMatch(source, /native-settings/);
  assert.match(
    source,
    /if \(event\.defaultPrevented \|\| backdrop\.hidden\) return/,
  );
});

test("whiteboard settings preview, cancel and save preserve the preference", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController, applySettings } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const stored = new Map<string, unknown>();
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  t.after(() => {
    window.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
    { onSettings: applySettings },
    { initialSettingsPage: "whiteboard" },
  );
  t.after(() => controller.destroy());
  const choose = () => {
    const select = window.document.querySelector(
      'select[name="whiteboardColorScheme"]',
    )!;
    assert.equal(
      select.getAttribute("aria-label"),
      "bamboo-settings-whiteboard-color-scheme",
    );
    (select as unknown as HTMLSelectElement).value = "classic";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  controller.open("settings");
  assert.equal(
    (
      window.document.querySelector(
        ".zotero-markdown-settings-palette",
      ) as HTMLElement
    ).hidden,
    true,
  );
  assert.equal(
    window.document.querySelectorAll(".zotero-markdown-settings-palette-swatch")
      .length,
    18,
  );
  window.document
    .querySelector('[data-modal-action="toggle-whiteboard-preview"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(
    (
      window.document.querySelector(
        ".zotero-markdown-settings-palette",
      ) as HTMLElement
    ).hidden,
    false,
  );
  choose();
  controller.close();
  assert.equal(stored.size, 0);
  controller.open("settings");
  assert.equal(
    (window.document.querySelector("select") as unknown as HTMLSelectElement)
      .value,
    "traditional",
  );
  choose();
  window.document
    .querySelector('[data-modal-action="save-settings"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await Promise.resolve();
  controller.open("settings");
  assert.equal(
    (window.document.querySelector("select") as unknown as HTMLSelectElement)
      .value,
    "classic",
  );
});

test("keeps page ownership, switches shortcut sets, and resets appearance colors", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  const stored = new Map<string, unknown>();
  const saved: Record<string, unknown>[] = [];
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  t.after(() => {
    window.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
    { onSettings: (settings) => saved.push(settings) },
  );
  t.after(() => controller.destroy());

  controller.open("settings");
  assert.ok(window.document.querySelector('select[name="theme"]'));
  assert.equal(window.document.querySelector('input[name="enable"]'), null);
  assert.equal(
    window.document.querySelector('input[name="frontmatter"]'),
    null,
  );

  window.document
    .querySelector('[data-settings-page="editor"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.ok(window.document.querySelector('input[name="enable"]'));
  assert.ok(window.document.querySelector('input[name="frontmatter"]'));
  const preset = window.document.querySelector(
    'select[name="markdownStylePreset"]',
  ) as HTMLSelectElement;
  assert.ok(preset);
  preset.value = "paper";
  preset.dispatchEvent(new window.Event("change", { bubbles: true }));

  window.document
    .querySelector('[data-settings-page="shortcuts"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  window.document
    .querySelector('[data-shortcut-surface="whiteboard"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const whiteboardKeys = [
    ...window.document.querySelectorAll(
      ".zotero-markdown-settings-shortcut-keys",
    ),
  ].map((key) => key.textContent);
  assert.equal(
    whiteboardKeys.length,
    0,
    "Whiteboard bindings are editable controls",
  );
  for (const action of WHITEBOARD_SHORTCUT_ACTIONS) {
    assert.ok(
      window.document.querySelector(
        `[data-shortcut-id="wb-${action}"] [data-modal-action="shortcut-edit"]`,
      ),
    );
  }
  assert.equal(
    window.document.querySelector('input[name="shortcutNewStandaloneMd"]'),
    null,
  );
  window.document
    .querySelector('[data-shortcut-surface="markdown"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.ok(
    window.document.querySelector('[data-modal-action="shortcut-edit"]'),
  );

  window.document
    .querySelector('[data-settings-page="whiteboard"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  const whiteboardBackground = window.document.querySelector(
    'input[name="whiteboardBackgroundColor"]',
  ) as HTMLInputElement;
  whiteboardBackground.value = "#654321";
  whiteboardBackground.dispatchEvent(
    new window.Event("input", { bubbles: true }),
  );
  window.document
    .querySelector('[data-modal-action="reset-whiteboard-background"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(whiteboardBackground.value, "#fbfbfc");
  const previewButton = window.document.querySelector(
    '[data-modal-action="toggle-whiteboard-preview"]',
  )!;
  previewButton.dispatchEvent(
    new window.MouseEvent("click", { bubbles: true }),
  );
  const preview = window.document.querySelector(
    ".zotero-markdown-settings-palette",
  ) as HTMLElement;
  assert.equal(preview.hidden, false);
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: "Escape" }),
  );
  assert.equal(preview.hidden, true);
  assert.equal(
    window.document.querySelector(".zotero-markdown-modal-backdrop")?.hidden,
    false,
  );
  previewButton.dispatchEvent(
    new window.MouseEvent("click", { bubbles: true }),
  );
  window.document
    .querySelector(".zotero-markdown-modal-backdrop")!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(preview.hidden, true);
  assert.equal(
    window.document.querySelector(".zotero-markdown-modal-backdrop")?.hidden,
    false,
  );

  window.document
    .querySelector('[data-modal-action="save-settings"]')!
    .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await Promise.resolve();
  assert.equal(saved.length, 1);
  assert.equal(
    (saved[0]?.markdownStyles as { selectedId: string }).selectedId,
    "paper",
  );
  assert.equal(
    markdownModalCSS().includes(
      ".zotero-markdown-settings-palette {\n  position: absolute;",
    ),
    true,
  );
});

test("shortcut categories expose one tab stop and switch the visible list with pointer and arrow keys", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { Prefs: { get: () => undefined } },
  });
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
  );
  t.after(() => {
    controller.destroy();
    window.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  controller.open("settings", undefined, "shortcuts");
  const group = window.document.querySelector('[role="radiogroup"]')!;
  assert.equal(
    group.getAttribute("aria-label"),
    "bamboo-settings-shortcut-surface",
  );
  const radios = [
    ...group.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  ];
  assert.deepEqual(
    radios.map((radio) => radio.textContent),
    [
      "bamboo-settings-shortcut-surface-markdown",
      "bamboo-settings-shortcut-surface-whiteboard",
    ],
  );
  const assertSelection = (index: number) => {
    assert.deepEqual(
      radios.map((radio) => radio.getAttribute("aria-checked")),
      radios.map((_, position) => String(position === index)),
    );
    assert.deepEqual(
      radios.map((radio) => radio.tabIndex),
      radios.map((_, position) => (position === index ? 0 : -1)),
    );
    assert.equal(
      !!window.document.querySelector('[data-modal-action="shortcut-edit"]'),
      true,
    );
    assert.equal(
      window.document
        .querySelector(".zotero-markdown-settings-shortcut-list")!
        .textContent.includes("bamboo-whiteboard-shortcut-hand"),
      index === 1,
    );
  };
  assertSelection(0);
  const shortcutRows = [
    ...window.document.querySelectorAll(
      ".zotero-markdown-settings-shortcut-row",
    ),
  ];
  const keysFor = (id: string) =>
    shortcutRows
      .find((row) => row.textContent.includes(`bamboo-${id}`))
      ?.querySelector(".zotero-markdown-modal-shortcut-value, kbd")
      ?.textContent;
  assert.equal(
    keysFor("markdown-annotation-insert-title"),
    shortcutKeycaps("accel,alt,A", window.navigator.platform).join(""),
  );
  assert.equal(
    keysFor("settings-shortcut-import-image"),
    shortcutKeycaps("accel,alt,I", window.navigator.platform).join(""),
  );
  assert.equal(
    keysFor("whiteboard-redo"),
    shortcutKeycaps(
      defaultMarkdownCommandShortcuts(window.navigator.platform).redo,
      window.navigator.platform,
    ).join(""),
  );
  assert.equal(
    keysFor("settings-shortcut-unindent"),
    shortcutKeycaps("shift,Tab", window.navigator.platform).join(""),
  );
  assert.equal(keysFor("settings-shortcut-table-next"), "Tab");
  assert.equal(
    keysFor("settings-shortcut-table-previous"),
    shortcutKeycaps("shift,Tab", window.navigator.platform).join(""),
  );
  radios[1].click();
  assertSelection(1);
  radios[0].click();
  assertSelection(0);
  radios[0].focus();
  for (const [key, expected] of [
    ["ArrowRight", 1],
    ["ArrowRight", 0],
    ["ArrowLeft", 1],
    ["ArrowUp", 0],
    ["ArrowDown", 1],
    ["Home", 0],
    ["End", 1],
  ] as const) {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    window.document.activeElement!.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(window.document.activeElement, radios[expected]);
    assertSelection(expected);
  }
  for (const key of ["Tab", "ArrowLeft"]) {
    const event = new window.KeyboardEvent("keydown", {
      key,
      ctrlKey: key === "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    radios[1].dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    assertSelection(1);
  }
  assert.equal(
    window.document.querySelector(".zotero-markdown-modal-backdrop")!.hidden,
    false,
  );
});

test("an existing modal opens shortcut help directly and keeps regular settings on its own page", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  const previousZotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { Prefs: { get: () => undefined } },
  });
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
  );
  t.after(() => {
    controller.destroy();
    window.close();
    if (previousZotero)
      Object.defineProperty(globalThis, "Zotero", previousZotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const trigger = window.document.createElement("button");
  window.document.body.appendChild(trigger);
  for (const platform of ["Win32", "MacIntel"]) {
    Object.defineProperty(window.navigator, "platform", {
      configurable: true,
      value: platform,
    });
    trigger.focus();
    controller.open("settings", undefined, "shortcuts");
    const backdrop = window.document.querySelector<HTMLElement>(
      ".zotero-markdown-modal-backdrop",
    )!;
    assert.equal(backdrop.hidden, false);
    assert.equal(backdrop.getAttribute("aria-hidden"), "false");
    assert.equal(
      window.document
        .querySelector('[aria-selected="true"]')
        ?.getAttribute("data-settings-page"),
      "shortcuts",
    );
    const keys = [
      ...window.document.querySelectorAll(
        ".zotero-markdown-modal-shortcut-value",
      ),
    ].map((element) => element.textContent);
    for (let level = 1; level <= 3; level++) {
      assert.ok(
        keys.includes(shortcutKeycaps(`accel,alt,${level}`, platform).join("")),
      );
      assert.ok(
        !keys.includes(shortcutKeycaps(`accel,${level}`, platform).join("")),
      );
    }
    window.document.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(backdrop.hidden, true);
    assert.equal(window.document.activeElement, trigger);
  }
  controller.open("settings");
  assert.equal(
    window.document
      .querySelector('[aria-selected="true"]')
      ?.getAttribute("data-settings-page"),
    "general",
  );
  assert.ok(window.document.querySelector('select[name="theme"]'));
});

test("settings retain focus and remain open during a failed save", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { Prefs: { get: () => undefined } },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  let rejectSave!: (error: Error) => void;
  const saving = new Promise<void>((_resolve, reject) => {
    rejectSave = reject;
  });
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
    { onSettings: () => saving },
    { initialSettingsPage: "editor" },
  );
  t.after(() => {
    controller.destroy();
    window.close();
  });
  controller.open("settings", settingsFromPrefs());
  const backdrop = window.document.querySelector<HTMLElement>(
    ".zotero-markdown-modal-backdrop",
  )!;
  backdrop.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(backdrop.hidden, false);
  const close = window.document.querySelector<HTMLElement>(
    '[data-modal-action="close"]',
  )!;
  const save = window.document.querySelector<HTMLButtonElement>(
    '[data-modal-action="save-settings"]',
  )!;
  save.focus();
  save.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(window.document.activeElement, close);
  save.click();
  await Promise.resolve();
  assert.equal(save.disabled, true);
  controller.close();
  assert.equal(backdrop.hidden, false);
  rejectSave(new Error("Save failed"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(backdrop.hidden, false);
  assert.equal(save.disabled, false);
  const error = window.document.querySelector<HTMLElement>(
    ".zotero-markdown-settings-main > .zotero-markdown-modal-error",
  )!;
  assert.equal(error.hidden, false);
  assert.match(error.textContent!, /Save failed/);
});

test("CSS style drafts preview, copy prompts and validate all presets before saving", async (t) => {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController, applySettings } =
    await import("../src/modules/markdown/modal.ts");
  const win = new Window({ url: "https://settings.test" });
  const stored = new Map<string, unknown>();
  const clipboard: string[] = [];
  let clipboardFailure = false;
  let locale = "en-US";
  // Zotero's native Fluent and clipboard services are the only host boundaries here.
  const translations = new Map(
    ["en-US", "zh-CN"].map((id) => [
      id,
      new Map(
        [
          ...readFileSync(`addon/locale/${id}/addon.ftl`, "utf8").matchAll(
            /^([\w-]+) = (.+)$/gm,
          ),
        ].map((match) => [`bamboo-${match[1]}`, match[2]]),
      ),
    ]),
  );
  const previous = new Map(
    ["Zotero", "ztoolkit", "addon"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => stored.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
  });
  Object.defineProperty(globalThis, "ztoolkit", {
    configurable: true,
    value: {
      Clipboard: class {
        value = "";
        addText(value: string, mime: string) {
          assert.equal(mime, "text/unicode");
          this.value = value;
          return this;
        }
        copy() {
          if (clipboardFailure) throw new Error("Clipboard unavailable");
          clipboard.push(this.value);
          return this;
        }
      },
    },
  });
  Object.defineProperty(globalThis, "addon", {
    configurable: true,
    value: {
      data: {
        locale: {
          current: {
            formatMessagesSync: (
              messages: Array<{ id: string; args?: Record<string, unknown> }>,
            ) =>
              messages.map(({ id, args }) => ({
                value: (translations.get(locale)!.get(id) ?? id).replace(
                  /\{ \$(\w+) \}/g,
                  (_match, key) => String(args?.[key] ?? ""),
                ),
                attributes: null,
              })),
          },
        },
      },
    },
  });
  const controller = createMarkdownModalController(
    win.document as unknown as Document,
    { onSettings: applySettings },
    { initialSettingsPage: "editor" },
  );
  t.after(async () => {
    controller.destroy();
    await win.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const action = (name: string) => {
    const element = win.document.querySelector<HTMLButtonElement>(
      `[data-style-action="${name}"]`,
    );
    assert.ok(element, `Missing style action ${name}`);
    element.click();
  };
  const change = (name: string, value: string, event = "change") => {
    const input = win.document.querySelector<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >(`[name="${name}"]`);
    assert.ok(input, `Missing ${name} control`);
    input.value = value;
    input.dispatchEvent(new win.Event(event, { bubbles: true }));
    return input;
  };
  const copy = (name: string) => {
    action("copy");
    change("markdownStyleName", name, "input");
    action("confirm-name");
  };
  const preview = () =>
    win.document.querySelector<HTMLElement>(".zmd-style-preview")!;
  const editor = () =>
    win.document.querySelector<HTMLTextAreaElement>(
      '[name="markdownStyleCss"]',
    )!;
  const currentId = () =>
    win.document.querySelector<HTMLSelectElement>(
      '[name="markdownStylePreset"]',
    )!.value;
  const namingDialog = () =>
    win.document.querySelector<HTMLDialogElement>(".zmd-style-name-dialog")!;
  const openPage = (page: string) =>
    win.document
      .querySelector<HTMLButtonElement>(`[data-settings-page="${page}"]`)!
      .click();
  const save = async () => {
    win.document
      .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
      .click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  controller.open("settings");
  const help = win.document.querySelector<HTMLElement>(".zmd-style-help")!;
  const hint = help.querySelector<HTMLElement>('[role="tooltip"]')!;
  const backdrop = win.document.querySelector<HTMLElement>(
    ".zotero-markdown-modal-backdrop",
  )!;
  help.dispatchEvent(new win.Event("pointerenter"));
  assert.equal(hint.hidden, false);
  assert.equal(help.contains(win.document.activeElement), false);
  win.document.activeElement!.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(hint.hidden, true);
  assert.equal(backdrop.hidden, false);
  win.document.activeElement!.dispatchEvent(
    new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(backdrop.hidden, true);
  controller.open("settings");
  change("markdownStylePreset", "paper");
  assert.equal(editor().readOnly, true);
  assert.equal(preview().style.getPropertyValue("--zmd-style-size"), "17px");
  action("palette-dark");
  assert.equal(
    preview().style.getPropertyValue("--zmd-style-background"),
    "#24221f",
  );
  action("palette-light");
  action("copy");
  assert.equal(namingDialog().open, true);
  assert.equal(
    win.document.getElementById(
      namingDialog().getAttribute("aria-labelledby")!,
    )!.textContent,
    "Save style preset as",
  );
  assert.equal(
    win.document.activeElement?.getAttribute("name"),
    "markdownStyleName",
  );
  action("cancel-name");
  assert.equal(namingDialog().open, false);
  assert.equal(currentId(), "paper");
  assert.equal(
    win.document.activeElement?.getAttribute("data-style-action"),
    "copy",
  );
  action("copy");
  const composingName = change("markdownStyleName", "yanjiu", "input");
  composingName.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  const confirmName = namingDialog().querySelector<HTMLButtonElement>(
    '[data-style-action="confirm-name"]',
  )!;
  assert.equal(win.document.activeElement, confirmName);
  confirmName.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(win.document.activeElement, composingName);
  const candidateEnter = new win.KeyboardEvent("keydown", {
    key: "Enter",
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  composingName.dispatchEvent(candidateEnter);
  const candidateEscape = new win.KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(candidateEscape, "keyCode", { value: 229 });
  composingName.dispatchEvent(candidateEscape);
  assert.equal(candidateEnter.defaultPrevented, false);
  assert.equal(candidateEscape.defaultPrevented, false);
  assert.equal(namingDialog().open, true);
  assert.equal(
    win.document.querySelector<HTMLElement>(".zotero-markdown-modal-backdrop")!
      .hidden,
    false,
  );
  assert.equal(
    win.document.querySelectorAll('select[name="markdownStylePreset"] option')
      .length,
    3,
  );
  change("markdownStyleName", "   ", "input");
  action("confirm-name");
  assert.equal(namingDialog().open, true);
  assert.match(
    namingDialog().querySelector("[role=alert]")!.textContent!,
    /Enter a preset name/,
  );
  change("markdownStyleName", "Lab notes", "input");
  composingName.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(editor().readOnly, false);
  assert.equal(namingDialog().open, false);
  assert.equal(stored.size, 0, "naming only changes the settings draft");
  const labId = currentId();
  const validCss =
    '.markdown { --zmd-style-size: 22px; --zmd-style-h2-size: 1.8em; }\n.markdown[data-theme="dark"] { --zmd-style-background: #223344; }\n.markdown h2 { text-align: center; }';
  change("markdownStyleCss", validCss, "input");
  assert.equal(preview().style.getPropertyValue("--zmd-style-size"), "22px");
  action("palette-dark");
  assert.equal(
    preview().style.getPropertyValue("--zmd-style-background"),
    "#223344",
  );
  action("copy-prompt");
  assert.ok(clipboard[0].includes(validCss));
  assert.match(clipboard[0], /My request:/);
  assert.match(clipboard[0], /\.markdown/);
  assert.match(clipboard[0], /Markdown sample/);
  assert.match(
    win.document.querySelector(".zmd-style-copy-status")!.textContent,
    /Prompt copied/,
  );
  locale = "zh-CN";
  action("copy-prompt");
  assert.match(clipboard[1], /我的需求/);
  assert.ok(clipboard[1].includes(validCss));
  locale = "en-US";
  clipboardFailure = true;
  action("copy-prompt");
  assert.match(
    win.document.querySelector(".zmd-style-copy-status")!.textContent,
    /Could not copy/,
  );
  assert.equal(clipboard.length, 2);
  const invalidCss = ".markdown {\n  position: fixed;\n}";
  change("markdownStyleCss", invalidCss, "input");
  assert.equal(editor().getAttribute("aria-invalid"), "true");
  assert.equal(
    preview().style.getPropertyValue("--zmd-style-size"),
    "22px",
    "invalid CSS retains the last valid preview",
  );
  assert.match(
    win.document.querySelector(".zmd-style-css-diagnostics")!.textContent,
    /Line 2/,
  );
  change("markdownStylePreset", "compact");
  openPage("general");
  await save();
  assert.equal(
    currentId(),
    labId,
    "Done returns to an invalid unselected preset",
  );
  assert.equal(
    editor().value,
    invalidCss,
    "invalid drafts survive both scheme and page changes",
  );
  assert.equal(stored.size, 0);
  change("markdownStyleCss", validCss, "input");
  await save();
  const persisted = String(
    stored.get("extensions.zotero.bamboo.markdownStyles"),
  );
  const parsed = JSON.parse(persisted);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.presets[0].css, validCss);
  assert.equal("style" in parsed.presets[0], false);
  assert.equal(stored.has("extensions.zotero.bamboo.fontSize"), false);
  controller.open("settings");
  assert.equal(editor().value, validCss);
  assert.equal(preview().style.getPropertyValue("--zmd-style-size"), "22px");
  action("reset-css");
  assert.equal(editor().value, BUILTIN_CSS_PRESETS[0].css);
  assert.equal(currentId(), labId);
  assert.equal(
    stored.get("extensions.zotero.bamboo.markdownStyles"),
    persisted,
  );
  controller.close();
  controller.open("settings");
  assert.equal(
    editor().value,
    validCss,
    "cancel restores saved CSS after reset",
  );
  action("rename");
  change("markdownStyleName", "Cancelled name", "input");
  const cancelButton = namingDialog().querySelector<HTMLButtonElement>(
    '[data-style-action="cancel-name"]',
  )!;
  cancelButton.focus();
  cancelButton.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  assert.equal(namingDialog().open, false);
  assert.equal(
    win.document.querySelector<HTMLElement>(".zotero-markdown-modal-backdrop")!
      .hidden,
    false,
    "Escape in the child dialog leaves settings open",
  );
  assert.equal(
    win.document.activeElement?.getAttribute("data-style-action"),
    "rename",
  );
  action("rename");
  change("markdownStyleName", "Research", "input");
  action("confirm-name");
  copy("Research");
  assert.equal(
    win.document.querySelector<HTMLElement>(
      ".zmd-style-name-dialog .zotero-markdown-modal-error",
    )!.hidden,
    false,
  );
  change("markdownStyleName", "Compact research", "input");
  action("confirm-name");
  await save();
  assert.equal(
    JSON.parse(String(stored.get("extensions.zotero.bamboo.markdownStyles")))
      .presets.length,
    2,
  );
  controller.open("settings");
  action("delete");
  assert.equal(currentId(), "default");
  await save();
  const afterDelete = JSON.parse(
    String(stored.get("extensions.zotero.bamboo.markdownStyles")),
  );
  assert.equal(afterDelete.presets.length, 1);
  assert.equal(afterDelete.presets[0].name, "Research");
  controller.open("settings");
  action("copy");
  const closedChild = namingDialog();
  controller.close();
  assert.equal(
    closedChild.open,
    false,
    "closing settings closes its native dialog",
  );
  controller.open("settings");
  action("copy");
  const replacedChild = namingDialog();
  controller.open("settings");
  assert.equal(replacedChild.open, false);
  assert.equal(replacedChild.isConnected, false);
  action("copy");
  const disposedChild = namingDialog();
  controller.destroy();
  assert.equal(disposedChild.open, false);
  assert.equal(disposedChild.isConnected, false);
});

type SettingsShortcutId =
  | MarkdownInsertCommand
  | MarkdownCommandAction
  | "new-note"
  | `wb-${WhiteboardShortcutAction}`;

async function insertShortcutSettingsFixture(
  t: import("node:test").TestContext,
  platform = "Win32",
) {
  const { Window } = await import("happy-dom");
  const { createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const window = new Window();
  Object.defineProperty(window.navigator, "platform", { value: platform });
  const stored = new Map<string, unknown>();
  const prefix = "extensions.zotero.bamboo.";
  const defaults = new Map<string, unknown>([
    [`${prefix}shortcutNewStandaloneMd`, "accel,shift,M"],
  ]);
  const ftl = readFileSync("addon/locale/en-US/addon.ftl", "utf8");
  const messages = new Map(
    [...ftl.matchAll(/^([\w-]+) = (.+)$/gm)].map((match) => [
      `bamboo-${match[1]}`,
      match[2],
    ]),
  );
  for (const [key, value] of Object.entries({
    navigator: window.navigator,
    Zotero: {
      Prefs: {
        get: (key: string) =>
          stored.has(key) ? stored.get(key) : defaults.get(key),
        set: (key: string, value: unknown) => stored.set(key, value),
      },
    },
    addon: {
      data: {
        locale: {
          current: {
            formatMessagesSync: (
              input: Array<{ id: string; args?: Record<string, unknown> }>,
            ) =>
              input.map(({ id, args }) => ({
                value: (messages.get(id) ?? id).replace(
                  /\{ \$(\w+) \}/g,
                  (_match, key) => String(args?.[key] ?? ""),
                ),
                attributes: null,
              })),
          },
        },
      },
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const applied: unknown[] = [];
  const controller = createMarkdownModalController(
    window.document as unknown as Document,
    {
      onSettings(settings) {
        applySettings(settings, window.navigator.platform);
        applied.push(settings);
      },
    },
  );
  t.after(async () => {
    controller.destroy();
    await window.happyDOM.close();
  });
  const row = (id: SettingsShortcutId) => {
    const element = window.document.querySelector<HTMLElement>(
      `[data-shortcut-id="${id}"]`,
    );
    assert.ok(element, `Missing editable ${id} shortcut`);
    return element;
  };
  const control = (id: SettingsShortcutId) =>
    row(id).querySelector<HTMLButtonElement>(
      ".zotero-markdown-modal-shortcut-control",
    )!;
  const begin = (id: SettingsShortcutId) => {
    row(id)
      .querySelector<HTMLButtonElement>('[data-modal-action="shortcut-edit"]')!
      .click();
    return control(id);
  };
  const key = (
    id: SettingsShortcutId,
    init: KeyboardEventInit & { keyCode?: number },
  ) => {
    const event = new window.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    control(id).dispatchEvent(event);
    return event;
  };
  const keyup = (id: SettingsShortcutId, init: KeyboardEventInit) => {
    const event = new window.KeyboardEvent("keyup", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    control(id).dispatchEvent(event);
    return event;
  };
  const surface = (kind: "markdown" | "whiteboard") => {
    window.document
      .querySelector<HTMLButtonElement>(`[data-shortcut-surface="${kind}"]`)!
      .click();
  };
  const restoreAll = () => {
    window.document
      .querySelector<HTMLButtonElement>(
        '[data-modal-action="shortcut-restore-all"]',
      )!
      .click();
  };
  const action = (id: SettingsShortcutId, action: "clear" | "restore") => {
    row(id)
      .querySelector<HTMLButtonElement>(".zotero-markdown-shortcut-overflow")!
      .click();
    row(id)
      .querySelector<HTMLButtonElement>(
        `[data-modal-action="shortcut-${action}"]`,
      )!
      .click();
  };
  const save = async () => {
    window.document
      .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
      .click();
    await window.happyDOM.waitUntilComplete();
  };
  const open = (insertShortcuts = { ...DEFAULT_MARKDOWN_INSERT_SHORTCUTS }) =>
    controller.open(
      "settings",
      { markdownInsertShortcuts: insertShortcuts },
      "shortcuts",
    );
  open();
  return {
    window,
    stored,
    prefix,
    applied,
    controller,
    row,
    control,
    begin,
    key,
    keyup,
    surface,
    restoreAll,
    action,
    save,
    open,
  };
}

test("all insert shortcut drafts support cancel, per-action clear/restore and saved preference reload", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  assert.deepEqual(
    [...f.window.document.querySelectorAll("[data-shortcut-id]")]
      .map((row) => (row as HTMLElement).dataset.shortcutId)
      .sort(),
    [
      ...MARKDOWN_COMMAND_ACTIONS,
      ...MARKDOWN_INSERT_COMMANDS,
      "new-note",
    ].sort(),
  );
  for (const command of MARKDOWN_INSERT_COMMANDS) {
    assert.ok(
      f
        .control(command)
        .getAttribute("aria-label")!
        .includes(f.row(command).getAttribute("aria-label")!),
    );
  }
  f.begin("table");
  f.key("table", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  f.action("task", "clear");
  assert.equal(f.stored.size, 0);
  f.controller.close();
  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(
    f.control("table").textContent,
    shortcutKeycaps(DEFAULT_MARKDOWN_INSERT_SHORTCUTS.table, "Win32").join(""),
  );
  assert.equal(
    f.control("task").textContent,
    shortcutKeycaps(DEFAULT_MARKDOWN_INSERT_SHORTCUTS.task, "Win32").join(""),
  );

  f.begin("table");
  f.key("table", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  f.action("task", "clear");
  f.begin("code");
  f.key("code", { key: "`", code: "Backquote", ctrlKey: true, altKey: true });
  f.begin("new-note");
  f.key("new-note", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  assert.match(
    f.row("new-note").querySelector("[data-shortcut-error]")!.textContent!,
    /already assigned to “Insert table”/,
  );
  f.key("new-note", { key: "Escape" });
  f.begin("new-note");
  f.key("new-note", { key: "q", code: "KeyQ", ctrlKey: true, altKey: true });
  f.begin("task");
  f.key("task", { key: "q", code: "KeyQ", ctrlKey: true, altKey: true });
  assert.match(
    f.row("task").querySelector("[data-shortcut-error]")!.textContent!,
    /already assigned to “New standalone Markdown note”/,
  );
  f.key("task", { key: "Escape" });
  assert.equal(f.stored.size, 0);
  await f.save();
  assert.equal(f.applied.length, 1);
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertTable`), "accel,alt,R");
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertTask`), "");
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertCode`), "accel,alt,`");
  assert.equal(
    f.stored.get(`${f.prefix}shortcutInsertAnnotation`),
    "accel,alt,A",
  );
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertImage`), "accel,alt,I");
  assert.equal(
    f.stored.get(`${f.prefix}shortcutNewStandaloneMd`),
    "accel,alt,Q",
  );

  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(f.control("table").textContent, "CtrlAltR");
  assert.equal(f.control("task").textContent, "Not set");
  assert.equal(f.control("code").textContent, "CtrlAlt`");
  f.action("task", "restore");
  await f.save();
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertTask`), "accel,alt,X");
});

test("shortcut recording rejects conflicts and unsafe character input while retaining the previous binding", async (t) => {
  const f = await insertShortcutSettingsFixture(t, "MacIntel");
  const error = (id: SettingsShortcutId) =>
    f.row(id).querySelector<HTMLElement>("[data-shortcut-error]")!;
  f.begin("image");
  f.key("image", {
    key: "å",
    code: "KeyA",
    keyCode: 65,
    metaKey: true,
    altKey: true,
  });
  assert.match(
    error("image").textContent!,
    /already assigned to “Insert annotations”/,
  );
  assert.equal(f.control("image").classList.contains("is-recording"), true);
  f.key("image", {
    key: "ø",
    code: "KeyO",
    keyCode: 79,
    metaKey: true,
    altKey: true,
  });
  assert.equal(error("image").hidden, true);
  assert.equal(f.control("image").textContent, "⌘⌥O");

  f.begin("table");
  f.key("table", { key: "b", code: "KeyB", metaKey: true });
  assert.match(error("table").textContent!, /already assigned to “Bold”/);
  f.key("table", { key: "Escape" });
  assert.equal(error("table").hidden, true);
  assert.equal(f.control("table").textContent, "⌘⌥⇧T");

  f.begin("code");
  f.key("code", { key: "A", code: "KeyA", shiftKey: true });
  assert.equal(f.control("code").getAttribute("aria-invalid"), "true");
  assert.equal(f.control("code").classList.contains("is-recording"), true);
  f.key("code", { key: "Escape" });
  f.begin("code");
  f.key("code", {
    key: "r",
    code: "KeyR",
    metaKey: true,
    altKey: true,
    repeat: true,
  });
  f.key("code", {
    key: "r",
    code: "KeyR",
    metaKey: true,
    altKey: true,
    isComposing: true,
  });
  assert.equal(error("code").hidden, true);
  assert.equal(f.control("code").classList.contains("is-recording"), true);
  f.key("code", { key: "Escape" });

  await f.save();
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertImage`), "accel,alt,O");
  assert.equal(
    f.stored.get(`${f.prefix}shortcutInsertTable`),
    DEFAULT_MARKDOWN_INSERT_SHORTCUTS.table,
  );
  assert.equal(
    f.stored.get(`${f.prefix}shortcutInsertCode`),
    DEFAULT_MARKDOWN_INSERT_SHORTCUTS.code,
  );
  assert.equal(
    f.stored.get(`${f.prefix}shortcutNewStandaloneMd`),
    "accel,shift,M",
  );
});

test("Done validates every insert shortcut before any settings are written", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  f.controller.close();
  f.open({ ...DEFAULT_MARKDOWN_INSERT_SHORTCUTS, table: "accel,shift,I" });
  await f.save();
  assert.equal(f.applied.length, 0);
  assert.equal(f.stored.size, 0);
  assert.ok(
    f.window.document.activeElement === f.control("table"),
    "The invalid table shortcut should receive focus",
  );
  assert.equal(
    f.row("table").querySelector<HTMLElement>("[data-shortcut-error]")!.hidden,
    false,
  );
  f.begin("table");
  f.key("table", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  await f.save();
  assert.equal(f.applied.length, 1);
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertTable`), "accel,alt,R");
});

test("every Whiteboard shortcut is editable, including held modifiers and Delete", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  f.surface("whiteboard");
  assert.deepEqual(
    [...f.window.document.querySelectorAll<HTMLElement>("[data-shortcut-id]")]
      .map((row) => row.dataset.shortcutId)
      .sort(),
    WHITEBOARD_SHORTCUT_ACTIONS.map((action) => `wb-${action}`).sort(),
  );
  for (const action of WHITEBOARD_SHORTCUT_ACTIONS) {
    assert.ok(
      f
        .row(`wb-${action}`)
        .querySelector('[data-modal-action="shortcut-edit"]'),
    );
  }
  f.begin("wb-rect");
  f.key("wb-rect", { key: "k", code: "KeyK" });
  assert.equal(f.control("wb-rect").textContent, "K");

  f.begin("wb-freeMove");
  f.key("wb-freeMove", { key: "Control", code: "ControlLeft", ctrlKey: true });
  assert.equal(
    f.control("wb-freeMove").classList.contains("is-recording"),
    true,
  );
  f.keyup("wb-freeMove", { key: "Control", code: "ControlLeft" });
  assert.equal(
    f.control("wb-freeMove").classList.contains("is-recording"),
    false,
  );
  assert.equal(f.control("wb-freeMove").textContent, "Ctrl");

  f.begin("wb-pan");
  f.key("wb-pan", { key: "Shift", code: "ShiftLeft", shiftKey: true });
  assert.equal(f.control("wb-pan").classList.contains("is-recording"), true);
  f.key("wb-pan", { key: " ", code: "Space", shiftKey: true });
  f.keyup("wb-pan", { key: "Shift", code: "ShiftLeft" });
  assert.equal(f.control("wb-pan").textContent, "ShiftSpace");

  f.begin("wb-delete");
  f.key("wb-delete", { key: "Backspace", code: "Backspace" });
  assert.equal(f.control("wb-delete").textContent, "Backspace");
  assert.equal(f.stored.size, 0);
  await f.save();
  const saved = JSON.parse(
    String(f.stored.get(`${f.prefix}whiteboardShortcuts`)),
  );
  assert.equal(saved.rect, "K");
  assert.equal(saved.freeMove, "accel");
  assert.equal(saved.pan, "shift,Space");
  assert.equal(saved.delete, "Backspace");
  f.controller.open("settings", undefined, "shortcuts");
  f.surface("whiteboard");
  assert.equal(f.control("wb-freeMove").textContent, "Ctrl");
  assert.equal(f.control("wb-pan").textContent, "ShiftSpace");
  f.action("wb-rect", "clear");
  assert.equal(f.control("wb-rect").textContent, "Not set");
  f.action("wb-rect", "restore");
  assert.equal(f.control("wb-rect").textContent, "R");
});

test("restore all resets both shortcut groups as a cancellable draft and persists on Done", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  f.begin("bold");
  f.key("bold", { key: "b", code: "KeyB", ctrlKey: true, altKey: true });
  f.action("task", "clear");
  f.begin("new-note");
  f.key("new-note", { key: "n", code: "KeyN", ctrlKey: true, altKey: true });
  f.surface("whiteboard");
  f.begin("wb-rect");
  f.key("wb-rect", { key: "k", code: "KeyK" });
  await f.save();
  const before = new Map(f.stored);

  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(f.control("bold").textContent, "CtrlAltB");
  f.surface("whiteboard");
  f.begin("wb-hand");
  f.restoreAll();
  assert.equal(f.control("wb-rect").textContent, "R");
  assert.equal(f.control("wb-hand").classList.contains("is-recording"), false);
  assert.equal(
    f.window.document
      .querySelector('[data-shortcut-surface="whiteboard"]')!
      .getAttribute("aria-checked"),
    "true",
  );
  f.surface("markdown");
  assert.equal(f.control("bold").textContent, "CtrlB");
  assert.equal(f.control("task").textContent, "CtrlAltX");
  assert.equal(f.control("new-note").textContent, "CtrlShiftM");
  assert.deepEqual(
    f.stored,
    before,
    "Restoring defaults does not persist before Done",
  );
  f.controller.close();

  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(f.control("bold").textContent, "CtrlAltB");
  assert.equal(f.control("task").textContent, "Not set");
  f.surface("whiteboard");
  assert.equal(f.control("wb-rect").textContent, "K");
  f.restoreAll();
  await f.save();
  assert.equal(f.applied.length, 2);
  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(f.control("bold").textContent, "CtrlB");
  assert.equal(f.control("task").textContent, "CtrlAltX");
  assert.equal(f.control("new-note").textContent, "CtrlShiftM");
  f.surface("whiteboard");
  assert.equal(f.control("wb-rect").textContent, "R");
});

test("command conflicts can be reassigned after clearing their owner while navigation contexts remain independent", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  f.begin("table");
  f.key("table", { key: "b", code: "KeyB", ctrlKey: true });
  assert.match(
    f.row("table").querySelector("[data-shortcut-error]")!.textContent!,
    /already assigned to “Bold”/,
  );
  f.key("table", { key: "Escape" });
  f.action("bold", "clear");
  f.begin("table");
  f.key("table", { key: "b", code: "KeyB", ctrlKey: true });
  assert.equal(f.control("table").textContent, "CtrlB");
  f.begin("tableNext");
  f.key("tableNext", { key: "Tab", code: "Tab" });
  assert.equal(
    f.control("tableNext").classList.contains("is-recording"),
    false,
  );
  assert.equal(
    f.row("tableNext").querySelector<HTMLElement>("[data-shortcut-error]")!
      .hidden,
    true,
  );
  f.surface("whiteboard");
  f.begin("wb-rect");
  f.key("wb-rect", { key: "b", code: "KeyB", ctrlKey: true });
  assert.equal(
    f.control("wb-rect").textContent,
    "CtrlB",
    "The two editor surfaces may reuse a combination",
  );
  f.begin("wb-rect");
  f.key("wb-rect", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  f.surface("markdown");
  f.begin("new-note");
  f.key("new-note", { key: "r", code: "KeyR", ctrlKey: true, altKey: true });
  assert.match(
    f.row("new-note").querySelector("[data-shortcut-error]")!.textContent!,
    /Whiteboard.*Draw rectangle/,
  );
  f.key("new-note", { key: "Escape" });
  f.surface("whiteboard");
  f.begin("wb-rect");
  f.key("wb-rect", { key: "m", code: "KeyM", ctrlKey: true, shiftKey: true });
  assert.match(
    f.row("wb-rect").querySelector("[data-shortcut-error]")!.textContent!,
    /New standalone Markdown note/,
  );
  f.key("wb-rect", { key: "Escape" });
  await f.save();
  const commands = JSON.parse(
    String(f.stored.get(`${f.prefix}markdownCommandShortcuts`)),
  );
  assert.equal(commands.bold, "");
  assert.equal(f.stored.get(`${f.prefix}shortcutInsertTable`), "accel,B");
});

test("Done validates the Whiteboard group before writing settings from the Markdown page", async (t) => {
  const f = await insertShortcutSettingsFixture(t);
  f.controller.close();
  f.stored.set(
    `${f.prefix}whiteboardShortcuts`,
    JSON.stringify({
      ...defaultWhiteboardShortcuts("Win32"),
      rect: "accel,shift,I",
    }),
  );
  const before = new Map(f.stored);
  f.controller.open("settings", undefined, "shortcuts");
  await f.save();
  assert.equal(f.applied.length, 0);
  assert.deepEqual(f.stored, before);
  assert.equal(
    f.window.document
      .querySelector('[data-shortcut-surface="whiteboard"]')!
      .getAttribute("aria-checked"),
    "true",
  );
  assert.ok(
    f.window.document.activeElement === f.control("wb-rect"),
    "The invalid Whiteboard action should receive focus",
  );
  assert.match(
    f.row("wb-rect").querySelector("[data-shortcut-error]")!.textContent!,
    /Zotero/,
  );
  f.begin("wb-rect");
  f.key("wb-rect", { key: "k", code: "KeyK" });
  await f.save();
  assert.equal(f.applied.length, 1);
  assert.equal(
    JSON.parse(String(f.stored.get(`${f.prefix}whiteboardShortcuts`))).rect,
    "K",
  );
});

test("Mac defaults remain portable when the host sandbox has no navigator", async (t) => {
  const f = await insertShortcutSettingsFixture(t, "MacIntel");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: undefined,
  });
  f.restoreAll();
  assert.equal(f.control("redo").textContent, "⌘⇧Z");
  f.surface("whiteboard");
  assert.equal(f.control("wb-redo").textContent, "⌘⇧Z");
  await f.save();
  assert.equal(f.stored.get(`${f.prefix}markdownCommandShortcuts`), "{}");
  assert.equal(f.stored.get(`${f.prefix}whiteboardShortcuts`), "{}");
  f.controller.open("settings", undefined, "shortcuts");
  assert.equal(f.control("redo").textContent, "⌘⇧Z");
  f.surface("whiteboard");
  assert.equal(f.control("wb-redo").textContent, "⌘⇧Z");
});
