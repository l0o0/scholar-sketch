import type { AttachmentSource, CanvasNode } from "./academic";
import { canvasMarkdownAssets } from "./asset-references";
import { canvasNodeLinkUrl } from "./link-card";

/** Cards keep enough height to show the note's preview after linking. */
const LINKED_NOTE_MIN_HEIGHT = 200;
const MAX_TITLE_LENGTH = 80;

/**
 * The Markdown a card would save as a note, or undefined if it has none.
 * Linking replaces the card, so cards that carry more than text (embedded
 * files, references or a Zotero note source) are not offered. Neither are
 * cards whose text shows whiteboard images (`assets/f-…`): those files live
 * in the board package, and the new note could not find them.
 */
export function cardNoteText(node: CanvasNode): string | undefined {
  if (
    node.kind === "note" &&
    (node.attachments?.length || node.references?.length || node.source)
  )
    return undefined;
  const text =
    node.kind === "note"
      ? node.content
      : node.kind === "text" && !canvasNodeLinkUrl(node)
        ? node.data.title
        : undefined;
  if (!text?.trim() || canvasMarkdownAssets(text).length) return undefined;
  return text.trim();
}

/** First heading, else the first line, without Markdown markers. */
export function noteTitleFromText(text: string, fallback: string): string {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const heading = lines.find((line) => /^#{1,6}\s+\S/.test(line));
  const first = heading ?? lines.find(Boolean) ?? "";
  const title = first
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+>]\s+|^\d+[.)]\s+/, "")
    .replace(/[*_`~=]+/g, "")
    .replace(
      /\[\[([^\]|]+)\|?([^\]]*)\]\]/g,
      (_m, target, label) => label || target,
    )
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .trim();
  return (title || fallback).slice(0, MAX_TITLE_LENGTH).trim();
}

/** The same card, now pointing at the saved Markdown note. */
export function linkCardToNote(
  node: CanvasNode,
  source: AttachmentSource,
  title: string,
): CanvasNode {
  return {
    id: node.id,
    kind: "attachment",
    position: node.position,
    width: node.width,
    height: Math.max(node.height, LINKED_NOTE_MIN_HEIGHT),
    ...("frameId" in node && node.frameId ? { frameId: node.frameId } : {}),
    data: {
      title,
      source,
      contentType: "text/markdown",
      availability: "available",
    },
  } as CanvasNode;
}
