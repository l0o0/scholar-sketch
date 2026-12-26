import { parser } from "@lezer/markdown";
import { stripFrontmatter } from "../markdown/frontmatter";
import { parseMarkdownImages } from "../markdown/images/model";
import { isZoteroDocumentLink } from "../markdown/document-link-shared";
import { SLIDE_SOURCE_LINK } from "./block-text";
import { comparisonColumns, suggestSlideLayout } from "./auto-layout";
import { SLIDES_LIMITS, type Slide, type SlideBlock } from "./schema";

/** Resolve an image source written in the note to a deck asset path, or null if unavailable. */
export type SlideImageResolver = (source: string) => string | null;

interface Section {
  heading?: string;
  level: number;
  /** What the audience sees. */
  body: string;
  /** Speaker notes: everything after a `Note:` line, never shown. */
  notes: string;
  /** The first H1 of a heading-structured note becomes the cover. */
  cover?: boolean;
}

const HEADINGS = /^(?:ATX|Setext)Heading(\d)$/;
// Advanced Slides convention: text after a line that is only `Note:` is spoken, not shown.
// Requiring the marker on its own line keeps ordinary "Note: ..." sentences visible.
const NOTES = /^[ \t]*(?:notes?|备注|讲稿)[ \t]*[:：][ \t]*$/im;

function headingText(source: string, level: number) {
  return source
    .replace(level ? /^#{1,6}[ \t]+/ : /^/, "")
    .replace(/\r?\n[=-]+\s*$/, "") // Setext underline
    .replace(/[ \t]+#+[ \t]*$/, "") // closing ATX hashes
    .trim();
}

/**
 * Wiki links rely on the original note's context. Canonical Zotero targets
 * already identify the library, attachment and selection without that context.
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
    .replace(SLIDE_SOURCE_LINK, (source, label: string, href: string) =>
      isZoteroDocumentLink(href) ? source : label,
    );
}

function sections(markdown: string): Section[] {
  const tree = parser.parse(markdown);
  const top: { name: string; from: number; to: number }[] = [];
  const markers: { from: number; to: number }[] = [];
  tree.iterate({
    enter({ node }) {
      const { name, from, to } = node;
      if (name === "Paragraph" || name.startsWith("SetextHeading")) {
        // A bare marker can continue a list or quote paragraph. Include the
        // original line prefix so "- Note:" and "> Note:" remain public.
        const start = markdown.lastIndexOf("\n", from - 1) + 1;
        const match = NOTES.exec(markdown.slice(start, to));
        if (match) {
          const marker = start + match.index;
          markers.push({ from: marker, to: marker + match[0].length });
          // A Setext underline can turn the marker and notes into one heading.
          return false;
        }
        if (name === "Paragraph") return false;
      }
      if (
        (name === "HorizontalRule" || HEADINGS.test(name)) &&
        node.parent?.name === "Document"
      )
        top.push({ name, from, to });
    },
  });
  const result: Section[] = [];
  /**
   * Splits a part into what is shown and what is spoken before anything is
   * taken from it, so a heading in the notes never titles a public slide.
   * Code blocks are separate nodes, so a `Note:` line in code is just code.
   */
  const split = (from: number, to: number) => {
    const marker = markers.find((m) => m.from >= from && m.to <= to);
    return {
      end: marker ? marker.from : to,
      notes: marker ? markdown.slice(marker.to, to).trim() : "",
    };
  };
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
      const { end, notes } = split(from, to);
      const heading = top.find(
        (node) =>
          node.from >= from && node.to <= end && HEADINGS.test(node.name),
      );
      if (!heading) {
        result.push({ level: 0, body: markdown.slice(from, end), notes });
        continue;
      }
      const level = Number(HEADINGS.exec(heading.name)![1]);
      result.push({
        heading: headingText(markdown.slice(heading.from, heading.to), level),
        level,
        cover: level === 1 && !result.length,
        body:
          markdown.slice(from, heading.from) + markdown.slice(heading.to, end),
        notes,
      });
    }
    return result.filter(
      (part) => part.heading || part.body.trim() || part.notes,
    );
  }
  // Heading structure: a leading H1 is the cover, later H1s open sections and
  // H2s open content slides. Deeper headings stay inside their slide.
  let current: Omit<Section, "body" | "notes"> = { level: 0 };
  let cursor = 0;
  const flush = (to: number) => {
    const { end, notes } = split(cursor, to);
    const body = markdown.slice(cursor, end);
    if (current.heading || body.trim() || notes)
      result.push({ ...current, body, notes });
  };
  for (const node of top) {
    const match = HEADINGS.exec(node.name);
    const level = match ? Number(match[1]) : 0;
    if (level !== 1 && level !== 2) continue;
    flush(node.from);
    current = {
      heading: headingText(markdown.slice(node.from, node.to), level),
      level,
      cover: level === 1 && !result.some((s) => s.heading),
    };
    cursor = node.to;
  }
  flush(markdown.length);
  return result;
}

