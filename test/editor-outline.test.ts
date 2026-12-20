import assert from "node:assert/strict";
import test from "node:test";
import { syntaxTree } from "@codemirror/language";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { GFM } from "@lezer/markdown";
import {
  activeOutlineID,
  clampOutlinePosition,
  extractEditorOutline,
} from "../src/editor/outline.ts";

function markdownState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [markdown({ extensions: GFM })],
  });
}

test("Markdown headings and emphasis reach the syntax highlighter", () => {
  const state = markdownState("# Title\n\n**bold**");
  const spans: Array<{ text: string; classes: string[] }> = [];
  highlightTree(syntaxTree(state), classHighlighter, (from, to, classes) => {
    spans.push({ text: state.sliceDoc(from, to), classes: classes.split(" ") });
  });
  for (const [word, name] of [
    ["Title", "tok-heading"],
    ["bold", "tok-strong"],
  ]) {
    assert.ok(
      spans.some(
        ({ text, classes }) => text.includes(word) && classes.includes(name),
      ),
      word,
    );
  }
});

test("extracts ATX and Setext headings in document order", () => {
  const source = [
    "# One",
    "Two",
    "---",
    "### **Three** and [link](https://example.com)",
    "###### Six #",
  ].join("\n");

  assert.deepEqual(extractEditorOutline(markdownState(source)), [
    { id: "h1:0", level: 1, text: "One", from: 0 },
    {
      id: `h2:${source.indexOf("Two")}`,
      level: 2,
      text: "Two",
      from: source.indexOf("Two"),
    },
    {
      id: `h3:${source.indexOf("###")}`,
      level: 3,
      text: "Three and link",
      from: source.indexOf("###"),
    },
    {
      id: `h6:${source.indexOf("######")}`,
      level: 6,
      text: "Six",
      from: source.indexOf("######"),
    },
  ]);
});

test("excludes frontmatter, fenced code, and ordinary hash text", () => {
  const source = [
    "---",
    "title: Example",
    "# hidden frontmatter heading",
    "---",
    "",
    "```md",
    "# hidden code heading",
    "```",
    "ordinary # text",
    "## Visible",
  ].join("\n");
  const from = source.indexOf("## Visible");

  assert.deepEqual(extractEditorOutline(markdownState(source)), [
    { id: `h2:${from}`, level: 2, text: "Visible", from },
  ]);
});

test("finds the nearest preceding heading", () => {
  const items = [
    { id: "h1:0", level: 1 as const, text: "One", from: 0 },
    { id: "h2:20", level: 2 as const, text: "Two", from: 20 },
  ];

  assert.equal(activeOutlineID(items, 0), "h1:0");
  assert.equal(activeOutlineID(items, 19), "h1:0");
  assert.equal(activeOutlineID(items, 20), "h2:20");
  assert.equal(activeOutlineID(items, -1), null);
  assert.equal(activeOutlineID(items, 0, { firstBeforeStart: true }), "h1:0");
});

test("uses the first heading before the scroll baseline reaches it", () => {
  const items = [
    { id: "h1:10", level: 1 as const, text: "One", from: 10 },
    { id: "h2:30", level: 2 as const, text: "Two", from: 30 },
  ];

  assert.equal(activeOutlineID(items, 0), null);
  assert.equal(activeOutlineID(items, 0, { firstBeforeStart: true }), "h1:10");
  assert.equal(activeOutlineID([], 0, { firstBeforeStart: true }), null);
});

test("clamps stale positions and rejects invalid positions", () => {
  assert.equal(clampOutlinePosition(20, 50), 20);
  assert.equal(clampOutlinePosition(80, 50), 50);
  assert.equal(clampOutlinePosition(-4, 50), 0);
  assert.equal(clampOutlinePosition(Number.NaN, 50), null);
});
