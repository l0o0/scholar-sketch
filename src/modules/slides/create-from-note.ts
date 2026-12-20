import { getString } from "../../utils/locale";
import { imageAssetFromMap } from "../markdown/images/model";
import { resolveImageAssets } from "../markdown/images/service";
import { ASSET_TYPES, type AssetInput } from "../research-package/schema";
import { convertMarkdownToSlides } from "./from-markdown";
import { slidesService } from "./service";
import { openSlidesView } from "./view";

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/;

/**
 * Build a deck from a Markdown note's current text. Standalone images in the
 * note's assets folder travel with the deck; unsupported or missing images
 * stay as their Markdown text.
 */
export async function createSlidesFromMarkdown(
  note: Zotero.Item,
  source: string,
  win: Window,
  active: () => boolean,
) {
  const title =
    win
      .prompt(
        getString("slides-title"),
        String(note.getField("title") || "").replace(/\.md$/i, ""),
      )
      ?.trim() || undefined;
  if (!title || !active()) return;
  const resolved = await resolveImageAssets(note, source);
  if (!active()) return;
  const assets: AssetInput[] = [];
  const paths = new Map<string, string>();
  const { slides, lost } = convertMarkdownToSlides(
    title,
    source,
    (reference) => {
      const entry = imageAssetFromMap(reference, resolved);
      const match = entry?.dataUrl && IMAGE_DATA_URL.exec(entry.dataUrl);
      if (!match) return null;
      const known = paths.get(match[2]);
      if (known) return known;
      const mimeType = match[1] as AssetInput["mimeType"];
      const id = `note-image-${assets.length + 1}`;
      assets.push({ id, mimeType, base64: match[2] });
      const path = `assets/${id}.${ASSET_TYPES[mimeType]}`;
      paths.set(match[2], path);
      return path;
    },
  );
  const result = await slidesService.create({
    deck: { schemaVersion: 1, title, slides },
    assets,
    libraryID: note.libraryID,
  });
  if (lost)
    new ztoolkit.ProgressWindow(addon.data.config.addonName)
      .createLine({
        text: getString("slides-from-note-incomplete"),
        type: "fail",
      })
      .show();
  if (active()) {
    const mainWindows = Zotero.getMainWindows();
    const owner =
      mainWindows.find((candidate) => candidate === win) ??
      mainWindows.find((candidate) => candidate === win.opener);
    await openSlidesView(result.itemID, { win: owner, shouldOpen: active });
  }
}
