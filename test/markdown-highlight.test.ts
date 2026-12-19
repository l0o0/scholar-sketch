import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core";
import { parseInlineL2 } from "../src/editor/live-preview/inline";
import { renderWebSlide } from "../src/modules/slides/page-render";
import type { Slide, SlideDeck } from "../src/modules/slides/schema";

test("==text== renders as a highlight with inline Markdown inside", () => {
  assert.match(
    renderMarkdownCore("A ==key **finding**== here."),
    /<mark>key <strong>finding<\/strong><\/mark>/,
  );
  for (const literal of [
    "a == b == c",
    "x ==not closed",
    "=== heading-like",
    "`==code==`",
    "\\==escaped==",
  ])
    assert.doesNotMatch(renderMarkdownCore(literal), /<mark>/, literal);
});

test("live preview hides == and highlights only well-formed spans", () => {
  const kinds = (line: string) =>
    parseInlineL2(line)
      .filter((range) => range.kind === "highlight")
      .map((range) => line.slice(range.from, range.to));
  assert.deepEqual(kinds("A ==key== and ==two words== end"), [
    "key",
    "two words",
  ]);
  assert.deepEqual(kinds("a == b == c"), []);
  assert.deepEqual(kinds("`==code==`"), []);
  assert.deepEqual(kinds("x ==open"), []);
});

test("slides render highlights too", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const slide: Slide = {
    id: "s",
    layout: "content",
    blocks: [{ id: "t", type: "text", text: "Effect is ==large==." }],
  };
  const deck: SlideDeck = { schemaVersion: 1, title: "T", slides: [slide] };
  const page = await renderWebSlide(
    win.document as unknown as Document,
    deck,
    slide,
    { imageUrl: async () => "", missingCitation: "", missingImage: "" },
  );
  assert.equal(page.querySelector("mark")?.textContent, "large");
});
