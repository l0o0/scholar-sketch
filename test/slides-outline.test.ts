import assert from "node:assert/strict";
import test from "node:test";
import { buildCanvasMarkdown } from "../packages/whiteboard/src/whiteboard/export.ts";
import { deckFromOutline } from "../src/modules/slides/outline.ts";
import { parseSlideDeck } from "../src/modules/slides/schema.ts";

test("a grouped canvas creates ordered slides with portable sources and no embedded snapshot", () => {
  const group = {
    id: "group",
    kind: "frame" as const,
    title: "研究方法",
    position: { x: 0, y: 0 },
    width: 400,
    height: 400,
  };
  const doc = {
    version: 2 as const,
    connections: [],
    nodes: [
      group,
      {
        id: "note",
        kind: "note" as const,
        frameId: group.id,
        position: { x: 40, y: 50 },
        width: 120,
        height: 100,
        content: "样本量与纳入标准",
      },
      {
        id: "image",
        kind: "attachment" as const,
        frameId: group.id,
        position: { x: 60, y: 150 },
        width: 120,
        height: 100,
        data: {
          title: "Comparison plot",
          contentType: "image/png",
          fileData: "data:image/png;base64,abcd",
        },
      },
    ],
  };
  const outline = buildCanvasMarkdown(doc, {
    organization: "group",
    outlineOnly: true,
  });
  const result = parseSlideDeck(deckFromOutline("组会", outline));
  assert.equal(result.slides.length, 1);
  assert.deepEqual(result.slides[0].blocks[0], {
    id: "slide-1-heading",
    type: "heading",
    text: "研究方法",
  });
  assert.match(JSON.stringify(result), /样本量与纳入标准/);
  assert.match(JSON.stringify(result), /Comparison plot/);
  assert.doesNotMatch(JSON.stringify(result), /data:image/);
});
test("outline sections retain citations and fenced examples, and an empty outline makes a usable title slide", () => {
  const deck = deckFromOutline(
    "Meeting",
    "# Canvas\n\n## Question\n\n[@zotero-user-ABCD1234]\n\n\x60\x60\x60md\n## not a group\n\x60\x60\x60\n\n## Methods\n\nOriginal source",
  );
  assert.deepEqual(
    deck.slides.map((s) => s.blocks[0].type === "heading" && s.blocks[0].text),
    ["Question", "Methods"],
  );
  assert.match(JSON.stringify(deck.slides[0]), /zotero-user-ABCD1234/);
  assert.equal(deckFromOutline("New deck", "").slides[0].layout, "title");
});
