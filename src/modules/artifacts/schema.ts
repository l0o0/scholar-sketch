import type { ZoteroLibraryRef } from "../../../packages/whiteboard/src/model";

export const ARTIFACT_FILENAME = "artifact.json";
export const ARTIFACT_SCHEMA_VERSION = 1;
export const MAX_ASSET_BYTES = 15 * 1024 * 1024;
export const MAX_PACKAGE_BYTES = 60 * 1024 * 1024;
export const MAX_STORED_ASSET_BYTES = 120 * 1024 * 1024;
export const MAX_JSON_BYTES = 5 * 1024 * 1024;
export const MAX_ASSETS = 64;
export const MAX_REPORT_ROWS = 2_000;
export const MAX_CHART_POINTS = 300;
export const MAX_REPORT_CHART_POINTS = 2_000;
export const MAX_REPORT_BLOCKS = 128;
export const MAX_REVISIONS = 200;
export const MAX_FEEDBACK = 1_000;

export type ArtifactRef = { library: ZoteroLibraryRef; key: string };
export type ArtifactIdentifier = ArtifactRef | number;
export type ArtifactKind = "report" | "image" | "file";

export interface ArtifactSource {
  agent: string;
  sessionId: string;
  model?: string;
  at: string;
}

export interface ArtifactCitation {
  id: string;
  ref: ArtifactRef;
  title: string;
  authors?: string;
  year?: string;
  page?: string;
  pageIndex?: number;
}

interface Block {
  id: string;
  sourceIds?: string[];
}

export type ArtifactCell = string | number | boolean | null;

export interface ChartPoint {
  id: string;
  label?: string;
  x?: number;
  y: number;
}

export interface ChartBlock extends Block {
  type: "chart";
  chartType: "bar" | "scatter";
  caption?: string;
  xLabel?: string;
  yLabel?: string;
  points: ChartPoint[];
}

export type ReportBlock =
  | ChartBlock
  | (Block &
      (
        | { type: "markdown"; markdown: string }
        | {
            type: "table";
            columns: { id: string; label: string }[];
            rows: {
              id: string;
              cells: Record<string, ArtifactCell>;
              sourceIds?: string[];
            }[];
          }
        | { type: "image"; assetId: string; caption?: string }
        | { type: "mermaid"; text: string; caption?: string }
      ));

export interface ReportContent {
  blocks: ReportBlock[];
  sources?: ArtifactCitation[];
}

export interface FileContent {
  assetId: string;
  caption?: string;
}

export interface ArtifactAsset {
  id: string;
  mimeType: AssetMimeType;
  size: number;
  filename?: string;
}

export interface StoredAsset extends ArtifactAsset {
  hash: string;
}

export interface AssetInput {
  id: string;
  mimeType: AssetMimeType;
  base64: string;
  filename?: string;
}

export interface ArtifactManifest {
  schemaVersion: typeof ARTIFACT_SCHEMA_VERSION;
  title: string;
  kind: ArtifactKind;
  currentRevision: string;
  /** Oldest first. The final entry is the current revision. */
  revisions: string[];
}

export interface ArtifactRevisionInfo {
  revisionId: string;
  createdAt: string;
  source: ArtifactSource;
}

export type ArtifactBody =
  | { kind: "report"; content: ReportContent }
  | { kind: "image"; content: FileContent }
  | { kind: "file"; content: FileContent };

export type StoredRevision = ArtifactRevisionInfo &
  ArtifactBody & { assets: StoredAsset[] };

export type ArtifactRevision = ArtifactRevisionInfo &
  ArtifactBody & {
    assets: ArtifactAsset[];
    issues: { blockId: string; message: string }[];
  };

export interface ArtifactSummary {
  ref: ArtifactRef;
  itemID: number;
  title: string;
  kind: ArtifactKind;
  currentRevision: string;
  updatedAt: string;
  revisionCount: number;
  preview: string;
  sourceCount: number;
  unresolvedCount: number;
}

export type ArtifactAnchor =
  | { type: "artifact" }
  | { type: "block"; blockId: string }
  | { type: "row"; blockId: string; rowId: string }
  | { type: "point"; blockId: string; pointId: string }
  | {
      type: "region";
      blockId?: string;
      x: number;
      y: number;
      width: number;
      height: number;
    };

