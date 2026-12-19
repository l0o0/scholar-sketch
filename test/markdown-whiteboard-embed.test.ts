import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core";
import { hydrateNoteEmbeds } from "../src/modules/markdown/note-embeds";
import { matchWhiteboards } from "../src/modules/markdown/whiteboard-embed";
import type { DocumentLinkCandidate } from "../src/modules/markdown/document-links";
import {
  canvasNodeLabel,
  canvasOverviewSvg,
} from "../packages/whiteboard/src/model/overview";
import { createInkNode } from "../packages/whiteboard/src/model/ink";
import type { CanvasDocument } from "../packages/whiteboard/src/model/document";

const board = {
  version: 2,
  nodes: [
    {
      id: "f",
      kind: "frame",
      title: "Methods",
      position: { x: 0, y: 0 },
      width: 600,
      height: 300,
    },
    {
      id: "a",
      kind: "note",
      content: "## **Cohort** <b>size</b> & [[Paper|link]]",
      position: { x: 20, y: 40 },
      width: 240,
      height: 80,
      frameId: "f",
    },
    {
      id: "b",
      kind: "text",
      data: { title: "Outcome" },
      position: { x: 320, y: 40 },
      width: 200,
      height: 60,
      style: { fill: "url(javascript:x)" },
    },
    createInkNode(
      [
        { x: 50, y: 400 },
        { x: 90, y: 420 },
        { x: 130, y: 405 },
      ],
      "ink",
    )!,
  ],
  connections: [
    { id: "c", kind: "basic", source: "a", target: "b", color: "red" },
    { id: "gone", kind: "basic", source: "a", target: "missing" },
  ],
} as unknown as CanvasDocument;

test("the overview draws frames, card text, strokes and connections as safe SVG", () => {
  const svg = canvasOverviewSvg(board);
  const win = new Window();
  try {
    const parsed = new win.DOMParser().parseFromString(svg, "image/svg+xml");
    const root = parsed.documentElement;
    assert.equal(root.namespaceURI, "http://www.w3.org/2000/svg");
    assert.equal(root.getAttribute("viewBox"), "-24 -24 648 476");
    const texts = [...root.querySelectorAll("text")].map(
      (node) => node.textContent,
    );
    assert.deepEqual(texts, [
      "Methods",
      "Cohort <b>size</b> & link",
      "Outcome",
    ]);
    assert.equal(
      root.querySelectorAll("line").length,
      1,
      "only connections with both ends",
    );
    assert.equal(root.querySelector("line")!.getAttribute("stroke"), "red");
    assert.equal(
      root.querySelectorAll("path[transform]").length,
      1,
      "the ink stroke",
    );
    assert.ok(!svg.includes("javascript"), "unsafe colors fall back");
    assert.ok(!/<b>/.test(svg), "card text is escaped");
  } finally {
    void win.happyDOM.close();
  }
  assert.equal(canvasOverviewSvg({ ...board, nodes: [] }), "");
  assert.equal(canvasNodeLabel(board.nodes[1]), "Cohort <b>size</b> & link");
});

test("an embed name matches one whiteboard by title or filename, with or without .canvas", () => {
  const candidate = (
    title: string,
    extra: Partial<DocumentLinkCandidate> = {},
  ) =>
    ({
      key: title,
      libraryID: 1,
      title,
      kind: "canvas",
      href: "",
      itemID: 1,
      ...extra,
    }) as DocumentLinkCandidate;
  const list = [
    candidate("Study map"),
    candidate("Other", { filename: "Plan.canvas" }),
    candidate("Study map notes"),
    candidate("Study map", { kind: "markdown" }),
  ];
  assert.deepEqual(
    matchWhiteboards("Study map.canvas", list).map((c) => c.title),
    ["Study map"],
  );
  assert.deepEqual(
    matchWhiteboards("plan.canvas", list).map((c) => c.title),
    ["Other"],
  );
  assert.deepEqual(matchWhiteboards("Missing.canvas", list), []);
});

test("![[Board.canvas]] becomes a whiteboard picture under a link to the board", async () => {
  const win = new Window();
  try {
    win.document.body.innerHTML = `<main>${renderMarkdownCore("![[Study map.canvas]]\n\n![[Gone.canvas]]")}</main>`;
    const host = win.document.querySelector("main") as unknown as HTMLElement;
    const names: string[] = [];
    await hydrateNoteEmbeds(
      host,
      {
        load: async () => assert.fail("whiteboards do not use the note loader"),
        loadWhiteboard: async (name) => {
          names.push(name);
          return name === "Study map.canvas"
            ? { title: "Study map", svg: canvasOverviewSvg(board) }
            : null;
        },
      },
      { currentItem: {} as Zotero.Item, win: {} as Window },
      () => true,
    );
    assert.deepEqual(names, ["Study map.canvas", "Gone.canvas"]);
    const [loaded, missing] = [...host.querySelectorAll(".zmd-note-embed")];
    assert.equal(loaded.getAttribute("data-embed-state"), "loaded");
    assert.equal(
      loaded.querySelector(".zmd-note-embed-header [data-zmd-wikilink]")
        ?.textContent,
      "Study map",
    );
    assert.equal(
      loaded
        .querySelector("[data-zmd-wikilink]")
        ?.getAttribute("data-zmd-wikilink"),
      "Study map",
      "the link opens the resolved board",
    );
    const svg = loaded.querySelector(".zmd-board-embed > svg")!;
    assert.equal(svg.getAttribute("aria-label"), "Study map");
    assert.equal(
      svg.getAttribute("width"),
      null,
      "the picture scales to the note width",
    );
    assert.equal(missing.getAttribute("data-embed-state"), "unavailable");
    assert.ok(
      missing.querySelector("[data-zmd-wikilink]"),
      "a missing board stays a link",
    );
  } finally {
    void win.happyDOM.close();
  }
});
