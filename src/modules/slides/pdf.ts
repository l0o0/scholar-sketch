import { getString } from "../../utils/locale";
import { writeExclusive } from "../artifacts/repository";
import { element } from "../artifacts/ui-content";
import { publishPaper } from "../markdown/paper/export";
import { renderSlide, slideCitations } from "./render";
import type { SlidesSnapshot } from "./service";
import { slideLayout } from "./styles";

const printStyle = `
@page { size: 1280px 720px; margin: 0; }
:root { color-scheme: light; }
html, body { margin: 0; padding: 0; }
.zmd-slides-page {
  box-sizing: border-box;
  width: 1279px; height: 719px;
  padding: 58px 75px;
  font-size: 26px;
  --slide-image-height: 390px;
  break-inside: avoid; break-after: page;
  print-color-adjust: exact;
}
.zmd-slides-page:last-child { break-after: auto; }
.zmd-slides-blocks { height: 100%; }
`;

function settings(title: string) {
  const { classes, interfaces } = Components;
  const contract = "@mozilla.org/gfx/printsettings-service;1";
  const registry = classes as typeof classes &
    Record<
      typeof contract,
      {
        getService(
          iid: typeof interfaces.nsIPrintSettingsService,
        ): nsIPrintSettingsService;
      }
    >;
  const services = registry[contract].getService(
    interfaces.nsIPrintSettingsService,
  );
  const flags = interfaces.nsIPrintSettings;
  const result = services.createNewPrintSettings();
  result.title = title;
  result.isInitializedFromPrinter = true;
  result.isInitializedFromPrefs = true;
  result.outputFormat = flags.kOutputFormatPDF!;
  result.printerName = "Scholar Sketch PDF";
  result.printSilent = true;
  result.printInColor = true;
  result.printBGColors = true;
  result.printBGImages = true;
  result.paperSizeUnit = flags.kPaperSizeInches!;
  result.paperWidth = 7.5;
  result.paperHeight = 1280 / 96;
  result.orientation = flags.kLandscapeOrientation!;
  result.marginTop =
    result.marginRight =
    result.marginBottom =
    result.marginLeft =
      0;
  result.headerStrLeft = result.headerStrCenter = result.headerStrRight = "";
  result.footerStrLeft = result.footerStrCenter = result.footerStrRight = "";
  result.honorPageRuleMargins = true;
  result.usePageRuleSizeAsPaperSize = true;
  result.ignoreUnwriteableMargins = true;
  result.scaling = 1;
  result.unwriteableMarginTop =
    result.unwriteableMarginRight =
    result.unwriteableMarginBottom =
    result.unwriteableMarginLeft =
      0;
  result.shrinkToFit = false;
  return result;
}

