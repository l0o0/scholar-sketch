import { getString } from "../utils/locale";
import { readBounded } from "./research-package/repository";

export const MAX_PRINT_PDF_BYTES = 128 * 1024 * 1024;
const printJobs = new Map<AbortController, Window>();

export function cancelDocumentPrints(win?: Window) {
  for (const [controller, owner] of printJobs) {
    if (win === undefined || owner === win) controller.abort();
  }
}

function settings(
  title: string,
  destination: string,
  layout: "paper" | "slides",
) {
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
  result.printerName = "Mozilla Save to PDF";
  result.toFileName = destination;
  result.outputDestination = flags.kOutputDestinationFile;
  result.printSilent = true;
  result.printInColor = true;
  result.printBGColors = true;
  result.printBGImages = true;
  result.paperSizeUnit = flags.kPaperSizeInches!;
  // Let the CSS page set the landscape size. The native base paper uses
  // portrait orientation so Cocoa does not rotate that landscape canvas.
  result.paperWidth = layout === "slides" ? 7.5 : 210 / 25.4;
  result.paperHeight = layout === "slides" ? 1280 / 96 : 297 / 25.4;
  result.orientation = flags.kPortraitOrientation!;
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

export async function withRenderDocument<T>(
  win: Window,
  title: string,
  render: (
    doc: Document,
    signal: AbortSignal,
    context: CanonicalBrowsingContext,
  ) => Promise<T>,
) {
  const frame = win.document.createXULElement("browser");
  // A newly attached browser has a provisional about:blank document. Gecko
  // can replace it while fonts or assets load, even after DOM writes succeed.
  frame.setAttribute("type", "content");
  const printURI = "about:blank?scholar-sketch-print";
  frame.setAttribute("src", printURI);
  frame.setAttribute("tabindex", "-1");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-1400px;top:0;width:1280px;height:720px;pointer-events:none";
  const controller = new win.AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const deadline = win.setTimeout(cancel, 60_000);
  win.addEventListener("unload", cancel, { once: true });
  printJobs.set(controller, win);
  try {
    const cancelled = new Promise<never>((_resolve, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          frame.remove();
          reject(new Error(getString("error-print-window")));
        },
        { once: true },
      );
    });
    const loaded = new Promise<Document>((resolve) => {
      const onLoad = () => {
        const doc = frame.contentDocument;
        if (doc?.documentURI !== printURI || doc.readyState !== "complete")
          return;
        frame.removeEventListener("load", onLoad, true);
        if (doc.documentElement.clientWidth > 0) {
          resolve(doc);
          return;
        }
        // Gecko may deliver load before the initial content viewport exists.
        // Font readiness and page overflow measurements then see a zero-width DOM.
        const observer = new win.ResizeObserver(() => {
          if (doc.documentElement.clientWidth === 0) return;
          disconnect();
          signal.removeEventListener("abort", disconnect);
          resolve(doc);
        });
        const disconnect = () => observer.disconnect();
        signal.addEventListener("abort", disconnect, { once: true });
        observer.observe(doc.documentElement);
      };
      frame.addEventListener("load", onLoad, { capture: true, signal });
    });
    win.document.documentElement.append(frame);
    return await Promise.race([cancelled, loaded.then(print)]);
  } finally {
    printJobs.delete(controller);
    win.clearTimeout(deadline);
    win.removeEventListener("unload", cancel);
    frame.remove();
  }

  async function print(doc: Document) {
    signal.throwIfAborted();
    doc.title = title;
    doc.documentElement.lang = Zotero.locale || "en-US";
    const context = frame.browsingContext as CanonicalBrowsingContext | null;
    if (!context) throw new Error(getString("error-print-window"));
    return render(doc, signal, context);
  }
}

export async function renderDocumentPdf(
  win: Window,
  title: string,
  path: string,
  layout: "paper" | "slides",
  prepare: (doc: Document, signal: AbortSignal) => Promise<void>,
) {
  return withRenderDocument(win, title, async (doc, signal, context) => {
    await prepare(doc, signal);
    signal.throwIfAborted();
    if (!context.print) throw new Error(getString("error-print-window"));
    await context.print(settings(title, path, layout));
    signal.throwIfAborted();
    const pdf = await readBounded(path, MAX_PRINT_PDF_BYTES);
    if (
      pdf.length < 5 ||
      new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-"
    )
      throw new Error(getString("error-print-window"));
    return pdf;
  });
}
