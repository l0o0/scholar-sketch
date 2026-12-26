import assert from "node:assert/strict";
import { test } from "node:test";
import {
  convertMarkdownToSlides,
  deckSlidesFromMarkdown,
  slideTextFromMarkdown,
} from "../src/modules/slides/from-markdown";
import { SLIDES_LIMITS, parseSlideDeck } from "../src/modules/slides/schema";
import { pageTitle } from "../packages/slides/src/editor-state";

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

test("short labelled lists and a measured heading become editable comparison and fact pages without moving notes or sources", () => {
  const source = "[p. 2](zotero://open-pdf/library/items/ATTACH01?page=2)";
  const north = "**North**\n\n- 2.4 °C " + source;
  const south = "**South**\n\n- 1.1 °C";
  const slides = valid(
    "Field notes",
    [
      "## Sites",
      north,
      south,
      "Note:\nCheck pavement type.",
      "## 2.4 °C",
      "North, afternoon only.",
      "## Protocol",
      "~~~md\n" + north + "\n\n" + south + "\n~~~",
      "## 2026",
      "Publication year",
    ].join("\n\n"),
  );
  assert.deepEqual(
    slides.map((s) => s.layout),
    ["title", "two-column", "fact", "content", "content"],
  );
  assert.deepEqual(
    slides[1].blocks.slice(1).map((b) => b.type === "text" && b.text),
    [north, south],
  );
  assert.equal(slides[1].notes, "Check pavement type.");
  assert.equal(slides[3].blocks.length, 2);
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

test("wiki links keep their labels while Zotero locations and portable citations survive conversion", () => {
  const [cover] = valid(
    "Study",
    "# [Paper \\[1\\]](zotero://select/library/items/ABCD1234)",
  );
  assert.equal(pageTitle(cover, ""), "Paper [1]");
  assert.equal(
    slideTextFromMarkdown(
      "See [[阅读笔记--ABCD1234|方法]] and [[Notes--ABCD1234#Results]], [p. 4](zotero://open-pdf/library/items/ABCD1234?page=4) [@zotero-user-ABCD1234]",
    ),
    "See 方法 and Notes › Results, [p. 4](zotero://open-pdf/library/items/ABCD1234?page=4) [@zotero-user-ABCD1234]",
  );
});

test("an empty note still produces a valid single cover slide", () => {
  const slides = valid("Empty", "");
  assert.equal(slides.length, 1);
  assert.equal(slides[0].layout, "title");
});

const shown = (slide: { blocks: { type: string; text?: string }[] }) =>
  slide.blocks.map((block) => block.text ?? "").join("\n");

test("frontmatter stays out of slides without consuming a later slide break", () => {
  const body = "## First\nKeep me\n\n---\n\n## Second\nResult";
  assert.deepEqual(valid("Talk", "---\n---\n" + body), valid("Talk", body));
  assert.deepEqual(
    valid("Talk", "---\ninternal: private\n...\n\n## Public\nBody"),
    valid("Talk", "## Public\nBody"),
  );
});

test("a standalone note marker after a list or quote ends the public content", () => {
  for (const line of ["- Finding", "> Finding", "- Note:", "> Note:"]) {
    const [, slide, next] = valid(
      "Talk",
      "## Results\n" + line + "\nNote:\n\nPrivate\n\n## Next\nPublic",
    );
    assert.equal(shown(slide), "Results\n" + line);
    assert.equal(slide.notes, "Private");
    assert.equal(shown(next), "Next\nPublic");
  }
});

test("a heading in the speaker notes never titles the public slide", () => {
  const slides = valid(
    "Talk",
    [
      "公开摘要",
      "",
      "Note:",
      "",
      "## 仅供讲者",
      "",
      "不公开的说明",
      "",
      "---",
      "",
      "## 研究结果",
      "",
      "正文",
    ].join("\n"),
  );
  const first = slides.find((slide) => shown(slide).includes("公开摘要"))!;
  assert.doesNotMatch(shown(first), /仅供讲者|不公开/);
  assert.match(first.notes ?? "", /## 仅供讲者[\s\S]*不公开的说明/);
  assert.ok(
    slides.every((slide) => !shown(slide).includes("仅供讲者")),
    "the notes heading appears on no slide",
  );
  assert.equal(slides.at(-1)!.blocks[0].text, "研究结果");
});

test("a speaker marker merged into a Setext heading stays private with or without slide breaks", () => {
  for (const [source, notes] of [
    [
      "Summary\n\nNote:\nPrivate\n===\n\nOnly speaker\n\n---\n\n## Next\nResult",
      "Private\n===\n\nOnly speaker",
    ],
    ["Summary\n\nNote:\nPrivate\n---\n\n## Next\nResult", "Private\n---"],
    [
      "## Intro\nSummary\r\n\r\nNote:\r\nPrivate\r\n\r\n---\r\n\r\n## Next\r\nResult",
      "Private",
    ],
  ]) {
    const slides = valid("Talk", source);
    const summary = slides.find((slide) => shown(slide).includes("Summary"));
    assert.equal(summary?.notes, notes);
    assert.doesNotMatch(
      slides.map(shown).join("\n"),
      /Private|Only speaker|Note:/,
    );
    assert.match(shown(slides.at(-1)!), /Next\nResult/);
  }
});

test("note markers in code blocks stay public, including inside a list", () => {
  for (const code of [
    "```\nNote:\npublic value\n```",
    "- ```\n  Note:\n  public value\n  ```",
    "    Note:\n    public value",
  ]) {
    const [, slide] = valid("Talk", "## Config\n\n" + code + "\n\nAfter");
    assert.match(shown(slide), /Note:\n *public value/);
    assert.match(shown(slide), /After/);
    assert.equal(slide.notes, undefined);
  }
});

test("body and speaker note limits keep Unicode characters intact", () => {
  const before = "a".repeat(SLIDES_LIMITS.text - 1);
  const body = before + "🧪END";
  const slides = valid("Talk", body);
  const pieces = slides[1].blocks.map((block) => block.text);
  assert.deepEqual(pieces, [before, "🧪END"]);
  const truncated = convertMarkdownToSlides(
    "Talk",
    "## Test\n\nNote:\n" + body,
  );
  assert.equal(truncated.lost, true);
  assert.equal(truncated.slides[1].notes, before);
});

test("long text is split across blocks, and what cannot fit is reported", () => {
  const paragraph = "word ".repeat(2000).trim();
  const body = Array.from({ length: 6 }, () => paragraph).join("\n\n");
  const long = convertMarkdownToSlides(
    "Talk",
    `## Long\n\n${body}\n\nEND-MARK`,
  );
  parseSlideDeck({ schemaVersion: 1, title: "Talk", slides: long.slides });
  assert.equal(long.lost, false);
  assert.match(shown(long.slides[1]), /END-MARK$/, "the end is kept");
  assert.ok(long.slides[1].blocks.length > 2);

  const many = convertMarkdownToSlides(
    "Talk",
    Array.from({ length: SLIDES_LIMITS.slides + 5 }, (_, i) => `## S${i}`).join(
      "\n\n",
    ),
  );
  assert.equal(many.slides.length, SLIDES_LIMITS.slides);
  assert.equal(many.lost, true, "slides past the limit are reported");
  assert.equal(convertMarkdownToSlides("Talk", "## A\n\nshort").lost, false);
});