export interface ArtifactReply {
  message: string;
  source: ArtifactSource;
  at: string;
  suggestedRevision?: string;
}

export interface ArtifactFeedback {
  feedbackId: string;
  target: ArtifactRef;
  baseRevision: string;
  anchor: ArtifactAnchor;
  kind: "comment" | "question";
  message: string;
  quote?: string;
  source: ArtifactSource;
  submittedAt?: string;
  publicationId?: string;
  state: "draft" | "submitted" | "replied" | "resolved";
  replies: ArtifactReply[];
  parentFeedbackId?: string;
}

export const ASSET_TYPES = {
  "image/png": { extension: "png", preview: "image" },
  "image/jpeg": { extension: "jpg", preview: "image" },
  "image/webp": { extension: "webp", preview: "image" },
  "text/csv": { extension: "csv", preview: "data" },
  "application/json": { extension: "json", preview: "data" },
  "text/plain": { extension: "txt", preview: "none" },
  "text/html": { extension: "html", preview: "none" },
  "text/javascript": { extension: "js", preview: "none" },
  "application/javascript": { extension: "js", preview: "none" },
  "image/svg+xml": { extension: "svg", preview: "none" },
  "application/pdf": { extension: "pdf", preview: "none" },
  "application/zip": { extension: "zip", preview: "none" },
  "application/octet-stream": { extension: "bin", preview: "none" },
} as const;

export type AssetMimeType = keyof typeof ASSET_TYPES;
export type ArtifactErrorCode =
  | "TARGET_UNAVAILABLE"
  | "INVALID_ARGUMENT"
  | "ITEM_NOT_FOUND"
  | "UNSUPPORTED_ATTACHMENT"
  | "ASSET_NOT_FOUND"
  | "FILE_NOT_FOUND"
  | "FILE_OUTSIDE_WORKSPACE"
  | "FILE_TYPE_NOT_ALLOWED"
  | "FILE_NOT_READABLE"
  | "REVISION_NOT_FOUND"
  | "FEEDBACK_NOT_FOUND"
  | "DESTINATION_EXISTS"
  | "READ_ONLY"
  | "WRITE_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "INVALID_STATE"
  | "LIMIT_EXCEEDED"
  | "INCOMPLETE_PACKAGE"
  | "OPERATION_FAILED";

export class ArtifactError extends Error {
  override readonly name = "ArtifactError";

  constructor(
    readonly code: ArtifactErrorCode,
    message: string,
    readonly retryable = false,
    readonly currentRevision?: string,
  ) {
    super(message);
  }
}

export function invalid(field: string): never {
  throw new ArtifactError("INVALID_ARGUMENT", `Invalid ${field}`);
}

export function record(
  value: unknown,
  fields: readonly string[],
  field: string,
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    invalid(field);
  return value as Record<string, unknown>;
}

export function text(
  value: unknown,
  field: string,
  max: number,
  allowEmpty = false,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!allowEmpty && !value.trim())
  )
    invalid(field);
  return value;
}

function optionalText(value: unknown, field: string, max: number) {
  return value === undefined ? undefined : text(value, field, max, true);
}

export function id(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value)
  )
    invalid(field);
  return value;
}

export function hashId(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    invalid(field);
  return value;
}

export function positiveID(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    invalid(field);
  return value;
}

export function date(value: unknown, field: string): string {
  const input = text(value, field, 40);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      input,
    ) ||
    !Number.isFinite(Date.parse(input))
  )
    invalid(field);
  return new Date(input).toISOString();
}

export function array(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value)) invalid(field);
  if (value.length > max)
    throw new ArtifactError("LIMIT_EXCEEDED", `Too many ${field}`);
  return value;
}

export function unique<T>(
  values: T[],
  key: (value: T) => string,
  field: string,
): T[] {
  if (new Set(values.map(key)).size !== values.length) invalid(field);
  return values;
}

