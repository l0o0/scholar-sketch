import type { DocumentLinkCandidate } from "./document-links";
import type { LinkPreviewContentOptions } from "./link-preview-content";

/** The whiteboards a `![[Name.canvas]]` embed could mean, by title or filename. */
export function matchWhiteboards(
  name: string,
  candidates: readonly DocumentLinkCandidate[],
): DocumentLinkCandidate[] {
  const wanted = new Set(
    [name, name.replace(/\.canvas$/i, "")].map((value) =>
      value.trim().toLocaleLowerCase(),
    ),
  );
  return candidates.filter(
    (candidate) =>
      candidate.kind === "canvas" &&
      candidate.itemID !== undefined &&
      [candidate.title, candidate.filename ?? ""].some((value) =>
        wanted.has(value.trim().toLocaleLowerCase()),
      ),
  );
}

/**
 * Title and overview picture for `![[Board.canvas]]` in a note preview.
 * Ambiguous or missing names return null so the embed stays a link.
 */
export async function loadWhiteboardEmbed(
  name: string,
  { currentItem, win }: LinkPreviewContentOptions,
): Promise<{ title: string; svg: string } | null> {
  const { searchDocumentLinks } = await import("./document-links");
  const candidates = await searchDocumentLinks(
    currentItem,
    name.replace(/\.canvas$/i, ""),
    false,
    { filter: "all", win },
  );
  const matches = matchWhiteboards(name, candidates);
  if (matches.length !== 1) return null;
  const item = Zotero.Items.get(matches[0].itemID!);
  if (!item || item.deleted) return null;
  const [{ readCanvasDocument }, { canvasOverviewSvg }] = await Promise.all([
    import("../whiteboard/api"),
    import("../../../packages/whiteboard/src/model/overview"),
  ]);
  const svg = canvasOverviewSvg(await readCanvasDocument(item));
  return svg ? { title: matches[0].title, svg } : null;
}
