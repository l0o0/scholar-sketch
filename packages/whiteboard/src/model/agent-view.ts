import {
  isAgentPointer,
  type AgentPointer,
} from "../../../../src/agent-pointer";
import { NOTE_TYPES } from "./academic";
import {
  CANVAS_DRAFT_LIMIT,
  type CanvasAgentPreview,
} from "./agent-operations";

export interface CanvasAgentPresence {
  sessionId: string;
  sequence: number;
  state: "working" | "blocked" | "done" | "error";
  pointer?: AgentPointer;
  label: string;
  followLabel: string;
  pauseLabel: string;
  resumeLabel: string;
  questionLabel?: string;
  dirty: boolean;
  stopLabel: string;
  dismissLabel: string;
  progress?: number;
  target: string[];
  ghosts: CanvasAgentPreview["nodes"];
}

export function isCanvasAgentPresence(
  value: unknown,
): value is CanvasAgentPresence | null {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  const labels = [
    "sessionId",
    "label",
    "followLabel",
    "pauseLabel",
    "resumeLabel",
    "stopLabel",
    "dismissLabel",
  ];
  if (
    !Object.keys(p).every((k) =>
      [
        ...labels,
        "pointer",
        "dirty",
        "questionLabel",
        "sequence",
        "state",
        "progress",
        "target",
        "ghosts",
      ].includes(k),
    )
  )
    return false;
  return (
    labels.every((k) => typeof p[k] === "string") &&
    typeof p.dirty === "boolean" &&
    (p.pointer === undefined || isAgentPointer(p.pointer)) &&
    (p.questionLabel === undefined || typeof p.questionLabel === "string") &&
    Number.isSafeInteger(p.sequence) &&
    ["working", "blocked", "done", "error"].some((s) => s === p.state) &&
    (p.progress === undefined ||
      (typeof p.progress === "number" &&
        Number.isInteger(p.progress) &&
        p.progress >= 0 &&
        p.progress <= 100)) &&
    Array.isArray(p.target) &&
    p.target.every((id) => typeof id === "string") &&
    Array.isArray(p.ghosts) &&
    p.ghosts.every(
      (box) =>
        box &&
        typeof box === "object" &&
        Object.keys(box).every((key) =>
          [
            "id",
            "x",
            "y",
            "width",
            "height",
            "draft",
            "endpointOnly",
            "outgoing",
          ].includes(key),
        ) &&
        (box.endpointOnly === undefined || box.endpointOnly === true) &&
        (box.outgoing === undefined ||
          (Array.isArray(box.outgoing) &&
            box.outgoing.length <= 64 &&
            box.outgoing.every(
              (id: unknown) =>
                typeof id === "string" && id.length > 0 && id !== box.id,
            ))) &&
        (box.draft === undefined ||
          (box.draft &&
            typeof box.draft === "object" &&
            Object.keys(box.draft).every(
              (key) => key === "text" || key === "type",
            ) &&
            NOTE_TYPES.includes(box.draft.type) &&
            typeof box.draft.text === "string" &&
            box.draft.text.length <= CANVAS_DRAFT_LIMIT)) &&
        typeof box.id === "string" &&
        box.id.length > 0 &&
        box.width > 0 &&
        box.height > 0 &&
        ["x", "y", "width", "height"].every((k) => Number.isFinite(box[k])),
    )
  );
}