export function parseRef(value: unknown): ArtifactRef {
  const input = record(value, ["library", "key"], "item reference");
  if (typeof input.key !== "string" || !/^[A-Z0-9]{8}$/.test(input.key))
    invalid("Zotero item key");
  const library = record(
    input.library,
    ["type", "groupID"],
    "library reference",
  );
  if (library.type === "user" && library.groupID === undefined)
    return { library: { type: "user" }, key: input.key };
  if (library.type === "group")
    return {
      library: {
        type: "group",
        groupID: positiveID(library.groupID, "group ID"),
      },
      key: input.key,
    };
  invalid("library reference");
}

export function parseSource(value: unknown): ArtifactSource {
  const input = record(value, ["agent", "sessionId", "model", "at"], "source");
  return {
    agent: text(input.agent, "source agent", 160),
    sessionId: text(input.sessionId, "source sessionId", 160),
    model: optionalText(input.model, "source model", 160),
    at: date(input.at, "source timestamp"),
  };
}

export function parseKind(value: unknown): ArtifactKind {
  if (value === "report" || value === "image" || value === "file") return value;
  invalid("artifact kind");
}

export function assetMimeType(value: unknown): AssetMimeType {
  if (typeof value !== "string" || !Object.hasOwn(ASSET_TYPES, value))
    invalid("asset MIME type");
  return value as AssetMimeType;
}

