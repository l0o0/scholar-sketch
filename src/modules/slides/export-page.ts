import { getString } from "../../utils/locale";
import { element } from "../research-package/ui-content";
import { renderSlide, slideCitations, slideOverflows } from "./render";
import type { SlidesSnapshot } from "./service";
import type { Slide } from "./schema";
import { SLIDE_HEIGHT, SLIDE_WIDTH, slideLayout } from "./styles";
export class SlidePageOverflowError extends Error {
  constructor(readonly page: number) {
    super(getString("slides-view-page-overflow", { args: { page } }));
  }
}

export const slideExportCss =
  slideLayout +
  `
@page { size: ${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px; margin: 0; }
:root { color-scheme: light; }
html, body { margin: 0; padding: 0; }
.zmd-slides-page {
  break-inside: avoid; break-after: page;
}
.zmd-slides-page:last-child { break-after: auto; }
`;

export function slideExportBasename(title: string) {
  return (
    title
      .replace(/[\\/:*?"<>|]+/g, " ")
      .trim()
      .slice(0, 80) || "Slides"
  );
}

export async function prepareSlideExportPage(
  doc: Document,
  snapshot: SlidesSnapshot,
  slide: Slide,
  index: number,
  libraryID: number,
  styleCss: string | undefined,
  assertCurrent: () => void,
) {
  assertCurrent();
  const page = await renderSlide(
    doc,
    snapshot,
    slide,
    await slideCitations(slide, libraryID),
    { styleCss },
  );
  assertCurrent();
  doc.body.append(page);
  // Flush the page layout to request WOFF2 faces before waiting on FontFaceSet.
  page.getBoundingClientRect();
  await doc.fonts.ready;
  await Promise.all(
    [...page.querySelectorAll("img")].map(async (image) => {
      try {
        await image.decode();
      } catch (error) {
        assertCurrent();
        ztoolkit.log("Slide image could not be decoded for export", error);
        const placeholder = element(
          doc,
          "p",
          getString("slides-view-missing-image"),
        );
        placeholder.className = "zmd-slides-missing";
        image.replaceWith(placeholder);
      }
    }),
  );
  assertCurrent();
  if (slideOverflows(page)) throw new SlidePageOverflowError(index + 1);
  return page;
}
