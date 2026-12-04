import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCanvasArtifactPlacement,
  canvasArtifactIdentity,
  findCanvasPlacementPositions,
  readCanvasArtifactPin,
} from "../packages/whiteboard/src/model/artifact";
import {
  parseStoredCanvas,
  serializeCanvasDocument,
} from "../packages/whiteboard/src/model/canvas-file";
import type { CanvasDocument } from "../packages/whiteboard/src/model/document";
import {
  CanvasDocumentHistory,
  updateCanvasNodeText,
} from "../packages/whiteboard/src/whiteboard/document";
import {
  buildCanvasMarkdown,
  buildCanvasSvg,
} from "../packages/whiteboard/src/whiteboard/export";
import {
  parseSelection,
  selectedDocument,
  searchCanvasNodes,
  serializeSelection,
} from "../packages/whiteboard/src/whiteboard/selection";

test("an editable Note retains its immutable excerpt origin through JSON Canvas, clipboard and history", () => {
  const empty: CanvasDocument = { version: 2, nodes: [], connections: [] };
  const origin = {
    ref: { key: "EXCERPT1", library: { type: "group", groupID: 123 } },
    revisionId: "a".repeat(64),
    anchor: { type: "point", blockId: "scatter", pointId: "cohortB" },
    quote: "Cohort B: 2, 41",
    title: "Original report",
  };
  const note = {
    id: "excerpt",
    kind: "note" as const,
    content: origin.quote,
    noteType: "claim" as const,
    position: { x: 0, y: 0 },
    width: 238,
    height: 126,
    badge: "My claim",
    extensions: { bamboo: { artifactExcerpt: origin } },
  };
  const changed = updateCanvasNodeText(
    note,
    "My analysis, with a different conclusion.",
  );
  const withExcerpt = { ...empty, nodes: [changed] };
  const options = { now: "2026-12-01T12:00:00.000Z" };
  const source = serializeCanvasDocument(withExcerpt, options);
  const parsed = parseStoredCanvas(source);
  assert.deepEqual(parsed.issues, []);
  assert.equal(serializeCanvasDocument(parsed.document, options), source);
  assert.equal(parsed.document.nodes[0].kind, "note");
  assert.equal(
    parsed.document.nodes[0].kind === "note" &&
      parsed.document.nodes[0].content,
    "My analysis, with a different conclusion.",
  );
  assert.deepEqual(parsed.document.nodes[0].extensions, note.extensions);

  const markdown = buildCanvasMarkdown(parsed.document);
  assert.match(markdown, /My analysis, with a different conclusion/);
  assert.doesNotMatch(markdown, /EXCERPT1|Original report/);

  const copied = parseSelection(
    serializeSelection(selectedDocument(parsed.document, [note.id])),
  )!;
  assert.deepEqual(copied.nodes[0].extensions, note.extensions);
  assert.equal(readCanvasArtifactPin(copied.nodes[0]), undefined);
  const history = new CanvasDocumentHistory(() => {});
  history.commit(parsed.document);
  assert.deepEqual(history.artifactPins(), []);
  assert.deepEqual(history.undo(empty), parsed.document);
  assert.deepEqual(history.redo(parsed.document), empty);
  assert.deepEqual(history.artifactPins(), []);
  history.replace();
  assert.deepEqual(history.artifactPins(), []);
});

test("artifact placement stays within the context Frame and uses gaps under shorter cards", () => {
  const document: CanvasDocument = {
    version: 2,
    connections: [],
    nodes: [
      {
        id: "frame",
        kind: "frame",
        title: "Selected Frame",
        position: { x: 0, y: 0 },
        width: 580,
        height: 230,
      },
      {
        id: "short",
        kind: "text",
        data: { title: "Existing context" },
        frameId: "frame",
        position: { x: 278, y: 36 },
        width: 240,
        height: 20,
      },
      {
        id: "outside",
        kind: "text",
        data: { title: "Separate work" },
        position: { x: 5000, y: 0 },
        width: 240,
        height: 130,
      },
    ],
  };
  const preview = {
    revisionId: "a".repeat(64),
    title: "Answer",
    preview: "",
    sourceCount: 0,
    unresolvedCount: 0,
  };
  const item = {
    ref: { library: { type: "user" as const }, key: "REPORT01" },
    snapshot: preview,
  };
  const placement = applyCanvasArtifactPlacement(document, {
    nodeIds: ["first", "second"],
    items: [item, item],
    nearNodeIds: ["short"],
  });
  assert.deepEqual(placement.result, {
    status: "placed",
    nodeIds: ["first", "second"],
  });
  assert.deepEqual(
    placement.nodes?.map(({ frameId, position }) => ({ frameId, position })),
    [
      { frameId: "frame", position: { x: 20, y: 36 } },
      { frameId: "frame", position: { x: 278, y: 76 } },
    ],
  );
  assert.deepEqual(
    findCanvasPlacementPositions(document, 3, { frameId: "frame" }),
    {
      status: "failed",
      code: "FRAME_FULL",
    },
  );
});

test("search, Markdown and SVG show an older pinned card only after its artifact has been identified", () => {
  const board: CanvasDocument = { version: 2, nodes: [], connections: [] };
  const ref = { library: { type: "user" }, key: "EXAMPLE1" } as const;
  const snapshot = {
    revisionId: "a".repeat(64),
    title: "Pinned title",
    preview: "Cached text",
    sourceCount: 0,
    unresolvedCount: 0,
  };
  board.nodes = applyCanvasArtifactPlacement(board, {
    nodeIds: ["card"],
    items: [{ ref, snapshot, pinned: true }],
  }).nodes!;
  const serialized = JSON.stringify(board);
  const appearance = { fontFamily: "Inter", backgroundColor: "#fff" };
  assert.deepEqual(searchCanvasNodes(board.nodes, "Cached"), []);
  assert.doesNotMatch(
    buildCanvasMarkdown(board, { outlineOnly: true }),
    /Cached|Pinned/,
  );
  assert.doesNotMatch(buildCanvasSvg(board), /Cached|Pinned/);

  const artifactPreviews = new Map([
    [
      canvasArtifactIdentity(ref),
      { ...snapshot, kind: "image" as const, preview: "New caption" },
    ],
  ]);
  assert.deepEqual(searchCanvasNodes(board.nodes, "Cached", artifactPreviews), [
    "card",
  ]);
  assert.match(
    buildCanvasMarkdown(board, { outlineOnly: true, artifactPreviews }),
    /Pinned title Cached text/,
  );
  assert.match(
    buildCanvasSvg(board, undefined, { ...appearance, artifactPreviews }),
    /Cached/,
  );
  assert.equal(JSON.stringify(board), serialized);
});
