import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import type { Slide } from "../src/modules/slides/schema";
import {
  applySlideStyle,
  canonicalSlideStyleCss,
  compileSlideStyleCss,
  slideTextContrast,
} from "../src/modules/slides/style-css.ts";
import {
  BUILTIN_SLIDE_PRESETS,
  defaultSlideStyleSettings,
  isSlideStyleSettings,
} from "../src/modules/slides/style-settings.ts";
import { createSlideStyleSettingsUI } from "../src/modules/slides/style-settings-ui.ts";
import { pageTitle } from "../packages/slides/src/editor-state";
import { templateSlide } from "../packages/slides/src/slide-templates";
import { slidesWebMessages } from "../packages/slides/src/locale";

test("the comparison headline follows the data in the saved template, never a partial or mixed-unit row", async (t) => {
  const { renderWebSlide } = await import("../src/modules/slides/page-render");
  const win = new Window();
  t.after(() => win.close());
  let index = 0;
  const slide = templateSlide("metrics", slidesWebMessages("zh-CN"), () =>
    String(++index),
  );
  const [heading, , table] = slide.blocks;
  assert.ok(heading.type === "heading" && table.type === "text");
  const check = async (expected: string) => {
    const page = await renderWebSlide(
      win.document as unknown as Document,
      { schemaVersion: 1, title: "Results", slides: [slide] },
      slide,
      {
        missingImage: "",
        missingCitation: "",
        imageUrl: () => "",
        browserLinks: false,
      },
    );
    assert.equal(page.querySelector("h2")?.textContent, expected);
    assert.equal(pageTitle(slide, ""), expected);
  };
  await check("1.8 °C");
  const original = table.text;
  table.text = original.replace("1.8 °C", "2.4 °C");
  await check("2 °C");
  table.text = original.replace("1.8 °C", "");
  await check("—");
  table.text = original.replace("1.8 °C", "1.8 °F");
  await check("—");
  table.text = original + "\n| 2 | 4 | 6 |";
  await check("—");
  const figures = ["1.01", "1.12", "1.22", "1.35"];
  for (const order of [figures, [...figures].reverse()]) {
    table.text =
      "A | B | C | D\n--- | --- | --- | ---\n" +
      order.map((n) => n + " °C").join(" | ");
    await check("1.18 °C");
  }
  table.text = "A | B\n--- | ---\n-1.00 °C | -1.01 °C";
  await check("-1.01 °C");
  table.text = original;
  slide.blocks.push({ type: "text", id: "source", text: "Sample size" });
  await check("1.8 °C");
  slide.blocks.push({
    type: "text",
    id: "other",
    text: "Min | Max\n--- | ---\n10 | 20",
  });
  await check("1.8 °C");
  heading.text = "Primary result";
  await check("Primary result");
});

