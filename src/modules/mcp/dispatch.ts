import {
  publishAgentStatus,
  withAgentActivityRead,
} from "../agent-edit-activity";
import { runCanvasAgentTool } from "./canvas-edits";
import { parseAgentStatus } from "./status";
import { requestAttachmentSync } from "../attachment-sync";
import { getCapabilities } from "../collaboration-api";
import { itemForRef, requireEditable } from "../research-package/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  record,
  text,
} from "../research-package/schema";
import { readCollabContent } from "../markdown/collab-storage";
import { reviewRevision } from "../markdown/review-model";
import { parseCollabSource } from "../markdown/collab-model";
import { reviewService } from "../markdown/review";
import { assertCleanEditors } from "../markdown/live-editors";
import { parseSlidePoint } from "../slides/schema";
import { slidesReview } from "../slides/review";
import { slidesApi } from "../slides/api";
import { canvasFileHash } from "../whiteboard/file-io";
import { canvasApi } from "../whiteboard/api";
import { grantCoversItem, mcpTargetForItem } from "./target-access";
import {
  targetFromURI,
  targetURI,
  type ArtifactTarget,
} from "../research-package/target";
import type { McpGrant } from "./contract";
import { mcpTools, registeredTool, type McpToolName } from "./tools";
import { mcpFeedback } from "./feedback";
import { writeResearchTool } from "./writes";

function refused(
  code: "SCOPE_DENIED" | "TARGET_UNAVAILABLE" | "REVISION_CONFLICT",
): never {
  if (code === "TARGET_UNAVAILABLE")
    throw new ArtifactError(code, "The authorized target is unavailable");
  throw Object.assign(new Error(code), { code });
}
async function authorizedItem(grant: McpGrant, target: ArtifactTarget) {
  const item = await itemForRef(target.ref);
  if (!item || !grantCoversItem(grant, target, item))
    refused("TARGET_UNAVAILABLE");
  return item;
}
async function children(parent: Zotero.Item) {
  const children = await Zotero.Items.getAsync(parent.getAttachments());
  return children.flatMap((item) => {
    const target = mcpTargetForItem(item);
    return target && item.parentItemID === parent.id ? [{ target, item }] : [];
  });
}
function resource(target: ArtifactTarget, item: Zotero.Item) {
  return {
    uri: targetURI(target),
    name: String(item.getField("title") || target.ref.key),
    mimeType: "application/json",
  };
}
export async function mcpCatalog(grant: McpGrant) {
  const candidates = new Map<
    string,
    { target: ArtifactTarget; item: Zotero.Item }
  >();
  for (const target of grant.targets) {
    const item = await itemForRef(target.ref);
    if (!item || !grantCoversItem(grant, target, item)) continue;
    candidates.set(targetURI(target), { target, item });
    if (target.kind === "container")
      for (const child of await children(item))
        candidates.set(targetURI(child.target), child);
  }
  const visible = [...candidates.values()].filter(({ target, item }) =>
    grantCoversItem(grant, target, item),
  );
  const kinds = new Set(visible.map(({ target }) => target.kind));
  const tools = Object.entries(mcpTools).flatMap(([name, tool]) =>
    grant.scopes.includes(tool.scope) &&
    (!tool.kinds.length || tool.kinds.some((kind) => kinds.has(kind)))
      ? [{ name, description: tool.description, inputSchema: tool.inputSchema }]
      : [],
  );
  return {
    tools,
    resources: visible.map(({ target, item }) => resource(target, item)),
  };
}

