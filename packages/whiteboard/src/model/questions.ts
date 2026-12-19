import type { CanvasNode, NoteNode } from "./academic";
import type { CanvasPoint } from "./core";
import type { CanvasDocument } from "./document";

export type CanvasPlacementResult =
  | {
      status: "placed";
      nodeIds: string[];
      transaction?: { rev: number; document: CanvasDocument };
    }
  | {
      status: "failed";
      code:
        | "FRAME_NOT_FOUND"
        | "FRAME_FULL"
        | "SELECTION_CHANGED"
        | "CANVAS_CHANGED"
        | "READ_ONLY";
    };

export type CanvasCardAction =
  | { action: "create-slides"; generation: number }
  | { action: "ask"; nodeIds: string[]; generation: number }
  | { action: "save-as-note"; nodeId: string; generation: number };

export interface CanvasQuestion {
  id: string;
  question: string;
  nodeIds: string[];
}

const WIDTH = 238;
const HEIGHT = 126;
const GAP = 20;
// The Frame title row and padding occupy the top of the content area.
const FRAME_TITLE_INSET = 36;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function bamboo(extensions: CanvasNode["extensions"]) {
  return record(extensions?.bamboo);
}

export function readCanvasQuestion(
  node: CanvasNode,
): CanvasQuestion | undefined {
  if (
    node.kind !== "note" ||
    node.noteType !== "question" ||
    !node.content.trim()
  )
    return;
  const nodeIds = bamboo(node.extensions)?.artifactQuestion;
  if (
    Array.isArray(nodeIds) &&
    nodeIds.length > 0 &&
    nodeIds.length <= 100 &&
    nodeIds.every((id) => typeof id === "string" && id.length > 0)
  )
    return { id: node.id, question: node.content, nodeIds };
}

export function canvasQuestionNode(
  id: string,
  question: string,
  nodeIds: string[],
  position: CanvasPoint,
  frameId?: string,
): NoteNode {
  return {
    id,
    kind: "note",
    noteType: "question",
    content: question,
    position,
    ...(frameId ? { frameId } : {}),
    width: WIDTH,
    height: HEIGHT,
    extensions: { bamboo: { artifactQuestion: nodeIds } },
  };
}

export function canvasContextNodes(
  document: CanvasDocument,
  nodeIds: readonly string[],
) {
  const requested = new Set(nodeIds);
  return document.nodes.filter((node) => requested.has(node.id));
}

export function canvasPlacementFrameId(
  document: CanvasDocument,
  nearNodeIds: readonly string[] = [],
): string | undefined {
  const nearby = canvasContextNodes(document, nearNodeIds);
  const first = nearby[0];
  if (!first || first.kind === "frame" || !first.frameId) return undefined;
  const frameId = first.frameId;
  if (
    nearby.every((node) => node.kind !== "frame" && node.frameId === frameId) &&
    document.nodes.some((node) => node.kind === "frame" && node.id === frameId)
  )
    return frameId;
}

export function findCanvasPlacementPositions(
  document: CanvasDocument,
  count: number,
  options: { frameId?: string; nearNodeIds?: string[]; position?: CanvasPoint },
): CanvasPoint[] | CanvasPlacementResult {
  const frameId =
    options.frameId ?? canvasPlacementFrameId(document, options.nearNodeIds);
  const frame = frameId
    ? document.nodes.find(
        (node) => node.kind === "frame" && node.id === frameId,
      )
    : undefined;
  if (options.frameId && !frame)
    return { status: "failed", code: "FRAME_NOT_FOUND" };

  const nearby = canvasContextNodes(document, options.nearNodeIds ?? []);
  if (options.nearNodeIds && nearby.length !== options.nearNodeIds.length)
    return { status: "failed", code: "SELECTION_CHANGED" };

  const right = (nodes: CanvasNode[]) =>
    nodes.reduce(
      (x, node) => Math.max(x, node.position.x + node.width),
      -Infinity,
    );
  const top = (nodes: CanvasNode[]) =>
    nodes.reduce((y, node) => Math.min(y, node.position.y), Infinity);
  const origin = frame
    ? { x: frame.position.x + GAP, y: frame.position.y + FRAME_TITLE_INSET }
    : (options.position ??
      (nearby.length
        ? { x: right(nearby) + GAP, y: top(nearby) }
        : document.nodes.length
          ? { x: right(document.nodes) + GAP, y: top(document.nodes) }
          : { x: 40, y: 40 }));
  const added: Array<{ position: CanvasPoint; width: number; height: number }> =
    [];
  const obstacleAt = (x: number, y: number) => {
    const intersects = (node: {
      position: CanvasPoint;
      width: number;
      height: number;
    }) =>
      x < node.position.x + node.width + GAP &&
      x + WIDTH + GAP > node.position.x &&
      y < node.position.y + node.height + GAP &&
      y + HEIGHT + GAP > node.position.y;
    return (
      document.nodes.find(
        (node) => node.id !== frame?.id && intersects(node),
      ) ?? added.find(intersects)
    );
  };

  const positions: CanvasPoint[] = [];
  if (!frame) {
    // A requested point can be occupied. Jump beyond existing geometry instead
    // of searching an arbitrarily large occupied canvas.
    const x = Array.from({ length: count }, (_, index) =>
      obstacleAt(
        origin.x + (index % 3) * (WIDTH + GAP),
        origin.y + Math.floor(index / 3) * (HEIGHT + GAP),
      ),
    ).some(Boolean)
      ? Math.max(origin.x, right(document.nodes) + GAP)
      : origin.x;
    return Array.from({ length: count }, (_, index) => ({
      x: x + (index % 3) * (WIDTH + GAP),
      y: origin.y + Math.floor(index / 3) * (HEIGHT + GAP),
    }));
  }
  const innerRight = frame.position.x + frame.width - GAP;
  const innerBottom = frame.position.y + frame.height - GAP;
  if (origin.x + WIDTH > innerRight)
    return { status: "failed", code: "FRAME_FULL" };

  for (let y = origin.y; y + HEIGHT <= innerBottom;) {
    const previousCount = positions.length;
    let bottom = Infinity;
    for (let x = origin.x; x + WIDTH <= innerRight;) {
      const obstacle = obstacleAt(x, y);
      if (obstacle) {
        bottom = Math.min(bottom, obstacle.position.y + obstacle.height + GAP);
      } else {
        const position = { x, y };
        positions.push(position);
        added.push({ position, width: WIDTH, height: HEIGHT });
        if (positions.length === count) return positions;
      }
      // Jump over occupied space. Search should remain bounded even for a
      // frame or obstacle imported with very large geometry.
      const nextX = obstacle
        ? Math.max(x + 1, obstacle.position.x + obstacle.width + GAP)
        : x + WIDTH + GAP;
      if (nextX <= x) break;
      x = nextX;
    }
    const nextY =
      positions.length === previousCount
        ? Math.max(y + 1, bottom)
        : Math.min(bottom, y + HEIGHT + GAP);
    if (nextY <= y || !Number.isFinite(nextY)) break;
    y = nextY;
  }
  return { status: "failed", code: "FRAME_FULL" };
}
