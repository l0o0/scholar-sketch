import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  inheritSlideVisuals,
  parseSlide,
  parseSlideDeckPreview,
  type Slide,
} from "../src/modules/slides/schema";
import {
  renderWebSlide,
  slideBuildCss,
  slideStepCount,
} from "../src/modules/slides/page-render";
import { moveBuild } from "../packages/slides/src/build-steps";
import { splitSlide } from "../packages/slides/src/editor-state";

const stepped: Slide = {
  id: "results",
  layout: "content",
  blocks: [
    { id: "h", type: "heading", text: "Results" },
    { id: "a", type: "text", text: "First finding" },
    { id: "b", type: "text", text: "Second finding" },
  ],
  overlays: [
    {
      id: "box",
      type: "rect",
      x: 100,
      y: 200,
      width: 300,
      height: 80,
    },
  ],
  steps: { a: 1, b: 2, box: 2 },
};

test("build steps validate against the page's blocks and overlays", () => {
  assert.deepEqual(parseSlide(stepped).steps, { a: 1, b: 2, box: 2 });
  assert.throws(() => parseSlide({ ...stepped, steps: { missing: 1 } }));
  assert.throws(() => parseSlide({ ...stepped, steps: { a: 0 } }));
  assert.throws(() => parseSlide({ ...stepped, steps: { a: 21 } }));
  assert.throws(() => parseSlide({ ...stepped, steps: { a: 1.5 } }));
});

test("a damaged build map does not hide the rest of a previewed page", () => {
  const preview = parseSlideDeckPreview({
    schemaVersion: 1,
    title: "Deck",
    slides: [{ ...stepped, steps: { a: "first" } }],
  });
  const [slide] = preview.deck.slides;
  assert.equal(slide.steps, undefined);
  assert.equal(slide.blocks.length, 3);
});

test("an external update that omits steps keeps those of surviving elements", () => {
  const updated = inheritSlideVisuals(stepped, {
    id: "results",
    layout: "content",
    blocks: [
      { id: "h", type: "heading", text: "Results" },
      { id: "b", type: "text", text: "Rewritten second finding" },
    ],
  });
  assert.deepEqual(updated.steps, { b: 2, box: 2 });
});

test("splitting a page keeps each element's step with the element", () => {
  const [first, second] = splitSlide(stepped);
  assert.deepEqual(first.steps, { a: 1, box: 2 });
  assert.deepEqual(second.steps, { b: 2 });
  parseSlide(first);
  parseSlide(second);
});

test("the renderer tags stepped elements and the build CSS hides later steps", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const page = await renderWebSlide(
    doc,
    { schemaVersion: 1, title: "Deck", slides: [stepped] },
    stepped,
    { imageUrl: async () => "", missingCitation: "", missingImage: "" },
  );
  const tagged = [...page.querySelectorAll("[data-step]")].map((node) => [
    node.getAttribute("data-block-id") ??
      node.querySelector("[data-overlay-id]")?.getAttribute("data-overlay-id"),
    node.getAttribute("data-step"),
  ]);
  assert.deepEqual(tagged, [
    ["a", "1"],
    ["b", "2"],
    ["box", "2"],
  ]);
  assert.equal(
    page.querySelector('[data-block-id="h"]')?.hasAttribute("data-step"),
    false,
  );

  assert.equal(slideStepCount(stepped), 2);
  assert.equal(slideStepCount({ ...stepped, steps: undefined }), 0);
  assert.equal(
    slideBuildCss(".show", 0, 2),
    '.show [data-step="1"],.show [data-step="2"] { opacity:0; visibility:hidden; }',
  );
  assert.equal(slideBuildCss(".show", 2, 2), "");
});

test("presentation clicks reveal steps, then change slides; going back shows the end state", () => {
  const plain: Slide = { id: "plain", layout: "content", blocks: [] };
  const slides = [plain, stepped, plain];
  let at = { index: 0, shown: 0 };
  const forward = [];
  for (
    let next = moveBuild(slides, at, 1);
    next;
    next = moveBuild(slides, at, 1)
  ) {
    at = next;
    forward.push([at.index, at.shown]);
  }
  assert.deepEqual(forward, [
    [1, 0],
    [1, 1],
    [1, 2],
    [2, 0],
  ]);
  assert.deepEqual(moveBuild(slides, at, -1), { index: 1, shown: 2 });
  assert.deepEqual(moveBuild(slides, { index: 1, shown: 1 }, -1), {
    index: 1,
    shown: 0,
  });
  assert.equal(moveBuild(slides, { index: 0, shown: 0 }, -1), null);
});
