import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deckSlidesFromMarkdown,
  slideTextFromMarkdown,
} from "../src/modules/slides/from-markdown";
import { parseSlideDeck } from "../src/modules/slides/schema";

const valid = (
  title: string,
  markdown: string,
  resolve?: (s: string) => string | null,
) => {
  const slides = deckSlidesFromMarkdown(title, markdown, resolve);
  // Every generated deck must pass the same validation as a saved revision.
  parseSlideDeck({ schemaVersion: 1, title, slides });
  return slides;
};

test("headings structure a note into cover, section and content slides", () => {
  const slides = valid(
    "Talk",
    [
      "---",
      "tags: [paper]",
      "---",
      "# Attention Is All You Need",
      "Vaswani et al., 2017",
      "## Motivation",
      "- RNNs are sequential",
      "### Detail stays inside",
      "More text",
      "# Method",
      "## Architecture",
      "Encoder and decoder.",
    ].join("\n"),
  );
  assert.deepEqual(
    slides.map((s) => [
      s.layout,
      s.blocks[0].type === "heading" && s.blocks[0].text,
    ]),
    [
      ["title", "Attention Is All You Need"],
      ["content", "Motivation"],
      ["section", "Method"],
      ["content", "Architecture"],
    ],
  );
  assert.equal(
    slides[0].blocks[1].type === "text" && slides[0].blocks[1].text,
    "Vaswani et al., 2017",
  );
  const motivation = slides[1].blocks[1];
  assert.ok(
    motivation.type === "text" &&
      motivation.text.includes("### Detail stays inside"),
  );
});

test("horizontal rules take precedence as explicit slide breaks", () => {
  const slides = valid(
    "Deck",
    "## One\nA\n\n---\n\nNo heading here\n\n---\n\n## Three\nC",
  );
  assert.deepEqual(
    slides.map((s) =>
      s.blocks.map((b) => (b.type === "image" ? b.asset : b.text)),
    ),
    [["Deck"], ["One", "A"], ["No heading here"], ["Three", "C"]],
  );
  assert.equal(
    slides[0].layout,
    "title",
    "a cover is added when the note has none",
  );
});

test("a Note: line moves the rest of the slide to speaker notes, but a Note: sentence stays", () => {
  const slides = valid(
    "Deck",
    "## Result\nNote: the sample was small.\n\nNote:\nMention the confidence interval.",
  );
  const result = slides[1];
  assert.equal(result.notes, "Mention the confidence interval.");
  const body = result.blocks[1];
  assert.ok(body.type === "text");
  assert.equal(body.text, "Note: the sample was small.");
});

test("standalone images become image blocks with captions; unresolved images stay as text", () => {
  const seen: string[] = [];
  const slides = valid(
    "Deck",
    "## Figure\nThe model.\n\n![Architecture](assets/arch.png)\n\n![[chart.webp]]\n\n![missing](assets/none.png)\n\nInline ![x](assets/arch.png) image",
    (source) => {
      seen.push(source);
      return source === "assets/arch.png"
        ? "assets/note-image-1.png"
        : source === "assets/chart.webp"
          ? "assets/note-image-2.webp"
          : null;
    },
  );
  assert.deepEqual(seen, [
    "assets/arch.png",
    "assets/chart.webp",
    "assets/none.png",
  ]);
  const blocks = slides[1].blocks;
  assert.deepEqual(
    blocks.map((b) => [
      b.type,
      b.type === "image" ? [b.asset, b.caption] : b.text,
    ]),
    [
      ["heading", "Figure"],
      ["text", "The model."],
      ["image", ["assets/note-image-1.png", "Architecture"]],
      ["image", ["assets/note-image-2.webp", undefined]],
      [
        "text",
        "![missing](assets/none.png)\n\nInline ![x](assets/arch.png) image",
      ],
    ],
  );
});

test("a single figure beside text uses the image layout and fenced code keeps blank lines", () => {
  const slides = valid(
    "Deck",
    "## Code\n```python\na = 1\n\nb = 2\n```\n\n![Plot](assets/p.png)",
    () => "assets/note-image-1.png",
  );
  assert.equal(slides[1].layout, "image-right");
  const code = slides[1].blocks[1];
  assert.ok(
    code.type === "text" && code.text === "```python\na = 1\n\nb = 2\n```",
  );
});

test("library links keep their visible text and portable citations stay", () => {
  assert.equal(
    slideTextFromMarkdown(
      "See [[阅读笔记--ABCD1234|方法]] and [[Notes--ABCD1234#Results]], [p. 4](zotero://open-pdf/library/items/ABCD1234?page=4) [@zotero-user-ABCD1234]",
    ),
    "See 方法 and Notes › Results, p. 4 [@zotero-user-ABCD1234]",
  );
});

test("an empty note still produces a valid single cover slide", () => {
  const slides = valid("Empty", "");
  assert.equal(slides.length, 1);
  assert.equal(slides[0].layout, "title");
});