async function createPdf(
  win: Window,
  snapshot: SlidesSnapshot,
  assertCurrent: () => void,
) {
  const frame = win.document.createXULElement("browser");
  // A chrome browsing context rejects Gecko's print API. Mount a content
  // browser for the generated document, outside the visible reader.
  frame.setAttribute("type", "content");
  frame.setAttribute("tabindex", "-1");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-1400px;top:0;width:1280px;height:720px;pointer-events:none";
  win.document.documentElement.append(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) throw new Error(getString("slides-view-print-unavailable"));
    doc.open();
    doc.write("<!doctype html><html><head></head><body></body></html>");
    doc.close();
    const title = snapshot.deck.title;
    doc.title = title;
    doc.documentElement.lang = Zotero.locale || "en-US";
    const style = element(doc, "style", slideLayout + printStyle);
    doc.head.append(style);
    // Sequentially resolve layouts and assets so a large deck cannot open a
    // separate print job or fan out every image read at once.
    for (const slide of snapshot.deck.slides) {
      const page = await renderSlide(
        doc,
        snapshot,
        slide,
        await slideCitations(slide),
      );
      assertCurrent();
      doc.body.append(page);
    }
    await doc.fonts.ready;
    await Promise.all(
      [...doc.images].map(async (image) => {
        try {
          await image.decode();
        } catch (error) {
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
    for (const page of doc.querySelectorAll<HTMLElement>(".zmd-slides-page")) {
      const layout = page.firstElementChild!;
      let fontSize = 26;
      while (layout.scrollHeight > layout.clientHeight + 1 && fontSize > 16) {
        page.style.fontSize = `${--fontSize}px`;
        page.style.setProperty("--slide-image-height", `${fontSize * 15}px`);
      }
      if (layout.scrollHeight > layout.clientHeight + 1)
        throw new Error(getString("slides-view-print-overflow"));
    }
    assertCurrent();
    const printContext =
      frame.browsingContext as CanonicalBrowsingContext | null;
    if (!printContext?.print)
      throw new Error(getString("slides-view-print-unavailable"));
    const pdf = await printPdfBytes(printContext, settings(title));
    if (
      pdf.length < 5 ||
      new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-"
    )
      throw new Error(getString("slides-view-print-unavailable"));
    return pdf;
  } finally {
    frame.remove();
  }
}

async function printPdfBytes(
  context: CanonicalBrowsingContext,
  printSettings: nsIPrintSettings,
) {
  const { classes, interfaces } = Components;
  const registry = classes as typeof classes & {
    "@mozilla.org/storagestream;1": {
      createInstance(iid: typeof interfaces.nsIStorageStream): nsIStorageStream;
    };
    "@mozilla.org/binaryinputstream;1": {
      createInstance(
        iid: typeof interfaces.nsIBinaryInputStream,
      ): nsIBinaryInputStream;
    };
  };
  // Gecko's PDF destination writes to an in-process stream, independent of
  // the physical printer's paper choices and the operating system dialog.
  const stream = registry["@mozilla.org/storagestream;1"].createInstance(
    interfaces.nsIStorageStream,
  );
  stream.init(4096, 128 * 1024 * 1024);
  const output = stream.getOutputStream(0);
  try {
    printSettings.outputDestination =
      interfaces.nsIPrintSettings.kOutputDestinationStream;
    printSettings.outputStream = output;
    await context.print(printSettings);
    const source = registry["@mozilla.org/binaryinputstream;1"].createInstance(
      interfaces.nsIBinaryInputStream,
    );
    source.setInputStream(stream.newInputStream(0));
    try {
      const bytes = new Uint8Array(source.available());
      if (source.readArrayBuffer(bytes.length, bytes.buffer) !== bytes.length)
        throw new Error(getString("slides-view-print-unavailable"));
      return bytes;
    } finally {
      source.close();
    }
  } finally {
    output.close();
  }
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
): Promise<boolean> {
  function assertCurrent() {
    if (!isCurrent())
      throw new Error(getString("slides-view-export-cancelled"));
  }
  const item = await Zotero.Items.getAsync(snapshot.itemID);
  if (!item) throw new Error(getString("slides-view-print-unavailable"));
  const parent = item.parentItem || undefined;
  const attachment = attachToPresentation && parent;
  const library = parent ? Zotero.Libraries.get(parent.libraryID) : undefined;
  if (
    attachToPresentation &&
    (!attachment ||
      !parent.isEditable() ||
      !library ||
      !library.filesEditable ||
      Zotero.ItemTypes.getName(parent.itemTypeID) !== "presentation")
  )
    throw new Error(getString("slides-view-print-unavailable"));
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
    target && (await IOUtils.exists(target)) ? IOUtils.read(target) : null;
  const baseline = await readTarget();
  const pdf = await createPdf(win, snapshot, assertCurrent);
  let directory: string | undefined;
  try {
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
      if (item.parentItemID !== attachment.id || !attachment.isEditable())
        throw new Error(getString("slides-view-print-unavailable"));
      directory = await IOUtils.createUniqueDirectory(
        Zotero.getTempDirectory().path,
        "scholar-slides",
      );
      const printPath = PathUtils.join(directory, filename);
      await writeExclusive(printPath, pdf);
      assertCurrent();
      await Zotero.Attachments.importFromFile({
        file: printPath,
        parentItemID: attachment.id,
        contentType: "application/pdf",
      });
    }
    return true;
  } finally {
    try {
      if (directory)
        await IOUtils.remove(directory, {
          recursive: true,
          ignoreAbsent: true,
        });
    } catch (error) {
      ztoolkit.log("Slide PDF temporary directory cleanup failed", error);
    }
  }
}
