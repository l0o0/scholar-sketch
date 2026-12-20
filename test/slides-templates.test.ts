import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { parseSlide } from "../src/modules/slides/schema";
import { parseChart } from "../src/modules/slides/chart";
import { slidesWebMessages } from "../packages/slides/src/locale";
import {
  SLIDE_TEMPLATES,
  slideTemplateNames,
  templateSlide,
} from "../packages/slides/src/slide-templates";
import { InsertMenu } from "../packages/slides/src/insert-menu";
import { PageContext } from "../packages/slides/src/stage";

test("every template makes a valid, localized slide with fresh IDs", () => {
  for (const locale of ["en-US", "zh-CN", "ru-RU", "ja-JP"]) {
    const msg = slidesWebMessages(locale);
    let next = 0;
    for (const template of SLIDE_TEMPLATES) {
      const slide = templateSlide(template, msg, () => `id${next++}`);
      assert.deepEqual(parseSlide(slide), slide, `${locale} ${template}`);
      const ids = [slide.id, ...slide.blocks.map((block) => block.id)];
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(msg[slideTemplateNames[template]], "the menu has a name");
    }
    const chart = templateSlide("chart", msg, () => `c${next++}`).blocks[1];
    assert.equal(chart.type, "text");
    const fence = /```chart\n([\s\S]*?)```/.exec(
      chart.type === "text" ? chart.text : "",
    )![1];
    assert.ok("chart" in parseChart(fence), `${locale} chart template parses`);
  }
  const zh = templateSlide("agenda", slidesWebMessages("zh-CN"), () => "x");
  assert.deepEqual(
    zh.blocks.map((block) => (block.type === "image" ? "" : block.text)),
    ["目录", "1. 研究背景\n2. 研究方法\n3. 主要结果\n4. 讨论"],
  );
});

test("metric comparisons keep editable cells and fall back to an ordinary table for more rows", async (t) => {
  const { renderWebSlide } = await import("../src/modules/slides/page-render");
  const win = new Window();
  t.after(() => win.close());
  let next = 0;
  const slide = templateSlide(
    "metrics",
    slidesWebMessages("zh-CN"),
    () => `id${next++}`,
  );
  const render = () =>
    renderWebSlide(
      win.document as unknown as Document,
      { schemaVersion: 1, title: "Study", slides: [slide] },
      slide,
      { missingImage: "", missingCitation: "", imageUrl: () => "" },
    );
  const page = await render();
  const table = page.querySelector("table[data-metrics]");
  assert.ok(table);
  assert.deepEqual(
    [...table.querySelectorAll("th")].map((h) => h.textContent),
    ["街道 A", "街道 B", "街道 C"],
  );
  assert.equal(table.querySelectorAll("td").length, 3);
  const block = slide.blocks[2];
  assert.ok(block.type === "text");
  const original = block.text;
  block.text = original.replace("1.8 °C", "");
  assert.ok((await render()).querySelector("table[data-metrics]"));
  block.text =
    "| A | B | C |\n| --- | --- | --- |\n| 基础模型 | 校正模型 | 敏感性分析 |";
  assert.ok(!(await render()).querySelector("table[data-metrics]"));
  block.text = original + "\n| 2 | 4 | 6 |";
  const changed = await render();
  assert.equal(changed.querySelectorAll("tbody tr").length, 2);
  assert.equal(changed.querySelector("table[data-metrics]"), null);
});

test("the insert menu previews templates in the active theme and reports only the chosen one", async () => {
  const win = new Window();
  const globals = Object.entries({
    window: win,
    document: win.document,
    ResizeObserver: win.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previous = new Map(
    globals.map(([key]) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const app = win.document.createElement("main");
  app.className = "ss-app";
  win.document.body.append(app);
  for (const [key, value] of globals)
    Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(app as unknown as HTMLElement);
  const chosen: string[] = [];
  const options = {
    locale: "en-US",
    styleCss: ":root { --zmd-slide-accent: #238756; }",
    citations: new Map(),
    thumbnailCache: new Map(),
    imageUrl: async () => "",
    openLink() {},
  };
  try {
    await act(() =>
      root.render(
        createElement(PageContext.Provider, {
          value: options,
          children: createElement(InsertMenu, {
            locale: "en-US",
            content() {},
            canvas() {},
            addSlide() {},
            addTemplate: (template) => chosen.push(template),
          }),
        }),
      ),
    );
    await act(() => app.querySelector("button")!.click());
    const group = app.querySelector(
      '[role="group"][aria-label="Add slide from template"]',
    )!;
    assert.ok(group, "the template section is labelled");
    const items = [...group.querySelectorAll<HTMLButtonElement>("button")];
    assert.deepEqual(
      items.map((item) => item.getAttribute("aria-label") ?? item.textContent),
      [
        "Cover",
        "Agenda",
        "Comparison",
        "Key number",
        "Metric comparison",
        "Statement",
        "Chart",
        "Quote",
        "Thank you",
      ],
    );
    for (const item of items) {
      const slide = item.querySelector<HTMLElement>(
        '[aria-hidden="true"] .zmd-slides-page',
      );
      assert.equal(
        slide?.style.getPropertyValue("--zmd-slide-accent"),
        "#238756",
      );
    }
    assert.ok(items[0].querySelector('[data-layout="title"]'));
    assert.ok(items[2].querySelector('[data-layout="two-column"]'));
    const chart = items.find(
      (item) => item.getAttribute("aria-label") === "Chart",
    )!;
    assert.ok(chart.querySelector("svg"), "the chart itself is visible");
    const key = (key: string) =>
      act(() => {
        win.document.activeElement!.dispatchEvent(
          new win.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    await key("End");
    assert.equal(win.document.activeElement === items.at(-1), true);
    await key("ArrowLeft");
    assert.equal(win.document.activeElement === items.at(-2), true);
    assert.deepEqual(chosen, []);
    await act(() => chart.click());
    assert.deepEqual(chosen, ["chart"]);
    assert.equal(
      options.thumbnailCache.size,
      0,
      "templates stay out of the document thumbnail cache",
    );
  } finally {
    await act(() => root.unmount());
    await win.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
