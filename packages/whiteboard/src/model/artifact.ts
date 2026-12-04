import type { CanvasNode, NoteNode, ZoteroLibraryRef } from "./academic";
import type { TextNode } from "./basic";
import type { CanvasPoint } from "./core";
import type { CanvasDocument } from "./document";

export interface CanvasArtifactRef {
  library: ZoteroLibraryRef;
  key: string;
}

export interface CanvasArtifactPreview {
  kind?: "image" | "file";
  revisionId: string;
  title: string;
  preview: string;
  sourceCount: number;
  unresolvedCount: number;
  ai?: boolean;
}

export interface CanvasArtifactPin {
  ref: CanvasArtifactRef;
  revisionId: string;
}

export interface CanvasArtifactCard {
  ref: CanvasArtifactRef;
  snapshot: CanvasArtifactPreview;
  pinned?: true;
}

export interface CanvasArtifactPlacement {
  nodeIds: string[];
  items: CanvasArtifactCard[];
  frameId?: string;
  nearNodeIds?: string[];
  position?: CanvasPoint;
}

export type CanvasPlacementResult =
  | { status: "placed" | "reused"; nodeIds: string[] }
  | {
      status: "failed";
      code:
        | "FRAME_NOT_FOUND"
        | "FRAME_FULL"
        | "SELECTION_CHANGED"
        | "CANVAS_CHANGED"
        | "READ_ONLY";
    };

export type CanvasArtifactAction =
  | { action: "open"; nodeId: string; generation: number }
  | {
      action: "pin";
      nodeId: string;
      generation: number;
      ref: CanvasArtifactRef;
      preview: CanvasArtifactPreview;
    }
  | { action: "create-slides"; generation: number }
  | { action: "add" | "import"; position: CanvasPoint; generation: number }
  | { action: "ask"; nodeIds: string[]; generation: number };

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
export const MAX_ARTIFACTS_PER_PLACEMENT = 32;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit;
}

function id(value: unknown): value is string {
  return text(value, 200) && value.length > 0;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function artifactRef(value: unknown): value is CanvasArtifactRef {
  const input = record(value);
  const library = record(input?.library);
  return Boolean(
    input &&
    Object.hasOwn(input, "key") &&
    /^[A-Z0-9]{8}$/.test(typeof input.key === "string" ? input.key : "") &&
    library &&
    Object.hasOwn(input, "library") &&
    Object.hasOwn(library, "type") &&
    (library.type === "user" ||
      (library.type === "group" &&
        Object.hasOwn(library, "groupID") &&
        count(library.groupID) &&
        library.groupID > 0)),
  );
}

export function artifactPreview(
  value: unknown,
): value is CanvasArtifactPreview {
  const input = record(value);
  return Boolean(
    input &&
    ["revisionId", "title", "preview", "sourceCount", "unresolvedCount"].every(
      (key) => Object.hasOwn(input, key),
    ) &&
    (input.kind === undefined ||
      input.kind === "image" ||
      input.kind === "file") &&
    id(input.revisionId) &&
    text(input.title, 512) &&
    text(input.preview, 800) &&
    count(input.sourceCount) &&
    count(input.unresolvedCount) &&
    (input.ai === undefined ||
      (Object.hasOwn(input, "ai") && typeof input.ai === "boolean")),
  );
}

export function artifactCard(value: unknown): value is CanvasArtifactCard {
  const input = record(value);
  return Boolean(
    input &&
    Object.hasOwn(input, "ref") &&
    artifactRef(input.ref) &&
    Object.hasOwn(input, "snapshot") &&
    artifactPreview(input.snapshot) &&
    (input.pinned === undefined ||
      (Object.hasOwn(input, "pinned") && input.pinned === true)),
  );
}

function bamboo(extensions: CanvasNode["extensions"]) {
  return record(extensions?.bamboo);
}

export function readCanvasArtifact(
  node: CanvasNode,
): CanvasArtifactCard | undefined {
  if (node.kind !== "text") return;
  const value = bamboo(node.extensions)?.artifact;
  if (artifactCard(value)) return value;
}

/** Older snapshots lack a kind and need the attachment to identify their format. */
export function displayedArtifactPreview(
  card: CanvasArtifactCard,
  latest?: CanvasArtifactPreview,
) {
  if (!latest && !card.snapshot.kind) return;
  return (!card.pinned && latest) || card.snapshot;
}

export type CanvasArtifactPreviews = ReadonlyMap<string, CanvasArtifactPreview>;

function artifactPreviewText(preview: CanvasArtifactPreview) {
  return [preview.title, preview.preview].filter(Boolean).join("\n\n");
}

export function canvasTextNodeTitle(
  node: TextNode,
  previews?: CanvasArtifactPreviews,
) {
  const card = readCanvasArtifact(node);
  if (!card) return node.data.title;
  const display = displayedArtifactPreview(
    card,
    previews?.get(canvasArtifactIdentity(card.ref)),
  );
  return display ? artifactPreviewText(display) : "";
}

function portableArtifactRef({
  key,
  library,
}: CanvasArtifactRef): CanvasArtifactRef {
  return {
    key,
    library:
      library.type === "group"
        ? { type: library.type, groupID: library.groupID }
        : { type: library.type },
  };
}

export function readCanvasArtifactPin(
  node: CanvasNode,
): CanvasArtifactPin | undefined {
  const card = readCanvasArtifact(node);
  if (card?.pinned)
    return {
      ref: portableArtifactRef(card.ref),
      revisionId: card.snapshot.revisionId,
    };
}

export function hasUnrecognizedCanvasArtifactSource(node: CanvasNode): boolean {
  const value = node.extensions?.bamboo;
  if (value === undefined) return false;
  const extension = record(value);
  return (
    !extension ||
    (Object.hasOwn(extension, "artifact") && !readCanvasArtifact(node))
  );
}

export function updateCanvasArtifact(
  node: TextNode,
  card: CanvasArtifactCard,
): TextNode {
  return {
    ...node,
    data: {
      title: artifactPreviewText(card.snapshot),
    },
    extensions: {
      ...node.extensions,
      bamboo: { ...bamboo(node.extensions), artifact: card },
    },
  };
}

export function canvasArtifactIdentity(ref: CanvasArtifactRef): string {
  return ref.library.type === "user"
    ? `user:${ref.key}`
    : `group:${ref.library.groupID}:${ref.key}`;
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
  options: Pick<
    CanvasArtifactPlacement,
    "frameId" | "nearNodeIds" | "position"
  >,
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

export function applyCanvasArtifactPlacement(
  document: CanvasDocument,
  input: CanvasArtifactPlacement,
): { result: CanvasPlacementResult; nodes?: TextNode[] } {
  if (canvasContextNodes(document, input.nodeIds).length) {
    return { result: { status: "reused", nodeIds: input.nodeIds } };
  }
  const positions = findCanvasPlacementPositions(
    document,
    input.items.length,
    input,
  );
  if (!Array.isArray(positions)) return { result: positions };

  const frameId =
    input.frameId ?? canvasPlacementFrameId(document, input.nearNodeIds);
  const nodes = input.items.map((item, index): TextNode => {
    const base = {
      id: input.nodeIds[index],
      width: WIDTH,
      height: HEIGHT,
      position: positions[index],
      ...(frameId ? { frameId } : {}),
    };
    return updateCanvasArtifact(
      { ...base, kind: "text", data: { title: "" } },
      item,
    );
  });
  return { nodes, result: { status: "placed", nodeIds: input.nodeIds } };
}
