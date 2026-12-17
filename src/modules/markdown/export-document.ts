import type { MarkdownStyle } from "./style-presets";
import type { ImageAssetMap } from "./editor-protocol";
import { buildStandaloneDocumentFromRendered, documentTitle } from "./preview";
import { renderMarkdownAsync } from "./async-render";
import { getString } from "../../utils/locale";
import { renderMermaid } from "./mermaid";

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
export function openPrintableDocument(win: Window, html: string): boolean {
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
  printWin.setTimeout(async () => {
    try {
      await waitForPrintableImages(printWin);
      if (printWin.closed) return;
      printWin.print();
    } catch (error) {
      ztoolkit.log("Print dialog failed", error);
    }
  }, 50);
  return true;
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

/** Print the same controlled document for Zotero attachment storage. */
export async function attachPrintableDocument(
  win: Window,
  html: string,
  filename: string,
  itemID: number,
  parentID: number,
  current: () => boolean,
) {
  const { renderDocumentPdf } = await import("../print-document");
  const { importPaperExport } = await import("./paper/attachment");
  const directory = await IOUtils.createUniqueDirectory(
    Zotero.getTempDirectory().path,
    "scholar-paper-pdf",
  );
  const path = PathUtils.join(directory, filename + ".pdf");
  const assertCurrent = () => {
    if (!current()) throw new Error(getString("paper-export-parent-changed"));
  };
  try {
    assertCurrent();
    await renderDocumentPdf(
      win,
      filename,
      path,
      "paper",
      async (doc, signal) => {
        const parsed = new win.DOMParser().parseFromString(html, "text/html");
        for (const sheet of parsed.head.querySelectorAll("style"))
          doc.head.append(doc.importNode(sheet, true));
        const margin = doc.createElement("style");
        margin.textContent =
          "@page { size: A4; margin: 16mm; } @media print { body { padding: 0; } }";
        doc.head.append(margin);
        doc.body.replaceWith(doc.importNode(parsed.body, true));
        await doc.fonts.ready;
        signal.throwIfAborted();
        await Promise.all(
          [...doc.images].map(async (image) => {
            try {
              await image.decode();
            } catch (error) {
              if (signal.aborted) return;
              ztoolkit.log(
                "Markdown image could not be decoded for print",
                error,
              );
              image.replaceWith(doc.createTextNode(image.alt));
            }
          }),
        );
        assertCurrent();
      },
    );
    assertCurrent();
    await importPaperExport(itemID, parentID, path, "application/pdf");
  } finally {
    await IOUtils.remove(directory, { recursive: true, ignoreAbsent: true });
  }
}
