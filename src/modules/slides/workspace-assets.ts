import { pickZoteroItems } from "../item-picker";
import {
  paperCitationForItem,
  paperLibraryAllows,
} from "../markdown/paper/host";
import { showAnnotationInsertDialog } from "../markdown/annotation-insert-dialog";
import {
  getInitialAnnotationSources,
  searchAnnotationSources,
} from "../markdown/annotation-sources";
import { searchLibraryAnnotations } from "../markdown/annotation-search";
import { navigateDocumentLink } from "../markdown/document-links";
import {
  readMarkdownAnnotationItems,
  type MarkdownAnnotation,
} from "../markdown/annotations";
import { getString } from "../../utils/locale";
import type { CitationSelection } from "../../../packages/slides/src/protocol";
import {
  assertRaster,
  digest,
  encodeBase64,
  readBounded,
} from "../research-package/repository";
import { slideImagePaths, SLIDES_LIMITS, type SlideDeck } from "./schema";
import { slidesService, type SlidesSnapshot } from "./service";
import { invalid, type AssetInput } from "../research-package/schema";

export async function selectSlideImage(win: Window) {
  const path = await new ztoolkit.FilePicker(
    getString("slides-workspace-images"),
    "open",
    [["PNG / JPEG / WebP", "*.png; *.jpg; *.jpeg; *.webp"]],
    undefined,
    win,
  ).open();
  if (!path) return null;
  const ext = PathUtils.filename(path).split(".").pop()?.toLowerCase();
  if (!ext || !["png", "jpg", "jpeg", "webp"].includes(ext))
    throw new Error(getString("slides-view-missing-image"));
  const mimeType =
    ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const bytes = await readBounded(path, SLIDES_LIMITS.imageBytes);
  assertRaster(bytes, mimeType);
  const id = await digest(bytes);
  const filename = id + "." + (mimeType === "image/jpeg" ? "jpg" : ext);
  const input: AssetInput = {
    id,
    filename,
    mimeType,
    base64: encodeBase64(bytes),
  };
  return {
    asset: "assets/" + filename,
    url: "data:" + mimeType + ";base64," + input.base64,
    input,
  };
}

export function selectSlideCitation(
  win: Window,
  item: Zotero.Item,
): CitationSelection | null {
  const ids = pickZoteroItems(win, {
    onlyRegularItems: true,
    filterLibraryIDs: [item.libraryID],
    singleSelection: true,
  });
  const selected = ids?.length && Zotero.Items.get(ids[0]);
  if (
    !selected ||
    !selected.isRegularItem() ||
    !paperLibraryAllows(item.libraryID, selected.libraryID)
  )
    return null;
  return { citationKey: paperCitationForItem(selected) };
}

export async function selectSlideExcerpt(
  win: Window,
  item: Zotero.Item,
  signal: AbortSignal,
) {
  const initialSources = await getInitialAnnotationSources(item);
  if (signal.aborted) return null;
  function reference(entry: MarkdownAnnotation) {
    const scope = entry.groupID ? "groups/" + entry.groupID : "library";
    return (
      "zotero://open-pdf/" +
      scope +
      "/items/" +
      entry.attachmentKey +
      "?annotation=" +
      entry.key +
      (entry.page ? "&page=" + entry.page : "")
    );
  }
  return new Promise<CitationSelection | null>((resolve) => {
    const close = showAnnotationInsertDialog(win, {
      initialSources,
      availableColors: Zotero.Annotations.COLORS.map(([, color]) => color),
      searchSources: (query) => searchAnnotationSources(item, query),
      searchAnnotations: (query, sources, current, filters) =>
        searchLibraryAnnotations(item, query, sources, current, filters),
      openAnnotation: (entry) =>
        navigateDocumentLink(item, win, reference(entry)),
      insert: async (chosen, current) => {
        if (chosen.length !== 1)
          throw new Error(getString("slides-workspace-one-excerpt"));
        const annotation = Zotero.Items.getByLibraryAndKey(
          item.libraryID,
          chosen[0].key,
        );
        if (!annotation || annotation.deleted)
          throw new Error(getString("markdown-annotation-source-changed"));
        const [entry] = await readMarkdownAnnotationItems(item.libraryID, [
          annotation,
        ]);
        const parent =
          entry?.sourceKey &&
          Zotero.Items.getByLibraryAndKey(item.libraryID, entry.sourceKey);
        if (!parent || !parent.isRegularItem())
          throw new Error(getString("markdown-annotation-source-changed"));
        if (!current() || signal.aborted) return false;
        resolve({
          citationKey: paperCitationForItem(parent),
          excerpt: entry.text || entry.comment,
          href: reference(entry),
        });
        return true;
      },
      onClose: () => {
        signal.removeEventListener("abort", close);
        resolve(null);
      },
    });
    signal.addEventListener("abort", close, { once: true });
  });
}

// Undo may reintroduce a hash after a later revision has removed its last use.
export class WorkspaceSlideImages {
  private pending = new Map<string, AssetInput>();
  private revisions = new Map<string, string>();
  private current = new Set<string>();
  constructor(private itemID: number) {}
  remember(snapshot: SlidesSnapshot) {
    this.current = new Set(slideImagePaths(snapshot.deck));
    for (const path of this.current) {
      this.revisions.set(path, snapshot.revision);
      this.pending.delete(path);
    }
  }
  stage(path: string, input: AssetInput) {
    if (this.revisions.has(path) || this.pending.has(path)) return;
    if (
      [...this.pending.values()].reduce((sum, a) => sum + a.base64.length, 0) +
        input.base64.length >
      (SLIDES_LIMITS.packageBytes * 4) / 3
    )
      invalid("slide image budget");
    this.pending.set(path, input);
  }
  async read(path: string): Promise<AssetInput> {
    const pending = this.pending.get(path);
    if (pending) return pending;
    const revision = this.revisions.get(path);
    if (!revision) invalid("unreferenced slide image");
    const { base64, mimeType } = await slidesService.getAsset(
      this.itemID,
      path,
      revision,
    );
    const filename = path.slice("assets/".length);
    return { id: filename.split(".")[0], filename, mimeType, base64 };
  }
  async forDeck(deck: SlideDeck, includeCurrent = false) {
    const inputs: AssetInput[] = [];
    for (const path of slideImagePaths(deck)) {
      if (includeCurrent || !this.current.has(path))
        inputs.push(await this.read(path));
    }
    return inputs;
  }
}
