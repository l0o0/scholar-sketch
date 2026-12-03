import type { McpScope, McpTargetKind } from "./contract";

const str = { type: "string" };
const integer = { type: "integer", minimum: 0 };
const obj = { type: "object" };
const list = (items: object) => ({ type: "array", items });
const fields = (properties: Record<string, object>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const uri = {
  type: "string",
  description: "Canonical scholar-sketch:// URI returned by resources/list.",
};
const rev = {
  type: "string",
  description:
    "Exact revision returned by a recent read. Reread the document and its human changes on conflict.",
};
const source = fields(
  {
    agent: str,
    sessionId: str,
    model: str,
    at: { type: "string", format: "date-time" },
  },
  ["agent", "sessionId", "at"],
);
const assets = list({
  ...fields(
    {
      id: str,
      mimeType: str,
      base64: str,
      filename: str,
      path: {
        type: "string",
        description:
          "Absolute local file in a workspace approved for this grant.",
      },
    },
    ["id", "mimeType"],
  ),
  oneOf: [{ required: ["base64"] }, { required: ["path"] }],
});
const receipt = { threadId: str, messageId: str, publicationId: str };
interface Spec {
  scope: McpScope;
  kinds: McpTargetKind[];
  description: string;
  inputSchema: ReturnType<typeof fields>;
}
const reviewKinds: McpTargetKind[] = ["markdown", "slides", "artifact"];
function tool(
  scope: McpScope,
  kinds: McpTargetKind[],
  description: string,
  properties: Record<string, object>,
  required: string[] = [],
): Spec {
  return {
    scope,
    kinds,
    description,
    inputSchema: fields({ uri, ...properties }, ["uri", ...required]),
  };
}
export const mcpTools = {
  research_capabilities: {
    scope: "read",
    kinds: [],
    description:
      "Read the supported research formats, size limits and collaboration features.",
    inputSchema: fields({}, []),
  } as Spec,
  feedback_list: tool(
    "read",
    reviewKinds,
    "Read published feedback and nearby context. Listing does not acknowledge a message.",
    {
      limit: { type: "integer", minimum: 1, maximum: 100 },
      cursor: str,
      sinceRevision: str,
    },
  ),
  feedback_ack: tool(
    "review",
    reviewKinds,
    "Acknowledge the exact publications received by this connection.",
    { receipts: list(fields(receipt, Object.keys(receipt))) },
    ["receipts"],
  ),
  feedback_reply: tool(
    "review",
    reviewKinds,
    "Reply to an acknowledged human publication. Only the researcher can resolve a thread.",
    {
      ...receipt,
      expectedRevision: rev,
      suggestedRevision: {
        ...rev,
        description: "Optional published revision of the target report.",
      },
      body: str,
      source,
    },
    [...Object.keys(receipt), "expectedRevision", "body", "source"],
  ),
  research_read: tool(
    "read",
    ["markdown", "slides", "artifact", "canvas", "container"],
    "Read a saved research document explicitly, including the selected asset descriptors or available Canvas frames. Omit revision for the current version.",
    { revision: str },
  ),
  research_question: tool(
    "review",
    ["markdown", "slides"],
    "Ask the researcher a question on a Markdown range (UTF-16 offsets) or a slide anchor.",
    {
      expectedRevision: rev,
      source,
      body: str,
      from: integer,
      to: integer,
      anchor: fields({ slideId: str, blockId: str }, ["slideId"]),
    },
    ["expectedRevision", "body", "source"],
  ),
  markdown_edit: tool(
    "write",
    ["markdown"],
    "Submit candidate edits for an exact range. Human-authored drafts use suggestions, automatic drafts protect concurrent human changes.",
    {
      expectedRevision: rev,
      source,
      from: integer,
      to: integer,
      quote: str,
      candidates: list(
        fields({ replacement: str, reason: str }, ["replacement", "reason"]),
      ),
      assets,
      feedbackIds: list(str),
      summary: str,
    },
    ["expectedRevision", "source", "from", "to", "quote", "candidates"],
  ),
  markdown_summary: tool(
    "write",
    ["markdown"],
    "Record a short session summary linked to this Markdown document.",
    { expectedRevision: rev, source, body: str },
    ["expectedRevision", "source", "body"],
  ),
  artifact_preview: tool(
    "write",
    ["artifact"],
    "Show the passage currently being edited in the open artifact reader. Send successive text snapshots as you work. Use null to withdraw the preview and artifact_revise to publish.",
    {
      expectedRevision: rev,
      source,
      sequence: { type: "integer", minimum: 1 },
      text: { type: ["string", "null"], maxLength: 16384 },
      blockId: str,
    },
    ["expectedRevision", "source", "sequence", "text"],
  ),
  artifact_revise: tool(
    "write",
    ["artifact"],
    "Submit a new immutable artifact revision. Use content.blocks for a report, with stable block and row IDs.",
    {
      expectedRevision: rev,
      source,
      content: obj,
      assets,
      assetIds: list(str),
    },
    ["expectedRevision", "source", "content"],
  ),
  markdown_create: tool(
    "write",
    ["container"],
    "Create a saved Markdown draft with a recorded source under an authorized manuscript.",
    { title: str, content: str, source },
    ["title", "content", "source"],
  ),
  artifact_create: tool(
    "write",
    ["container"],
    "Create a research artifact under an authorized report parent. Use a stable idempotencyKey to retry.",
    {
      title: str,
      kind: { enum: ["report", "image", "file"] },
      content: obj,
      source,
      assets,
      idempotencyKey: str,
    },
    ["title", "kind", "content", "source", "idempotencyKey"],
  ),
  slides_create: tool(
    "write",
    ["container"],
    "Create a versioned deck under an authorized presentation parent.",
    { deck: obj, source, assets },
    ["deck", "source"],
  ),
  slides_update: tool(
    "write",
    ["slides"],
    "Update the deck by its exact revision. Provide either deck or a stable slide/block patch. An omitted deck.style preserves the bound theme.",
    {
      expectedRevision: rev,
      source,
      deck: obj,
      patch: fields({ slideId: str, blockId: str, value: obj }, [
        "slideId",
        "value",
      ]),
      assets,
      feedbackIds: list(str),
    },
    ["expectedRevision", "source"],
  ),
  asset_read: tool(
    "read",
    ["artifact", "slides"],
    "Read one asset belonging to the saved revision. Use its published asset ID (report) or assets/ image reference (slides).",
    { asset: str, revision: str },
    ["asset"],
  ),
  canvas_questions: tool(
    "read",
    ["canvas"],
    "List questions asked about selected cards and the granted card context. Answer a question using canvas_place with answerTo.",
    {},
  ),
  canvas_selection: tool(
    "read",
    ["canvas"],
    "Read the current selection on this open canvas and context from separately granted reports.",
    {},
  ),
  research_finish_batch: tool(
    "write",
    ["markdown", "slides", "artifact", "canvas"],
    "Request native auto-sync after the final write to this attachment, if it is pending and automatic sync is enabled.",
    {},
  ),
  canvas_place: tool(
    "write",
    ["canvas"],
    "Place granted artifacts on this canvas. Each artifact must also be readable. Use the canvas revision and a stable placement key to retry.",
    {
      items: list(fields({ uri, revision: str }, ["uri"])),
      expectedRevision: rev,
      idempotencyKey: str,
      frameId: str,
      nearNodeIds: list(str),
      answerTo: str,
    },
    ["items", "expectedRevision", "idempotencyKey"],
  ),
};
export type McpToolName = keyof typeof mcpTools;
export function registeredTool(value: unknown): McpToolName | undefined {
  return typeof value === "string" && Object.hasOwn(mcpTools, value)
    ? (value as McpToolName)
    : undefined;
}
