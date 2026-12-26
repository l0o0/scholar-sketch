import { slideHeading } from "./block-text";
import { renderChartFence } from "./chart";
import { katex } from "@mdit/plugin-katex";
import MarkdownIt from "markdown-it";
import { element } from "../research-package/ui-content";
import { mountRenderedMarkdown } from "../markdown/preview-dom";
import {
  isZoteroDocumentLink,
  parseDocumentLink,
} from "../markdown/document-link-shared";
import { citationOccurrences } from "../markdown/paper/citation-occurrences";
import { highlightFencedCode } from "../markdown/code-highlight";
import { highlightSyntax } from "../markdown/highlight-syntax";
import { calloutSyntax } from "../markdown/callout-syntax";
import { blockIdSyntax } from "../markdown/block-refs";
import type { ManuscriptCitation } from "../markdown/paper/citations";
import type {
  Slide,
  SlideBlock,
  SlideDeck,
  SlideOverlay,
  SlidePoint,
} from "./schema";
import { blockPlacement, type TextFormat } from "./visuals";
import { applySlideStyle } from "./style-css";

const markdown = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});
markdown.use(highlightSyntax);
markdown.use(calloutSyntax);
markdown.use(blockIdSyntax);
markdown.use(katex, {
  output: "htmlAndMathml",
  trust: false,
  throwOnError: false,
  maxExpand: 1000,
  maxSize: 20,
  delimiters: "all",
});
markdown.validateLink = (href) =>
  /^https?:\/\//i.test(href) || isZoteroDocumentLink(href);
markdown.renderer.rules.image = (tokens, index) =>
  markdown.utils.escapeHtml(
    String(tokens[index].content || tokens[index].attrGet("alt") || ""),
  );

/** Parse a fence info string such as `python {2,4-6}` into its language and focus lines. */
export function parseSlideFenceInfo(info: string): {
  language: string;
  focus: Set<number>;
} {
  const match = /^\s*([^\s{]*)\s*(?:\{([\d,\s-]*)\})?/.exec(info);
  const focus = new Set<number>();
  for (const part of (match?.[2] ?? "").split(",")) {
    const range = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!range) continue;
    const from = Number(range[1]);
    // Bound user ranges so a typo such as {1-99999} cannot allocate a huge set.
    const to = Math.min(Number(range[2] ?? range[1]), from + 500);
    for (let line = from; line <= to; line++) if (line > 0) focus.add(line);
  }
  return { language: (match?.[1] ?? "").toLowerCase(), focus };
}

