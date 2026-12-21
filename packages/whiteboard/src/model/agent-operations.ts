import {
  createAcademicNode,
  NOTE_TYPES,
  type CanvasNode,
  type NoteType,
} from "./academic";
import { arrangeAgentNotes } from "./agent-layout";
import {
  canvasAssetReferences,
  canvasMarkdownAssets,
  canvasMarkdownImages,
} from "./asset-references";
import { hasOpaqueCanvasNode } from "./canvas-file";
import type { AcademicRelation } from "./connection";
import type { CanvasDocument } from "./document";

type Size = { width?: number; height?: number };
type Box = { x: number; y: number } & Size;
export type CanvasAgentOperation =
  | ({
      op: "addNote";
      id: string;
      content: string;
      noteType?: NoteType;
    } & Size &
      (
        | { x: number; y: number; frameId?: string }
        | { x?: never; y?: never; frameId?: never }
      ))
  | { op: "updateNote"; id: string; content: string; noteType?: NoteType }
  | ({ op: "addFrame"; id: string; title: string } & Box)
  | { op: "moveNodes"; nodeIds: string[]; dx: number; dy: number }
  | {
      op: "addConnection";
      id: string;
      source: string;
      target: string;
      label?: string;
      relation?: AcademicRelation;
    }
  | { op: "removeConnection"; id: string };
export const CANVAS_DRAFT_LIMIT = 240;

export interface CanvasAgentPreview {
  kind: "canvas";
  nodes: Array<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    outgoing?: string[];
    endpointOnly?: true;
    draft?: { type: NoteType; text: string };
  }>;
  affectedNodeIds: string[];
}

const id = { type: "string", minLength: 1, maxLength: 128 };
const number = { type: "number", minimum: -1e7, maximum: 1e7 };
const size = { type: "number", exclusiveMinimum: 0, maximum: 1e5 };
const box = { x: number, y: number, width: size, height: size };
const content = { type: "string", maxLength: 24000 };
const title = { type: "string", maxLength: 240 };
const noteType = { enum: NOTE_TYPES };
const relation = {
  enum: ["related", "supports", "contradicts"] satisfies AcademicRelation[],
};
const shape = (
  op: string,
  properties: Record<string, object>,
  required: string[],
) => ({
  type: "object",
  properties: { op: { const: op }, ...properties },
  required: ["op", ...required],
  additionalProperties: false,
});
const note = { id, content, noteType, width: size, height: size };
const automaticNote = shape("addNote", note, ["id", "content"]);
const shapes = {
  addNote: shape("addNote", { ...note, frameId: id, x: number, y: number }, [
    "id",
    "content",
    "x",
    "y",
  ]),
  updateNote: shape("updateNote", { id, content, noteType }, ["id", "content"]),
  addFrame: shape("addFrame", { id, title, ...box }, ["id", "title", "x", "y"]),
  moveNodes: shape(
    "moveNodes",
    {
      nodeIds: {
        type: "array",
        items: id,
        minItems: 1,
        maxItems: 64,
        uniqueItems: true,
      },
      dx: number,
      dy: number,
    },
    ["nodeIds", "dx", "dy"],
  ),
  addConnection: shape(
    "addConnection",
    { id, source: id, target: id, label: title, relation },
    ["id", "source", "target"],
  ),
  removeConnection: shape("removeConnection", { id }, ["id"]),
};
export const canvasOperationSchema = {
  oneOf: [automaticNote, ...Object.values(shapes)],
};
const validId = (v: unknown) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= id.maxLength;
const validNumber = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= number.maximum;
export function isCanvasOperations(
  value: unknown,
): value is CanvasAgentOperation[] {
  if (!Array.isArray(value) || !value.length || value.length > 64) return false;
  return value.every((candidate: unknown) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      return false;
    const op = candidate as Record<string, unknown>;
    if (typeof op.op !== "string" || !Object.hasOwn(shapes, op.op))
      return false;
    const schema =
      op.op === "addNote" && !Object.hasOwn(op, "x")
        ? automaticNote
        : shapes[op.op as keyof typeof shapes];
    if (!schema.required.every((k) => Object.hasOwn(op, k))) return false;
    return Object.entries(op).every(([k, v]) => {
      if (!Object.hasOwn(schema.properties, k)) return false;
      switch (k) {
        case "op":
          return true;
        case "nodeIds":
          return (
            Array.isArray(v) &&
            v.length > 0 &&
            v.length <= 64 &&
            v.every(validId) &&
            new Set(v).size === v.length
          );
        case "id":
        case "frameId":
        case "source":
        case "target":
          return validId(v);
        case "x":
        case "y":
        case "dx":
        case "dy":
          return validNumber(v);
        case "width":
        case "height":
          return typeof v === "number" && v > 0 && v <= size.maximum;
        case "title":
        case "label":
          return typeof v === "string" && v.length <= title.maxLength;
        case "content":
          return typeof v === "string" && v.length <= content.maxLength;
        case "noteType":
          return NOTE_TYPES.some((t) => t === v);
        case "relation":
          return relation.enum.some((r) => r === v);
        default:
          return false;
      }
    });
  });
}

export class CanvasOperationError extends Error {}

