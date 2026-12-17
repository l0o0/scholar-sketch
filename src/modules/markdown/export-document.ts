import type { MarkdownStyle } from "./style-presets";
import type { ImageAssetMap } from "./editor-protocol";
import { buildStandaloneDocumentFromRendered, documentTitle } from "./preview";
import { renderMarkdownAsync } from "./async-render";
import { getString } from "../../utils/locale";
import { renderMermaid } from "./mermaid";
import { savePrintableDocument } from "./export-pdf";
import type { FluentMessageId } from "../../../typings/i10n";

export function exportBasename(source: string): string {
  return (
    documentTitle(source)
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "Markdown"
  );
}

export async function buildExportHtml(
  options: {
    source: string;
    assets?: ImageAssetMap;
    theme?: "light" | "dark";
    style?: MarkdownStyle;
    title?: string;
    document?: Document;
  },
  {
    renderDiagram = renderMermaid,
  }: { renderDiagram?: typeof renderMermaid } = {},
): Promise<string> {
  const rendered = await renderMarkdownAsync({
    source: options.source,
    title: options.title,
  });
  // Ordinary exports need no browser or Mermaid runtime. Upgrade only the
  // renderer's own inert placeholders and embed finished images without scripts.
  if (
    rendered.bodyHtml.includes(
      '<div class="zmd-mermaid-block" data-zmd-mermaid="">',
    )
  ) {
    const document = options.document;
    if (!document)
      throw new Error("A document is required to export Mermaid diagrams.");
    const Parser = document.defaultView?.DOMParser;
    const body = Parser
      ? new Parser().parseFromString(rendered.bodyHtml, "text/html").body
      : document.createElement("div");
    if (!Parser) body.innerHTML = rendered.bodyHtml;
    for (const block of body.querySelectorAll<HTMLElement>(
      "[data-zmd-mermaid]",
    )) {
      const source = block.querySelector("code")?.textContent ?? "";
      try {
        const renderedDiagram = await renderDiagram(source, {
          document,
          theme: options.theme ?? "light",
        });
        const image = body.ownerDocument.createElement("img");
        image.className = "zmd-mermaid-image";
        image.setAttribute("src", renderedDiagram.dataUrl);
        image.setAttribute("alt", getString("mermaid-diagram"));
        block.replaceChildren(image);
      } catch {
        // A malformed diagram must not block the rest of the export, or silently
        // disappear. Retain the escaped code alongside a localized explanation.
        const error = body.ownerDocument.createElement("p");
        error.className = "zmd-mermaid-error";
        error.textContent = getString("mermaid-error");
        block.prepend(error);
      }
    }
    rendered.bodyHtml = body.innerHTML;
  }
  return buildStandaloneDocumentFromRendered({
    ...rendered,
    assets: options.assets,
    theme: options.theme,
    style: options.style,
  }).standaloneHtml;
}

export async function saveHtmlFile(
  win: Window,
  html: string,
  suggestedName: string,
): Promise<string | null> {
  const path = await new ztoolkit.FilePicker(
    getString("export-html-title"),
    "save",
    [["HTML", "*.html"]],
    `${suggestedName}.html`,
    win,
  ).open();
  if (!path) return null;
  await Zotero.File.putContentsAsync(path, html);
  return path;
}

/** Open the same standalone document for printing / Save as PDF. */
export function openPrintableDocument(
  win: Window,
  html: string,
  filename: string,
  { save = savePrintableDocument } = {},
): boolean {
  const printWin = win.open(
    "about:blank",
    "_blank",
    "chrome,centerscreen,resizable,width=920,height=760",
  );
  if (!printWin) return false;
  try {
    const doc = printWin.document;
    doc.open();
    doc.write(html);
    doc.close();
    // The native skin makes the macOS window chrome opaque. Its styles are
    // only needed on screen so the printed document keeps its own layout.
    const skin = doc.createElement("link");
    skin.rel = "stylesheet";
    skin.href = "chrome://global/skin/";
    skin.media = "screen";
    doc.head.append(skin);
    mountPrintToolbar(win, printWin, html, filename, save);
  } catch (error) {
    ztoolkit.log("Failed to open print document", error);
    try {
      printWin.close();
    } catch {
      // ignore
    }
    return false;
  }
  printWin.focus();
  return true;
}

