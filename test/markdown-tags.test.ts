import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core";
import { parseInlineL2 } from "../src/editor/live-preview/inline";
import {
  parseTagAt,
  tagSearchPattern,
} from "../src/modules/markdown/tag-syntax";
import { searchNotes } from "../src/modules/markdown/search";
import type { NoteDocument } from "../src/modules/markdown/note-links";

test("tags follow Obsidian's rules", () => {
  const tags = (text: string) => {
    const found: string[] = [];
    for (let i = 0; i < text.length; i++) {
      const tag = parseTagAt(text, i);
      if (tag) {
        found.push(tag.tag);
        i = tag.end;
      }
    }
    return found;
  };
  assert.deepEqual(tags("#method and #方法/问卷 and #to-do_2"), [
    "method",
    "方法/问卷",
    "to-do_2",
  ]);
  assert.deepEqual(tags("#2026 a#b (#x) # space #/x"), []);
  assert.deepEqual(tags("#y2026 #nested/"), ["y2026", "nested"]);
});

test("tags render as searchable chips outside code, links and headings' markers", () => {
  const html = renderMarkdownCore(
    "Read #method/survey now.\n\n## Results #draft\n\n`#code` [#label](https://x.org) [[Note#heading]]",
  );
  assert.match(
    html,
    /<span class="zmd-tag" role="link" tabindex="0" data-zmd-tag="method\/survey">#method\/survey<\/span>/,
  );
  assert.match(
    html,
    /<h2[^>]*>Results <span class="zmd-tag"[^>]*>#draft<\/span>/,
  );
  assert.equal(html.match(/zmd-tag"/g)?.length, 2);
  assert.match(renderMarkdownCore("\\#escaped"), /^<p>#escaped<\/p>/);
  assert.match(
    renderMarkdownCore('#a"<b>'),
    /data-zmd-tag="a"/,
    "the tag stops before markup characters",
  );
});

test("live preview styles tags but not code or headings", () => {
  const tags = (line: string) =>
    parseInlineL2(line)
      .filter((range) => range.kind === "tag")
      .map((range) => line.slice(range.from, range.to));
  assert.deepEqual(tags("Read #method and `#code` a#b"), ["#method"]);
});

test("searching #tag finds the tag and nested tags, not longer names", () => {
  const pattern = tagSearchPattern("method");
  assert.ok(pattern.test("uses #method here"));
  assert.ok(pattern.test("#Method/survey"));
  assert.ok(!pattern.test("#methods"));
  assert.ok(!pattern.test("a#method"));
  const note = (key: string, content: string): NoteDocument => ({
    libraryID: 1,
    key,
    filename: `${key}.md`,
    title: key,
    content,
  });
  const matches = searchNotes(
    [
      note("A", "Intro\n#method"),
      note("B", "See #methods"),
      note("C", "Plan #method/survey"),
    ],
    "#method",
  );
  assert.deepEqual(
    matches.map((match) => [match.note.key, match.position]),
    [
      ["A", 6],
      ["C", 5],
    ],
  );
});