test("the four built-in slide themes are complete portable snapshots with legible body text", () => {
  assert.deepEqual(
    BUILTIN_SLIDE_PRESETS.map((p) => p.id),
    ["scholarly", "keynote", "editorial", "slate"],
  );
  for (const preset of BUILTIN_SLIDE_PRESETS) {
    const result = compileSlideStyleCss(preset.css);
    assert.ok(result.ok);
    assert.ok(slideTextContrast(result.style) >= 7, preset.name);
    assert.equal(canonicalSlideStyleCss(preset.css), preset.css);
  }
  const partial = canonicalSlideStyleCss(":root { --zmd-slide-text:#ABC; }");
  assert.doesNotMatch(partial, /--zmd-slide-cover-text:/);
  assert.match(partial, /--zmd-slide-section-text: #aabbcc;/);
  assert.equal(
    compileSlideStyleCss(":root { --zmd-slide-size: 31px; }").ok,
    false,
  );
});

test("slide CSS reports invalid lines, enforces byte and rule limits and rejects unknown properties and selectors", () => {
  const result = compileSlideStyleCss(
    "h2 { color:#fff; }\nfooter { position:fixed; }",
  );
  assert.ok(!result.ok);
  assert.deepEqual(
    [result.issues[0].line, result.issues[0].code],
    [2, "property"],
  );
  for (const css of [
    "@import 'file.css';",
    "h2 { color: url(test); }",
    ":root { --zmd-style-text:#fff; }",
    "h2, body { color:#fff; }",
    "h2 { color:var(--zmd-slide-footer); }",
    "h2 {letter-spacing:-0.051em;}",
    "h2 {border-radius:25px;}",
    "/*" + "图".repeat(5600) + "*/",
    "h2 { color:#000; }".repeat(33),
  ])
    assert.throws(() => canonicalSlideStyleCss(css));
  assert.doesNotThrow(() =>
    canonicalSlideStyleCss("h2 { color:#000; }".repeat(32)),
  );
});

test("updating one slide replaces its decorations without changing another slide in the same document", (t) => {
  const win = new Window();
  t.after(() => win.close());
  const doc = win.document as unknown as Document;
  const addPage = () => {
    const p = doc.createElement("section");
    p.className = "zmd-slides-page";
    p.append(doc.createElement("h2"));
    doc.body.append(p);
    return p;
  };
  const a = addPage(),
    b = addPage();
  applySlideStyle(a, "h2 {color:#abc;}");
  applySlideStyle(b, "h2 {color:#123;}");
  const heading = (p: HTMLElement) =>
    win.getComputedStyle(p.firstElementChild as never).color;
  assert.notEqual(heading(a), heading(b));
  const bColor = heading(b);
  applySlideStyle(a, BUILTIN_SLIDE_PRESETS[0].css);
  assert.equal(a.querySelector("style"), null);
  assert.equal(heading(b), bColor);
});

test("slide settings preview the cover, section and results, and preserve the last valid style", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  const doc = win.document as unknown as Document;
  const settings = defaultSlideStyleSettings();
  const panel = createSlideStyleSettingsUI(doc, settings);
  doc.body.append(panel);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    [...panel.querySelectorAll<HTMLElement>(".zmd-slides-page")].map(
      (page) => page.dataset.layout,
    ),
    ["title", "section", "two-column"],
  );
  assert.ok(panel.querySelector("figure img"));
  assert.ok(panel.querySelector("table"));
  assert.ok(panel.querySelector(".zmd-slides-citation"));
  const label = (key: string) =>
    [...panel.querySelectorAll("button")].find((b) =>
      b.textContent?.endsWith(key),
    )!;
  const css = panel.querySelector("textarea")!;
  assert.equal(css.readOnly, true);
  label("settings-style-save-as").click();
  assert.equal(settings.presets.length, 1);
  const name = panel.querySelector<HTMLInputElement>(
    "input[name=slideStyleName]",
  )!;
  name.value = "Lab";
  name.dispatchEvent(new win.Event("input") as unknown as Event);
  assert.equal(settings.presets[0].name, "Lab");
  css.value = ":root { --zmd-slide-background: #fef; }";
  css.dispatchEvent(new win.Event("input") as unknown as Event);
  const pages = [...panel.querySelectorAll<HTMLElement>(".zmd-slides-page")];
  assert.ok(
    pages.every(
      (p) => p.style.getPropertyValue("--zmd-slide-background") === "#ffeeff",
    ),
  );
  css.value = "h2 { position:fixed; }";
  css.dispatchEvent(new win.Event("input") as unknown as Event);
  assert.equal(css.getAttribute("aria-invalid"), "true");
  assert.ok(
    pages.every(
      (p) => p.style.getPropertyValue("--zmd-slide-background") === "#ffeeff",
    ),
  );
  assert.equal(isSlideStyleSettings(settings), false);
  label("settings-style-delete").click();
  assert.deepEqual(settings, defaultSlideStyleSettings());
});

test("a reader can save a portable theme locally while a settings draft is open", async (t) => {
  const { applySettings, createMarkdownModalController } =
    await import("../src/modules/markdown/modal.ts");
  const {
    readSlideStyleSettings,
    saveLocalSlidePreset,
    watchSlideStyleSettings,
  } = await import("../src/modules/slides/style-preferences.ts");
  const win = new Window();
  const doc = win.document as unknown as Document;
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Prefs: {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, value),
      },
    },
  });
  const updates: string[] = [];
  const unwatch = watchSlideStyleSettings((settings) =>
    updates.push(settings.selectedId),
  );
  const modal = createMarkdownModalController(doc, {
    onSettings: applySettings,
  });
  t.after(() => {
    modal.destroy();
    unwatch();
    win.close();
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const open = () => modal.open("settings", undefined, "slides");
  const done = async () => {
    doc
      .querySelector<HTMLButtonElement>('[data-modal-action="save-settings"]')!
      .click();
    await new Promise((resolve) => setImmediate(resolve));
  };
  open();
  assert.throws(() => saveLocalSlidePreset("x".repeat(81), ""), /name-limit/);
  const portable = saveLocalSlidePreset(
    "Imported",
    ":root { --zmd-slide-background:#abc; }",
  );
  await done();
  assert.equal(
    readSlideStyleSettings().presets[0].css,
    canonicalSlideStyleCss(portable.css),
  );
  assert.equal(readSlideStyleSettings().selectedId, "scholarly");
  assert.deepEqual(updates, ["scholarly"]);
  open();
  const choose = (id: string) => {
    const select = doc.querySelector<HTMLSelectElement>(
      "select[name=slideStylePreset]",
    )!;
    select.value = id;
    select.dispatchEvent(new win.Event("change") as unknown as Event);
  };
  choose(portable.id);
  await done();
  assert.equal(readSlideStyleSettings().selectedId, portable.id);
  assert.deepEqual(updates, ["scholarly", portable.id]);
  open();
  choose("slate");
  saveLocalSlidePreset("Lab", BUILTIN_SLIDE_PRESETS[1].css);
  await done();
  assert.match(
    doc.querySelector("[data-modal-error]")!.textContent!,
    /slides-style-conflict/,
  );
  assert.equal(readSlideStyleSettings().presets.length, 2);
  assert.equal(readSlideStyleSettings().selectedId, portable.id);
  modal.close();
  unwatch();
  saveLocalSlidePreset("Archive", BUILTIN_SLIDE_PRESETS[2].css);
  assert.equal(updates.length, 3);
});

