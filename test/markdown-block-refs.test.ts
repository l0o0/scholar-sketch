import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { noteBlockRange } from "../src/modules/markdown/block-refs";
import {
  markdownPreviewFragment,
  renderMarkdownCore,
} from "../src/modules/markdown/preview-render-core";
import { noteHeadingPosition } from "../src/modules/markdown/note-links";
import { parseInlineL2 } from "../src/editor/live-preview/inline";

const note = [
  "# Results", // 0
  "", // 10
  "First line of the finding", // 11
  "continues here ^finding", // 37
  "", //
  "- item one",
  "- item two ^item-2",
  "",
  "| a | b |",
  "| - | - |",
  "| 1 | 2 |",
  "",
  "^table-1",
  "",
  "```",
  "code ^finding-in-code",
  "```",
].join("\n");

test("a block ID names its paragraph, list item, or the block above a lone marker", () => {
  const slice = (id: string) => {
    const range = noteBlockRange(note, id);
    return range && note.slice(range.from, range.markerFrom);
  };
  assert.equal(slice("finding"), "First line of the finding\ncontinues here");
  assert.equal(
    slice("^FINDING"),
    "First line of the finding\ncontinues here",
    "case and ^ are ignored",
  );
  assert.equal(slice("item-2"), "- item two");
  assert.equal(slice("table-1"), "| a | b |\n| - | - |\n| 1 | 2 |");
  assert.equal(
    noteBlockRange(note, "finding-in-code"),
    null,
    "IDs in code are ignored",
  );
  assert.equal(noteBlockRange(note, "missing"), null);
  assert.equal(noteBlockRange(note, "bad id"), null);
  assert.equal(
    noteBlockRange("a^b", "b"),
    null,
    "the ID must follow whitespace",
  );
});

test("[[note#^id]] navigates to the block and embeds only the block", () => {
  assert.equal(
    noteHeadingPosition(note, "^finding"),
    note.indexOf("First line"),
  );
  assert.equal(
    noteHeadingPosition(note, "%5Eitem-2"),
    note.indexOf("- item two"),
  );
  assert.equal(noteHeadingPosition(note, "^missing"), null);
  assert.deepEqual(
    markdownPreviewFragment(note, { maxChars: 1000, heading: "^item-2" }),
    {
      source: "- item two",
      headingFound: true,
    },
  );
  assert.deepEqual(
    markdownPreviewFragment(note, { maxChars: 1000, heading: "^nope" }),
    {
      source: "",
      headingFound: false,
    },
  );
});

test("rendering hides markers and tags blocks for scrolling", () => {
  const win = new Window();
  try {
    win.document.body.innerHTML = renderMarkdownCore(note);
    const doc = win.document;
    assert.ok(
      !doc.body.textContent!.includes("^finding "),
      "markers are hidden",
    );
    assert.ok(!doc.body.textContent!.includes("^table-1"));
    assert.ok(
      doc.body.textContent!.includes("code ^finding-in-code"),
      "code keeps its text",
    );
    const tagged = (id: string) =>
      doc.querySelector(`[data-zmd-block="${id}"]`);
    assert.equal(tagged("finding")?.tagName, "P");
    assert.match(tagged("finding")!.textContent!, /continues here$/);
    assert.ok(tagged("item-2")?.closest("li"));
    assert.equal(tagged("table-1")?.tagName, "TABLE");
  } finally {
    void win.happyDOM.close();
  }
});

test("live preview dims the marker but not code or link text", () => {
  const kinds = (line: string) =>
    parseInlineL2(line)
      .filter((range) => range.kind === "blockId")
      .map((range) => line.slice(range.from, range.to));
  assert.deepEqual(kinds("text ^abc"), ["^abc"]);
  assert.deepEqual(kinds("^abc"), ["^abc"]);
  assert.deepEqual(kinds("`code ^abc`"), []);
  assert.deepEqual(kinds("x^abc"), []);
});
