import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasNode } from "../packages/whiteboard/src/model/academic.ts";
import {
  canvasDocumentToFile,
  canvasFileToDocument,
} from "../packages/whiteboard/src/model/canvas-file.ts";
import { parseCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import {
  INK_PADDING,
  canvasNodeInk,
  createInkNode,
  inkPath,
  livePath,
  simplifyInk,
} from "../packages/whiteboard/src/model/ink.ts";

const stroke = [
  { x: 100, y: 200 },
  { x: 100.5, y: 200.2 },
  { x: 140, y: 230 },
  { x: 180, y: 210 },
];

test("an ink node is a padded box around the stroke with relative points", () => {
  const node = createInkNode(stroke, "ink-1")!;
  assert.equal(node.kind, "rect");
  assert.deepEqual(node.position, {
    x: 100 - INK_PADDING,
    y: 200 - INK_PADDING,
  });
  assert.equal(node.width, 80 + 2 * INK_PADDING);
  assert.equal(node.height, 30 + 2 * INK_PADDING);
  const ink = canvasNodeInk(node)!;
  assert.equal(
    ink.points.length,
    3,
    "points closer than the tolerance are dropped",
  );
  assert.deepEqual(ink.points[0], { x: INK_PADDING, y: INK_PADDING });
  assert.equal(createInkNode([{ x: 1, y: 1 }], "dot"), undefined);
});

test("resizing scales the path and other rects are not ink", () => {
  const ink = canvasNodeInk(createInkNode(stroke, "ink-1")!)!;
  assert.match(inkPath(ink), /^M8 8 Q/);
  assert.match(inkPath(ink, ink.width * 2, ink.height), /^M16 8 Q/);
  assert.equal(livePath([]), "");
  assert.equal(
    livePath([
      { x: 0, y: 0 },
      { x: 1, y: 2 },
    ]),
    "M0 0 L1 2",
  );
  const plain = {
    id: "r",
    kind: "rect",
    data: { title: "" },
    position: { x: 0, y: 0 },
    width: 10,
    height: 10,
  } as CanvasNode;
  assert.equal(canvasNodeInk(plain), undefined);
  for (const bad of [
    { points: "1,2", width: 10, height: 10 },
    { points: "1,2 3", width: 10, height: 10 },
    { points: "1,2 3,x", width: 10, height: 10 },
    { points: "1,2 3,4", width: 0, height: 10 },
    { points: 5, width: 10, height: 10 },
  ])
    assert.equal(
      canvasNodeInk({
        ...plain,
        extensions: { bamboo: { ink: bad } },
      } as CanvasNode),
      undefined,
      JSON.stringify(bad),
    );
});

test("long strokes are capped", () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ x: i * 2, y: 0 }));
  assert.equal(simplifyInk(many).length, 2000);
});

test("ink survives saving and reopening the .canvas file", () => {
  const node = createInkNode(stroke, "ink-1")!;
  const parsed = parseCanvasDocument({
    version: 2,
    nodes: [node],
    connections: [],
  });
  const file = canvasDocumentToFile(parsed.document, {
    now: "2026-12-19T00:00:00.000Z",
  });
  const reopened = canvasFileToDocument(JSON.parse(JSON.stringify(file)));
  const back = reopened.document.nodes.find((entry) => entry.id === "ink-1")!;
  assert.deepEqual(canvasNodeInk(back), canvasNodeInk(node));
});
