import {
  ASSET_TYPES,
  ArtifactError,
  array,
  date,
  hashId,
  id,
  invalid,
  parseSource,
  parseStoredAsset,
  record,
  text,
  unique,
  type ArtifactSource,
  type StoredAsset,
} from "../research-package/schema";
import type { ManuscriptCitation } from "./paper/citations";
import type { AssetWriteInput } from "../research-package/repository";
import {
  createReviewAnchor,
  locateReviewAnchor,
  MAX_REVIEW_MESSAGE_LENGTH,
  MAX_REVIEW_QUOTE_LENGTH,
  REVIEW_CONTEXT_LENGTH,
  type ReviewAnchor,
} from "./review-model";
import { parseReviewAnchor } from "./review-storage";

export type CollabMode = "human" | "auto";
type CandidateStatus = "pending" | "accepted" | "rejected";

export interface SubmitEdit {
  expectedRevision: string;
  from: number;
  to: number;
  quote: string;
  source: ArtifactSource;
  feedbackIds?: string[];
  candidates: { replacement: string; reason: string }[];
  /** Reference a supplied raster from an inline Markdown image as review/<asset id>. */
  assets?: AssetWriteInput[];
  summary?: string;
}

export interface PostCollabSummary {
  expectedRevision: string;
  source: ArtifactSource;
  body: string;
}

export interface CollabCandidate {
  id: string;
  replacement: string;
  reason: string;
  status: CandidateStatus;
  assets: StoredAsset[];
}

export interface CollabSuggestion {
  id: string;
  anchor: ReviewAnchor;
  baseRevision: string;
  source: ArtifactSource;
  feedbackIds: string[];
  candidates: CollabCandidate[];
  status: CandidateStatus;
}

export interface CollabContribution {
  id: string;
  anchor: ReviewAnchor;
  before: string;
  replacement: string;
  source: ArtifactSource;
  feedbackIds: string[];
  kind: "direct" | "accepted";
  reverted: boolean;
  /** Revisions immediately surrounding the accepted range edit. */
  beforeRevision: string;
  afterRevision: string;
  /** Stores the reviewer decision when this contribution came from a suggestion. */
  suggestionId?: string;
  candidateId?: string;
}

export interface CollabSummary {
  source: ArtifactSource;
  body: string;
}

export interface CollabCheckpoint {
  revision: string;
  at: string;
  content: string;
}

export interface CollabDocument {
  schemaVersion: 1;
  origin?: ArtifactSource;
  originLocation?: { revision: string; range: { from: 0; to: number } };
  checkpointId?: string;
  mode: CollabMode;
  suggestions: CollabSuggestion[];
  contributions: CollabContribution[];
  summaries: CollabSummary[];
}

export type EditRange = { from: number; to: number };
export type LocatedSuggestion = Omit<CollabSuggestion, "candidates"> & {
  range: EditRange | null;
  stale: boolean;
  candidates: (CollabCandidate & { citations: ManuscriptCitation[] })[];
};
export type LocatedContribution = CollabContribution & {
  range: EditRange | null;
  stale: boolean;
};

export interface CollabState {
  mode: CollabMode;
  origin?: ArtifactSource;
  checkpoint?: Omit<CollabCheckpoint, "content">;
  suggestions: LocatedSuggestion[];
  contributions: LocatedContribution[];
  summaries: CollabSummary[];
}

export const MAX_CANDIDATES = 10;
export const MAX_REPLACEMENT_LENGTH = MAX_REVIEW_QUOTE_LENGTH;
export const MAX_COLLAB_RECORDS = 2_000;

export function newCollabDocument(mode: CollabMode): CollabDocument {
  return {
    schemaVersion: 1,
    mode,
    suggestions: [],
    contributions: [],
    summaries: [],
  };
}

export function parseCollabMode(mode: unknown): CollabMode {
  if (mode !== "human" && mode !== "auto")
    invalid("Markdown collaboration mode");
  return mode;
}

export function parseCollabSource(value: unknown) {
  const source = parseSource(value);
  if (source.agent.trim().toLowerCase() === "human")
    invalid("collaboration agent");
  return source;
}

export function parseFeedbackIds(value: unknown) {
  return unique(
    array(value, "feedback IDs", 100).map((value) => id(value, "feedback ID")),
    (value) => value,
    "feedback IDs",
  );
}

function parseStatus(value: unknown): CandidateStatus {
  if (value !== "pending" && value !== "accepted" && value !== "rejected")
    invalid("candidate status");
  return value;
}

export function parseCollabAsset(value: unknown): StoredAsset {
  const asset = parseStoredAsset(value);
  if (ASSET_TYPES[asset.mimeType].preview !== "image")
    invalid("suggestion image MIME type");
  return asset;
}

