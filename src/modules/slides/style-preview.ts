import { config } from "../../../package.json";
import { getString } from "../../utils/locale";
import { renderSlide } from "./render";
import type { SlideDeck } from "./schema";
import { applySlideStyle } from "./style-css";
import { slideLayout, SLIDE_HEIGHT, SLIDE_WIDTH } from "./styles";

export function slideStylePreview(doc: Document, initialCss: string) {
  const container = doc.createElement("div");
  container.className = "zmd-slide-style-preview";
  container.setAttribute("aria-label", getString("settings-style-preview"));
  const styles = doc.createElement("style");
  styles.textContent =
    slideLayout +
    `
    .zmd-slide-style-preview { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr)); gap:10px; margin-block:14px; }
    .zmd-slide-style-preview > svg { display:block; width:100%; border:1px solid var(--zmd-border); border-radius:6px; box-sizing:border-box; overflow:hidden; }
  `;
  container.append(styles);
  const deck: SlideDeck = {
    schemaVersion: 1,
    title: getString("slides-style-sample-title"),
    slides: [
      {
        id: "cover",
        layout: "title",
        blocks: [
          {
            id: "title",
            type: "heading",
            text: getString("slides-style-sample-title"),
          },
          {
            id: "subtitle",
            type: "text",
            text: getString("slides-style-sample-figure"),
          },
          { id: "author", type: "text", text: "A. Rivera · 2026" },
        ],
      },
      {
        id: "section",
        layout: "section",
        blocks: [
          {
            id: "section-title",
            type: "heading",
            text: getString("slides-style-sample-period"),
          },
        ],
      },
      {
        id: "results",
        layout: "two-column",
        blocks: [
          {
            id: "heading",
            type: "heading",
            text: getString("slides-style-sample-result"),
          },
          {
            id: "image",
            type: "image",
            asset: "assets/sample.png",
            caption: getString("slides-style-sample-figure"),
          },
          {
            id: "table",
            type: "text",
            text: `| ${getString("slides-style-sample-period")} | ${getString("slides-style-sample-rate")} |\n| --- | ---: |\n| I | 24% |\n| III | 31% |\n| V | 73% |\n\n[@zotero-sample]`,
          },
        ],
      },
    ],
  };
  let css = initialCss;
  const citations = new Map([
    [
      "zotero-sample",
      { id: "zotero-sample", exists: true, creators: "Rivera", year: "2026" },
    ],
  ]);
  const svgNS = "http://www.w3.org/2000/svg";
  for (const slide of deck.slides) {
    const svg = doc.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}`);
    svg.setAttribute("role", "img");
    svg.setAttribute(
      "aria-label",
      slide.blocks[0].type === "heading" ? slide.blocks[0].text : deck.title,
    );
    const frame = doc.createElementNS(svgNS, "foreignObject");
    frame.setAttribute("width", String(SLIDE_WIDTH));
    frame.setAttribute("height", String(SLIDE_HEIGHT));
    svg.append(frame);
    container.append(svg);
    void renderSlide(doc, { itemID: 0, revision: "", deck }, slide, citations, {
      imageUrl: () =>
        `chrome://${config.addonRef}/content/slides-style-sample.svg`,
    })
      .then((page) => {
        applySlideStyle(page, css);
        page.inert = true;
        frame.append(page);
      })
      .catch((error) => {
        ztoolkit.log("Could not render sample slide", error);
        svg.replaceWith(getString("slides-style-preview-failed"));
      });
  }
  return {
    container,
    update(value: string) {
      css = value;
      for (const page of container.querySelectorAll<HTMLElement>(
        ".zmd-slides-page",
      ))
        applySlideStyle(page, css);
    },
  };
}