test("text editing uses the slide paper and local fill inside a dark workspace", async (t) => {
  const { slideTextColors } = await import("../packages/slides/src/stage.tsx");
  const { renderWebSlide } =
    await import("../src/modules/slides/page-render.ts");
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const slide: Slide = {
    id: "cover",
    layout: "title",
    blocks: [{ id: "title", type: "heading", text: "test" }],
    overlays: [
      {
        id: "label",
        type: "text",
        x: 0,
        y: 0,
        width: 100,
        text: "label",
        style: { color: "#ffffff", fill: "#234567" },
      },
    ],
  };
  const page = await renderWebSlide(
    doc,
    { schemaVersion: 1, title: "test", slides: [slide] },
    slide,
    {
      missingImage: "",
      missingCitation: "",
      imageUrl: async () => "",
    },
  );
  const css = doc.createElement("style");
  css.textContent = `
    body { background-color: #1a1d24; color: #e8eaed; }
    .zmd-slides-page { background-color: #fcfbf8; }
    .zmd-slides-page * { background-color: transparent; }
    h2 { color: #14213d; }
  `;
  doc.head.append(css);
  doc.body.append(page);
  const heading = page.querySelector("h2")!;
  assert.deepEqual(slideTextColors(heading), {
    color: "#14213d",
    backgroundColor: "#fcfbf8",
  });
  assert.deepEqual(slideTextColors(page.querySelector("[data-overlay-id]")!), {
    color: "#ffffff",
    backgroundColor: "#234567",
  });
});

test("the shared page renders display and inline equations, vector arrows and a navigable PDF excerpt", async (t) => {
  const { renderWebSlide, slideCitationIds } =
    await import("../src/modules/slides/page-render.ts");
  const { sampleDeck } = await import("./helpers/slides-fixture.ts");
  const docWindow = new Window();
  t.after(() => docWindow.close());
  const doc = docWindow.document as unknown as Document;
  const href = "zotero://open-pdf/library/items/ABCDEFGH?page=2";
  const key = "zotero-user-ABCDEFGH";
  const slide: (typeof sampleDeck.slides)[number] = {
    id: "result",
    layout: "fact",
    blocks: [
      { type: "text", id: "math", text: "Score $x^2$.\n\n$$\ny=x+1\n$$" },
    ],
    overlays: [
      {
        type: "arrow",
        id: "direction",
        from: { x: 15, y: 12 },
        to: { x: 130, y: 90 },
        double: true,
      },
      {
        type: "citation-card",
        id: "paper",
        x: 60,
        y: 300,
        width: 500,
        excerpt: "Result",
        citationKey: key,
        href,
      },
    ],
  };
  assert.deepEqual(slideCitationIds(slide), [key]);
  let opened = "";
  const page = await renderWebSlide(
    doc,
    { ...sampleDeck, slides: [slide] },
    slide,
    {
      imageUrl: () => "",
      missingImage: "Missing",
      missingCitation: "Missing",
      citations: new Map([
        [key, { id: key, exists: true, title: "Research paper" }],
      ]),
      openCitation: (value) => {
        opened = value;
      },
    },
  );
  assert.equal(page.querySelectorAll(".katex .katex-html").length, 2);
  assert.equal(
    page.querySelectorAll("[data-overlay-id='direction'] path").length,
    2,
  );
  const link = page.querySelector<HTMLAnchorElement>(
    "[data-overlay-id='paper'] a",
  )!;
  assert.equal(link.textContent, "Research paper");
  link.click();
  assert.equal(opened, href);
  const output = await renderWebSlide(
    doc,
    { ...sampleDeck, slides: [slide] },
    slide,
    {
      imageUrl: () => "",
      missingImage: "Missing",
      missingCitation: "Missing",
      citations: new Map([
        [key, { id: key, exists: true, title: "Research paper" }],
      ]),
    },
  );
  assert.match(output.textContent!, /Research paper/);
  assert.doesNotMatch(output.outerHTML, /zotero:\/\//);
});
