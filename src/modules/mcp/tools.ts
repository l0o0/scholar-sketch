import { canvasOperationSchema } from "../../../packages/whiteboard/src/model/agent-operations";
import type { McpScope } from "./contract";
import type { ArtifactTargetKind } from "../research-package/target";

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
const stepFields = {
  progress: { type: "integer", minimum: 0, maximum: 100 },
  stepTitle: { type: "string", maxLength: 120 },
};
const previewFields = {
  ...stepFields,
  expectedRevision: rev,
  source,
  sequence: { type: "integer", minimum: 1 },
};
const canvasOperations = {
  ...list(canvasOperationSchema),
  minItems: 1,
  maxItems: 64,
};
const slidePatch = fields({ slideId: str, blockId: str, value: obj }, [
  "slideId",
  "value",
]);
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
  kinds: ArtifactTargetKind[];
  description: string;
  inputSchema: ReturnType<typeof fields>;
}
const reviewKinds: ArtifactTargetKind[] = ["markdown", "slides"];
function tool(
  scope: McpScope,
  kinds: ArtifactTargetKind[],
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
      body: str,
      source,
    },
    [...Object.keys(receipt), "expectedRevision", "body", "source"],
  ),
  research_status: tool(
    "write",
    ["markdown", "slides", "canvas", "container"],
    "Report an agent step, a question or permission wait, a completion summary, or an error. Use increasing sequence numbers for the same session and document; clear withdraws it.",
    {
      source,
      sequence: { type: "integer", minimum: 1 },
      expectedRevision: rev,
      state: { enum: ["working", "blocked", "done", "error", "clear"] },
      advisory: {
        type: "boolean",
        description:
          "Optional CLI lifecycle hint. Uses its own sequence and yields to explicit edits from this grant.",
      },
      kind: { enum: ["question", "permission", "auth"] },
      progress: stepFields.progress,
      title: { type: "string", maxLength: 120 },
      message: { type: "string", maxLength: 400 },
      target: {
        oneOf: [
          fields({ from: integer, to: integer }, ["from", "to"]),
          fields({ slideId: str, blockId: str }, ["slideId"]),
          {
            ...fields(
              {
                frameId: str,
                nodeIds: { ...list(str), minItems: 1, maxItems: 64 },
              },
              [],
            ),
            minProperties: 1,
          },
        ],
      },
    },
    ["source", "sequence", "state"],
  ),
  research_read: tool(
    "read",
    ["markdown", "slides", "canvas", "container"],
    "Read a saved research document explicitly, including the available Canvas frames. Omit revision for the current version.",
    {
      revision: str,
      canvasOffset: {
        ...integer,
        description:
          "Canvas only. Set to zero to list saved nodes and edges; continue with nextCanvasOffset and the same revision.",
      },
    },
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
      anchor: fields(
        {
          slideId: str,
          blockId: str,
          pin: fields(
            {
              x: { type: "number", minimum: 0, maximum: 1280 },
              y: { type: "number", minimum: 0, maximum: 720 },
            },
            ["x", "y"],
          ),
        },
        ["slideId"],
      ),
    },
    ["expectedRevision", "body", "source"],
  ),
  markdown_preview: tool(
    "write",
    ["markdown"],
    "Show an in-memory replacement at an exact UTF-16 range in the saved LF-normalized text. Send the complete draft text with each increasing sequence number; send text:null to withdraw. Use markdown_edit to submit.",
    {
      ...previewFields,
      from: integer,
      to: integer,
      quote: str,
      text: { type: ["string", "null"] },
    },
    ["expectedRevision", "source", "sequence", "text"],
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
  markdown_create: tool(
    "write",
    ["container"],
    "Create a saved Markdown draft with a recorded source under an authorized manuscript.",
    { title: str, content: str, source },
    ["title", "content", "source"],
  ),
  slides_create: tool(
    "write",
    ["container"],
    'Create a versioned deck under an authorized presentation parent. For a new page use layout:"auto" with heading, text or image blocks to choose a concrete layout. Two short text blocks each starting with a bold label and bullets become a comparison.',
    { deck: obj, source, assets },
    ["deck", "source"],
  ),
  slides_preview: tool(
    "write",
    ["slides"],
    'Preview an existing slide or block. A full page accepts layout:"auto" like slides_update. Send a complete patch with each increasing sequence number; send patch:null to withdraw. Reuse assets from the current deck. Use slides_update to save.',
    { ...previewFields, patch: { anyOf: [slidePatch, { type: "null" }] } },
    ["expectedRevision", "source", "sequence", "patch"],
  ),
  slides_update: tool(
    "write",
    ["slides"],
    'Update a deck by exact revision using a deck or stable slide/block patch. Prefer a block patch for text edits. Full pages can request layout:"auto" once. Retain existing notes when replacing a page. Omitted deck.style preserves the theme.',
    {
      expectedRevision: rev,
      source,
      deck: obj,
      patch: slidePatch,
      assets,
      feedbackIds: list(str),
    },
    ["expectedRevision", "source"],
  ),
  asset_read: tool(
    "read",
    ["slides"],
    "Read an image from a saved slide revision using its assets/ path.",
    { asset: str, revision: str },
    ["asset"],
  ),
  canvas_preview: tool(
    "write",
    ["canvas"],
    "Show proposed card positions in an open canvas. Omit both x and y for automatic placement of new notes outside frames. Send null to withdraw the preview.",
    {
      ...previewFields,
      operations: { anyOf: [canvasOperations, { type: "null" }] },
    },
    ["source", "expectedRevision", "sequence", "operations"],
  ),
  canvas_edit: tool(
    "write",
    ["canvas"],
    "Apply one atomic batch with stable new IDs. Omit both x and y on unframed addNote operations to arrange questions, evidence, claims and summaries without moving existing cards. An open board records one undo step.",
    {
      ...stepFields,
      source,
      expectedRevision: rev,
      operations: canvasOperations,
    },
    ["source", "expectedRevision", "operations"],
  ),
  canvas_questions: tool(
    "read",
    ["canvas"],
    "List questions and their selected card context on this canvas.",
    {},
  ),
  canvas_selection: tool(
    "read",
    ["canvas"],
    "Read the selected cards on this open canvas.",
    {},
  ),
  research_finish_batch: tool(
    "write",
    ["markdown", "slides"],
    "Request native auto-sync after the final write to this attachment, if it is pending and automatic sync is enabled.",
    {},
  ),
};
export type McpToolName = keyof typeof mcpTools;
export function registeredTool(value: unknown): McpToolName | undefined {
  return typeof value === "string" && Object.hasOwn(mcpTools, value)
    ? (value as McpToolName)
    : undefined;
}
