import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  renderWebSlide,
  slideOverflows,
} from "../src/modules/slides/page-render";
import {
  dragBox,
  moveElement,
  namedLayers,
  reorder,
  toLayout,
} from "../packages/slides/src/free-geometry";
import { parseSlide, type Slide } from "../src/modules/slides/schema";

const slide: Slide = {
  id: "page",
  layout: "two-column",
  blocks: [
    { id: "a", type: "heading", text: "Results" },
    { id: "b", type: "text", text: "Group B" },
  ],
};
const boxes = {
  a: { x: 70, y: 52, width: 500, height: 74 },
  b: { x: 70, y: 160, width: 500, height: 150 },
};
test("first drag captures each visible block, later edits retain the other placement and automatic layout can be restored", () => {
  const target = dragBox(boxes.b, "move", 100, 12, [], 0).box;
  const free = parseSlide(moveElement(slide, "b", target, boxes));
  assert.deepEqual(free.placements, { a: boxes.a, b: target });
  assert.deepEqual(toLayout(free), { ...slide, positioning: "layout" });
  assert.deepEqual(slide.blocks, free.blocks);
  assert.equal(slide.placements, undefined);
});
test("west resize snaps to a sibling edge, preserves the opposite edge and bounds keyboard nudges", () => {
  const original = { x: 320, y: 240, width: 200, height: 90 };
  const snapped = dragBox(original, "w", -48, 0, [
    { x: 150, y: 60, width: 120, height: 60 },
  ]);
  assert.equal(snapped.guideX, 270);
  assert.deepEqual(snapped.box, { x: 270, y: 240, width: 250, height: 90 });
  assert.deepEqual(dragBox(original, "move", 1, -8, [], 0).box, {
    ...original,
    x: 321,
    y: 232,
  });
  assert.equal(dragBox(original, "nw", -999, -999, [], 0).box.x, 0);
});
test("moving a double-headed reversed arrow retains its orientation and automatic text layout", () => {
  const arrow = {
    id: "arrow",
    type: "arrow" as const,
    from: { x: 420, y: 200 },
    to: { x: 300, y: 270 },
    double: true,
  };
  const deck = parseSlide({ ...slide, overlays: [arrow] });
  const moved = parseSlide(
    moveElement(
      deck,
      "arrow",
      { x: 420, y: 300, width: 60, height: 40 },
      boxes,
    ),
  );
  assert.deepEqual(moved.overlays, [
    { ...arrow, from: { x: 480, y: 300 }, to: { x: 420, y: 340 } },
  ]);
  assert.equal(moved.positioning, undefined);
  const reordered = parseSlide(reorder(moved, ["b", "arrow", "a"], boxes));
  assert.deepEqual(
    namedLayers(reordered).map((l) => l.id),
    ["b", "arrow", "a"],
  );
  assert.deepEqual(moved.overlays?.[0].zIndex, undefined);
});

test("a positioned cover heading fits when its line fits, even if Gecko reports taller font ink", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const cover: Slide = {
    id: "cover",
    layout: "title",
    positioning: "free",
    blocks: [{ id: "heading", type: "heading", text: "test" }],
    placements: {
      heading: { x: 116, y: 319, width: 1088, height: 83, fontWeight: 400 },
    },
  };
  const page = await renderWebSlide(
    doc,
    { schemaVersion: 1, title: "test", slides: [cover] },
    cover,
    {
      imageUrl: async () => "",
      missingCitation: "",
      missingImage: "",
    },
  );
  doc.body.append(page);
  const blocks = page.querySelector<HTMLElement>(".zmd-slides-blocks")!;
  const row = page.querySelector<HTMLElement>("[data-placed]")!;
  const heading = row.querySelector("h2")!;
  // happy-dom has no layout engine. Use the measurements from the Zotero cover.
  Object.defineProperties(blocks, {
    clientWidth: { value: 1128 },
    clientHeight: { value: 624 },
  });
  Object.defineProperty(row, "clientHeight", { value: 83 });
  let headingHeight = 83;
  Object.defineProperty(heading, "offsetHeight", { get: () => headingHeight });
  Object.defineProperty(row, "scrollHeight", { get: () => headingHeight + 9 });
  assert.equal(slideOverflows(page), false);
  headingHeight *= 2;
  assert.equal(slideOverflows(page), true);
});
