import type { ZoteroLibraryRef } from "../../../packages/whiteboard/src/model";

export const MAX_ASSET_BYTES = 15 * 1024 * 1024;
export const MAX_PACKAGE_BYTES = 60 * 1024 * 1024;
export const MAX_STORED_ASSET_BYTES = 120 * 1024 * 1024;
export const MAX_JSON_BYTES = 5 * 1024 * 1024;
export const MAX_ASSETS = 64;
export const MAX_REVISIONS = 200;
export const MAX_FEEDBACK = 1_000;

export type ArtifactRef = { library: ZoteroLibraryRef; key: string };
export type ArtifactIdentifier = ArtifactRef | number;
export interface ArtifactSource {
  agent: string;
  sessionId: string;
  model?: string;
  at: string;
}

export interface StoredAsset {
  id: string;
  mimeType: AssetMimeType;
  size: number;
  filename?: string;
  hash: string;
}

export interface AssetInput {
  id: string;
  mimeType: AssetMimeType;
  base64: string;
  filename?: string;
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
