import { getString } from "../../utils/locale";
import { parseMarkdownImages } from "../markdown/images/model";
import type { CanvasDocument } from "../../../packages/whiteboard/src/model/document";

export function outlineLabels() {
  return {
    source: getString("whiteboard-open-source"),
    ungrouped: getString("whiteboard-export-ungrouped"),
    quote: getString("whiteboard-kind-quote"),
    note: getString("whiteboard-kind-note"),
    evidence: getString("whiteboard-add-evidence"),
  };
}

/** A canvas outline carries captions, never the note's image bytes. */
export function outlineText(markdown: string) {
  for (const image of parseMarkdownImages(markdown).reverse()) {
    markdown =
      markdown.slice(0, image.from) +
      (image.title?.trim() || image.alt) +
      markdown.slice(image.to);
  }
  return markdown;
}

/** Resolve captions before closing Markdown fences and appending portable
 * sources. The caption itself can start a fence. */
export function outlineDocument(doc: CanvasDocument): CanvasDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) => {
      if (node.kind === "note")
        return { ...node, content: outlineText(node.content) };
      if (node.kind === "quote") {
        const { comment, text } = node.snapshot;
        return {
          ...node,
          snapshot: {
            ...node.snapshot,
            comment: comment && outlineText(comment),
            text: text && outlineText(text),
          },
        };
      }
      return node;
    }),
  };
}