export function parseAssetFilename(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const filename = text(value, "asset filename", 180);
  if (
    /[<>:"/\\|?*]/u.test(filename) ||
    Array.from(filename).some((character) => character.charCodeAt(0) < 32) ||
    /^[. ]|[. ]$/u.test(filename) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(filename)
  )
    invalid("asset filename");
  return filename;
}

export function parseStoredAsset(value: unknown): StoredAsset {
  const input = record(
    value,
    ["id", "mimeType", "size", "filename", "hash"],
    "asset descriptor",
  );
  const size = positiveID(input.size, "asset size");
  if (size > MAX_ASSET_BYTES)
    throw new ArtifactError("LIMIT_EXCEEDED", "Asset exceeds the size limit");
  return {
    id: id(input.id, "asset ID"),
    mimeType: assetMimeType(input.mimeType),
    size,
    filename: parseAssetFilename(input.filename),
    hash: hashId(input.hash, "asset hash"),
  };
}

function citation(value: unknown): ArtifactCitation {
  const input = record(
    value,
    ["id", "ref", "title", "authors", "year", "page", "pageIndex"],
    "source citation",
  );
  if (
    input.pageIndex !== undefined &&
    (typeof input.pageIndex !== "number" ||
      !Number.isSafeInteger(input.pageIndex) ||
      input.pageIndex < 0)
  )
    invalid("source page index");
  return {
    id: id(input.id, "source ID"),
    ref: parseRef(input.ref),
    title: text(input.title, "source title", 2_000),
    authors: optionalText(input.authors, "source authors", 2_000),
    year: optionalText(input.year, "source year", 100),
    page: optionalText(input.page, "source page", 100),
    pageIndex: input.pageIndex,
  };
}

function sourceIds(value: unknown, sources: Set<string>) {
  if (value === undefined) return undefined;
  const ids = array(value, "source IDs", 64).map((entry) =>
    id(entry, "source ID"),
  );
  if (ids.some((entry) => !sources.has(entry))) invalid("source reference");
  return unique(ids, (entry) => entry, "duplicate source reference");
}

function cell(value: unknown): ArtifactCell {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean" || value === null) return value;
  return text(value, "table cell", 4_000, true);
}

function reportBlock(value: unknown, sources: Set<string>): ReportBlock {
  if (!value || typeof value !== "object" || !("type" in value))
    invalid("block");
  const common = ["id", "type", "sourceIds"];
  const base = (input: Record<string, unknown>): Block => ({
    id: id(input.id, "block ID"),
    sourceIds: sourceIds(input.sourceIds, sources),
  });
  switch (value.type) {
    case "markdown": {
      const input = record(value, [...common, "markdown"], "Markdown block");
      return {
        ...base(input),
        type: value.type,
        markdown: text(input.markdown, "Markdown text", 100_000),
      };
    }
    case "table": {
      const input = record(
        value,
        [...common, "columns", "rows"],
        "table block",
      );
      const columns = unique(
        array(input.columns, "table columns", 32).map((column) => {
          const entry = record(column, ["id", "label"], "table column");
          return {
            id: id(entry.id, "table column ID"),
            label: text(entry.label, "table column label", 200),
          };
        }),
        (column) => column.id,
        "duplicate column ID",
      );
      if (!columns.length) invalid("table columns");
      const keys = columns.map((column) => column.id);
      const rows = unique(
        array(input.rows, "table rows", MAX_REPORT_ROWS).map((row) => {
          const entry = record(row, ["id", "cells", "sourceIds"], "table row");
          const cells = record(entry.cells, keys, "table row cells");
          return {
            id: id(entry.id, "table row ID"),
            cells: Object.fromEntries(
              keys.map((key) => [
                key,
                Object.hasOwn(cells, key) ? cell(cells[key]) : null,
              ]),
            ),
            sourceIds: sourceIds(entry.sourceIds, sources),
          };
        }),
        (row) => row.id,
        "duplicate row ID",
      );
      return { ...base(input), type: value.type, columns, rows };
    }
    case "chart": {
      const input = record(
        value,
        [...common, "chartType", "caption", "xLabel", "yLabel", "points"],
        "chart block",
      );
      const chartType = input.chartType;
      if (chartType !== "bar" && chartType !== "scatter") invalid("chart type");
      const points = unique(
        array(input.points, "chart points", MAX_CHART_POINTS).map(
          (point): ChartPoint => {
            const entry = record(
              point,
              chartType === "scatter"
                ? ["id", "label", "x", "y"]
                : ["id", "label", "y"],
              "chart point",
            );
            const { x, y } = entry;
            if (typeof y !== "number" || !Number.isFinite(y))
              invalid("chart Y value");
            if (
              chartType === "scatter" &&
              (typeof x !== "number" || !Number.isFinite(x))
            )
              invalid("chart X value");
            return {
              id: id(entry.id, "chart point ID"),
              ...(entry.label === undefined
                ? {}
                : { label: text(entry.label, "chart point label", 200) }),
              ...(typeof x === "number" ? { x } : {}),
              y,
            };
          },
        ),
        (point) => point.id,
        "duplicate chart point ID",
      );
      if (!points.length) invalid("chart points");
      const { caption, xLabel, yLabel } = input;
      return {
        ...base(input),
        type: value.type,
        chartType,
        ...(caption === undefined
          ? {}
          : { caption: text(caption, "chart caption", 4_000) }),
        ...(xLabel === undefined
          ? {}
          : { xLabel: text(xLabel, "chart X label", 200) }),
        ...(yLabel === undefined
          ? {}
          : { yLabel: text(yLabel, "chart Y label", 200) }),
        points,
      };
    }
    case "image": {
      const input = record(
        value,
        [...common, "assetId", "caption"],
        "image block",
      );
      return {
        ...base(input),
        type: value.type,
        assetId: id(input.assetId, "image asset ID"),
        caption: optionalText(input.caption, "image caption", 4_000),
      };
    }
    case "mermaid": {
      const input = record(
        value,
        [...common, "text", "caption"],
        "Mermaid block",
      );
      return {
        ...base(input),
        type: value.type,
        text: text(input.text, "Mermaid text", 20_000),
        caption: optionalText(input.caption, "diagram caption", 4_000),
      };
    }
    default:
      invalid("block type");
  }
}

function checkAsset(
  assetId: string,
  assets: readonly ArtifactAsset[],
  image: boolean,
): void {
  const asset = assets.find((entry) => entry.id === assetId);
  if (!asset || (image && ASSET_TYPES[asset.mimeType].preview !== "image"))
    invalid("referenced asset");
}

type BlockIssue = ArtifactRevision["issues"][number];

/** Only disk reads opt into per-block recovery. Write/import inputs fail intact. */
export function parseBody(
  kind: ArtifactKind,
  value: unknown,
  assets: readonly ArtifactAsset[],
  issues?: BlockIssue[],
): ArtifactBody {
  if (kind === "image" || kind === "file") {
    const input = record(value, ["assetId", "caption"], "file content");
    const assetId = id(input.assetId, "primary asset ID");
    checkAsset(assetId, assets, kind === "image");
    return {
      kind,
      content: {
        assetId,
        caption: optionalText(input.caption, "caption", 4_000),
      },
    };
  }

  const input = record(value, ["blocks", "sources"], "report content");
  const sources =
    input.sources === undefined
      ? undefined
      : unique(
          array(input.sources, "source citations", 200).map(citation),
          (source) => source.id,
          "duplicate source ID",
        );
  const known = new Set(sources?.map((source) => source.id));
  const seen = new Set<string>();
  const blocks: ReportBlock[] = [];
  let rows = 0;
  let chartPoints = 0;
  for (const [index, block] of array(
    input.blocks,
    "report blocks",
    MAX_REPORT_BLOCKS,
  ).entries()) {
    try {
      const parsed = reportBlock(block, known);
      if (seen.has(parsed.id)) invalid("duplicate block ID");
      if (parsed.type === "image") checkAsset(parsed.assetId, assets, true);
      if (parsed.type === "table") {
        if (rows + parsed.rows.length > MAX_REPORT_ROWS)
          throw new ArtifactError("LIMIT_EXCEEDED", "Report exceeds row limit");
        rows += parsed.rows.length;
      }
      if (parsed.type === "chart") {
        if (chartPoints + parsed.points.length > MAX_REPORT_CHART_POINTS)
          throw new ArtifactError(
            "LIMIT_EXCEEDED",
            "Report exceeds chart point limit",
          );
        chartPoints += parsed.points.length;
      }
      seen.add(parsed.id);
      blocks.push(parsed);
    } catch (error) {
      if (!issues || !(error instanceof ArtifactError)) throw error;
      const blockId =
        typeof block === "object" &&
        block &&
        "id" in block &&
        typeof block.id === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(block.id)
          ? block.id
          : String(index + 1);
      issues.push({ blockId, message: error.message });
    }
  }
  return { kind, content: { blocks, sources } };
}

export function parseManifest(value: unknown): ArtifactManifest {
  const input = record(
    value,
    ["schemaVersion", "title", "kind", "currentRevision", "revisions"],
    "manifest",
  );
  if (input.schemaVersion !== ARTIFACT_SCHEMA_VERSION)
    invalid("artifact schema version");
  const currentRevision = hashId(input.currentRevision, "current revision");
  const revisions = unique(
    array(input.revisions, "revision history", MAX_REVISIONS).map((entry) =>
      hashId(entry, "revision ID"),
    ),
    (entry) => entry,
    "duplicate revision ID",
  );
  if (currentRevision !== revisions.at(-1)) invalid("current revision pointer");
  return {
    schemaVersion: ARTIFACT_SCHEMA_VERSION,
    title: text(input.title, "title", 300),
    kind: parseKind(input.kind),
    currentRevision,
    revisions,
  };
}

export function parseRevision(
  value: unknown,
  issues?: BlockIssue[],
): StoredRevision {
  const input = record(
    value,
    ["revisionId", "createdAt", "source", "kind", "content", "assets"],
    "revision",
  );
  const assets = unique(
    array(input.assets, "revision assets", MAX_ASSETS).map(parseStoredAsset),
    (asset) => asset.id,
    "duplicate asset ID",
  );
  if (assets.reduce((sum, asset) => sum + asset.size, 0) > MAX_PACKAGE_BYTES)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Revision exceeds resource limit",
    );
  return {
    ...parseBody(parseKind(input.kind), input.content, assets, issues),
    revisionId: hashId(input.revisionId, "revision ID"),
    createdAt: date(input.createdAt, "revision timestamp"),
    source: parseSource(input.source),
    assets,
  };
}

