import { element } from "../research-package/ui-content";
import { slideOverflows } from "./render";
import { SLIDE_HEIGHT, SLIDE_WIDTH } from "./styles";

function placeReviewControls(page: HTMLElement) {
  const blocks = page.querySelector<HTMLElement>(".zmd-slides-blocks")!;
  const buttons = [
    ...blocks.querySelectorAll<HTMLElement>(".zmd-slides-block-comment"),
  ];
  const controls = buttons.map((control) => {
    const row = control.parentElement!;
    const content = row.firstElementChild as HTMLElement;
    const end = row.offsetLeft + row.clientWidth;
    const contentEnd =
      row.offsetLeft +
      content.offsetLeft +
      Math.max(content.offsetWidth, content.scrollWidth);
    const spillsFromFirstColumn =
      page.dataset.layout === "two-column" &&
      end < blocks.clientWidth - 1 &&
      contentEnd > end + 1;
    return {
      control,
      end,
      contentEnd,
      spillsFromFirstColumn,
      top: row.offsetTop,
      bottom: row.offsetTop + row.offsetHeight,
      buttonHeight: control.offsetHeight,
    };
  });
  const wideFirstColumns = controls.filter((c) => c.spillsFromFirstColumn);
  for (const c of controls) {
    // An overwide first column has no inter-column gutter. Use its outside
    // edge, and keep the other column's control beyond the spilling text.
    c.control.toggleAttribute("data-review-before", c.spillsFromFirstColumn);
    const adjacent = wideFirstColumns.filter(
      (other) => other.top <= c.top + c.buttonHeight && other.bottom > c.top,
    );
    const extra = Math.max(
      0,
      c.contentEnd - c.end,
      ...adjacent.map((other) => other.contentEnd - c.end),
    );
    if (extra)
      c.control.style.setProperty("--slide-review-extra-width", extra + "px");
    else c.control.style.removeProperty("--slide-review-extra-width");
  }
}

/** Size the outer scroll area without changing line lengths inside the logical page. */
export function mountSlideStage(
  stage: HTMLElement,
  onOverflow: (overflow: boolean) => void,
) {
  const doc = stage.ownerDocument;
  const win = doc.defaultView!;
  const space = element(doc, "div");
  space.className = "zmd-slides-sheet-space";
  let page: HTMLElement | undefined;
  let disposed = false;
  function measure() {
    if (!page || disposed || !stage.clientWidth || !stage.clientHeight) return;
    const scale = Math.min(
      stage.clientWidth / SLIDE_WIDTH,
      stage.clientHeight / SLIDE_HEIGHT,
    );
    page.style.transform = `scale(${scale})`;
    const reviewOpen =
      !!stage.closest(".review-open") && !doc.fullscreenElement;
    if (reviewOpen) placeReviewControls(page);
    const overflow = slideOverflows(page, reviewOpen);
    page.toggleAttribute("data-overflow", overflow);
    space.style.width = `${(overflow ? Math.max(SLIDE_WIDTH, page.scrollWidth) : SLIDE_WIDTH) * scale}px`;
    space.style.height = `${(overflow ? Math.max(SLIDE_HEIGHT, page.scrollHeight) : SLIDE_HEIGHT) * scale}px`;
    onOverflow(overflow);
  }
  const observer = win.ResizeObserver && new win.ResizeObserver(measure);
  observer?.observe(stage);
  stage.addEventListener("load", measure, true);
  doc.fonts?.addEventListener("loadingdone", measure);
  return {
    measure,
    clear() {
      page = undefined;
      stage.replaceChildren();
      onOverflow(false);
    },
    show(next: HTMLElement) {
      page = next;
      space.replaceChildren(next);
      stage.replaceChildren(space);
      stage.scrollTop = stage.scrollLeft = 0;
      measure();
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      stage.removeEventListener("load", measure, true);
      doc.fonts?.removeEventListener("loadingdone", measure);
    },
  };
}