function argText(value: unknown, key: string) {
  return text(value, key, 16384);
}
function optionalString(value: unknown, key: string) {
  return value === undefined ? undefined : argText(value, key);
}
function integer(value: unknown, key: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid(key);
  return value;
}
function receipt(value: unknown) {
  const r = record(
    value,
    ["threadId", "messageId", "publicationId"],
    "feedback receipt",
  );
  return {
    threadId: argText(r.threadId, "thread"),
    messageId: argText(r.messageId, "message"),
    publicationId: argText(r.publicationId, "publication"),
  };
}
function assertCurrent(requested: string | undefined, actual: string) {
  if (requested !== undefined && requested !== actual)
    refused("REVISION_CONFLICT");
}
async function savedResource(
  target: ArtifactTarget,
  item: Zotero.Item,
  revision?: string,
  canvasOffset?: number,
) {
  switch (target.kind) {
    case "markdown": {
      const content = await readCollabContent(item),
        rev = await reviewRevision(content);
      assertCurrent(revision, rev);
      return { revision: rev, content };
    }
    case "slides": {
      const s = await slidesApi.read(target.ref, revision);
      if (s.issue === "damaged")
        throw new ArtifactError(
          "INCOMPLETE_PACKAGE",
          "The slide deck is incomplete",
          true,
        );
      const { style, ...deck } = s.deck;
      return {
        revision: s.revision,
        ...(s.issue ? { issue: s.issue } : {}),
        deck,
        ...(style && {
          styleSummary: { presetId: style.presetId, name: style.name },
        }),
        source: s.source,
        parentRevision: s.parentRevision,
        feedbackIds: s.feedbackIds,
      };
    }
    case "canvas": {
      const { canvas, revision: raw } = await canvasApi.read(item.id);
      const rev = await canvasFileHash(raw);
      assertCurrent(revision, rev);
      return {
        revision: rev,
        frames: canvas.nodes
          .filter((n) => n.type === "group")
          .map(({ id, label }) => ({ id, label })),
        nodeCount: canvas.nodes.length,
        ...(canvasOffset !== undefined && {
          nodes: canvas.nodes
            .slice(canvasOffset, canvasOffset + 64)
            .map(({ id, type, x, y, width, height, text, label, bamboo }) => ({
              id,
              type,
              x,
              y,
              width,
              height,
              frameId: bamboo?.frameId,
              kind:
                typeof bamboo?.node?.kind === "string"
                  ? bamboo.node.kind
                  : undefined,
              ...(bamboo?.node?.kind === "note" &&
              typeof text === "string" &&
              text.length <= 24000
                ? { content: text, noteType: bamboo.node.noteType }
                : { excerpt: (text ?? label)?.slice(0, 400) }),
            })),
          edges: canvas.edges
            .slice(canvasOffset, canvasOffset + 64)
            .map(({ id, fromNode, toNode, label, bamboo }) => ({
              id,
              source: fromNode,
              target: toNode,
              label: label?.slice(0, 240),
              relation: bamboo?.relation,
            })),
          nextCanvasOffset:
            canvasOffset + 64 <
            Math.max(canvas.nodes.length, canvas.edges.length)
              ? canvasOffset + 64
              : null,
        }),
      };
    }
    case "container": {
      if (revision !== undefined) invalid("container revision");
      return {
        type: item.itemType,
        resources: (await children(item)).map((child) =>
          resource(child.target, child.item),
        ),
      };
    }
  }
}
async function call(
  grant: McpGrant,
  name: McpToolName,
  args: unknown,
  active: () => void,
) {
  const spec = mcpTools[name];
  if (!grant.scopes.includes(spec.scope)) refused("SCOPE_DENIED");
  const input = record(
    args,
    Object.keys(spec.inputSchema.properties),
    "tool arguments",
  );
  for (const key of spec.inputSchema.required)
    if (input[key] === undefined) invalid(key);
  if (name === "research_capabilities") return getCapabilities();
  const target = targetFromURI(input.uri);
  if (!spec.kinds.includes(target.kind)) refused("SCOPE_DENIED");
  const item = await authorizedItem(grant, target);
  const assertTarget = () => {
    active();
    if (!grantCoversItem(grant, target, item)) refused("TARGET_UNAVAILABLE");
  };
  assertTarget();
  const result = await invokeTool(
    name,
    input,
    grant,
    target,
    item,
    assertTarget,
  ).catch((error: unknown) => {
    // A domain service may have sanitized a failed commit guard while awaiting storage.
    active();
    throw error;
  });
  if (spec.scope === "read") assertTarget();
  return result;
}
function publicCanvasCard(
  card: Awaited<ReturnType<typeof canvasApi.getCardSelection>>["cards"][number],
) {
  return {
    id: card.id,
    kind: card.kind,
    title: card.title,
    text: card.text,
  };
}