export function parseAnchor(value: unknown): ArtifactAnchor {
  if (!value || typeof value !== "object" || !("type" in value))
    invalid("anchor");
  switch (value.type) {
    case "artifact":
      record(value, ["type"], "artifact anchor");
      return { type: "artifact" };
    case "block": {
      const input = record(value, ["type", "blockId"], "block anchor");
      return { type: "block", blockId: id(input.blockId, "anchor block ID") };
    }
    case "row": {
      const input = record(value, ["type", "blockId", "rowId"], "row anchor");
      return {
        type: "row",
        blockId: id(input.blockId, "anchor block ID"),
        rowId: id(input.rowId, "anchor row ID"),
      };
    }
    case "point": {
      const input = record(
        value,
        ["type", "blockId", "pointId"],
        "chart point anchor",
      );
      return {
        type: "point",
        blockId: id(input.blockId, "anchor block ID"),
        pointId: id(input.pointId, "anchor point ID"),
      };
    }
    case "region": {
      const input = record(
        value,
        ["type", "x", "y", "width", "height", "blockId"],
        "region anchor",
      );
      const { x, y, width, height } = input;
      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        typeof width !== "number" ||
        typeof height !== "number" ||
        ![x, y, width, height].every(Number.isFinite) ||
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > 1.000001 ||
        y + height > 1.000001
      )
        invalid("image region");
      return {
        type: "region",
        x,
        y,
        width,
        height,
        blockId:
          input.blockId === undefined
            ? undefined
            : id(input.blockId, "anchor block ID"),
      };
    }
    default:
      invalid("anchor type");
  }
}

