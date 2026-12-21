import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { renderWebSlide } from "../src/modules/slides/page-render";
import { deckSlidesFromMarkdown } from "../src/modules/slides/from-markdown";
import { buildCanvasMarkdown } from "../packages/whiteboard/src/whiteboard/export.ts";
import { deckFromOutline } from "../src/modules/slides/outline.ts";
import { parseSlideDeck } from "../src/modules/slides/schema.ts";

test("both conversion paths retain precise Zotero sources on stage without leaking local destinations into output", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  const position = encodeURIComponent(
    JSON.stringify({ pageIndex: 1, rects: [[10, 20, 30, 40]] }),
  );
  const pdf =
    "zotero://open-pdf/library/items/ABCDEFGH?page=2&position=" + position;
  const annotation =
    "zotero://open-pdf/groups/12/items/ATTACH01?annotation=ANNOT001";
  const item = "zotero://select/groups/12/items/BOOK0001";
  const quote = "> 观测结果\n\n[第 2 页](" + pdf + ")";
  const common = { position: { x: 0, y: 0 }, width: 220, height: 140 };
  const outline = buildCanvasMarkdown(
    {
      version: 2,
      connections: [],
      nodes: [
        { ...common, id: "group", kind: "frame", title: "观测" },
        {
          ...common,
          id: "a",
          kind: "note",
          frameId: "group",
          noteType: "evidence",
          content: quote,
        },
        {
          ...common,
          id: "b",
          kind: "quote",
          frameId: "group",
          source: {
            library: { type: "group", groupID: 12 },
            attachmentKey: "ATTACH01",
            annotationKey: "ANNOT001",
          },
          snapshot: { text: "批注摘录", pageLabel: "ix", citation: "Li, 2024" },
        },
      ],
    },
    { organization: "group", outlineOnly: true },
  );
  assert.equal(outline.split(pdf).length, 2);
  const canvas = deckFromOutline("Talk", outline).slides[0];
  const note = deckSlidesFromMarkdown(
    "Talk",
    "## 观测\n" +
      quote +
      "\n\n[论文](" +
      item +
      ") [Li, 2024](" +
      annotation +
      ") [网页](https://example.org/)\n\n[禁用](zotero://open-pdf/library/items/ABCDEFGH?page=0)",
  )[1];
  for (const slide of [canvas, note]) {
    const opened: string[] = [];
    const render = (active: boolean) =>
      renderWebSlide(
        win.document as unknown as Document,
        { schemaVersion: 1, title: "Talk", slides: [slide] },
        slide,
        {
          browserLinks: false,
          openCitation: active ? (href) => opened.push(href) : undefined,
          imageUrl: () => "",
          missingImage: "",
          missingCitation: "",
        },
      );
    const page = await render(true);
    assert.equal(page.textContent?.split("观测结果").length, 2);
    assert.doesNotMatch(page.textContent ?? "", /zotero:|position=/);
    if (slide === canvas)
      assert.equal(page.textContent?.split("批注摘录").length, 2);
    for (const link of page.querySelectorAll<HTMLAnchorElement>(
      'a[href^="zotero:"]',
    ))
      link.click();
    assert.deepEqual(
      opened,
      slide === canvas ? [pdf, annotation] : [pdf, item, annotation],
    );
    const output = await render(false);
    assert.match(output.textContent ?? "", /第 2 页/);
    assert.doesNotMatch(output.outerHTML, /zotero:|position=/);
    // Static pages retain the same citation typography and inline spacing.
    assert.deepEqual(
      [...output.querySelectorAll(".zmd-slides-citation")].map(
        (e) => e.textContent,
      ),
      [...page.querySelectorAll(".zmd-slides-citation")].map(
        (e) => e.textContent,
      ),
    );
    if (slide === note)
      assert.equal(
        output.querySelector("a")?.getAttribute("href"),
        "https://example.org/",
      );
  }
});

test("image descriptions retain source labels without exporting Zotero destinations", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  const href = "zotero://open-pdf/groups/12/items/ATTACH01?annotation=ANNOT001";
  const [, slide] = deckSlidesFromMarkdown(
    "Talk",
    '## Results\n![Figure](assets/a.png "[Source](' + href + ')")',
    (path) => path,
  );
  slide.overlays = [
    {
      id: "detail",
      type: "image",
      asset: "assets/a.png",
      x: 10,
      y: 10,
      width: 32,
      height: 32,
      caption: "$x^2$ [Detail](" + href + ")",
    },
  ];
  const deck = parseSlideDeck({
    schemaVersion: 1,
    title: "Talk",
    slides: [slide],
  });
  const render = (openCitation?: (href: string) => void) =>
    renderWebSlide(win.document as unknown as Document, deck, deck.slides[0], {
      openCitation,
      imageUrl: () => "",
      missingImage: "",
      missingCitation: "",
    });
  const output = await render();
  assert.doesNotMatch(output.outerHTML, /zotero:|ATTACH01|ANNOT001/);
  assert.equal(output.querySelector("figcaption")?.textContent, "Source");
  assert.deepEqual(
    [...output.querySelectorAll("img")].map((img) => img.alt),
    ["Source", "x^2 Detail"],
  );
  const opened: string[] = [];
  const stage = await render((url) => opened.push(url));
  stage.querySelector<HTMLAnchorElement>("figcaption a")!.click();
  assert.deepEqual(opened, [href]);
});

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
