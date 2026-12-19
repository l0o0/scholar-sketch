import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core";
import {
  calloutCss,
  calloutHeader,
  calloutStyle,
} from "../src/modules/markdown/callout-syntax";
import { renderWebSlide } from "../src/modules/slides/page-render";
import type { Slide, SlideDeck } from "../src/modules/slides/schema";

function dom(html: string) {
  const win = new Window();
  win.document.body.innerHTML = html;
  return win;
}

test("a quote starting with [!type] becomes a titled callout", (t) => {
  const win = dom(
    renderMarkdownCore("> [!warning] Check **this**\n> Body *text*"),
  );
  t.after(() => win.happyDOM.close());
  const callout = win.document.querySelector(".zmd-callout")!;
  assert.equal(callout.tagName, "DIV");
  assert.equal(callout.getAttribute("data-callout"), "warning");
  assert.equal(
    callout.querySelector(".zmd-callout-title")?.innerHTML,
    "Check <strong>this</strong>",
  );
  assert.equal(
    callout.querySelector(".zmd-callout-content")?.textContent?.trim(),
    "Body text",
  );
  assert.equal(win.document.querySelector("blockquote"), null);
});

test("folding, default titles, aliases and nesting follow Obsidian", (t) => {
  const win = dom(
    renderMarkdownCore(
      [
        "> [!tip]- Folded",
        "> hidden",
        "",
        "> [!FAQ]+",
        "> shown",
        "",
        "> [!custom]",
        "",
        "> [!info] Outer",
        "> > [!bug] Inner",
        "> > text",
      ].join("\n"),
    ),
  );
  t.after(() => win.happyDOM.close());
  const callouts = [...win.document.querySelectorAll(".zmd-callout")];
  assert.deepEqual(
    callouts.map((node) => [
      node.tagName,
      node.getAttribute("data-callout"),
      node.hasAttribute("open"),
      node.querySelector(":scope > .zmd-callout-title")?.textContent,
    ]),
    [
      ["DETAILS", "tip", false, "Folded"],
      ["DETAILS", "question", true, "Faq"],
      ["DIV", "note", false, "Custom"],
      ["DIV", "info", false, "Outer"],
      ["DIV", "bug", false, "Inner"],
    ],
  );
  assert.equal(
    win.document.querySelector("details > summary.zmd-callout-title")
      ?.textContent,
    "Folded",
  );
});

test("ordinary quotes and malformed headers stay blockquotes", () => {
  for (const source of [
    "> plain quote",
    "> [note] not a callout",
    "> [!] empty",
    "> text\n> [!note] later line",
  ])
    assert.doesNotMatch(renderMarkdownCore(source), /zmd-callout/, source);
  // Titles use the same vetted inline HTML pipeline as any paragraph.
  assert.doesNotMatch(
    renderMarkdownCore("> [!note] <img src=x onerror=alert(1)>"),
    /onerror/,
  );
});

test("review anchors cover the callout and its body", () => {
  const html = renderMarkdownCore("> [!note] T\n> body", undefined, {
    reviewSourceLines: true,
  });
  assert.match(html, /class="zmd-callout"[^>]*data-zmd-source-lines="0:2"/);
});

test("live preview finds a callout header and styles share one palette", () => {
  assert.deepEqual(calloutHeader("[!Warning]- Title"), {
    markerEnd: 11,
    type: "warning",
  });
  assert.equal(calloutHeader("[note] x"), null);
  assert.equal(calloutStyle("done"), "success");
  assert.equal(calloutStyle("unknown"), "note");
  assert.match(calloutCss(".s"), /\.s \.zmd-callout\[data-callout="danger"\]/);
});

test("slides render callouts", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const slide: Slide = {
    id: "s",
    layout: "content",
    blocks: [{ id: "t", type: "text", text: "> [!tip] Key point\n> Detail" }],
  };
  const deck: SlideDeck = { schemaVersion: 1, title: "T", slides: [slide] };
  const page = await renderWebSlide(
    win.document as unknown as Document,
    deck,
    slide,
    { imageUrl: async () => "", missingCitation: "", missingImage: "" },
  );
  assert.equal(
    page.querySelector(".zmd-callout .zmd-callout-title")?.textContent,
    "Key point",
  );
});
