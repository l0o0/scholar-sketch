import MarkdownIt from "markdown-it";
import { mountRenderedMarkdown } from "../markdown/preview-dom";
import { getString } from "../../utils/locale";
import { element } from "../artifacts/ui-content";
import {
  citationOccurrences,
  resolveManuscriptCitations,
  type ManuscriptCitation,
} from "../markdown/paper/citations";
import type { Slide, SlideBlock } from "./schema";
import type { SlidesSnapshot } from "./service";
import { slidesService } from "./service";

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
    if (citation?.title) span.title = citation.title;
    if (!citation?.href || !options.openCitation) continue;
    const link = element(doc, "button", span.textContent ?? "");
    const href = citation.href;
    link.type = "button";
    link.className = "zmd-slides-citation";
    link.title = citation.title ?? "";
    link.addEventListener("click", () => options.openCitation?.(href));
    span.replaceWith(link);
  }
  for (const span of destination.querySelectorAll<HTMLElement>(
    "[data-slides-missing-citation]",
  ))
    span.title = getString("slides-view-missing-citation");
  if (options.openLink) {
    for (const link of destination.querySelectorAll<HTMLAnchorElement>(
      "a[href]",
    )) {
      const open = (event: MouseEvent) => {
        if (event.type === "auxclick" && event.button !== 1) return;
        event.preventDefault();
        options.openLink?.(link.href);
      };
      link.addEventListener("click", open);
      link.addEventListener("auxclick", open);
    }
  }
}

export async function renderSlide(
  doc: Document,
  snapshot: SlidesSnapshot,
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
          const node = element(doc, "img");
          node.alt = block.caption ?? "";
          node.src = `data:${image.mimeType};base64,${image.base64}`;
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
  blocks.append(...rows);
  return page;
}
