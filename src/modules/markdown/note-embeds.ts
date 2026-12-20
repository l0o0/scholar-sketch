import type {
  LinkPreviewContent,
  LinkPreviewContentOptions,
} from "./link-preview-content";

const HTML_NS = "http://www.w3.org/1999/xhtml";
/** Embeds inside an embedded note stay links; this also bounds the work per render. */
const MAX_EMBEDS = 24;

export interface NoteEmbedLoader {
  load(
    href: string,
    context: LinkPreviewContentOptions,
  ): Promise<LinkPreviewContent>;
  /** `![[Board.canvas]]`: a whiteboard's title and overview SVG, or null. */
  loadWhiteboard?(
    name: string,
    context: LinkPreviewContentOptions,
  ): Promise<{ title: string; svg: string } | null>;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function embedHeader(doc: Document, placeholder: HTMLElement, title: string) {
  const link = placeholder.querySelector("[data-zmd-wikilink]");
  const header = doc.createElementNS(HTML_NS, "span") as HTMLElement;
  header.className = "zmd-note-embed-header";
  if (link) {
    link.textContent = title;
    header.append(link);
  } else header.textContent = title;
  return header;
}

/**
 * Replace `![[note]]` placeholders in a rendered read-only preview with the
 * target's rendered section. Unresolved targets keep their link so the reader
 * can still open or hover it. `isCurrent` guards against a newer render or a
 * closed view receiving a late result.
 */
export async function hydrateNoteEmbeds(
  host: HTMLElement,
  loader: NoteEmbedLoader,
  context: LinkPreviewContentOptions,
  isCurrent: () => boolean,
): Promise<void> {
  const doc = host.ownerDocument;
  const placeholders = [
    ...host.querySelectorAll<HTMLElement>(".zmd-note-embed[data-zmd-embed]"),
  ]
    .filter((node) => !node.parentElement?.closest(".zmd-note-embed"))
    .slice(0, MAX_EMBEDS);
  await Promise.all(
    placeholders.map(async (placeholder) => {
      const name = placeholder.dataset.zmdEmbed!;
      placeholder.dataset.embedState = "loading";
      if (/\.canvas$/i.test(name) && loader.loadWhiteboard) {
        const board = await loader.loadWhiteboard(name, context);
        if (!isCurrent() || !placeholder.isConnected) return;
        const parsed =
          board?.svg &&
          new doc.defaultView!.DOMParser().parseFromString(
            board.svg,
            "image/svg+xml",
          ).documentElement;
        if (!board || !parsed || parsed.namespaceURI !== SVG_NS) {
          placeholder.dataset.embedState = "unavailable";
          return;
        }
        const body = doc.createElementNS(HTML_NS, "span") as HTMLElement;
        body.className = "zmd-note-embed-body zmd-board-embed";
        const svg = doc.importNode(parsed, true) as SVGElement;
        svg.setAttribute("aria-label", board.title);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        body.append(svg);
        const header = embedHeader(doc, placeholder, board.title);
        // Navigation matches exact titles; the resolved title always opens it.
        header
          .querySelector<HTMLElement>("[data-zmd-wikilink]")
          ?.setAttribute("data-zmd-wikilink", board.title);
        placeholder.replaceChildren(header, body);
        placeholder.dataset.embedState = "loaded";
        return;
      }
      const content = await loader.load(`[[${name}]]`, {
        ...context,
        pdfEnabled: false,
      });
      if (!isCurrent() || !placeholder.isConnected) return;
      if (
        content.status !== "resolved" ||
        (content.kind !== "markdown" && content.kind !== "note") ||
        (!content.bodyHtml && !content.text)
      ) {
        placeholder.dataset.embedState = "unavailable";
        return;
      }
      const header = embedHeader(doc, placeholder, content.title);
      const body = doc.createElementNS(HTML_NS, "span") as HTMLElement;
      body.className = "zmd-note-embed-body";
      if (content.bodyHtml) {
        const parsed = new doc.defaultView!.DOMParser().parseFromString(
          content.bodyHtml,
          "text/html",
        );
        // The embedded note's own assets are not loaded here; drop media
        // rather than show broken references or fetch remote content.
        parsed
          .querySelectorAll("img,video,audio,iframe")
          .forEach((node) => node.remove());
        for (const child of Array.from(parsed.body.childNodes))
          body.append(doc.importNode(child, true));
      } else body.textContent = content.text!;
      placeholder.replaceChildren(header, body);
      placeholder.dataset.embedState = "loaded";
    }),
  );
}

export const noteEmbedCss = (scope: string) => `
${scope} .zmd-note-embed[data-embed-state="loaded"] {
  display: block;
  margin: 0.6em 0;
  padding: 0.5em 0.9em 0.2em;
  border-inline-start: 3px solid var(--zmd-style-link, var(--zmd-accent, currentColor));
  background: color-mix(in srgb, currentColor 4%, transparent);
  border-radius: 4px;
}
${scope} .zmd-note-embed-header {
  display: block;
  font-size: 0.85em;
  font-weight: 600;
  margin-bottom: 0.3em;
}
${scope} .zmd-note-embed-body { display: block; }
${scope} .zmd-note-embed[data-embed-state="loading"] { opacity: 0.7; }
${scope} .zmd-board-embed {
  overflow: auto;
  max-height: 480px;
  margin-bottom: 0.6em;
  border-radius: 4px;
  background: #fbfbfc;
}
${scope} .zmd-board-embed > svg {
  display: block;
  width: 100%;
  height: auto;
}
`;