/**
 * Split highlighted HTML into lines. highlight.js spans may cross line breaks
 * (block comments, template strings), so close and reopen them at each break.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = "";
  const tag = /<\/?span[^>]*>|\n/g;
  let last = 0;
  for (let match = tag.exec(html); match; match = tag.exec(html)) {
    current += html.slice(last, match.index);
    last = tag.lastIndex;
    if (match[0] === "\n") {
      lines.push(current + "</span>".repeat(open.length));
      current = open.join("");
    } else if (match[0].startsWith("</")) {
      open.pop();
      current += match[0];
    } else {
      open.push(match[0]);
      current += match[0];
    }
  }
  lines.push(current + html.slice(last));
  return lines;
}

markdown.renderer.rules.fence = (tokens, index) => {
  const token = tokens[index];
  const { language, focus } = parseSlideFenceInfo(token.info);
  const escape = markdown.utils.escapeHtml;
  if (language === "mermaid")
    return `<figure class="zmd-slides-mermaid" data-slides-mermaid=""><pre><code>${escape(token.content)}</code></pre></figure>\n`;
  if (language === "chart") return renderChartFence(token.content);
  const source = token.content.replace(/\n$/, "");
  const highlighted = highlightFencedCode(source, language) ?? escape(source);
  const lines = splitHighlightedLines(highlighted)
    .map(
      (line, i) =>
        `<span class="zmd-slides-code-line"${focus.has(i + 1) ? " data-focus" : ""}>${line || "&#8203;"}</span>`,
    )
    .join("");
  return `<pre class="zmd-slides-code"${focus.size ? " data-line-focus" : ""}${language ? ` data-language="${escape(language)}"` : ""}><code class="hljs">${lines}</code></pre>\n`;
};

// Build citation tokens before the normal link rule. Code spans and fenced
// blocks are consumed by Markdown-it and never become live citations.
markdown.inline.ruler.before("link", "slides_citation", (state, silent) => {
  if (state.src[state.pos] !== "[") return false;
  const close = state.src.indexOf("]", state.pos + 1);
  if (close < 0) return false;
  const text = state.src.slice(state.pos, close + 1);
  const refs = citationOccurrences(text);
  if (!refs.length || ["(", "["].includes(state.src[close + 1])) return false;
  if (!silent) {
    const token = state.push("slides_citation", "", 0);
    token.content = text;
    token.meta = { refs };
  }
  state.pos = close + 1;
  return true;
});
markdown.renderer.rules.slides_citation = (tokens, index, _options, env) => {
  const { content, meta } = tokens[index];
  let end = 0;
  let html = "";
  const references = meta?.refs as ReturnType<typeof citationOccurrences>;
  const citations = env?.citations as RenderEnv["citations"] | undefined;
  for (const entry of references) {
    const citation = citations?.get(entry.id);
    html += markdown.utils.escapeHtml(content.slice(end, entry.from));
    const text = markdown.utils.escapeHtml(
      citation?.exists
        ? [citation.creators || citation.title, citation.year]
            .filter(Boolean)
            .join(" ")
        : content.slice(entry.from, entry.to),
    );
    const id = markdown.utils.escapeHtml(entry.id);
    html += citation?.exists
      ? '<span data-slides-citation="' + id + '">' + text + "</span>"
      : '<span class="zmd-slides-missing" data-slides-missing-citation="' +
        id +
        '">' +
        text +
        "</span>";
    end = entry.to;
  }
  return html + markdown.utils.escapeHtml(content.slice(end));
};

interface RenderEnv {
  citations: Map<string, ManuscriptCitation>;
}

export function slideCitationIds(slide: Slide): string[] {
  const text = slide.blocks.map((block) =>
    block.type === "image" ? (block.caption ?? "") : block.text,
  );
  if (slide.notes) text.push(slide.notes);
  const cards = [];
  for (const overlay of slide.overlays ?? []) {
    if (overlay.type === "text") text.push(overlay.text);
    if (overlay.type === "citation-card") cards.push(overlay.citationKey);
  }
  return [
    ...new Set([
      ...cards,
      ...text.flatMap((value) =>
        citationOccurrences(value).map(({ id }) => id),
      ),
    ]),
  ];
}

interface SlideTextOptions {
  missingCitation: string;
  browserLinks?: boolean;
  openCitation?(href: string): void;
  openLink?(href: string): void;
}

interface WebSlideOptions extends SlideTextOptions {
  styleCss?: string;
  citations?: Map<string, ManuscriptCitation>;
  imageUrl(asset: string): string | Promise<string>;
  missingImage: string;
  onImageError?(asset: string, error: unknown): void;
  commentBlock?(block: SlideBlock): HTMLElement;
  /** Resolve a Mermaid source to an image URL. Without it, the source stays visible as code. */
  renderDiagram?(source: string): Promise<string>;
  /** Shown above the retained source when a diagram cannot be drawn. */
  diagramError?: string;
}

async function upgradeDiagrams(page: HTMLElement, options: WebSlideOptions) {
  const render = options.renderDiagram;
  if (!render) return;
  const doc = page.ownerDocument;
  await Promise.all(
    [...page.querySelectorAll<HTMLElement>("[data-slides-mermaid]")].map(
      async (figure) => {
        const source = figure.querySelector("code")?.textContent ?? "";
        try {
          const img = element(doc, "img");
          img.src = await render(source);
          img.alt = "Mermaid";
          figure.replaceChildren(img);
          figure.dataset.slidesMermaid = "rendered";
        } catch {
          // Keep the escaped source so a malformed diagram stays editable and visible.
          figure.dataset.slidesMermaid = "failed";
          if (options.diagramError) {
            const note = element(doc, "p", options.diagramError);
            note.className = "zmd-slides-missing";
            figure.prepend(note);
          }
        }
      },
    ),
  );
}