export function candidateStatus(
  candidates: CollabCandidate[],
): CandidateStatus {
  if (candidates.some((candidate) => candidate.status === "accepted"))
    return "accepted";
  return candidates.some((candidate) => candidate.status === "pending")
    ? "pending"
    : "rejected";
}

function parseSuggestion(value: unknown): CollabSuggestion {
  const input = record(
    value,
    [
      "id",
      "anchor",
      "baseRevision",
      "source",
      "feedbackIds",
      "candidates",
      "status",
    ],
    "suggestion",
  );
  const candidates = unique(
    array(input.candidates, "candidates", MAX_CANDIDATES).map((entry) => {
      const candidate = record(
        entry,
        ["id", "replacement", "reason", "status", "assets"],
        "candidate",
      );
      return {
        id: id(candidate.id, "candidate ID"),
        replacement: text(
          candidate.replacement,
          "candidate replacement",
          MAX_REPLACEMENT_LENGTH,
          true,
        ),
        reason: text(
          candidate.reason,
          "candidate reason",
          MAX_REVIEW_MESSAGE_LENGTH,
        ),
        status: parseStatus(candidate.status),
        assets: unique(
          array(candidate.assets, "candidate images", 50).map(parseCollabAsset),
          (asset) => asset.id,
          "candidate image IDs",
        ),
      };
    }),
    (candidate) => candidate.id,
    "candidate IDs",
  );
  const status = parseStatus(input.status);
  if (
    !candidates.length ||
    candidateStatus(candidates) !== status ||
    (status === "accepted" &&
      (candidates.filter((candidate) => candidate.status === "accepted")
        .length !== 1 ||
        candidates.some((candidate) => candidate.status === "pending")))
  )
    invalid("suggestion status");
  return {
    id: id(input.id, "suggestion ID"),
    anchor: parseReviewAnchor(input.anchor, true),
    baseRevision: hashId(input.baseRevision, "suggestion revision"),
    source: parseCollabSource(input.source),
    feedbackIds: parseFeedbackIds(input.feedbackIds),
    candidates,
    status,
  };
}

function parseContribution(value: unknown): CollabContribution {
  const input = record(
    value,
    [
      "id",
      "anchor",
      "before",
      "replacement",
      "source",
      "feedbackIds",
      "kind",
      "reverted",
      "beforeRevision",
      "afterRevision",
      "suggestionId",
      "candidateId",
    ],
    "contribution",
  );
  if (
    (input.kind !== "direct" && input.kind !== "accepted") ||
    typeof input.reverted !== "boolean"
  )
    invalid("contribution state");
  const anchor = parseReviewAnchor(input.anchor, true);
  const replacement = text(
    input.replacement,
    "contribution replacement",
    MAX_REPLACEMENT_LENGTH,
    true,
  );
  if (anchor.quote !== replacement) invalid("contribution range");
  if (
    (input.kind === "accepted") !== (input.suggestionId !== undefined) ||
    (input.candidateId !== undefined && input.kind !== "accepted")
  )
    invalid("contribution suggestion");
  return {
    id: id(input.id, "contribution ID"),
    anchor,
    before: text(
      input.before,
      "contribution original",
      MAX_REPLACEMENT_LENGTH,
      true,
    ),
    replacement,
    source: parseCollabSource(input.source),
    feedbackIds: parseFeedbackIds(input.feedbackIds),
    kind: input.kind,
    reverted: input.reverted,
    beforeRevision: hashId(
      input.beforeRevision,
      "contribution original revision",
    ),
    afterRevision: hashId(input.afterRevision, "contribution new revision"),
    ...(input.suggestionId === undefined
      ? {}
      : { suggestionId: id(input.suggestionId, "contribution suggestion ID") }),
    ...(input.candidateId === undefined
      ? {}
      : { candidateId: id(input.candidateId, "contribution candidate ID") }),
  };
}

export function parseCollabSummary(value: unknown): CollabSummary {
  const input = record(value, ["source", "body"], "collaboration summary");
  return {
    source: parseCollabSource(input.source),
    body: text(input.body, "summary", MAX_REVIEW_MESSAGE_LENGTH),
  };
}

