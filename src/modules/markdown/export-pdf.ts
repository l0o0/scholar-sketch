import { getString } from "../../utils/locale";
import { MAX_PRINT_PDF_BYTES, renderDocumentPdf } from "../print-document";
import {
  readBounded,
  removeOwnedPaths,
  writeExclusive,
} from "../research-package/repository";
import { importPaperExport } from "./paper/attachment";
import { publishPaper } from "./paper/export";

/** Render to a private file before publishing to either destination. */
async function withPrintableDocument(
  win: Window,
  html: string,
  filename: string,
  assertCurrent: () => void,
  publish: (path: string, bytes: Uint8Array<ArrayBuffer>) => Promise<void>,
) {
  assertCurrent();
  const directory = await IOUtils.createUniqueDirectory(
    Zotero.getTempDirectory().path,
    "scholar-paper-pdf",
  );
  try {
    const path = PathUtils.join(directory, filename + ".pdf");
    assertCurrent();
    const pdf = await renderDocumentPdf(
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
    await publish(path, pdf);
  } finally {
    await removeOwnedPaths([directory], true);
  }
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
  const assertCurrent = () => {
    if (!current()) throw new Error(getString("paper-export-parent-changed"));
  };
  await withPrintableDocument(
    win,
    html,
    filename,
    assertCurrent,
    async (path) => {
      await importPaperExport(itemID, parentID, path, "application/pdf");
    },
  );
}

export async function savePrintableDocument(
  win: Window,
  preview: Window,
  html: string,
  filename: string,
): Promise<string | null> {
  if (win.closed || preview.closed) return null;
  const target = await new ztoolkit.FilePicker(
    getString("more-export-pdf"),
    "save",
    [["PDF", "*.pdf"]],
    filename + ".pdf",
    preview,
  ).open();
  if (!target || win.closed || preview.closed) return null;
  if (!/\.pdf$/i.test(target))
    throw new Error(getString("slides-view-pdf-extension"));
  const assertCurrent = () => {
    if (win.closed || preview.closed)
      throw new Error(getString("error-print-window"));
  };
  const readTarget = async () =>
    (await IOUtils.exists(target))
      ? readBounded(target, MAX_PRINT_PDF_BYTES)
      : null;
  const baseline = await readTarget();
  await withPrintableDocument(
    win,
    html,
    filename,
    assertCurrent,
    async (_, pdf) => {
      if (baseline === null) {
        await writeExclusive(target, pdf, undefined, assertCurrent);
        return;
      }
      const temporary = await IOUtils.createUniqueFile(
        PathUtils.parent(target)!,
        ".scholar-print",
      );
      try {
        await publishPaper(pdf, baseline, {
          read: readTarget,
          assertCurrent,
          write: async () => {
            await IOUtils.write(target, pdf, {
              tmpPath: temporary,
              flush: true,
            });
          },
        });
      } finally {
        await removeOwnedPaths([temporary]);
      }
    },
  );
  return target;
}