async function invokeTool(
  name: McpToolName,
  input: Record<string, unknown>,
  grant: McpGrant,
  target: ArtifactTarget,
  item: Zotero.Item,
  assertTarget: () => void,
) {
  switch (name) {
    case "research_status": {
      requireEditable(item.libraryID);
      const status = parseAgentStatus(input, target.kind);
      if (input.advisory !== undefined && typeof input.advisory !== "boolean")
        invalid("advisory");
      const publish = () =>
        publishAgentStatus(item.id, status, grant.id, input.advisory === true);
      const base = status.expectedRevision;
      if (base) {
        if (target.kind === "container") invalid("container revision");
        await withAgentActivityRead(item.id, async (checked) => {
          const saved = await savedResource(target, item);
          if (!("revision" in saved) || saved.revision !== base)
            throw new ArtifactError(
              "WRITE_CONFLICT",
              "The document revision has changed",
              true,
              "revision" in saved ? saved.revision : undefined,
            );
          assertTarget();
          requireEditable(item.libraryID);
          checked(base, publish);
        });
      } else publish();
      return { state: status.state, sequence: status.sequence };
    }
    case "canvas_edit":
    case "canvas_preview":
      return {
        uri: targetURI(target),
        ...(await runCanvasAgentTool(
          name,
          item,
          input,
          parseCollabSource(input.source),
          assertTarget,
          grant.id,
        )),
      };
    case "research_read": {
      const offset = input.canvasOffset;
      if (
        offset !== undefined &&
        (target.kind !== "canvas" ||
          typeof offset !== "number" ||
          !Number.isSafeInteger(offset) ||
          offset < 0)
      )
        invalid("canvas offset");
      return savedResource(
        target,
        item,
        optionalString(input.revision, "revision"),
        offset,
      );
    }
    case "feedback_list":
      return mcpFeedback.list(grant.id, target, {
        sinceRevision: optionalString(input.sinceRevision, "previous revision"),
        cursor: optionalString(input.cursor, "cursor"),
        limit:
          input.limit === undefined
            ? undefined
            : integer(input.limit, "page size"),
      });
    case "feedback_ack":
      return mcpFeedback.ack(
        grant.id,
        target,
        { receipts: array(input.receipts, "receipts", 100).map(receipt) },
        assertTarget,
      );
    case "feedback_reply":
      return mcpFeedback.reply(
        grant.id,
        target,
        {
          ...receipt({
            threadId: input.threadId,
            messageId: input.messageId,
            publicationId: input.publicationId,
          }),
          expectedRevision: hashId(input.expectedRevision, "base revision"),
          body: argText(input.body, "reply"),
          source: parseCollabSource(input.source),
        },
        assertTarget,
      );
    case "research_question": {
      const shared = {
        expectedRevision: hashId(input.expectedRevision, "base revision"),
        body: argText(input.body, "question"),
        source: parseCollabSource(input.source),
      };
      if (target.kind === "markdown") {
        if (input.anchor !== undefined) invalid("Markdown question anchor");
        const thread = await reviewService.postQuestion(
          item.id,
          {
            ...shared,
            from: integer(input.from, "range start"),
            to: integer(input.to, "range end"),
          },
          assertCleanEditors,
          assertTarget,
        );
        return { threadId: thread.id };
      }
      if (input.from !== undefined || input.to !== undefined)
        invalid("slide question range");
      const a = record(
        input.anchor,
        ["slideId", "blockId", "pin"],
        "slide anchor",
      );
      const thread = await slidesReview.postQuestion(
        target.ref,
        {
          ...shared,
          anchor: {
            slideId: id(a.slideId, "slide"),
            ...(a.pin === undefined ? {} : { pin: parseSlidePoint(a.pin) }),
            blockId: optionalString(a.blockId, "block"),
          },
        },
        assertTarget,
      );
      return { threadId: thread.id };
    }
    case "asset_read":
      return slidesApi.getAsset(
        target.ref,
        argText(input.asset, "slide asset"),
        optionalString(input.revision, "revision"),
      );
    case "research_finish_batch":
      return { requested: await requestAttachmentSync(item) };
    case "canvas_questions": {
      const questions = await canvasApi.listQuestions(item.id);
      return questions.map(({ id, question, nodeIds, cards }) => ({
        id,
        question,
        nodeIds,
        cards: cards.map(publicCanvasCard),
      }));
    }
    case "canvas_selection": {
      const { cards } = await canvasApi.getCardSelection(item.id);
      return { cards: cards.map(publicCanvasCard) };
    }
    default:
      return writeResearchTool(name, item, target, input, assertTarget, grant);
  }
}

/** Each domain operation is scoped to the grant that authenticated the HTTP request. */
export async function dispatchMcp(
  grant: McpGrant,
  request: unknown,
  assertActive: () => void,
) {
  const op = record(
    request,
    ["operation", "uri", "name", "arguments"],
    "local request",
  );
  assertActive();
  const read = () => {
    if (!grant.scopes.includes("read")) refused("SCOPE_DENIED");
  };
  switch (op.operation) {
    case "catalog": {
      record(request, ["operation"], "catalog request");
      read();
      const result = await mcpCatalog(grant);
      assertActive();
      return result;
    }
    case "resource": {
      record(request, ["operation", "uri"], "resource request");
      read();
      const target = targetFromURI(op.uri),
        item = await authorizedItem(grant, target);
      const value =
        target.kind === "canvas" || target.kind === "container"
          ? await savedResource(target, item)
          : await mcpFeedback.list(grant.id, target);
      assertActive();
      if (!grantCoversItem(grant, target, item)) refused("TARGET_UNAVAILABLE");
      return value;
    }
    case "tool": {
      record(request, ["operation", "name", "arguments"], "tool request");
      const name = registeredTool(op.name);
      if (!name) invalid("tool name");
      return call(grant, name, op.arguments, assertActive);
    }
    default:
      invalid("local operation");
  }
}