export function renderWebSlideText(
  destination: HTMLElement,
  text: string,
  citations: RenderEnv["citations"],
  options: SlideTextOptions,
  inline = false,
) {
  const env = { citations };
  mountRenderedMarkdown(
    destination,
    inline ? markdown.renderInline(text, env) : markdown.render(text, env),
  );
  const doc = destination.ownerDocument;
  // Only Zotero can resolve these targets. Preserve their visible labels
  // in thumbnails and static exports, without serializing library locations.
  for (const link of destination.querySelectorAll<HTMLAnchorElement>(
    'a[href^="zotero:"]',
  )) {
    if (!options.openCitation) {
      const label = element(doc, "span");
      label.className = "zmd-slides-citation";
      label.append(...link.childNodes);
      link.replaceWith(label);
      continue;
    }
    link.classList.add("zmd-slides-citation");
    link.dataset.slidesSource = "";
  }
  for (const span of destination.querySelectorAll<HTMLElement>(
    "[data-slides-citation]",
  )) {
    const citation = citations.get(span.dataset.slidesCitation!);
    span.classList.add("zmd-slides-citation");
    if (citation?.title) span.title = citation.title;
    if (
      !citation?.href ||
      !(
        options.openCitation ||
        (options.browserLinks !== false && parseDocumentLink(citation.href))
      ) ||
      span.closest("a[href]")
    )
      continue;
    const link = element(doc, "a", span.textContent ?? "");
    link.href = citation.href;
    link.dataset.slidesCitation = span.dataset.slidesCitation;
    link.className = "zmd-slides-citation";
    link.title = citation.title ?? "";
    span.replaceWith(link);
  }
  for (const span of destination.querySelectorAll<HTMLElement>(
    "[data-slides-missing-citation]",
  ))
    span.title = options.missingCitation;
  if (options.browserLinks !== false && !options.openLink) {
    for (const link of destination.querySelectorAll<HTMLAnchorElement>(
      "a[href]:not([data-slides-citation],[data-slides-source])",
    )) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
  if (options.openLink || options.openCitation) {
    for (const link of destination.querySelectorAll<HTMLAnchorElement>(
      "a[href]",
    )) {
      const navigate = link.matches(
        "[data-slides-citation],[data-slides-source]",
      )
        ? options.openCitation
        : options.openLink;
      if (!navigate) continue;
      const open = (event: MouseEvent) => {
        if (event.type === "auxclick" && event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        navigate(link.href);
      };
      link.addEventListener("click", open);
      link.addEventListener("auxclick", open);
    }
  }
}

// Exported HTML includes alt attributes as well as the visible caption.
// Both must use the rendered label, never the Markdown source with its URL.
function imageCaption(
  doc: Document,
  text: string | undefined,
  citations: RenderEnv["citations"],
  options: SlideTextOptions,
) {
  if (!text) return { caption: null, alt: "" };
  const caption = element(doc, "figcaption");
  renderWebSlideText(caption, text, citations, options, true);
  // KaTeX renders both MathML and HTML. Read the formula once as TeX,
  // leaving the visible caption and its click handlers intact.
  let label = caption;
  if (caption.querySelector(".katex")) {
    label = caption.cloneNode(true) as HTMLElement;
    for (const math of label.querySelectorAll(".katex")) {
      const tex = math.querySelector(
        'annotation[encoding="application/x-tex"]',
      );
      if (tex) math.replaceWith(tex.textContent ?? "");
    }
  }
  return { caption, alt: label.textContent ?? "" };
}

function textFormat(node: HTMLElement, style: TextFormat) {
  if (style.fontFamily !== undefined) node.style.fontFamily = style.fontFamily;
  if (style.fontSize !== undefined) node.style.fontSize = style.fontSize + "px";
  if (style.fontWeight !== undefined)
    node.style.fontWeight = String(style.fontWeight);
  if (style.color !== undefined) node.style.color = style.color;
  if (style.opacity !== undefined) node.style.opacity = String(style.opacity);
}

async function overlayElement(
  doc: Document,
  overlay: SlideOverlay,
  options: WebSlideOptions,
  citations: RenderEnv["citations"],
) {
  const svgNS = "http://www.w3.org/2000/svg";
  if (
    overlay.type === "rect" ||
    overlay.type === "ellipse" ||
    overlay.type === "line" ||
    overlay.type === "arrow"
  ) {
    const svg = doc.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 1280 720");
    svg.setAttribute("class", "zmd-slides-drawing");
    svg.style.zIndex = String(overlay.zIndex ?? 1);
    const group = doc.createElementNS(svgNS, "g");
    group.dataset.overlayId = overlay.id;
    group.dataset.overlayType = overlay.type;
    const style = overlay.style;
    const stroke = style?.stroke ?? "var(--accent)";
    const weight = style?.strokeWidth ?? 3;
    group.setAttribute("stroke", stroke);
    group.setAttribute("fill", style?.fill ?? "transparent");
    group.setAttribute("stroke-width", String(weight));
    group.setAttribute("opacity", String(style?.opacity ?? 1));
    group.setAttribute("stroke-linejoin", "round");
    if ("from" in overlay) {
      const { from, to } = overlay;
      const line = doc.createElementNS(svgNS, "line");
      for (const [name, value] of Object.entries({
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
      }))
        line.setAttribute(name, String(value));
      group.append(line);
      if (overlay.type === "arrow") {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const length = Math.min(
          Math.hypot(to.x - from.x, to.y - from.y) / 2,
          weight * 3 + 5,
        );
        for (const [point, radians] of (overlay.double
          ? [
              [to, angle],
              [from, angle + Math.PI],
            ]
          : [[to, angle]]) as [SlidePoint, number][]) {
          const head = doc.createElementNS(svgNS, "path");
          const wing = (a: number) =>
            [
              point.x - length * Math.cos(a),
              point.y - length * Math.sin(a),
            ].join(" ");
          head.setAttribute(
            "d",
            `M ${wing(radians - 0.46)} L ${point.x} ${point.y} L ${wing(radians + 0.46)}`,
          );
          head.setAttribute("fill", "none");
          group.append(head);
        }
      }
    } else {
      const shape = doc.createElementNS(svgNS, overlay.type);
      const attributes =
        overlay.type === "rect"
          ? {
              x: overlay.x,
              y: overlay.y,
              width: overlay.width,
              height: overlay.height,
              rx: style?.radius ?? 0,
            }
          : {
              cx: overlay.x + overlay.width / 2,
              cy: overlay.y + overlay.height / 2,
              rx: overlay.width / 2,
              ry: overlay.height / 2,
            };
      for (const [name, value] of Object.entries(attributes))
        shape.setAttribute(name, String(value));
      group.append(shape);
    }
    svg.append(group);
    return svg;
  }
  if (!("x" in overlay)) throw new Error("Unknown slide overlay geometry");
  const node = element(doc, "div");
  node.className = "zmd-slides-overlay";
  node.dataset.overlayId = overlay.id;
  node.dataset.overlayType = overlay.type;
  Object.assign(node.style, {
    left: overlay.x + "px",
    top: overlay.y + "px",
    width: overlay.width + "px",
    height: overlay.height === undefined ? "" : overlay.height + "px",
    zIndex: String(overlay.zIndex ?? 1),
  });
  if (overlay.type === "text") {
    renderWebSlideText(node, overlay.text, citations, options);
    if (overlay.style) {
      textFormat(node, overlay.style);
      if (overlay.style.fill) node.style.backgroundColor = overlay.style.fill;
    }
  } else if (overlay.type === "image") {
    const img = element(doc, "img");
    img.alt = imageCaption(doc, overlay.caption, citations, options).alt;
    const missing = () =>
      node.replaceChildren(element(doc, "span", options.missingImage));
    try {
      img.src = await options.imageUrl(overlay.asset);
      img.addEventListener("error", missing, { once: true });
      node.append(img);
    } catch (error) {
      options.onImageError?.(overlay.asset, error);
      missing();
    }
  } else if (overlay.type === "citation-card") {
    const citation = citations.get(overlay.citationKey);
    const title = citation?.title ?? overlay.citationKey;
    const href = options.openCitation
      ? (overlay.href ?? citation?.href)
      : undefined;
    if (overlay.excerpt)
      node.append(element(doc, "blockquote", overlay.excerpt));
    const label = element(doc, href ? "a" : "span", title);
    if (href && label.localName === "a") {
      label.setAttribute("href", href);
      if (options.openCitation)
        label.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          options.openCitation!(href);
        });
    }
    if (!citation?.exists) {
      label.classList.add("zmd-slides-missing");
      label.title = options.missingCitation;
    }
    node.append(label);
  }
  return node;
}