function mountPrintToolbar(
  win: Window,
  preview: Window,
  html: string,
  filename: string,
  save: typeof savePrintableDocument,
) {
  const doc = preview.document;
  const style = doc.createElement("style");
  style.textContent = `
    @media screen {
      .zmd-print-toolbar {
        position: sticky;
        inset-block-start: 0;
        z-index: 1;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        padding: 8px 16px;
        border-block-end: 1px solid var(--zmd-border);
        background: var(--zmd-bg);
        color: var(--zmd-text);
        font: 13px/1.4 system-ui, sans-serif;
      }
      .zmd-print-toolbar [role="status"] {
        margin-inline-end: auto;
      }
      .zmd-print-toolbar button {
        padding: 5px 12px;
        border: 1px solid var(--zmd-border);
        border-radius: 6px;
        background: var(--zmd-surface);
        color: inherit;
        font: inherit;
      }
      .zmd-print-toolbar button:not(:disabled) { cursor: pointer; }
      .zmd-print-toolbar button:not(:disabled):hover {
        border-color: var(--zmd-accent);
      }
      .zmd-print-toolbar button:focus-visible {
        outline: 2px solid var(--zmd-accent);
        outline-offset: 2px;
      }
      .zmd-print-toolbar button:disabled { opacity: 0.6; }
      .zmd-print-toolbar [data-action="save-pdf"] {
        background: var(--zmd-accent-soft);
        font-weight: 600;
      }
    }
    @media print { .zmd-print-toolbar { display: none; } }
  `;
  doc.head.append(style);

  const toolbar = doc.createElement("header");
  toolbar.className = "zmd-print-toolbar";
  const status = doc.createElement("span");
  status.setAttribute("role", "status");
  const button = (action: string, label: FluentMessageId) => {
    const element = doc.createElement("button");
    element.type = "button";
    element.dataset.action = action;
    element.textContent = getString(label);
    return element;
  };
  const printButton = button("print-pdf", "paper-pdf-system-print");
  const saveButton = button("save-pdf", "paper-pdf-save");
  toolbar.append(status, printButton, saveButton);
  doc.body.prepend(toolbar);

  const run = async (action: () => Promise<void>, failure: FluentMessageId) => {
    if (saveButton.disabled) return;
    saveButton.disabled = printButton.disabled = true;
    status.textContent = "";
    try {
      await action();
    } catch (error) {
      ztoolkit.log("Markdown PDF preview action failed", error);
      if (!preview.closed) status.textContent = getString(failure);
    } finally {
      if (!preview.closed) saveButton.disabled = printButton.disabled = false;
    }
  };
  printButton.addEventListener("click", () => {
    void run(async () => {
      await waitForPrintableImages(preview);
      if (!preview.closed) preview.print();
    }, "paper-pdf-print-failed");
  });
  saveButton.addEventListener("click", () => {
    void run(async () => {
      status.textContent = getString("paper-pdf-saving");
      const saved = await save(win, preview, html, filename);
      if (!preview.closed)
        status.textContent = saved ? getString("paper-pdf-saved") : "";
    }, "paper-pdf-save-failed");
  });
}

/** Even embedded SVGs decode asynchronously; printing early can omit diagrams. */
async function waitForPrintableImages(win: Window): Promise<void> {
  await Promise.all(
    [...win.document.querySelectorAll("img")].map(
      (image) =>
        new Promise<void>((resolve) => {
          if (image.complete) {
            resolve();
            return;
          }
          const done = () => {
            win.clearTimeout(timeout);
            image.removeEventListener("load", done);
            image.removeEventListener("error", done);
            resolve();
          };
          const timeout = win.setTimeout(done, 3000);
          image.addEventListener("load", done, { once: true });
          image.addEventListener("error", done, { once: true });
        }),
    ),
  );
}
