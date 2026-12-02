import type { EditorReviewRange } from "./editor-protocol";
import { stripFrontmatter } from "./frontmatter";
import { renderMarkdownCore } from "./preview-render-core";

function occurrence(text: string, quote: string, ordinal: number) {
  let offset = -1;
  for (let index = 0; index <= ordinal; index++) {
    offset = text.indexOf(quote, offset + 1);
    if (offset < 0) return null;
  }
  return offset;
}

function visibleFragment(doc: Document, source: string) {
  const parser = new doc.defaultView!.DOMParser();
  return (
    parser
      .parseFromString(renderMarkdownCore(source), "text/html")
      .body.textContent?.trim() ?? ""
  );
}

function renderedText(container: Element) {
  const walker = container.ownerDocument.createTreeWalker(container, 4);
  const nodes: { node: Text; from: number; to: number }[] = [];
  let text = "";
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    const node = next as Text;
    if (
      !node.data ||
      node.parentElement?.closest("script,style,.katex-html,svg")
    )
      continue;
    nodes.push({ node, from: text.length, to: text.length + node.length });
    text += node.data;
  }
  return { text, nodes };
}

function project(
  blockSource: string,
  raw: string,
  from: number,
  text: string,
  doc: Document,
): EditorReviewRange | null {
  const ordinal = blockSource.slice(0, from).split(raw).length - 1;
  // Repeated text maps in order only when the source and rendered block
  // agree on how many times it occurs (Markdown attributes can hide matches).
  const rawCount = blockSource.split(raw).length;
  const renderedCount = text.split(raw).length;
  if (rawCount === renderedCount) {
    const offset = occurrence(text, raw, ordinal);
    if (offset !== null) return { from: offset, to: offset + raw.length };
  }
  const visible = visibleFragment(doc, raw);
  if (!visible || visible === raw) return null;
  const offset = text.indexOf(visible);
  return offset >= 0 && text.indexOf(visible, offset + 1) < 0
    ? { from: offset, to: offset + visible.length }
    : null;
}

/** Project source-backed review ranges into rendered text without replacing links. */
export function paintPreviewReview(
  host: HTMLElement,
  source: string,
  ranges: ReadonlyMap<string, EditorReviewRange>,
): Map<string, HTMLElement> {
  const targets = new Map<string, HTMLElement>();
  const article = host.querySelector(".zotero-markdown-preview-inner");
  if (!article) return targets;
  for (const mark of article.querySelectorAll("mark[data-zmd-review]")) {
    const parent = mark.parentNode!;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
  if (!ranges.size) return targets;

  const doc = article.ownerDocument;
  const body = stripFrontmatter(source).body;
  const offset = source.length - body.length;
  const lines = [offset];
  for (let index = 0; index < body.length; index++) {
    if (body[index] === "\n") lines.push(offset + index + 1);
  }
  lines.push(source.length);
  const selector = "[data-zmd-source-lines]";
  for (const block of article.querySelectorAll<HTMLElement>(selector)) {
    if (block.querySelector(selector)) continue;
    const [start, end] = block.dataset.zmdSourceLines!.split(":").map(Number);
    const blockStart = lines[start];
    const blockEnd = lines[end];
    const nearby = [...ranges].filter(
      ([, range]) => range.from < blockEnd && range.to > blockStart,
    );
    if (!nearby.length) continue;
    const { text, nodes } = renderedText(block);
    const blockSource = source.slice(blockStart, blockEnd);
    const projected = nearby.flatMap(([id, range]) => {
      const from = Math.max(range.from, blockStart);
      const to = Math.min(range.to, blockEnd);
      const part = source.slice(from, to);
      const raw = part.trim();
      if (!raw) return [];
      const position = project(
        blockSource,
        raw,
        from - blockStart + part.indexOf(raw),
        text,
        doc,
      );
      return position ? [{ id, ...position }] : [];
    });
    for (const { node, from, to } of nodes) {
      const overlaps = projected.filter(
        (range) => range.from < to && range.to > from,
      );
      const endpoints = new Set<number>();
      for (const hit of overlaps) {
        endpoints.add(Math.max(0, hit.from - from));
        endpoints.add(Math.min(node.length, hit.to - from));
      }
      const offsets = [...endpoints].sort((a, b) => a - b);
      for (let index = offsets.length - 1; index > 0; index--) {
        const start = offsets[index - 1];
        const end = offsets[index];
        const matches = overlaps.filter(
          (hit) => hit.from < from + end && hit.to > from + start,
        );
        if (!matches.length) continue;
        const selected = node.splitText(start);
        selected.splitText(end - start);
        const mark = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "mark",
        );
        mark.dataset.zmdReview = "";
        selected.replaceWith(mark);
        mark.append(selected);
        for (const hit of matches) targets.set(hit.id, mark);
      }
    }
  }
  return targets;
}