// Emphasize measurements in place. A separate copied value would go stale
// as soon as a researcher edits the sentence. Leave links and markup alone.
function emphasizeMeasurements(paragraph: Element) {
  const measure =
    /[+−-]?\d{1,7}(?:[.,]\d+)?[ \u00a0]?(?:[%‰]|°[CF]|(?:[cmkµμ]?m|[mkµμ]?g|mL|k?Pa|ms|Hz)(?![a-zA-Z]))/gu;
  for (const node of [...paragraph.childNodes]) {
    if (node.nodeType !== 3) continue;
    const text = node.textContent!;
    let offset = 0;
    for (const match of text.matchAll(measure)) {
      const start = match.index;
      if (start && /[\dA-Za-z.,]/.test(text[start - 1])) continue;
      node.before(
        text.slice(offset, start),
        element(paragraph.ownerDocument, "strong", match[0]),
      );
      offset = start + match[0].length;
    }
    if (offset) node.textContent = text.slice(offset);
  }
}

// Layout cannot rely on a mounted DOM. Thumbnails, static exports and the
// interactive stage all use the same visible text, including source labels.
function shortComposition(
  page: HTMLElement,
  slide: Slide,
  rows: HTMLElement[],
) {
  if (slide.positioning === "free" || slide.overlays?.length || rows.length > 4)
    return;
  // The enlarged treatments assume the type and margin envelope of the
  // built-in themes. Give custom large-print styles the full text area.
  const token = (key: string) =>
    parseFloat(page.style.getPropertyValue("--zmd-slide-" + key));
  if (
    token("size") > 26 ||
    token("line-height") > 1.5 ||
    token("padding-y") > 52 ||
    token("padding-x") > 80
  )
    return;
  const [first, second, third, last] = rows.map(
    (row) => row.firstElementChild!,
  );
  if (
    !first ||
    !second ||
    rows.some((row) =>
      row.firstElementChild!.querySelector(
        "pre, table, figure, br, .katex, .zmd-callout, img, svg",
      ),
    )
  )
    return;
  // Reserve room for CJK, where a character typically occupies a full em.
  const fits = (el: Element, limit: number) => {
    const text = el.textContent?.trim() ?? "";
    return (
      text.length <= limit * 2 &&
      text.replace(/[^\u0020-\u00ff]/gu, "xx").length <= limit * 2
    );
  };
  if (last) {
    if (
      slide.layout === "two-column" &&
      slide.columnRatio === undefined &&
      first.matches("h2") &&
      last.matches("h2") &&
      fits(first, 28) &&
      fits(last, 46) &&
      [second, third].every(
        (col) =>
          col.matches("div") &&
          col.childElementCount === 3 &&
          col.firstElementChild
            ?.querySelector(":scope > strong:only-child")
            ?.textContent?.startsWith("↓") &&
          col.children[1].matches("p") &&
          col.lastElementChild
            ?.querySelector(":scope > em:only-child")
            ?.textContent?.startsWith("↓") &&
          fits(col.children[1], 40) &&
          fits(col.firstElementChild, 16) &&
          fits(col.lastElementChild, 16),
      )
    ) {
      for (const col of [second, third]) emphasizeMeasurements(col.children[1]);
      return "evidence";
    }
    return;
  }
  if (
    slide.layout === "quote" &&
    !third &&
    first.matches("div") &&
    first.querySelector(":scope > blockquote:only-child > p:only-child") &&
    second.querySelector(":scope > p:only-child") &&
    fits(first, 70) &&
    fits(second, 40)
  )
    return "quote";
  if (!first.matches("h2") || !fits(first, 32)) return;
  if (
    slide.layout === "two-column" &&
    slide.columnRatio === undefined &&
    third &&
    [second, third].every(
      (col) =>
        col.childElementCount === 2 &&
        col.querySelector(":scope > p:first-child > strong:only-child") &&
        col.lastElementChild?.matches("ul") &&
        col.lastElementChild.childElementCount <= 4 &&
        !col.querySelector("li ul,li ol") &&
        fits(col, 48),
    )
  )
    return "comparison";
  if (slide.layout !== "content" || third || !second.matches("div")) return;
  const list = second.querySelector(":scope > ol:only-child");
  if (
    list &&
    fits(first, 12) &&
    !list.hasAttribute("start") &&
    list.children.length >= 2 &&
    list.children.length <= 4 &&
    [...list.children].every(
      (item) => !item.querySelector("ol,ul,p") && fits(item, 14),
    )
  )
    return "agenda";
  if (second.querySelector(":scope > p:only-child") && fits(second, 80))
    return "lead";
  if (
    second.querySelector(":scope > blockquote:first-child > p:only-child") &&
    (second.childElementCount === 1 ||
      (second.childElementCount === 2 &&
        second.lastElementChild?.matches("p"))) &&
    fits(second, 92)
  )
    return "excerpt";
}