/** Apply to fresh maps, leaving the input and its extension records untouched even on error. */
export function applyCanvasOperations(
  document: CanvasDocument,
  operations: CanvasAgentOperation[],
) {
  const nodes = new Map(document.nodes.map((n) => [n.id, n]));
  const connections = new Map(document.connections.map((c) => [c.id, c]));
  const createdNodeIds: string[] = [];
  const autoNoteHeights = new Map<string, number | undefined>();
  const addedEdges = new Set<string>();
  const affected = new Set<string>();
  let assets: Set<string> | undefined;
  function writable(id: string): CanvasNode {
    const node = nodes.get(id);
    if (!node || hasOpaqueCanvasNode(node))
      throw new CanvasOperationError("Unknown or opaque canvas node");
    return node;
  }
  function requireNew(id: string) {
    if (nodes.has(id) || connections.has(id))
      throw new CanvasOperationError("Canvas ID already exists");
  }
  function checkContent(value: string, previous = "") {
    const references = [
      ...canvasMarkdownImages(value),
      ...canvasMarkdownAssets(value),
    ];
    if (!references.length) return;
    const availableAssets = (assets ??= new Set(
      canvasAssetReferences(document),
    ));
    const originalImages = new Set(
      canvasMarkdownImages(previous).map((r) => r.path),
    );
    if (
      references.some(
        ({ path }) => !availableAssets.has(path) && !originalImages.has(path),
      )
    )
      throw new CanvasOperationError(
        "Canvas note references an unregistered asset",
      );
  }
  for (const op of operations) {
    switch (op.op) {
      case "addNote":
      case "addFrame": {
        requireNew(op.id);
        if (op.op === "addFrame") {
          nodes.set(op.id, {
            id: op.id,
            kind: "frame",
            title: op.title,
            position: { x: op.x, y: op.y },
            width: op.width ?? 640,
            height: op.height ?? 400,
          });
        } else {
          if (op.frameId && writable(op.frameId).kind !== "frame")
            throw new CanvasOperationError("Expected a canvas frame");
          checkContent(op.content);
          const manual = op.x !== undefined;
          const card = createAcademicNode(
            "note",
            manual ? { x: op.x, y: op.y } : { x: 0, y: 0 },
            op.id,
            {
              content: op.content,
              noteType: op.noteType ?? "note",
              width: op.width ?? (manual ? 240 : undefined),
              height: op.height ?? (manual ? 144 : undefined),
            },
          );
          if (op.frameId) card.frameId = op.frameId;
          if (!manual) autoNoteHeights.set(op.id, op.height);
          nodes.set(op.id, card);
        }
        createdNodeIds.push(op.id);
        affected.add(op.id);
        break;
      }
      case "updateNote": {
        const node = writable(op.id);
        if (node.kind !== "note")
          throw new CanvasOperationError("Expected a canvas note");
        checkContent(op.content, node.content);
        nodes.set(op.id, {
          ...node,
          content: op.content,
          ...(op.noteType ? { noteType: op.noteType } : {}),
        });
        affected.add(op.id);
        break;
      }
      case "moveNodes": {
        const moved = new Set(op.nodeIds);
        for (const id of op.nodeIds) {
          if (writable(id).kind === "frame")
            for (const node of nodes.values())
              if (node.kind !== "frame" && node.frameId === id)
                moved.add(node.id);
        }
        for (const id of moved) {
          if (autoNoteHeights.has(id))
            throw new CanvasOperationError(
              "Specify x and y to move a new note in the same batch",
            );
          const node = writable(id);
          const position = {
            x: node.position.x + op.dx,
            y: node.position.y + op.dy,
          };
          if (!validNumber(position.x) || !validNumber(position.y))
            throw new CanvasOperationError("Canvas position out of range");
          nodes.set(id, { ...node, position });
          affected.add(id);
        }
        break;
      }
      case "addConnection":
        requireNew(op.id);
        writable(op.source);
        writable(op.target);
        if (op.source === op.target)
          throw new CanvasOperationError("A connection needs distinct nodes");
        connections.set(op.id, {
          id: op.id,
          ...(op.relation
            ? { kind: "academic", relation: op.relation }
            : { kind: "basic" }),
          source: op.source,
          target: op.target,
          ...(op.label ? { label: op.label } : {}),
        });
        affected.add(op.source);
        affected.add(op.target);
        addedEdges.add(op.id);
        break;
      case "removeConnection": {
        const edge = connections.get(op.id);
        if (!edge) throw new CanvasOperationError("Unknown canvas connection");
        writable(edge.source);
        writable(edge.target);
        connections.delete(op.id);
        addedEdges.delete(op.id);
        affected.add(edge.source);
        affected.add(edge.target);
        break;
      }
    }
  }
  // Resolve only after all explicit placements, moves and connections are known.
  if (autoNoteHeights.size) {
    for (const card of arrangeAgentNotes(
      nodes,
      connections.values(),
      autoNoteHeights,
    )) {
      if (!validNumber(card.position.x) || !validNumber(card.position.y))
        throw new CanvasOperationError("Canvas position out of range");
      nodes.set(card.id, card);
    }
  }
  const affectedNodeIds = [...affected];
  const preview: CanvasAgentPreview = {
    kind: "canvas",
    affectedNodeIds,
    nodes: affectedNodeIds.map((id) => {
      const node = nodes.get(id)!;
      return { id, ...node.position, width: node.width, height: node.height };
    }),
  };
  if (addedEdges.size) {
    const boxes = new Map(preview.nodes.map((box) => [box.id, box]));
    const endpoints = new Set<string>();
    for (const id of addedEdges) {
      const { source, target } = connections.get(id)!;
      (boxes.get(source)!.outgoing ??= []).push(target);
      endpoints.add(source);
      endpoints.add(target);
    }
    // Edits replace nodes, connections keep them. Keep unmodified endpoints
    // in the camera bounds without drawing over the cards already on screen.
    for (const node of document.nodes) {
      if (endpoints.has(node.id) && node === nodes.get(node.id))
        boxes.get(node.id)!.endpointOnly = true;
    }
  }
  return {
    document: {
      ...document,
      nodes: [...nodes.values()],
      connections: [...connections.values()],
    },
    createdNodeIds,
    affectedNodeIds,
    preview,
  };
}
