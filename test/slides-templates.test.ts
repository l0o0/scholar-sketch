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

test("the insert menu lists the templates and reports the chosen one", async () => {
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
  try {
    await act(() =>
      root.render(
        createElement(InsertMenu, {
          locale: "en-US",
          content() {},
          canvas() {},
          addSlide() {},
          addTemplate: (template) => chosen.push(template),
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
      items.map((item) => item.textContent),
      [
        "Agenda",
        "Comparison",
        "Key number",
        "Statement",
        "Chart",
        "Quote",
        "Thank you",
      ],
    );
    await act(() => items[4].click());
    assert.deepEqual(chosen, ["chart"]);
  } finally {
    await act(() => root.unmount());
    await win.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