export function parseReply(value: unknown): ArtifactReply {
  const input = record(
    value,
    ["message", "source", "at", "suggestedRevision"],
    "reply",
  );
  return {
    message: text(input.message, "reply message", 10_000),
    source: parseSource(input.source),
    at: date(input.at, "reply timestamp"),
    suggestedRevision:
      input.suggestedRevision === undefined
        ? undefined
        : hashId(input.suggestedRevision, "suggested revision"),
  };
}

export function feedbackKind(value: unknown): ArtifactFeedback["kind"] {
  if (value === "comment" || value === "question") return value;
  invalid("feedback kind");
}

function parseFeedback(value: unknown): ArtifactFeedback {
  const input = record(
    value,
    [
      "feedbackId",
      "target",
      "baseRevision",
      "anchor",
      "kind",
      "message",
      "quote",
      "source",
      "submittedAt",
      "publicationId",
      "state",
      "replies",
      "parentFeedbackId",
    ],
    "feedback",
  );
  const state = input.state;
  if (
    state !== "draft" &&
    state !== "submitted" &&
    state !== "replied" &&
    state !== "resolved"
  )
    invalid("feedback state");
  const replies = array(input.replies, "replies", MAX_FEEDBACK).map(parseReply);
  const submittedAt =
    state === "draft"
      ? undefined
      : date(input.submittedAt, "submission timestamp");
  if (
    (state === "draft" &&
      (input.submittedAt !== undefined || input.publicationId !== undefined)) ||
    ((state === "draft" || state === "submitted") && replies.length) ||
    (state === "replied" && !replies.length)
  )
    invalid("feedback state");
  return {
    feedbackId: id(input.feedbackId, "feedback ID"),
    target: parseRef(input.target),
    baseRevision: hashId(input.baseRevision, "feedback base revision"),
    anchor: parseAnchor(input.anchor),
    kind: feedbackKind(input.kind),
    message: text(input.message, "feedback message", 10_000, state === "draft"),
    quote: optionalText(input.quote, "feedback quote", 4_000),
    source: parseSource(input.source),
    state,
    submittedAt,
    ...(input.publicationId === undefined
      ? {}
      : { publicationId: id(input.publicationId, "feedback publication ID") }),
    replies,
    parentFeedbackId:
      input.parentFeedbackId === undefined
        ? undefined
        : id(input.parentFeedbackId, "parent feedback ID"),
  };
}

export function parseFeedbackList(value: unknown): ArtifactFeedback[] {
  const input = record(value, ["schemaVersion", "feedback"], "feedback file");
  if (input.schemaVersion !== ARTIFACT_SCHEMA_VERSION)
    invalid("feedback schema version");
  return unique(
    array(input.feedback, "feedback entries", MAX_FEEDBACK).map(parseFeedback),
    (entry) => entry.feedbackId,
    "duplicate feedback ID",
  );
}