export function parseCollabDocument(value: unknown): CollabDocument {
  const input = record(
    value,
    [
      "schemaVersion",
      "mode",
      "suggestions",
      "contributions",
      "summaries",
      "origin",
      "originLocation",
      "checkpointId",
    ],
    "collaboration data",
  );
  if (input.schemaVersion !== 1) invalid("collaboration schema version");
  let originLocation: CollabDocument["originLocation"];
  if (input.originLocation !== undefined) {
    const location = record(
      input.originLocation,
      ["revision", "range"],
      "initial draft location",
    );
    const range = record(location.range, ["from", "to"], "initial draft range");
    if (
      input.origin === undefined ||
      range.from !== 0 ||
      typeof range.to !== "number" ||
      !Number.isSafeInteger(range.to) ||
      range.to < 0
    )
      invalid("initial draft range");
    originLocation = {
      revision: hashId(location.revision, "initial draft revision"),
      range: { from: 0, to: range.to },
    };
  }
  return {
    schemaVersion: 1,
    mode: parseCollabMode(input.mode),
    ...(input.origin === undefined
      ? {}
      : { origin: parseCollabSource(input.origin) }),
    ...(originLocation ? { originLocation } : {}),
    ...(input.checkpointId === undefined
      ? {}
      : { checkpointId: id(input.checkpointId, "checkpoint ID") }),
    suggestions: unique(
      array(input.suggestions, "suggestions", MAX_COLLAB_RECORDS).map(
        parseSuggestion,
      ),
      (value) => value.id,
      "suggestion IDs",
    ),
    contributions: unique(
      array(input.contributions, "contributions", MAX_COLLAB_RECORDS).map(
        parseContribution,
      ),
      (value) => value.id,
      "contribution IDs",
    ),
    summaries: array(input.summaries, "summaries", MAX_COLLAB_RECORDS).map(
      parseCollabSummary,
    ),
  };
}

export function editAnchor(
  doc: string,
  from: number,
  to: number,
): ReviewAnchor {
  if (
    from < 0 ||
    to < from ||
    to > doc.length ||
    to - from > MAX_REVIEW_QUOTE_LENGTH
  )
    invalid("edit range");
  const regular = createReviewAnchor(doc, from, to);
  if (regular) return regular;
  // Reuse section detection for insertion or whitespace ranges.
  const heading =
    createReviewAnchor(doc.slice(0, from) + "x", from, from + 1)?.heading ?? "";
  return {
    from,
    to,
    quote: doc.slice(from, to),
    prefix: doc.slice(Math.max(0, from - REVIEW_CONTEXT_LENGTH), from),
    suffix: doc.slice(to, to + REVIEW_CONTEXT_LENGTH),
    heading,
  };
}

export function locateEditAnchor(
  doc: string,
  anchor: ReviewAnchor,
  sameRevision: boolean,
): EditRange | null {
  if (sameRevision) {
    return anchor.to <= doc.length &&
      doc.slice(anchor.from, anchor.to) === anchor.quote
      ? { from: anchor.from, to: anchor.to }
      : null;
  }
  if (anchor.quote.trim()) {
    const range = locateReviewAnchor(doc, anchor);
    if (!range) return null;
    // After history expires or sync moves the review to another device, a
    // duplicate quote alone cannot establish an editable range.
    const prefix = anchor.prefix.slice(-24);
    const suffix = anchor.suffix.slice(0, 24);
    const matchingPrefix =
      /[\p{L}\p{N}]/u.test(prefix) &&
      doc.slice(Math.max(0, range.from - prefix.length), range.from) === prefix;
    const matchingSuffix =
      /[\p{L}\p{N}]/u.test(suffix) &&
      doc.slice(range.to, range.to + suffix.length) === suffix;
    return matchingPrefix || matchingSuffix ? range : null;
  }
  const context = anchor.prefix + anchor.quote + anchor.suffix;
  if (!context) return null;
  const from = doc.indexOf(context);
  if (from < 0 || doc.indexOf(context, from + 1) >= 0) return null;
  return {
    from: from + anchor.prefix.length,
    to: from + anchor.prefix.length + anchor.quote.length,
  };
}

/** Return only the paragraph containing the anchor and one paragraph on each side. */
export function adjacentContext(doc: string, from: number, to: number) {
  const fromLimit = Math.max(0, from - 2_048);
  const before = doc.slice(fromLimit, from);
  const mid = doc.slice(from, Math.min(to, from + 2_048));
  const after = doc.slice(to, to + 2_048);
  const breaks = /\n[\t ]*\n/g;
  const starts = [...before.matchAll(breaks)];
  const start = starts.at(-2);
  const ends = [...after.matchAll(breaks)];
  const end = ends[1];
  return (
    before.slice(start ? start.index + start[0].length : 0) +
    mid +
    after.slice(0, end?.index)
  );
}

export function collabConflict(
  revision: string,
  message = "The Markdown document changed. Read the latest review bundle and try again.",
) {
  return new ArtifactError("WRITE_CONFLICT", message, true, revision);
}
