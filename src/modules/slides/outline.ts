import { parser } from "@lezer/markdown";
import type { Slide, SlideDeck } from "./schema";

/** Group headings start slides. Keep Markdown source and portable links in each section. */
export function deckFromOutline(title: string, markdown: string): SlideDeck {
  const slides: Slide[] = [];
  const tree = parser.parse(markdown);
  let heading = title;
  let start = 0;
  let inSection = false;
  function append(end: number) {
    const body = markdown.slice(start, end).trim();
    if (!body && !inSection) return;
    const id = `slide-${slides.length + 1}`;
    slides.push({
      id,
      layout: "content",
      blocks: [
        { id: `${id}-heading`, type: "heading", text: heading },
        ...(body
          ? [{ id: `${id}-text`, type: "text" as const, text: body }]
          : []),
      ],
    });
  }
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "ATXHeading1" && node.from === 0) {
      start = node.to;
    } else if (node.name === "ATXHeading2") {
      append(node.from);
      inSection = true;
      heading = markdown
        .slice(node.from, node.to)
        .replace(/^##\s+/, "")
        .trim();
      start = node.to;
    }
  }
  append(markdown.length);
  if (!slides.length)
    slides.push({
      id: "slide-1",
      layout: "title",
      blocks: [{ id: "slide-1-heading", type: "heading", text: title }],
    });
  return { schemaVersion: 1, title, slides };
}
