import { MAX_PRINT_PDF_BYTES, renderDocumentPdf } from "../print-document";
import { getString } from "../../utils/locale";
import { readBounded, writeExclusive } from "../research-package/repository";
import { element } from "../research-package/ui-content";
import { publishPaper } from "../markdown/paper/export";
import { renderSlide, slideCitations, slideOverflows } from "./render";
import type { SlidesSnapshot } from "./service";
import { SLIDE_HEIGHT, SLIDE_WIDTH, slideLayout } from "./styles";

export class SlidePageOverflowError extends Error {
  constructor(readonly page: number) {
    super(getString("slides-view-page-overflow", { args: { page } }));
  }
}

const printStyle = `
@page { size: ${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px; margin: 0; }
:root { color-scheme: light; }
html, body { margin: 0; padding: 0; }
.zmd-slides-page {
  break-inside: avoid; break-after: page;
}
.zmd-slides-page:last-child { break-after: auto; }
`;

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
      const style = element(doc, "style", slideLayout + printStyle);
      doc.head.append(style);
      // Sequentially resolve layouts and assets so a large deck cannot open a
      // separate print job or fan out every image read at once.
      for (const slide of snapshot.deck.slides) {
        const page = await renderSlide(
          doc,
          snapshot,
          slide,
          await slideCitations(slide, libraryID),
          { styleCss },
        );
        signal.throwIfAborted();
        assertCurrent();
        doc.body.append(page);
      }
      await doc.fonts.ready;
      signal.throwIfAborted();
      await Promise.all(
        [...doc.images].map(async (image) => {
          try {
            await image.decode();
          } catch (error) {
            if (signal.aborted) return;
            ztoolkit.log("Slide image could not be decoded for print", error);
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
      signal.throwIfAborted();
      const pages = doc.querySelectorAll<HTMLElement>(".zmd-slides-page");
      for (const [index, page] of pages.entries()) {
        if (slideOverflows(page)) throw new SlidePageOverflowError(index + 1);
      }
      assertCurrent();
    },
  );
}

function basename(title: string) {
  return (
    title
      .replace(/[\\/:*?"<>|]+/g, " ")
      .trim()
      .slice(0, 80) || "Slides"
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
  const filename = `${basename(snapshot.deck.title)}.pdf`;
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
