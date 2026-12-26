import { MAX_PRINT_PDF_BYTES, renderDocumentPdf } from "../print-document";
import { getString } from "../../utils/locale";
import { readBounded, writeExclusive } from "../research-package/repository";
import { element } from "../research-package/ui-content";
import { PaperExportError, publishPaper } from "../markdown/paper/export";
import type { SlidesSnapshot } from "./service";

import {
  prepareSlideExportPage,
  slideExportCss,
  slideExportBasename,
} from "./export-page";
export { SlidePageOverflowError } from "./export-page";
async function createPdf(
  win: Window,
  snapshot: SlidesSnapshot,
  libraryID: number,
  path: string,
  assertCurrent: () => void,
  styleCss?: string,
) {
  return renderDocumentPdf(
    win,
    snapshot.deck.title,
    path,
    "slides",
    async (doc, signal) => {
      doc.head.append(element(doc, "style", slideExportCss));
      for (const [index, slide] of snapshot.deck.slides.entries()) {
        await prepareSlideExportPage(
          doc,
          snapshot,
          slide,
          index,
          libraryID,
          styleCss,
          () => {
            signal.throwIfAborted();
            assertCurrent();
          },
        );
      }
      assertCurrent();
    },
  );
}

export async function exportSlidesPdf(
  win: Window,
  snapshot: SlidesSnapshot,
  isCurrent: () => boolean,
  attachToPresentation: boolean,
  styleCss?: string,
): Promise<boolean> {
  function assertCurrent() {
    if (!isCurrent())
      throw new Error(getString("slides-view-export-cancelled"));
  }
  const item = await Zotero.Items.getAsync(snapshot.itemID);
  if (!item || item.deleted)
    throw new Error(getString("slides-view-print-unavailable"));
  const attachment = attachToPresentation
    ? item.parentItem || undefined
    : undefined;
  const assertAttachable = (source: Zotero.Item | false) => {
    const current = source && source.parentItem;
    const library = current && Zotero.Libraries.get(current.libraryID);
    if (
      !source ||
      source.deleted ||
      !current ||
      current.id !== attachment?.id ||
      current.deleted ||
      !current.isEditable() ||
      !library ||
      !library.filesEditable ||
      Zotero.ItemTypes.getName(current.itemTypeID) !== "presentation"
    )
      throw new Error(getString("slides-view-print-unavailable"));
  };
  if (attachToPresentation) assertAttachable(item);
  const filename = `${slideExportBasename(snapshot.deck.title)}.pdf`;
  let target: string | undefined;
  if (!attachToPresentation) {
    target =
      (await new ztoolkit.FilePicker(
        getString("slides-view-export"),
        "save",
        [["PDF", "*.pdf"]],
        filename,
        win,
      ).open()) || undefined;
    if (!target) return false;
    if (!/\.pdf$/i.test(target))
      throw new Error(getString("slides-view-pdf-extension"));
  }
  assertCurrent();
  const readTarget = async () =>
    target && (await IOUtils.exists(target))
      ? readBounded(target, MAX_PRINT_PDF_BYTES)
      : null;
  const baseline = await readTarget();
  const directory = await IOUtils.createUniqueDirectory(
    Zotero.getTempDirectory().path,
    "scholar-slides",
  );
  try {
    const printPath = PathUtils.join(directory, filename);
    const pdf = await createPdf(
      win,
      snapshot,
      item.libraryID,
      printPath,
      assertCurrent,
      styleCss,
    );
    assertCurrent();
    if (target) {
      const destination = target;
      if (!baseline) {
        await writeExclusive(destination, pdf, async () => assertCurrent());
      } else {
        const temp = await IOUtils.createUniqueFile(
          PathUtils.parent(destination)!,
          ".slides-print",
        );
        try {
          await publishPaper(pdf, baseline, {
            read: readTarget,
            assertCurrent,
            write: async () =>
              IOUtils.write(destination, pdf, {
                tmpPath: temp,
                flush: true,
              }).then(() => {}),
          });
        } catch (error) {
          if (error instanceof PaperExportError && error.code === "conflict")
            throw new Error(getString("slides-view-export-conflict"), {
              cause: error,
            });
          throw error;
        } finally {
          await IOUtils.remove(temp, { ignoreAbsent: true });
        }
      }
    } else if (attachment) {
      assertAttachable(Zotero.Items.get(snapshot.itemID));
      await Zotero.Attachments.importFromFile({
        file: printPath,
        parentItemID: attachment.id,
        contentType: "application/pdf",
      });
    }
    return true;
  } finally {
    try {
      await IOUtils.remove(directory, {
        recursive: true,
        ignoreAbsent: true,
      });
    } catch (error) {
      ztoolkit.log("Slide PDF temporary directory cleanup failed", error);
    }
  }
}