/** Render one logical page for a browser, the Zotero reader, or its print document. */
export async function renderWebSlide(
  doc: Document,
  deck: SlideDeck,
  slide: Slide,
  options: WebSlideOptions,
): Promise<HTMLElement> {
  const citations = options.citations ?? new Map<string, ManuscriptCitation>();
  const page = element(doc, "section");
  page.className = "zmd-slides-page";
  page.dataset.layout = slide.layout;
  page.dataset.slideId = slide.id;
  page.dataset.positioning = slide.positioning ?? "layout";
  if (slide.columnRatio !== undefined) {
    page.style.setProperty("--left-column", slide.columnRatio + "fr");
    page.style.setProperty("--right-column", 1 - slide.columnRatio + "fr");
  }
  const blocks = element(doc, "div");
  blocks.className = "zmd-slides-blocks";
  page.append(blocks);
  const assets = new Map<string, Promise<string>>();
  const rows = await Promise.all(
    slide.blocks.map(async (block) => {
      const row = element(doc, "section");
      row.className = "zmd-slides-block";
      row.dataset.blockId = block.id;
      row.dataset.blockType = block.type;
      row.tabIndex = -1;
      const step = slide.steps?.[block.id];
      if (step) row.dataset.step = String(step);
      if (block.type === "image") {
        const figure = element(doc, "figure");
        figure.className = "zmd-slides-figure";
        const { caption, alt } = imageCaption(
          doc,
          block.caption,
          citations,
          options,
        );
        try {
          const node = element(doc, "img");
          node.alt = alt;
          let url = assets.get(block.asset);
          if (!url) {
            url = Promise.resolve(options.imageUrl(block.asset));
            assets.set(block.asset, url);
          }
          node.src = await url;
          node.addEventListener(
            "error",
            () => {
              const message = element(doc, "p", options.missingImage);
              message.className = "zmd-slides-missing";
              node.replaceWith(message);
            },
            { once: true },
          );
          figure.append(node);
        } catch (error) {
          options.onImageError?.(block.asset, error);
          const message = element(doc, "p", options.missingImage);
          message.className = "zmd-slides-missing";
          figure.append(message);
        }
        if (caption) figure.append(caption);
        row.append(figure);
      } else {
        const body = element(doc, block.type === "heading" ? "h2" : "div");
        renderWebSlideText(
          body,
          block.type === "heading"
            ? slideHeading(slide, block.text)
            : block.text,
          citations,
          options,
          block.type === "heading",
        );
        row.append(body);
      }
      const placement =
        slide.positioning === "free" &&
        blockPlacement(slide.placements, block.id);
      if (placement) {
        row.dataset.placed = "";
        Object.assign(row.style, {
          left: placement.x + "px",
          top: placement.y + "px",
          width: placement.width + "px",
          height: placement.height === undefined ? "" : placement.height + "px",
          zIndex: String(placement.zIndex ?? 0),
        });
        textFormat(row.firstElementChild as HTMLElement, {
          ...placement,
          opacity: undefined,
        });
        if (placement.opacity !== undefined)
          row.style.opacity = String(placement.opacity);
      }
      if (options.commentBlock) row.append(options.commentBlock(block));
      return row;
    }),
  );
  if (slide.layout === "title") {
    const group = element(doc, "div");
    group.className = "zmd-slides-cover-content";
    group.append(...rows);
    blocks.append(group);
    const paragraphs = blocks.querySelectorAll('[data-block-type="text"] p');
    if (paragraphs.length > 1)
      paragraphs[paragraphs.length - 1].classList.add(
        "zmd-slides-cover-source",
      );
  } else if (slide.layout === "image-left" || slide.layout === "image-right") {
    const figures = element(doc, "div"),
      prose = element(doc, "div");
    figures.className = "zmd-slides-figure-column";
    prose.className = "zmd-slides-prose-column";
    for (const row of rows) {
      if (row.dataset.blockType === "heading") blocks.append(row);
      else (row.dataset.blockType === "image" ? figures : prose).append(row);
    }
    const headersInFlow = blocks.querySelectorAll(
      ":scope > :not([data-placed])",
    ).length;
    blocks.style.gridTemplateRows = [
      ...Array<string>(headersInFlow).fill("auto"),
      "minmax(5em, 1fr)",
    ].join(" ");
    blocks.append(figures, prose);
  } else blocks.append(...rows);
  if (
    slide.blocks.some((block) => block.type === "image") &&
    (slide.layout === "content" || slide.layout === "two-column")
  ) {
    // The grid places headings across both columns. Give rows containing a figure the
    // remaining page height, preserving the minimum height of the adjacent text.
    const tracks: string[] = [];
    for (let i = 0; i < slide.blocks.length; i++) {
      const first = slide.blocks[i];
      const second = slide.blocks[i + 1];
      const pair =
        slide.layout === "two-column" &&
        first.type !== "heading" &&
        second &&
        second.type !== "heading";
      const figure =
        first.type === "image" || (pair && second.type === "image");
      tracks.push(figure ? "minmax(5em,1fr)" : "auto");
      if (pair) {
        if (figure && first.type === "text")
          rows[i].classList.add("zmd-slides-figure-text");
        if (figure && second.type === "text")
          rows[i + 1].classList.add("zmd-slides-figure-text");
        i++;
      }
    }
    page.style.setProperty("--figure-rows", tracks.join(" "));
    page.dataset.figureLayout = "";
  }
  for (const table of blocks.querySelectorAll("table")) {
    const bodyRows = [...table.querySelectorAll("tbody > tr")];
    // Limit the larger type to a fact slide ending in a single row of
    // measurements. Keep the row stable while a value is being replaced.
    if (
      slide.layout === "fact" &&
      slide.positioning !== "free" &&
      rows.length === 3 &&
      slide.blocks[0].type === "heading" &&
      rows[2].contains(table) &&
      table.parentElement?.childElementCount === 1 &&
      bodyRows.length === 1
    ) {
      const values = [...bodyRows[0].children].map(
        (cell) => cell.textContent?.trim() ?? "",
      );
      if (
        values.length >= 2 &&
        values.length <= 4 &&
        values.some(Boolean) &&
        values.every(
          (value) => !value || (value.length <= 12 && /^[+−-]?\d/.test(value)),
        ) &&
        [...table.querySelectorAll("th")].every(
          (cell) =>
            !cell.style.textAlign && (cell.textContent?.length ?? 0) <= 20,
        )
      )
        table.dataset.metrics = "";
    }
    for (const [column, head] of [
      ...table.querySelectorAll<HTMLElement>("thead > tr:first-child > th"),
    ].entries()) {
      const cells = bodyRows.map(
        (row) => row.children[column] as HTMLElement | undefined,
      );
      const numeric = (value: string) =>
        /^[+−-]?\d[\d,.]*(?:\s*%)?$/u.test(value);
      const values = cells.map((cell) => cell?.textContent?.trim() ?? "");
      // Missing measurements are common in research comparisons. Keep explicit Markdown alignment.
      if (
        !head.style.textAlign &&
        values.some(numeric) &&
        values.every(
          (value) => numeric(value) || /^(?:[–—-]|N\/?A)?$/i.test(value),
        )
      ) {
        head.dataset.numeric = "";
        for (const cell of cells) if (cell) cell.dataset.numeric = "";
      }
    }
  }
  if (slide.layout !== "title" && slide.layout !== "blank") {
    const footer = element(doc, "footer");
    footer.className = "zmd-slides-page-footer";
    footer.append(element(doc, "span"), element(doc, "span"));
    const progress = element(doc, "div");
    progress.className = "zmd-slides-progress";
    page.append(footer, progress);
    updateSlideFooter(page, deck);
  }
  if (slide.overlays)
    page.append(
      ...(await Promise.all(
        slide.overlays.map(async (o) => {
          const node = await overlayElement(doc, o, options, citations);
          const step = slide.steps?.[o.id];
          if (step) node.setAttribute("data-step", String(step));
          return node;
        }),
      )),
    );
  await upgradeDiagrams(page, options);
  if (options.styleCss !== undefined) applySlideStyle(page, options.styleCss);
  const composition = shortComposition(page, slide, rows);
  if (composition) page.dataset.composition = composition;
  return page;
}

