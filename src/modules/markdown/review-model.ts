import type { ArtifactRef, ArtifactSource } from "../research-package/schema";
import { noteHeadings } from "./note-links";

export const REVIEW_SCHEMA_VERSION = 1;
export const MAX_REVIEW_JSON_BYTES = 5 * 1024 * 1024;
export const MAX_REVIEW_THREADS = 1_000;
export const MAX_REVIEW_MESSAGE_LENGTH = 16_384;
export const MAX_REVIEW_QUOTE_LENGTH = 16_384;
export const MAX_REVIEW_MESSAGES = 100;
export const REVIEW_CONTEXT_LENGTH = 96;
export const MAX_REVIEW_HEADING_LENGTH = 512;

export interface ReviewAnchor {
  from: number;
  to: number;
  quote: string;
  prefix: string;
  suffix: string;
  heading: string;
}

export type ReviewAuthor = `zotero:${number}` | `local:${string}`;

export interface ReviewMessage {
  id: string;
  body: string;
  source: ArtifactSource;
  author?: ReviewAuthor;
  state: "draft" | "submitted";
  submittedAt?: string;
  publicationId?: string;
  inReplyTo?: string;
}

export interface ReviewThread {
  id: string;
  anchor: ReviewAnchor;
  baseRevision: string;
  kind: "comment" | "question";
  resolved: boolean;
  messages: ReviewMessage[];
}

export interface ReviewBundle {
  target: ArtifactRef & { type: "markdown" };
  revision: string;
  threads: ReviewThread[];
}

export interface PostReviewQuestion {
  expectedRevision: string;
  from: number;
  to: number;
  body: string;
  source: ArtifactSource;
}

export interface ReplyReviewThread {
  expectedRevision: string;
  threadId: string;
  body: string;
  source: ArtifactSource;
}

export async function reviewRevision(doc: string): Promise<string> {
  const bytes = new TextEncoder().encode(doc.replace(/\r\n?/g, "\n"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function headingAt(headings: ReturnType<typeof noteHeadings>, at: number) {
  let low = 0;
  let high = headings.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (headings[mid].from <= at) low = mid + 1;
    else high = mid;
  }
  return headings[low - 1]?.text.slice(0, MAX_REVIEW_HEADING_LENGTH) ?? "";
}

export function createReviewAnchor(
  doc: string,
  from: number,
  to: number,
): ReviewAnchor | null {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    from >= to ||
    to > doc.length ||
    to - from > MAX_REVIEW_QUOTE_LENGTH
  )
    return null;
  const quote = doc.slice(from, to);
  if (!quote.trim()) return null;
  return {
    from,
    to,
    quote,
    prefix: doc.slice(Math.max(0, from - REVIEW_CONTEXT_LENGTH), from),
    suffix: doc.slice(to, to + REVIEW_CONTEXT_LENGTH),
    heading: headingAt(noteHeadings(doc), from),
  };
}

function contextMatch(left: string, right: string, fromEnd = false) {
  const length = Math.min(left.length, right.length);
  let matched = 0;
  while (matched < length) {
    const a = fromEnd ? left.length - 1 - matched : matched;
    const b = fromEnd ? right.length - 1 - matched : matched;
    if (left[a] !== right[b]) break;
    matched++;
  }
  return matched;
}

export function locateReviewAnchor(
  doc: string,
  anchor: ReviewAnchor,
): { from: number; to: number } | null {
  const first = doc.indexOf(anchor.quote);
  if (first < 0 || !anchor.quote) return null;
  const length = anchor.quote.length;
  let next = doc.indexOf(anchor.quote, first + 1);
  const headings = noteHeadings(doc);
  if (next < 0) {
    if (anchor.heading && headingAt(headings, first) !== anchor.heading) {
      // Rewriting the selected sentence can leave its duplicate in another
      // section. A unique quote alone would attach feedback to the wrong claim.
      if (headings.some((entry) => entry.text === anchor.heading)) return null;
      const prefix = contextMatch(anchor.prefix, doc.slice(0, first), true);
      const suffix = contextMatch(anchor.suffix, doc.slice(first + length));
      const context =
        anchor.prefix.slice(anchor.prefix.length - prefix) +
        anchor.suffix.slice(0, suffix);
      if (!/[\p{L}\p{N}]/u.test(context)) return null;
    }
    return { from: first, to: first + length };
  }

  let position = first;
  let best = -1;
  let bestScore = 0;
  let tied = false;
  while (position >= 0) {
    const end = position + length;
    const prefix = doc.slice(
      Math.max(0, position - REVIEW_CONTEXT_LENGTH),
      position,
    );
    const suffix = doc.slice(end, end + REVIEW_CONTEXT_LENGTH);
    const score =
      (anchor.heading && headingAt(headings, position) === anchor.heading
        ? 1
        : 0) +
      contextMatch(anchor.prefix, prefix, true) +
      contextMatch(anchor.suffix, suffix);
    if (score > bestScore) {
      best = position;
      bestScore = score;
      tied = false;
    } else if (score === bestScore) {
      tied = true;
    }
    position = next;
    next = position < 0 ? -1 : doc.indexOf(anchor.quote, position + 1);
  }
  return tied || best < 0 ? null : { from: best, to: best + length };
}
