import { getString } from "../../utils/locale";
import { exportTarget, writeExportTarget } from "./export-target";
import { withRenderDocument } from "../print-document";
import { element } from "../research-package/ui-content";
import { prepareSlideExportPage, slideExportBasename } from "./export-page";
import type { SlidesSnapshot } from "./service";
import { SLIDE_HEIGHT, SLIDE_WIDTH, slideLayout } from "./styles";

const PLAYER_CSS = `
:root { color-scheme: light; }
html, body { margin: 0; height: 100%; background: #111; overflow: hidden; }
.zmd-slides-deck { position: fixed; inset: 0; }
.zmd-slides-deck > .zmd-slides-page {
  position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -50%) scale(var(--zmd-slides-scale, 1));
  display: none;
}
.zmd-slides-deck > .zmd-slides-page.is-current { display: grid; }
.zmd-slides-deck [data-step] { transition: opacity .25s ease; }
.zmd-slides-deck [data-step].is-pending { opacity: 0; visibility: hidden; }
.zmd-slides-counter {
  position: fixed; right: 12px; bottom: 8px; z-index: 1;
  color: #fff; opacity: .55; font: 12px/1 system-ui, sans-serif;
}
@media (prefers-reduced-motion: reduce) {
  .zmd-slides-deck [data-step] { transition: none; }
}
@media print {
  html, body { height: auto; overflow: visible; background: none; }
  .zmd-slides-deck { position: static; }
  .zmd-slides-deck > .zmd-slides-page {
    display: grid; position: static; transform: none;
    break-after: page;
  }
  .zmd-slides-deck [data-step].is-pending { opacity: 1; visibility: visible; }
  .zmd-slides-counter { display: none; }
}
@page { size: ${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px; margin: 0; }
`;

/**
 * Plays the exported deck: arrows, Space, PageUp/PageDown and clicks step
 * through build steps and slides; Home/End jump; F toggles fullscreen; the
 * URL hash (#3) names the slide so a link can open at a page.
 */
export const SLIDES_PLAYER_SCRIPT = `(() => {
  const deck = document.querySelector(".zmd-slides-deck");
  const pages = [...deck.querySelectorAll(":scope > .zmd-slides-page")];
  const counter = document.querySelector(".zmd-slides-counter");
  if (!pages.length) return;
  const steps = (page) =>
    Math.max(0, ...[...page.querySelectorAll("[data-step]")].map((node) => Number(node.dataset.step) || 0));
  let index = 0;
  let shown = 0;
  const fit = () => {
    const scale = Math.min(innerWidth / ${SLIDE_WIDTH}, innerHeight / ${SLIDE_HEIGHT});
    deck.style.setProperty("--zmd-slides-scale", String(scale));
  };
  const paint = () => {
    pages.forEach((page, i) => page.classList.toggle("is-current", i === index));
    for (const node of pages[index].querySelectorAll("[data-step]"))
      node.classList.toggle("is-pending", Number(node.dataset.step) > shown);
    const total = steps(pages[index]);
    counter.textContent = (index + 1) + " / " + pages.length + (total ? " · " + shown + "/" + total : "");
    const hash = "#" + (index + 1);
    if (location.hash !== hash) history.replaceState(null, "", hash);
  };
  const go = (next, atEnd) => {
    index = Math.max(0, Math.min(pages.length - 1, next));
    shown = atEnd ? steps(pages[index]) : 0;
    paint();
  };
  const move = (delta) => {
    if (delta > 0) {
      if (shown < steps(pages[index])) { shown++; paint(); }
      else if (index < pages.length - 1) go(index + 1, false);
    } else if (shown > 0) { shown--; paint(); }
    else if (index > 0) go(index - 1, true);
  };
  addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const keys = {
      ArrowRight: () => move(1), ArrowDown: () => move(1), PageDown: () => move(1), " ": () => move(1),
      ArrowLeft: () => move(-1), ArrowUp: () => move(-1), PageUp: () => move(-1),
      Home: () => go(0, false), End: () => go(pages.length - 1, true),
      f: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
    };
    const action = keys[event.key] || keys[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    action();
  });
  deck.addEventListener("click", (event) => {
    if (event.target.closest("a")) return;
    move(event.clientX < innerWidth / 3 ? -1 : 1);
  });
  addEventListener("resize", fit);
  const start = Number(location.hash.slice(1));
  fit();
  go(Number.isInteger(start) && start > 0 ? start - 1 : 0, false);
})();`;

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}

/** A single self-contained HTML file; speaker notes are not included. */
export function buildSlidesHtml(
  title: string,
  pages: readonly string[],
  lang = "en",
): string {
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Scholar Sketch">
<title>${escapeHtml(title)}</title>
<style>${slideLayout}${PLAYER_CSS}</style>
</head>
<body>
<main class="zmd-slides-deck" aria-label="${escapeHtml(title)}">
${pages.join("\n")}
</main>
<div class="zmd-slides-counter" aria-live="polite"></div>
<script>${SLIDES_PLAYER_SCRIPT}</script>
</body>
</html>
`;
}

export async function exportSlidesHtml(
  win: Window,
  snapshot: SlidesSnapshot,
  isCurrent: () => boolean,
  styleCss?: string,
): Promise<boolean> {
  const check = () => {
    if (!isCurrent())
      throw new Error(getString("slides-view-export-cancelled"));
  };
  const item = await Zotero.Items.getAsync(snapshot.itemID);
  if (!item || item.deleted)
    throw new Error(getString("slides-view-print-unavailable"));
  const target = await new ztoolkit.FilePicker(
    getString("slides-view-export"),
    "save",
    [["HTML", "*.html"]],
    `${slideExportBasename(snapshot.deck.title)}.html`,
    win,
  ).open();
  if (!target) return false;
  const destination = await exportTarget(target, /\.html?$/i, ".html");
  check();
  const pages: string[] = [];
  await withRenderDocument(win, snapshot.deck.title, async (doc, signal) => {
    doc.head.append(element(doc, "style", slideLayout));
    const assertCurrent = () => {
      signal.throwIfAborted();
      check();
    };
    for (const [index, slide] of snapshot.deck.slides.entries()) {
      doc.body.replaceChildren();
      const page = await prepareSlideExportPage(
        doc,
        snapshot,
        slide,
        index,
        item.libraryID,
        styleCss,
        assertCurrent,
      );
      page.setAttribute("aria-label", `${index + 1}`);
      pages.push(page.outerHTML);
    }
  });
  check();
  const html = buildSlidesHtml(
    snapshot.deck.title,
    pages,
    Zotero.locale || "en",
  );
  await writeExportTarget(destination, new TextEncoder().encode(html), check);
  return true;
}
