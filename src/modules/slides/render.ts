import MarkdownIt from "markdown-it";
import { mountRenderedMarkdown } from "../markdown/preview-dom";
import { getString } from "../../utils/locale";
import { element } from "../research-package/ui-content";
import {
  citationOccurrences,
  resolveManuscriptCitations,
  type ManuscriptCitation,
} from "../markdown/paper/citations";
import type { Slide, SlideBlock } from "./schema";
import type { SlidesSnapshot } from "./service";
import { slidesService } from "./service";
import { applySlideStyle } from "./style-css";

const markdown = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});
markdown.validateLink = (href) => /^https?:\/\//i.test(href);
markdown.renderer.rules.image = (tokens, index) =>
  markdown.utils.escapeHtml(
    String(tokens[index].content || tokens[index].attrGet("alt") || ""),
  );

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

interface RenderOptions {
  styleCss?: string;
  imageUrl?(asset: string): string;
  openCitation?(href: string): void;
  openLink?(href: string): void;
  commentBlock?(block: SlideBlock): HTMLElement;
}

export async function slideCitations(
  slide: Slide,
  libraryID: number,
): Promise<Map<string, ManuscriptCitation>> {
  const ids = slide.blocks.flatMap((block) => {
    const text = block.type === "image" ? (block.caption ?? "") : block.text;
    return citationOccurrences(text).map(({ id }) => id);
  });
  if (slide.notes)
    ids.push(...citationOccurrences(slide.notes).map(({ id }) => id));
  const citations = await resolveManuscriptCitations(ids, libraryID);
  return new Map(citations.map((entry) => [entry.id, entry]));
}

export function renderSlideText(
  destination: HTMLElement,
  text: string,
  citations: RenderEnv["citations"],
  options: RenderOptions,
  inline = false,
) {
  const env = { citations };
  mountRenderedMarkdown(
    destination,
    inline ? markdown.renderInline(text, env) : markdown.render(text, env),
  );
  const doc = destination.ownerDocument;
  for (const span of destination.querySelectorAll<HTMLElement>(
    "[data-slides-citation]",
  )) {
    const citation = citations.get(span.dataset.slidesCitation!);
    span.classList.add("zmd-slides-citation");
    if (citation?.title) span.title = citation.title;
    if (!citation?.href || !options.openCitation || span.closest("a[href]"))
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
    span.title = getString("slides-view-missing-citation");
  if (options.openLink || options.openCitation) {
    for (const link of destination.querySelectorAll<HTMLAnchorElement>(
      "a[href]",
    )) {
      const navigate = link.hasAttribute("data-slides-citation")
        ? options.openCitation
        : options.openLink;
      if (!navigate) continue;
      const open = (event: MouseEvent) => {
        if (event.type === "auxclick" && event.button !== 1) return;
        event.preventDefault();
        navigate(link.href);
      };
      link.addEventListener("click", open);
      link.addEventListener("auxclick", open);
    }
  }
}

export async function renderSlide(
  doc: Document,
  snapshot: Pick<SlidesSnapshot, "itemID" | "revision" | "deck">,
  slide: Slide,
  citations: RenderEnv["citations"],
  options: RenderOptions = {},
) {
  const page = element(doc, "section");
  page.className = "zmd-slides-page";
  page.dataset.layout = slide.layout;
  page.dataset.slideId = slide.id;
  const blocks = element(doc, "div");
  blocks.className = "zmd-slides-blocks";
  page.append(blocks);
  const assets = new Map<string, ReturnType<typeof slidesService.getAsset>>();
  const rows = await Promise.all(
    slide.blocks.map(async (block) => {
      const row = element(doc, "section");
      row.className = "zmd-slides-block";
      row.dataset.blockId = block.id;
      row.dataset.blockType = block.type;
      row.tabIndex = -1;
      if (block.type === "image") {
        const figure = element(doc, "figure");
        figure.className = "zmd-slides-figure";
        try {
          const node = element(doc, "img");
          node.alt = block.caption ?? "";
          if (options.imageUrl) node.src = options.imageUrl(block.asset);
          else {
            let pending = assets.get(block.asset);
            if (!pending) {
              pending = slidesService.getAsset(
                snapshot.itemID,
                block.asset,
                snapshot.revision,
              );
              assets.set(block.asset, pending);
            }
            const image = await pending;
            node.src = `data:${image.mimeType};base64,${image.base64}`;
          }
          node.addEventListener(
            "error",
            () => {
              const message = element(
                doc,
                "p",
                getString("slides-view-missing-image"),
              );
              message.className = "zmd-slides-missing";
              node.replaceWith(message);
            },
            { once: true },
          );
          figure.append(node);
        } catch (error) {
          ztoolkit.log("Could not read slide image", block.asset, error);
          const message = element(
            doc,
            "p",
            getString("slides-view-missing-image"),
          );
          message.className = "zmd-slides-missing";
          figure.append(message);
        }
        if (block.caption) {
          const caption = element(doc, "figcaption");
          renderSlideText(caption, block.caption, citations, options, true);
          figure.append(caption);
        }
        row.append(figure);
      } else {
        const body = element(doc, block.type === "heading" ? "h2" : "div");
        renderSlideText(
          body,
          block.text,
          citations,
          options,
          block.type === "heading",
        );
        row.append(body);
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
    const index =
      snapshot.deck.slides.findIndex((entry) => entry.id === slide.id) + 1;
    const total = snapshot.deck.slides.length;
    const footer = element(doc, "footer");
    footer.className = "zmd-slides-page-footer";
    footer.append(
      element(doc, "span", snapshot.deck.title),
      element(
        doc,
        "span",
        `${String(index).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
      ),
    );
    const progress = element(doc, "div");
    progress.className = "zmd-slides-progress";
    progress.style.width = `${(100 * index) / total}%`;
    page.append(footer, progress);
  }
  if (options.styleCss !== undefined) applySlideStyle(page, options.styleCss);
  return page;
}

export function slideOverflows(page: HTMLElement, reviewOpen = false) {
  const blocks = page.querySelector<HTMLElement>(".zmd-slides-blocks");
  if (!blocks || !blocks.clientWidth || !blocks.clientHeight) return false;
  if (blocks.scrollHeight > blocks.clientHeight + 1) return true;
  const wide = blocks.scrollWidth > blocks.clientWidth + 1;
  // Only a visible reader control adds horizontal overflow outside the grid.
  // The print and fullscreen pages keep the native scroll-box measurement.
  if (wide && !reviewOpen) return true;
  if (!wide && page.dataset.layout !== "two-column") return false;
  return [...blocks.querySelectorAll<HTMLElement>(".zmd-slides-block")].some(
    (row) => {
      const content = row.firstElementChild as HTMLElement;
      const width = Math.max(content.offsetWidth, content.scrollWidth);
      // A wide first column can overlap its neighbour while still fitting on the page.
      return (
        width > row.clientWidth + 1 ||
        row.offsetLeft + content.offsetLeft + width > blocks.clientWidth + 1
      );
    },
  );
}
