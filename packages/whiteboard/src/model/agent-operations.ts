import { NOTE_TYPES, type CanvasNode, type NoteType } from "./academic";
import {
  canvasAssetReferences,
  canvasMarkdownAssets,
  canvasMarkdownImages,
} from "./asset-references";
import { hasOpaqueCanvasNode } from "./canvas-file";
import type { CanvasDocument } from "./document";

type Box = { x: number; y: number; width?: number; height?: number };
export type CanvasAgentOperation =
  | ({
      op: "addNote";
      id: string;
      content: string;
      noteType?: NoteType;
      frameId?: string;
    } & Box)
  | { op: "updateNote"; id: string; content: string; noteType?: NoteType }
  | ({ op: "addFrame"; id: string; title: string } & Box)
  | { op: "moveNodes"; nodeIds: string[]; dx: number; dy: number }
  | {
      op: "addConnection";
      id: string;
      source: string;
      target: string;
      label?: string;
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
const shapes = {
  addNote: shape("addNote", { id, content, noteType, frameId: id, ...box }, [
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
    { id, source: id, target: id, label: title },
    ["id", "source", "target"],
  ),
  removeConnection: shape("removeConnection", { id }, ["id"]),
};
export const canvasOperationSchema = { oneOf: Object.values(shapes) };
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
    const schema = shapes[op.op as keyof typeof shapes];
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
        const frame = op.op === "addFrame";
        const geometry = {
          id: op.id,
          position: { x: op.x, y: op.y },
          width: op.width ?? (frame ? 640 : 240),
          height: op.height ?? (frame ? 400 : 144),
        };
        if (frame)
          nodes.set(op.id, { ...geometry, kind: "frame", title: op.title });
        else {
          if (op.frameId && writable(op.frameId).kind !== "frame")
            throw new CanvasOperationError("Expected a canvas frame");
          checkContent(op.content);
          nodes.set(op.id, {
            ...geometry,
            kind: "note",
            content: op.content,
            noteType: op.noteType ?? "note",
            ...(op.frameId ? { frameId: op.frameId } : {}),
          });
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
          kind: "basic",
          source: op.source,
          target: op.target,
          ...(op.label ? { label: op.label } : {}),
        });
        affected.add(op.source);
        affected.add(op.target);
        break;
      case "removeConnection": {
        const edge = connections.get(op.id);
        if (!edge) throw new CanvasOperationError("Unknown canvas connection");
        writable(edge.source);
        writable(edge.target);
        connections.delete(op.id);
        affected.add(edge.source);
        affected.add(edge.target);
        break;
      }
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
