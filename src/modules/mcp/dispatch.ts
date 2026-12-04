import { requestAttachmentSync } from "../attachment-sync";
import { getCapabilities } from "../collaboration-api";
import { artifactApi } from "../artifacts/api";
import {
  itemForRef,
  digestJSON,
  isSupportedArtifactAttachment,
} from "../artifacts/repository";
import {
  ArtifactError,
  type ArtifactRef,
  array,
  hashId,
  id,
  invalid,
  record,
  text,
} from "../artifacts/schema";
import { readCollabContent } from "../markdown/collab-storage";
import { reviewRevision } from "../markdown/review-model";
import { parseCollabSource } from "../markdown/collab-model";
import { reviewService } from "../markdown/review";
import { assertCleanEditors } from "../markdown/live-editors";
import { slidesReview } from "../slides/review";
import { slidesApi } from "../slides/api";
import { canvasApi, placeCanvasArtifacts } from "../whiteboard/api";
import {
  grantCoversItem,
  availableMcpTargetForItem,
  targetFromURI,
  targetURI,
  type McpGrant,
  type McpTarget,
} from "./contract";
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
async function grantedItem(grant: McpGrant, target: McpTarget) {
  const item = await itemForRef(target.ref);
  if (!item || !grantCoversItem(grant, target, item)) return;
  if (
    target.kind === "artifact" &&
    !(await isSupportedArtifactAttachment(item))
  )
    return;
  return item;
}
async function authorizedItem(grant: McpGrant, target: McpTarget) {
  return (await grantedItem(grant, target)) ?? refused("TARGET_UNAVAILABLE");
}
async function children(parent: Zotero.Item) {
  const children = await Zotero.Items.getAsync(parent.getAttachments());
  const supported = [];
  for (const item of children) {
    if (item.parentItemID !== parent.id) continue;
    const target = await availableMcpTargetForItem(item);
    if (target) supported.push({ target, item });
  }
  return supported;
}
function resource(target: McpTarget, item: Zotero.Item) {
  return {
    uri: targetURI(target),
    name: String(item.getField("title") || target.ref.key),
    mimeType: "application/json",
  };
}
async function catalog(grant: McpGrant) {
  const candidates = new Map<
    string,
    { target: McpTarget; item: Zotero.Item }
  >();
  for (const target of grant.targets) {
    const item = await grantedItem(grant, target);
    if (!item) continue;
    candidates.set(targetURI(target), { target, item });
    if (target.kind === "container")
      for (const child of await children(item))
        candidates.set(targetURI(child.target), child);
  }
  const visible = [...candidates.values()].filter(({ target, item }) =>
    grantCoversItem(grant, target, item),
  );
  const kinds = new Set(visible.map(({ target }) => target.kind));
  const parentTypes = new Set(
    visible
      .filter(({ target }) => target.kind === "container")
      .map(({ item }) => item.itemType),
  );
  const tools = Object.entries(mcpTools).flatMap(([name, tool]) =>
    grant.scopes.includes(tool.scope) &&
    (!tool.parentType || parentTypes.has(tool.parentType)) &&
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
  target: McpTarget,
  item: Zotero.Item,
  revision?: string,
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
    case "artifact":
      return artifactApi.getRevision(target.ref, revision);
    case "canvas": {
      const { canvas, revision: raw } = await canvasApi.read(item.id);
      const rev = await digestJSON(raw);
      assertCurrent(revision, rev);
      return {
        revision: rev,
        frames: canvas.nodes
          .filter((n) => n.type === "group")
          .map(({ id, label }) => ({ id, label })),
        nodeCount: canvas.nodes.length,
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
  if (spec.parentType && item.itemType !== spec.parentType)
    invalid("Zotero parent type");
  const related = new Map<string, { target: McpTarget; item: Zotero.Item }>();
  const assertTarget = () => {
    active();
    if (!grantCoversItem(grant, target, item)) refused("TARGET_UNAVAILABLE");
    for (const child of related.values())
      if (!grantCoversItem(grant, child.target, child.item))
        refused("TARGET_UNAVAILABLE");
  };
  assertTarget();
  const result = await invokeTool(
    name,
    input,
    grant,
    target,
    item,
    assertTarget,
    async (ref) => {
      const target: McpTarget = { kind: "artifact", ref },
        uri = targetURI(target);
      if (related.has(uri)) return true;
      const item = await grantedItem(grant, target);
      if (!item) return false;
      related.set(uri, { target, item });
      return true;
    },
  );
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
    uri: card.target && targetURI({ kind: "artifact", ref: card.target }),
    revision: card.revisionId,
    previewStatus: card.previewStatus,
  };
}

async function invokeTool(
  name: McpToolName,
  input: Record<string, unknown>,
  grant: McpGrant,
  target: McpTarget,
  item: Zotero.Item,
  assertTarget: () => void,
  mayRead: (ref: ArtifactRef) => Promise<boolean>,
) {
  switch (name) {
    case "research_read":
      return savedResource(
        target,
        item,
        optionalString(input.revision, "revision"),
      );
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
          ...(input.suggestedRevision === undefined
            ? {}
            : {
                suggestedRevision: hashId(
                  input.suggestedRevision,
                  "suggested revision",
                ),
              }),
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
      const a = record(input.anchor, ["slideId", "blockId"], "slide anchor");
      const thread = await slidesReview.postQuestion(
        target.ref,
        {
          ...shared,
          anchor: {
            slideId: id(a.slideId, "slide"),
            blockId: optionalString(a.blockId, "block"),
          },
        },
        assertTarget,
      );
      return { threadId: thread.id };
    }
    case "asset_read": {
      const rev = optionalString(input.revision, "revision");
      return target.kind === "slides"
        ? slidesApi.getAsset(
            target.ref,
            argText(input.asset, "slide asset"),
            rev,
          )
        : artifactApi.getAsset(
            target.ref,
            id(input.asset, "asset ID"),
            rev ?? (await artifactApi.get(target.ref)).currentRevision,
          );
    }
    case "research_finish_batch":
      return { requested: await requestAttachmentSync(item) };
    case "canvas_questions": {
      const questions = await canvasApi.listQuestions(item.id, mayRead);
      return questions.map(({ id, question, nodeIds, cards }) => ({
        id,
        question,
        nodeIds,
        cards: cards.map(publicCanvasCard),
      }));
    }
    case "canvas_selection": {
      const { cards } = await canvasApi.getCardSelection(item.id, mayRead);
      return { cards: cards.map(publicCanvasCard) };
    }
    case "canvas_place": {
      const items = await Promise.all(
        array(input.items, "artifacts", 32).map(async (value) => {
          const i = record(value, ["uri", "revision"], "placement");
          const art = targetFromURI(i.uri);
          if (art.kind !== "artifact" || !grant.scopes.includes("read"))
            refused("SCOPE_DENIED");
          const sourceItem = await authorizedItem(grant, art);
          return {
            sourceItem,
            target: art.ref,
            revisionId: optionalString(i.revision, "pinned revision"),
          };
        }),
      );
      const assertPlacement = () => {
        assertTarget();
        for (const each of items)
          if (
            !grantCoversItem(
              grant,
              { kind: "artifact", ref: each.target },
              each.sourceItem,
            )
          )
            refused("TARGET_UNAVAILABLE");
      };
      assertPlacement();
      const options = {
        idempotencyKey: await digestJSON([
          grant.id,
          text(input.idempotencyKey, "placement key", 200),
        ]),
        expectedRevisionHash: hashId(input.expectedRevision, "Canvas revision"),
        frameId: optionalString(input.frameId, "frame"),
        answerTo: optionalString(input.answerTo, "question"),
        nearNodeIds:
          input.nearNodeIds === undefined
            ? undefined
            : array(input.nearNodeIds, "selected nodes", 32).map((v) =>
                argText(v, "node"),
              ),
      };
      return placeCanvasArtifacts(
        item.id,
        items.map(({ target, revisionId }) => ({ target, revisionId })),
        options,
        undefined,
        assertPlacement,
      );
    }
    default:
      return writeResearchTool(
        name,
        item,
        target,
        input,
        grant.id,
        assertTarget,
        grant.workspaceRoots,
        grant.workspaceAliases,
      );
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
      const result = await catalog(grant);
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