/** Block limits count UTF-16 code units, so a split may land inside a pair. */
function textLimit(value: string): number {
  const limit = SLIDES_LIMITS.text;
  return value.length > limit && /[\uD800-\uDBFF]/.test(value[limit - 1])
    ? limit - 1
    : limit;
}

/** Text in pieces a text block can hold, broken between paragraphs. */
function textPieces(value: string): string[] {
  const pieces: string[] = [];
  let piece = "";
  for (const paragraph of value.split(/\n{2,}/)) {
    const joined = piece ? `${piece}\n\n${paragraph}` : paragraph;
    if (joined.length <= SLIDES_LIMITS.text) {
      piece = joined;
      continue;
    }
    if (piece) pieces.push(piece);
    piece = paragraph;
    while (piece.length > SLIDES_LIMITS.text) {
      const end = textLimit(piece);
      pieces.push(piece.slice(0, end));
      piece = piece.slice(end);
    }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function blocksFromBody(
  id: string,
  body: string,
  resolveImage: SlideImageResolver,
  report: ConversionReport,
): SlideBlock[] {
  const blocks: SlideBlock[] = [];
  let text: string[] = [];
  const pushText = () => {
    const value = slideTextFromMarkdown(text.join("\n\n").trim());
    text = [];
    for (const piece of value ? textPieces(value) : [])
      blocks.push({
        id: `${id}-text-${blocks.length + 1}`,
        type: "text",
        text: piece,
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
  const room = SLIDES_LIMITS.blocksPerSlide - 1;
  if (blocks.length > room) report.lost = true;
  return blocks.slice(0, room);
}

interface ConversionReport {
  /** Something did not fit the deck's limits and was left out. */
  lost: boolean;
}

/**
 * Turn a Markdown note into a slide deck. Slides break at `---` rules when the
 * note has them, otherwise at H1 (cover, sections) and H2 (content) headings.
 * `lost` says that part of the note did not fit the deck's limits.
 */
export function convertMarkdownToSlides(
  title: string,
  markdown: string,
  resolveImage: SlideImageResolver = () => null,
): { slides: Slide[]; lost: boolean } {
  const slides: Slide[] = [];
  const report: ConversionReport = { lost: false };
  const { body } = stripFrontmatter(markdown.replace(/\r\n?/g, "\n"));
  const parts = sections(body);
  for (const section of parts) {
    if (slides.length >= SLIDES_LIMITS.slides) {
      report.lost = true;
      break;
    }
    const id = `slide-${slides.length + 1}`;
    const notes = section.notes;
    if (notes.length > SLIDES_LIMITS.text) report.lost = true;
    const body = blocksFromBody(id, section.body, resolveImage, report);
    const heading: SlideBlock[] = section.heading
      ? [
          {
            id: `${id}-heading`,
            type: "heading",
            text: slideTextFromMarkdown(section.heading),
          },
        ]
      : [];
    const first = body[0];
    if (section.level === 2 && body.length === 1 && first.type === "text") {
      const pair = comparisonColumns(first.text);
      if (pair)
        body.splice(
          0,
          1,
          { ...first, text: pair[0] },
          { id: id + "-text-2", type: "text", text: pair[1] },
        );
    }
    const blocks = [...heading, ...body];
    const layout: Slide["layout"] = section.cover
      ? "title"
      : section.level === 1 && !body.some((block) => block.type === "image")
        ? "section"
        : body.length
          ? suggestSlideLayout(blocks)
          : "content";
    slides.push({
      id,
      layout,
      blocks,
      ...(notes ? { notes: notes.slice(0, textLimit(notes)) } : {}),
    });
  }
  if (slides[0]?.layout !== "title" && slides.length < SLIDES_LIMITS.slides)
    slides.unshift({
      id: "slide-cover",
      layout: "title",
      blocks: [{ id: "slide-cover-heading", type: "heading", text: title }],
    });
  return { slides, lost: report.lost };
}

export function deckSlidesFromMarkdown(
  title: string,
  markdown: string,
  resolveImage: SlideImageResolver = () => null,
): Slide[] {
  return convertMarkdownToSlides(title, markdown, resolveImage).slides;
}
