import type {
  AgentActivityTarget,
  AgentStatusInput,
} from "../agent-edit-activity";
import {
  array,
  hashId,
  id,
  invalid,
  positiveID,
  record,
  text,
  unique,
} from "../research-package/schema";
import { parseCollabSource } from "../markdown/collab-model";
import type { ArtifactTargetKind } from "../research-package/target";

function progress(value: unknown) {
  if (value === undefined) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 100
  )
    invalid("agent progress");
  return value;
}

export function previewStep(input: Record<string, unknown>) {
  return {
    progress: progress(input.progress),
    stepTitle:
      input.stepTitle === undefined
        ? undefined
        : text(input.stepTitle, "agent step", 120),
  };
}

function parseTarget(
  value: unknown,
  type: ArtifactTargetKind,
): AgentActivityTarget | undefined {
  if (value === undefined) return undefined;
  if (type === "container") invalid("container activity target");
  if (type === "markdown") {
    const { from, to } = record(
      value,
      ["from", "to"],
      "Markdown activity target",
    );
    if (
      typeof from !== "number" ||
      typeof to !== "number" ||
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      from < 0 ||
      to < from
    )
      invalid("Markdown activity range");
    return { from, to };
  }
  if (type === "slides") {
    const { slideId, blockId } = record(
      value,
      ["slideId", "blockId"],
      "slide activity target",
    );
    return {
      slideId: id(slideId, "slide ID"),
      ...(blockId === undefined ? {} : { blockId: id(blockId, "block ID") }),
    };
  }
  const { nodeIds, frameId } = record(
    value,
    ["nodeIds", "frameId"],
    "canvas activity target",
  );
  if (nodeIds === undefined && frameId === undefined)
    invalid("canvas activity target");
  const nodes =
    nodeIds === undefined
      ? undefined
      : unique(
          array(nodeIds, "canvas nodes", 64).map((v) =>
            text(v, "canvas node ID", 128),
          ),
          (v) => v,
          "canvas node IDs",
        );
  if (nodes && !nodes.length) invalid("canvas activity nodes");
  return {
    ...(nodes ? { nodeIds: nodes } : {}),
    ...(frameId === undefined
      ? {}
      : { frameId: text(frameId, "canvas frame ID", 128) }),
  };
}

export function parseAgentStatus(
  input: Record<string, unknown>,
  type: ArtifactTargetKind,
): AgentStatusInput {
  const source = parseCollabSource(input.source);
  const { state, kind } = input;
  if (
    state !== "working" &&
    state !== "blocked" &&
    state !== "done" &&
    state !== "error" &&
    state !== "clear"
  )
    invalid("agent state");
  if (
    kind !== undefined &&
    kind !== "permission" &&
    kind !== "question" &&
    kind !== "auth"
  )
    invalid("blocked reason");
  if (kind !== undefined && state !== "blocked") invalid("blocked reason");
  if (
    input.progress !== undefined &&
    state !== "working" &&
    state !== "blocked"
  )
    invalid("progress for this state");
  if (
    state === "clear" &&
    (input.title !== undefined ||
      input.message !== undefined ||
      input.target !== undefined)
  )
    invalid("clear status");
  return {
    agent: source.agent,
    sessionId: source.sessionId,
    sequence: positiveID(input.sequence, "agent sequence"),
    state,
    kind,
    expectedRevision:
      input.expectedRevision === undefined
        ? undefined
        : hashId(input.expectedRevision, "expected revision"),
    progress: progress(input.progress),
    title:
      input.title === undefined
        ? undefined
        : text(input.title, "agent title", 120),
    message:
      input.message === undefined
        ? undefined
        : text(input.message, "agent message", 400),
    target: parseTarget(input.target, type),
  };
}
