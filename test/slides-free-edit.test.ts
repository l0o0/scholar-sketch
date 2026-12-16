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
  assert.deepEqual(free.placements, {
    a: { x: 70, y: 52, width: 500 },
    b: { x: 170, y: 172, width: 500 },
  });
  const resized = moveElement(
    free,
    "b",
    { ...target, height: 180 },
    { ...boxes, b: target },
  );
  assert.equal(resized.placements?.b.height, 180);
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
test("changing an auto-height text box's width keeps text flowing until the height itself is edited", () => {
  const label = {
    id: "label",
    type: "text" as const,
    x: 20,
    y: 30,
    width: 180,
    text: "Text wraps here",
  };
  const slideWithLabel = { ...slide, overlays: [label] };
  const measured = { x: 20, y: 30, width: 180, height: 34 };
  const resized = parseSlide(
    moveElement(
      slideWithLabel,
      label.id,
      { ...measured, width: 90 },
      { label: measured },
    ),
  );
  assert.deepEqual(resized.overlays, [{ ...label, width: 90 }]);
  const fixed = parseSlide(
    moveElement(
      slideWithLabel,
      label.id,
      { ...measured, height: 120 },
      { label: measured },
    ),
  );
  assert.deepEqual(fixed.overlays, [{ ...label, height: 120 }]);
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
  const straight = dragBox(
    { x: 300, y: 200, width: 120, height: 70 },
    "s",
    0,
    -70,
    [],
    0,
    undefined,
    0,
  );
  const horizontal = parseSlide(moveElement(deck, "arrow", straight.box, boxes))
    .overlays![0];
  assert.ok("from" in horizontal);
  assert.equal(horizontal.from.y, horizontal.to.y);
  const triangle = {
    id: "label",
    type: "text" as const,
    x: 20,
    y: 10,
    width: 20,
    text: "A",
  };
  const ordered = reorder(
    { ...deck, overlays: [arrow, triangle] },
    ["a", "b", "label", "arrow"],
    boxes,
  );
  assert.equal(ordered.positioning, undefined);
  assert.deepEqual(
    namedLayers(ordered).map((el) => el.id),
    ["a", "b", "label", "arrow"],
  );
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

test("portable font families survive a deck round trip and reach both block and overlay text in the page renderer", async (t) => {
  const draft = {
    ...slide,
    positioning: "free",
    placements: { a: { ...boxes.a, fontFamily: "serif" } },
    overlays: [
      {
        id: "label",
        type: "text",
        x: 100,
        y: 200,
        width: 300,
        text: "Annotation",
        style: { fontFamily: "monospace", fill: "#ffcc88" },
      },
    ],
  };
  const stored = parseSlide(JSON.parse(JSON.stringify(parseSlide(draft))));
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const page = await renderWebSlide(
    win.document as unknown as Document,
    { schemaVersion: 1, title: "Test", slides: [stored] },
    stored,
    { imageUrl: async () => "", missingCitation: "", missingImage: "" },
  );
  assert.equal(
    page.querySelector<HTMLElement>('[data-block-id="a"] h2')!.style.fontFamily,
    "serif",
  );
  assert.equal(
    page.querySelector<HTMLElement>('[data-overlay-id="label"]')!.style
      .fontFamily,
    "monospace",
  );
  assert.equal(
    page.querySelector<HTMLElement>('[data-block-id="b"] > div')!.style
      .fontFamily,
    "",
  );
  assert.throws(
    () =>
      parseSlide({
        ...draft,
        placements: { a: { ...boxes.a, fontFamily: "Unknown Font" } },
      }),
    /font family/,
  );
});

test("a free right column fits within page coordinates and a wide figure-side paragraph still overflows its automatic column", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  for (const layout of ["two-column", "image-right", "image-left"] as const) {
    const draft: Slide = {
      id: "page",
      layout,
      blocks: [
        { id: "constructor", type: "text", text: "Column text" },
        { id: "right", type: "text", text: "B" },
      ],
      placements: { right: { x: 700, y: 80, width: 504 } },
      positioning: "free",
    };
    const page = await renderWebSlide(
      doc,
      { schemaVersion: 1, title: "Study", slides: [draft] },
      draft,
      { imageUrl: async () => "", missingCitation: "", missingImage: "" },
    );
    doc.body.replaceChildren(page);
    const blocks = page.querySelector<HTMLElement>(".zmd-slides-blocks")!;
    Object.defineProperties(blocks, {
      clientWidth: { value: 1128 },
      clientHeight: { value: 600 },
    });
    const right = page.querySelector<HTMLElement>('[data-block-id="right"]')!;
    Object.defineProperties(right, {
      offsetLeft: { value: 700 },
      clientWidth: { value: 504 },
    });
    Object.defineProperty(right.firstElementChild!, "offsetWidth", {
      value: 504,
    });
    const left = page.querySelector<HTMLElement>(
      '[data-block-id="constructor"]',
    )!;
    assert.equal(left.hasAttribute("data-placed"), false);
    Object.defineProperty(left, "clientWidth", { value: 504 });
    let width = 504;
    Object.defineProperty(left.firstElementChild!, "scrollWidth", {
      get: () => width,
    });
    assert.equal(slideOverflows(page), false);
    width = 600;
    assert.equal(slideOverflows(page), true);
  }
});
