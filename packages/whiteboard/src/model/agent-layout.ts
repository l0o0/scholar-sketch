import {
  canvasNodeTextDefaults,
  getNoteType,
  type CanvasNode,
  type NoteNode,
} from "./academic";
import type { CanvasConnection } from "./connection";
import { wrappedTextLines } from "./text-layout";

const gapX = 88;
const gapY = 32;
const lane = { question: 0, evidence: 1, note: 1, claim: 2, summary: 3 };

function readingHeight(note: NoteNode) {
  // Estimate a short excerpt without measuring the DOM. Longer notes scroll.
  const text = note.content
    .slice(0, 320)
    .replace(/\]\((?:zotero|https?):\/\/[^)]*(?:\)|$)/gi, "]");
  const lines = wrappedTextLines(
    text,
    note.width - 32,
    canvasNodeTextDefaults("note").fontSize,
  );
  const shortCard =
    getNoteType(note) !== "note" &&
    lines.length <= 2 &&
    !/[\r\n]|^\s*#|!\[/.test(note.content);
  return shortCard
    ? 112
    : Math.max(note.height, 52 + Math.min(10, lines.length) * 20);
}

/** Lay out only new, unframed notes. Resolve against final geometry, never the live viewport. */
export function arrangeAgentNotes(
  nodes: ReadonlyMap<string, CanvasNode>,
  connections: Iterable<CanvasConnection>,
  autoNoteHeights: ReadonlyMap<string, number | undefined>,
) {
  const fixed: CanvasNode[] = [];
  const lanes: NoteNode[][] = [[], [], [], []];
  for (const node of nodes.values()) {
    if (!autoNoteHeights.has(node.id)) fixed.push(node);
    else if (node.kind === "note") {
      const height = autoNoteHeights.get(node.id) ?? readingHeight(node);
      lanes[lane[getNoteType(node)]].push({ ...node, height });
    }
  }

  const maxRows = Math.max(3, Math.ceil(Math.sqrt(autoNoteHeights.size)));
  const columns = [];
  for (const notes of lanes) {
    for (let i = 0; i < notes.length; i += maxRows) {
      const cards = notes.slice(i, i + maxRows);
      const width = Math.max(...cards.map((n) => n.width));
      const height = cards.reduce((sum, n) => sum + n.height + gapY, -gapY);
      columns.push({ cards, width, height });
    }
  }
  const width = columns.reduce(
    (sum, column) => sum + column.width + gapX,
    -gapX,
  );
  const height = Math.max(...columns.map((c) => c.height));

  // Stay close to linked material even when unrelated cards are far away.
  const linked = new Set<string>();
  for (const { source, target } of connections) {
    if (autoNoteHeights.has(source)) linked.add(target);
    if (autoNoteHeights.has(target)) linked.add(source);
  }
  const anchors = fixed.filter((n) => linked.has(n.id));
  const reference = anchors.length ? anchors : fixed;
  let x = 64,
    top = 96;
  if (reference.length) {
    x =
      reference.reduce(
        (right, n) => Math.max(right, n.position.x + n.width),
        -Infinity,
      ) + gapX;
    top = reference.reduce((y, n) => Math.min(y, n.position.y), Infinity);
    if (anchors.length) {
      const bottom = anchors.reduce(
        (y, n) => Math.max(y, n.position.y + n.height),
        -Infinity,
      );
      top += (bottom - top - height) / 2;
      // Sweep the entire block down together, including space between its columns.
      const obstacles = fixed.filter(
        (n) =>
          n.position.x + n.width + gapY > x && n.position.x < x + width + gapY,
      );
      for (const n of obstacles.sort((a, b) => a.position.y - b.position.y)) {
        if (n.position.y >= top + height + gapY) break;
        top = Math.max(top, n.position.y + n.height + gapY);
      }
    }
  }
  const placed: NoteNode[] = [];
  for (const column of columns) {
    let y = top + (height - column.height) / 2;
    for (const card of column.cards) {
      placed.push({ ...card, position: { x, y } });
      y += card.height + gapY;
    }
    x += column.width + gapX;
  }
  return placed;
}
