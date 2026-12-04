import { button, element } from "../research-package/ui-content";
import { getString } from "../../utils/locale";
import type { SlideDeck } from "./schema";
import type { SlideReviewThread } from "./review";

/** Both navigation surfaces use the deck outline, so opening an overview never reads slide assets. */
export function mountSlidesNavigation(
  main: HTMLElement,
  stage: HTMLElement,
  review: HTMLElement,
  selectPage: (index: number) => void,
) {
  const doc = main.ownerDocument;
  const win = doc.defaultView!;
  const rail = element(doc, "nav");
  rail.className = "zmd-slides-rail";
  const grid = element(doc, "nav");
  grid.className = "zmd-slides-grid";
  grid.hidden = true;
  rail.setAttribute("aria-label", getString("slides-reader-pages"));
  grid.setAttribute("aria-label", getString("slides-reader-overview"));
  main.prepend(rail);
  stage.after(grid);
  let manual: boolean | undefined;
  const toggleRail = button(doc, getString("slides-reader-pages"), () => {
    manual = !!rail.hidden;
    layout();
  });
  const toggleGrid = button(doc, getString("slides-reader-overview"), () =>
    overview(!!grid.hidden),
  );
  toggleGrid.setAttribute("aria-expanded", "false");
  let deck: SlideDeck | undefined;
  let active = 0;
  function overview(open: boolean) {
    grid.hidden = !open;
    stage.hidden = open;
    main.classList.toggle("overview-open", open);
    toggleGrid.setAttribute("aria-expanded", String(open));
    if (open) grid.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    else stage.focus();
  }
  function layout() {
    const railWidth =
      Number.parseFloat(
        win.getComputedStyle(main)?.getPropertyValue("--slides-rail-width") ??
          "",
      ) || 152;
    const width =
      main.clientWidth -
      (review.hidden ? 0 : review.offsetWidth) -
      railWidth -
      24;
    const available = Math.min(width, (main.clientHeight * 16) / 9);
    rail.hidden = !(manual ?? available >= 680);
    toggleRail.setAttribute("aria-expanded", String(!rail.hidden));
  }
  const resize = win.ResizeObserver && new win.ResizeObserver(layout);
  resize?.observe(main);
  resize?.observe(review);
  layout();
  function build(list: HTMLElement, current: SlideDeck) {
    const compact = list === rail || current.slides.length > 30;
    list.replaceChildren(
      ...current.slides.map((slide, index) => {
        const heading = slide.blocks.find((block) => block.type === "heading");
        const title = heading?.type === "heading" ? heading.text : undefined;
        const body = slide.blocks.find((block) => block.type === "text");
        const item = button(doc, "", () => {
          if (!grid.hidden) overview(false);
          selectPage(index);
        });
        item.dataset.layout = slide.layout;
        const page = element(doc, "span", String(index + 1).padStart(2, "0"));
        page.className = "zmd-slides-nav-number";
        const caption = element(
          doc,
          "strong",
          title ||
            (body?.type === "text" ? body.text.slice(0, 100) : current.title),
        );
        item.append(page, caption);
        if (!compact && title && body?.type === "text") {
          const sample = element(doc, "span", body.text.slice(0, 140));
          sample.className = "zmd-slides-nav-excerpt";
          item.append(sample);
        }
        const count = element(doc, "span");
        count.className = "zmd-slides-nav-count";
        count.hidden = true;
        item.append(count);
        return item;
      }),
    );
  }
  return {
    toggleRail,
    toggleGrid,
    overview,
    layout,
    isOverview: () => !grid.hidden,
    update(
      current: SlideDeck,
      index: number,
      threads: readonly SlideReviewThread[],
    ) {
      const newDeck = deck !== current;
      if (newDeck) {
        deck = current;
        build(rail, current);
        build(grid, current);
      }
      const counts = new Map<string, number>();
      for (const thread of threads)
        if (!thread.resolved)
          counts.set(
            thread.anchor.slideId,
            (counts.get(thread.anchor.slideId) ?? 0) + 1,
          );
      for (const list of [rail, grid]) {
        for (const [i, item] of [...list.children].entries()) {
          if (i === index) item.setAttribute("aria-current", "page");
          else item.removeAttribute("aria-current");
          const count = counts.get(current.slides[i].id) ?? 0;
          const badge = item.lastElementChild as HTMLElement;
          badge.hidden = !count;
          if (count) {
            const label = getString("slides-reader-open-comments", {
              args: { count },
            });
            badge.setAttribute("aria-label", label);
            badge.title = label;
            badge.textContent = String(count);
          }
        }
      }
      if (newDeck || active !== index) {
        const node = rail.children[index] as HTMLElement;
        if (
          !rail.hidden &&
          node &&
          (node.offsetTop < rail.scrollTop ||
            node.offsetTop + node.offsetHeight >
              rail.scrollTop + rail.clientHeight)
        )
          rail.scrollTop = node.offsetTop;
      }
      active = index;
    },
    dispose: () => resize?.disconnect(),
  };
}
