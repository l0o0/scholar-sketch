import { getString } from "../../utils/locale";
import {
  resolveManuscriptCitations,
  type ManuscriptCitation,
} from "../markdown/paper/citations";
import type { Slide, SlideBlock } from "./schema";
import { slidesService, type SlidesSnapshot } from "./service";
import { renderMermaid } from "../markdown/mermaid";
import {
  renderWebSlide,
  renderWebSlideText,
  slideCitationIds,
} from "./page-render";

export { slideOverflows } from "./page-render";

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
  const citations = await resolveManuscriptCitations(
    slideCitationIds(slide),
    libraryID,
  );
  return new Map(citations.map((entry) => [entry.id, entry]));
}

export function renderSlideText(
  destination: HTMLElement,
  text: string,
  citations: Map<string, ManuscriptCitation>,
  options: RenderOptions,
  inline = false,
) {
  renderWebSlideText(
    destination,
    text,
    citations,
    {
      ...options,
      browserLinks: false,
      missingCitation: getString("slides-view-missing-citation"),
    },
    inline,
  );
}

export function renderSlide(
  doc: Document,
  snapshot: Pick<SlidesSnapshot, "itemID" | "revision" | "deck">,
  slide: Slide,
  citations: Map<string, ManuscriptCitation>,
  options: RenderOptions = {},
) {
  return renderWebSlide(doc, snapshot.deck, slide, {
    ...options,
    citations,
    browserLinks: false,
    missingCitation: getString("slides-view-missing-citation"),
    missingImage: getString("slides-view-missing-image"),
    imageUrl:
      options.imageUrl ??
      (async (asset) => {
        const image = await slidesService.getAsset(
          snapshot.itemID,
          asset,
          snapshot.revision,
        );
        return `data:${image.mimeType};base64,${image.base64}`;
      }),
    onImageError: (asset, error) =>
      ztoolkit.log("Could not read slide image", asset, error),
    diagramError: getString("mermaid-error"),
    // Print and preview documents cannot host the chrome renderer frame. The
    // main window owns one long-lived isolated renderer and its cache.
    renderDiagram: async (source) => {
      const host = Zotero.getMainWindow()?.document;
      if (!host) throw new Error("No Zotero window can render Mermaid");
      return (await renderMermaid(source, { document: host, theme: "light" }))
        .dataUrl;
    },
  });
}
