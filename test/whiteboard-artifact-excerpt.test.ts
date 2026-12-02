import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCanvasArtifactPlacement,
  findCanvasPlacementPositions,
  readCanvasArtifactExcerpt,
  readCanvasArtifactPin,
  type CanvasArtifactExcerpt,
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
import { buildCanvasMarkdown } from "../packages/whiteboard/src/whiteboard/export-markdown";
import {
  parseSelection,
  selectedDocument,
  serializeSelection,
} from "../packages/whiteboard/src/whiteboard/selection";

test("an editable Note retains its immutable excerpt origin through JSON Canvas, clipboard and history", () => {
  const empty: CanvasDocument = { version: 2, nodes: [], connections: [] };
  const origin: CanvasArtifactExcerpt = {
    ref: { key: "EXCERPT1", library: { type: "group", groupID: 123 } },
    revisionId: "a".repeat(64),
    anchor: { type: "point", blockId: "scatter", pointId: "cohortB" },
    quote: "Cohort B: 2, 41",
    title: "Original report",
  };
  const result = applyCanvasArtifactPlacement(empty, {
    nodeIds: ["excerpt"],
    items: [{ noteType: "claim", noteTitle: "My claim", excerpt: origin }],
  });
  assert.deepEqual(result.result, { status: "placed", nodeIds: ["excerpt"] });
  const note = result.nodes![0];
  assert.ok(note.kind === "note");
  assert.equal(note.noteType, "claim");
  assert.equal(note.badge, "My claim");
  assert.equal(note.content, origin.quote);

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
  assert.deepEqual(readCanvasArtifactExcerpt(parsed.document.nodes[0]), origin);

  const markdown = buildCanvasMarkdown(parsed.document);
  assert.match(
    markdown,
    /\[Original report\]\(zotero:\/\/select\/groups\/123\/items\/EXCERPT1\)/,
  );
  assert.ok(markdown.includes(origin.revisionId));
  assert.ok(markdown.includes("`scatter` / `cohortB`"));

  const copied = parseSelection(
    serializeSelection(selectedDocument(parsed.document, [note.id])),
  )!;
  const pin = { ref: origin.ref, revisionId: origin.revisionId };
  assert.deepEqual(readCanvasArtifactPin(copied.nodes[0]), pin);
  const history = new CanvasDocumentHistory(() => {});
  history.commit(parsed.document);
  assert.deepEqual(history.artifactPins(), [pin]);
  assert.deepEqual(history.undo(empty), parsed.document);
  assert.deepEqual(history.redo(parsed.document), empty);
  assert.deepEqual(history.artifactPins(), [pin]);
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
