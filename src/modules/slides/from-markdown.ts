import { parser } from "@lezer/markdown";
import { parseMarkdownImages } from "../markdown/images/model";
import { SLIDES_LIMITS, type Slide, type SlideBlock } from "./schema";

/** Resolve an image source written in the note to a deck asset path, or null if unavailable. */
export type SlideImageResolver = (source: string) => string | null;

interface Section {
  heading?: string;
  level: number;
  body: string;
  /** The first H1 of a heading-structured note becomes the cover. */
  cover?: boolean;
}

const HEADINGS = /^(?:ATX|Setext)Heading(\d)$/;
// Advanced Slides convention: text after a line that is only `Note:` is spoken, not shown.
// Requiring the marker on its own line keeps ordinary "Note: ..." sentences visible.
const NOTES = /^[ \t]*(?:notes?|备注|讲稿)[ \t]*[:：][ \t]*$/im;

function stripFrontmatter(markdown: string) {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  return match ? markdown.slice(match[0].length) : markdown;
}

function headingText(source: string, level: number) {
  return source
    .replace(level ? /^#{1,6}[ \t]+/ : /^/, "")
    .replace(/\r?\n[=-]+\s*$/, "") // Setext underline
    .replace(/[ \t]+#+[ \t]*$/, "") // closing ATX hashes
    .trim();
}

/**
 * Wiki and Zotero links are navigation inside the library. A slide shows their
 * visible text; portable citations such as `[@zotero-user-KEY]` stay intact.
 */
export function slideTextFromMarkdown(text: string) {
  return text
    .replace(/(?<!!)\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, "$2")
    .replace(/(?<!!)\[\[([^\]|\n]+)\]\]/g, (_m, target: string) =>
      target
        .replace(/--[A-Za-z0-9]{8}(?=$|#)/, "")
        .replace(/^#/, "")
        .replace(/#/g, " › ")
        .trim(),
    )
    .replace(/(?<!!)\[([^\]\n]+)\]\(zotero:\/\/[^)\s]*\)/g, "$1");
}

function sections(markdown: string): Section[] {
  const tree = parser.parse(markdown);
  const top: { name: string; from: number; to: number }[] = [];
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling)
    top.push({ name: node.name, from: node.from, to: node.to });
  const result: Section[] = [];
  if (top.some((node) => node.name === "HorizontalRule")) {
    // Explicit slide breaks. The first heading of each part names that slide.
    let start = 0;
    const parts: [number, number][] = [];
    for (const node of top)
      if (node.name === "HorizontalRule") {
        parts.push([start, node.from]);
        start = node.to;
      }
    parts.push([start, markdown.length]);
    for (const [from, to] of parts) {
      const heading = top.find(
        (node) =>
          node.from >= from && node.to <= to && HEADINGS.test(node.name),
      );
      if (!heading) {
        result.push({ level: 0, body: markdown.slice(from, to) });
        continue;
      }
      const level = Number(HEADINGS.exec(heading.name)![1]);
      result.push({
        heading: headingText(markdown.slice(heading.from, heading.to), level),
        level,
        cover: level === 1 && !result.length,
        body:
          markdown.slice(from, heading.from) + markdown.slice(heading.to, to),
      });
    }
    return result.filter((part) => part.heading || part.body.trim());
  }
  // Heading structure: a leading H1 is the cover, later H1s open sections and
  // H2s open content slides. Deeper headings stay inside their slide.
  let current: Section = { level: 0, body: "" };
  let cursor = 0;
  const flush = (end: number) => {
    current.body += markdown.slice(cursor, end);
    if (current.heading || current.body.trim()) result.push(current);
  };
  for (const node of top) {
    const match = HEADINGS.exec(node.name);
    const level = match ? Number(match[1]) : 0;
    if (level !== 1 && level !== 2) continue;
    flush(node.from);
    current = {
      heading: headingText(markdown.slice(node.from, node.to), level),
      level,
      body: "",
      cover: level === 1 && !result.some((s) => s.heading),
    };
    cursor = node.to;
  }
  flush(markdown.length);
  return result;
}

function blocksFromBody(
  id: string,
  body: string,
  resolveImage: SlideImageResolver,
): SlideBlock[] {
  const blocks: SlideBlock[] = [];
  let text: string[] = [];
  const pushText = () => {
    const value = slideTextFromMarkdown(text.join("\n\n").trim());
    text = [];
    if (value)
      blocks.push({
        id: `${id}-text-${blocks.length + 1}`,
        type: "text",
        text: value.slice(0, SLIDES_LIMITS.text),
      });
  };
  // Blank lines separate paragraphs. Fenced code keeps its blank lines.
  const chunks: string[] = [];
  let fence: string | null = null;
  let chunk: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (!fence || marker.startsWith(fence))) {
      fence = fence ? null : marker;
    }
    if (!fence && !line.trim()) {
      if (chunk.length) chunks.push(chunk.join("\n"));
      chunk = [];
    } else chunk.push(line);
  }
  if (chunk.length) chunks.push(chunk.join("\n"));
  for (const paragraph of chunks) {
    const trimmed = paragraph.trim();
    const wiki = /^!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]$/.exec(trimmed);
    const [image] = parseMarkdownImages(trimmed);
    const alone =
      wiki ?? (image && image.from === 0 && image.to === trimmed.length);
    const source = wiki ? `assets/${wiki[1].trim()}` : image?.source;
    const asset = alone && source ? resolveImage(source) : null;
    if (!asset) {
      text.push(paragraph);
      continue;
    }
    pushText();
    const caption = wiki ? "" : (image?.title ?? image?.alt ?? "").trim();
    blocks.push({
      id: `${id}-image-${blocks.length + 1}`,
      type: "image",
      asset,
      ...(caption ? { caption } : {}),
    });
  }
  pushText();
  return blocks.slice(0, SLIDES_LIMITS.blocksPerSlide - 1);
}

/**
 * Turn a Markdown note into a slide deck. Slides break at `---` rules when the
 * note has them, otherwise at H1 (cover, sections) and H2 (content) headings.
 */
export function deckSlidesFromMarkdown(
  title: string,
  markdown: string,
  resolveImage: SlideImageResolver = () => null,
): Slide[] {
  const slides: Slide[] = [];
  for (const section of sections(stripFrontmatter(markdown))) {
    if (slides.length >= SLIDES_LIMITS.slides) break;
    const id = `slide-${slides.length + 1}`;
    const notesAt = NOTES.exec(section.body);
    const visible = notesAt
      ? section.body.slice(0, notesAt.index)
      : section.body;
    const notes = notesAt
      ? section.body.slice(notesAt.index + notesAt[0].length).trim()
      : "";
    const body = blocksFromBody(id, visible, resolveImage);
    const heading: SlideBlock[] = section.heading
      ? [
          {
            id: `${id}-heading`,
            type: "heading",
            text: slideTextFromMarkdown(section.heading),
          },
        ]
      : [];
    const images = body.filter((block) => block.type === "image").length;
    const prose = body.length - images;
    const layout: Slide["layout"] = section.cover
      ? "title"
      : section.level === 1 && !images
        ? "section"
        : images === 1 && prose > 0
          ? "image-right"
          : "content";
    slides.push({
      id,
      layout,
      blocks: [...heading, ...body],
      ...(notes ? { notes: notes.slice(0, SLIDES_LIMITS.text) } : {}),
    });
  }
  if (slides[0]?.layout !== "title" && slides.length < SLIDES_LIMITS.slides)
    slides.unshift({
      id: "slide-cover",
      layout: "title",
      blocks: [{ id: "slide-cover-heading", type: "heading", text: title }],
    });
  return slides;
}