/** Number of presentation clicks needed before the page shows every element. */
export function slideStepCount(slide: Slide): number {
  return Math.max(0, ...Object.values(slide.steps ?? {}));
}

/**
 * Hide elements whose build step has not been reached yet. Pure CSS keyed on
 * the rendered `data-step` attribute, so it applies whenever the page paints.
 */
export function slideBuildCss(scope: string, shown: number, total: number) {
  const hidden = [];
  for (let step = shown + 1; step <= total; step++)
    hidden.push(`${scope} [data-step="${step}"]`);
  return hidden.length
    ? `${hidden.join(",")} { opacity:0; visibility:hidden; }`
    : "";
}

/** Renumber a mounted page without replacing its text, images or equations. */
export function updateSlideFooter(page: HTMLElement, deck: SlideDeck) {
  const footer = page.querySelector<HTMLElement>(
    ":scope > .zmd-slides-page-footer",
  );
  if (!footer) return; // Title and blank layouts have no footer.
  const index =
    deck.slides.findIndex((slide) => slide.id === page.dataset.slideId) + 1;
  const total = deck.slides.length;
  footer.firstElementChild!.textContent = deck.title;
  footer.lastElementChild!.textContent = `${String(index).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
  page.querySelector<HTMLElement>(
    ":scope > .zmd-slides-progress",
  )!.style.width = `${(100 * index) / total}%`;
}

export function slideOverflows(page: HTMLElement, reviewOpen = false) {
  const blocks = page.querySelector<HTMLElement>(".zmd-slides-blocks");
  if (!blocks || !blocks.clientWidth || !blocks.clientHeight) return false;
  const bounds = page.getBoundingClientRect();
  for (const element of page.querySelectorAll<HTMLElement>(
    "[data-overlay-id],[data-placed]",
  )) {
    const rect = element.getBoundingClientRect();
    if (
      rect.right > bounds.right + 1 ||
      rect.bottom > bounds.bottom + 1 ||
      rect.left < bounds.left - 1 ||
      rect.top < bounds.top - 1
    )
      return true;
    if (
      !(element instanceof page.ownerDocument.defaultView!.HTMLElement) ||
      !element.clientHeight
    )
      continue;
    if (element.scrollWidth > element.clientWidth + 1) return true;
    if (element.scrollHeight <= element.clientHeight + 1) continue;
    if (
      !element.matches(
        '[data-block-type="heading"], [data-block-type="text"], [data-overlay-type="text"]',
      )
    )
      return true;
    // Gecko includes font ink outside the line box in scrollHeight. The
    // positioned frame contains the rendered heading or Markdown flow boxes.
    for (const child of element.children) {
      if (
        child instanceof page.ownerDocument.defaultView!.HTMLElement &&
        child.offsetTop + child.offsetHeight > element.clientHeight + 1
      )
        return true;
    }
  }
  if (blocks.scrollHeight > blocks.clientHeight + 1) return true;
  const wide = blocks.scrollWidth > blocks.clientWidth + 1;
  // Only a visible reader control adds horizontal overflow outside the grid.
  // The print and fullscreen pages keep the native scroll-box measurement.
  if (wide && !reviewOpen) return true;
  const columns = page.matches(
    '[data-layout="two-column"],[data-layout="image-left"],[data-layout="image-right"]',
  );
  if (!wide && !columns) return false;
  return [
    ...blocks.querySelectorAll<HTMLElement>(
      ".zmd-slides-block:not([data-placed])",
    ),
  ].some((row) => {
    const content = row.firstElementChild as HTMLElement;
    const width = Math.max(content.offsetWidth, content.scrollWidth);
    // A wide first column can overlap its neighbour while still fitting on the page.
    return (
      width > row.clientWidth + 1 ||
      row.offsetLeft + content.offsetLeft + width > blocks.clientWidth + 1
    );
  });
}
