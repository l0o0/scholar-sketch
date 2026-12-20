import { getString } from "../../utils/locale";
import { withRenderDocument } from "../print-document";
import { randomID } from "../research-package/repository";
import { element } from "../research-package/ui-content";
import {
  prepareSlideExportPage,
  slideExportBasename,
  slideExportCss,
} from "./export-page";
import type { SlidesSnapshot } from "./service";
import { SLIDE_WIDTH, SLIDE_HEIGHT } from "./styles";

export async function exportSlidesPng(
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
  const parent = await new ztoolkit.FilePicker(
    getString("slides-view-export-png"),
    "folder",
    [],
    undefined,
    win,
  ).open();
  if (!parent) return false;
  check();
  const destination = PathUtils.join(
    parent,
    slideExportBasename(snapshot.deck.title) + " - PNG",
  );
  const exists = () =>
    new Error(getString("slides-view-png-destination-exists"));
  if (await IOUtils.exists(destination)) throw exists();
  const staging = await IOUtils.createUniqueDirectory(
    parent,
    ".slides-png-" + randomID(),
  );
  let pending: Promise<unknown> | undefined;
  try {
    await renderSlidePngs(
      win,
      snapshot,
      item.libraryID,
      check,
      styleCss,
      async (index, bytes) => {
        const file = PathUtils.join(
          staging,
          String(index + 1).padStart(3, "0") + ".png",
        );
        pending = IOUtils.write(file, bytes, { mode: "create", flush: true });
        await pending;
      },
    );
    if (await IOUtils.exists(destination)) throw exists();
    check();
    try {
      await IOUtils.move(staging, destination, { noOverwrite: true });
    } catch (error) {
      if (await IOUtils.exists(destination)) throw exists();
      throw error;
    }
    // Gecko treats an existing directory as a parent even with noOverwrite.
    // A competing export may have published it between the check and move.
    const nested = PathUtils.join(destination, PathUtils.filename(staging));
    if (await IOUtils.exists(nested)) {
      await IOUtils.move(nested, staging, { noOverwrite: true });
      throw exists();
    }
    return true;
  } finally {
    // A host abort can race one in-flight IOUtils write. Let it settle before
    // deleting our private staging directory; a successful publish moves it.
    try {
      await pending;
    } finally {
      await IOUtils.remove(staging, { recursive: true, ignoreAbsent: true });
    }
  }
}

/**
 * Renders every slide at twice its size and hands each PNG to `onSlide` in
 * order. `check` throws when the export should stop.
 */
export async function renderSlidePngs(
  win: Window,
  snapshot: SlidesSnapshot,
  libraryID: number,
  check: () => void,
  styleCss: string | undefined,
  onSlide: (index: number, bytes: Uint8Array) => Promise<void>,
): Promise<void> {
  await withRenderDocument(
    win,
    snapshot.deck.title,
    async (doc, signal, context) => {
      doc.head.append(element(doc, "style", slideExportCss));
      const canvas = element(win.document, "canvas");
      canvas.width = SLIDE_WIDTH * 2;
      canvas.height = SLIDE_HEIGHT * 2;
      const paint = canvas.getContext("2d", { alpha: false });
      const windowGlobal = context.currentWindowGlobal;
      if (!paint || !windowGlobal?.drawSnapshot)
        throw new Error(getString("error-print-window"));
      const assertCurrent = () => {
        signal.throwIfAborted();
        check();
      };
      for (const [index, slide] of snapshot.deck.slides.entries()) {
        doc.body.replaceChildren();
        await prepareSlideExportPage(
          doc,
          snapshot,
          slide,
          index,
          libraryID,
          styleCss,
          assertCurrent,
        );
        const bitmap = await windowGlobal.drawSnapshot(
          new win.DOMRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT),
          2,
          "white",
        );
        try {
          assertCurrent();
          paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        } finally {
          bitmap.close();
        }
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (blob) =>
              blob
                ? resolve(blob)
                : reject(new Error(getString("error-print-window"))),
            "image/png",
          ),
        );
        const bytes = new Uint8Array(await blob.arrayBuffer());
        assertCurrent();
        await onSlide(index, bytes);
      }
    },
  );
}
