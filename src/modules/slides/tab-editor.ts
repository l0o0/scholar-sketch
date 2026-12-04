import { config } from "../../../package.json";
import { mountSlidesWeb } from "../../slides-web/editor";
import { slidesWebMessages } from "../../slides-web/messages";
import { element } from "../../ui/element";
import { getString } from "../../utils/locale";
import { ArtifactError } from "../artifacts/schema";
import { writeExclusive } from "../artifacts/repository";
import { preserveFileDraft } from "../file-safety";
import { navigateDocumentLink } from "../markdown/document-links";
import { resolveManuscriptCitations } from "../markdown/paper/citations";
import { slideCitationIds } from "./page-render";
import {
  saveEditedSlideDeck,
  slidesService,
  type SlidesSnapshot,
} from "./service";

interface TabEditorOptions {
  slideId?: string;
  styleCss: string;
  editable: boolean;
  onSlideChange(slideId: string): void;
  onSaved(snapshot: SlidesSnapshot): void;
  onError(error: unknown): void;
  onOpenTools(): void;
  onReload(): void;
}

/** Mount the browser presentation in its own HTML document inside a Zotero tab. */
export function mountSlidesTabEditor(
  host: HTMLElement,
  item: Zotero.Item,
  snapshot: SlidesSnapshot,
  options: TabEditorOptions,
) {
  const frame = element(host.ownerDocument, "iframe");
  frame.className = "zmd-slides-editor-frame";
  frame.title = snapshot.deck.title;
  frame.allowFullscreen = true;
  frame.style.cssText = "display:block;width:100%;height:100%;border:0";
  frame.src = `chrome://${config.addonRef}/content/slides-web/tab.html`;

  let editor: ReturnType<typeof mountSlidesWeb> | undefined;
  let closed = false;
  let slideId = options.slideId ?? snapshot.deck.slides[0].id;
  let styleCss = options.styleCss;
  let current = snapshot;
  const images = new Map<string, Promise<string>>();
  const loaded = Promise.withResolvers<void>();

  function citations(value: SlidesSnapshot) {
    return resolveManuscriptCitations(
      value.deck.slides.flatMap(slideCitationIds),
      item.libraryID,
      () => !closed,
    );
  }

  function assertWritable() {
    if (closed || !options.editable || item.deleted || !item.isEditable())
      throw new ArtifactError("READ_ONLY", "Slides are read-only");
  }

  async function mount(doc: Document) {
    const root = doc.getElementById("slides-web");
    if (!root) throw new Error("The slide editor document could not be loaded");
    const references = await citations(snapshot);
    if (closed) return;
    const openLink = (href: string) =>
      navigateDocumentLink(item, host.ownerDocument.defaultView!, href);
    editor = mountSlidesWeb(
      root,
      {
        deck: snapshot.deck,
        revision: snapshot.revision,
        editable: options.editable,
        citations: references,
        locale: Zotero.locale,
        styleCss,
        slideId,
      },
      {
        async save(deck, expectedRevision) {
          assertWritable();
          const saved = await saveEditedSlideDeck(
            item,
            expectedRevision,
            deck,
            assertWritable,
          );
          if (!closed) {
            current = saved;
            frame.title = saved.deck.title;
            options.onSaved(saved);
          }
          return { revision: saved.revision };
        },
        async saveDraftCopy(json) {
          const path = await new ztoolkit.FilePicker(
            slidesWebMessages(Zotero.locale).copy,
            "save",
            [["JSON", "*.json"]],
            "deck-draft.slides.json",
            host.ownerDocument.defaultView!,
          ).open();
          if (!path || closed) return false;
          // Recovery copies must never replace an existing file, including the live attachment.
          await writeExclusive(path, new TextEncoder().encode(json));
          return true;
        },
        imageUrl(path) {
          let image = images.get(path);
          if (!image) {
            image = slidesService
              .getAsset(item.id, path, snapshot.revision)
              .then((asset) => `data:${asset.mimeType};base64,${asset.base64}`)
              .catch((error) => {
                images.delete(path);
                throw error;
              });
            images.set(path, image);
          }
          return image;
        },
        async loadCitations(revision) {
          return citations(
            current.revision === revision
              ? current
              : await slidesService.read(item.id, revision),
          );
        },
        openLink,
        openCitation: openLink,
        onSlideChange: options.onSlideChange,
        onOpenTools: options.onOpenTools,
        onReload: options.onReload,
      },
    );
  }

  function cleanupLoad() {
    frame.removeEventListener("load", onLoad, true);
    frame.removeEventListener("error", onError);
  }
  function onLoad(event: Event) {
    const doc = frame.contentDocument;
    if (
      !doc ||
      doc.documentURI === "about:blank" ||
      (event.target !== frame && event.target !== doc)
    )
      return;
    cleanupLoad();
    if (doc.documentURI !== frame.src) {
      loaded.reject(new Error("Unexpected slide editor document"));
      return;
    }
    void mount(doc).then(loaded.resolve, loaded.reject);
  }
  function onError() {
    cleanupLoad();
    loaded.reject(new Error("The slide editor document could not be loaded"));
  }
  frame.addEventListener("load", onLoad, true);
  frame.addEventListener("error", onError);
  void loaded.promise.catch(options.onError);
  host.append(frame);
  return {
    ready: loaded.promise,
    currentSlideId: () => editor?.currentSlideId() ?? slideId,
    selectSlide(id: string) {
      slideId = id;
      editor?.selectSlide(id);
    },
    setStyle(css: string) {
      styleCss = css;
      editor?.setStyle(css);
    },
    focus: () => (editor ? editor.focus() : frame.focus()),
    needsSave: () => editor?.isDirty() ?? false,
    waitForPendingSave: () => editor?.waitForPendingSave(),
    async flush() {
      if (editor && !(await editor.save()))
        throw new Error(getString("status-save-failed"));
    },
    async preserveDraft() {
      if (editor?.isDirty())
        await preserveFileDraft(
          item,
          JSON.stringify(editor.snapshotDraft(), null, 2),
        );
    },
    dispose() {
      closed = true;
      cleanupLoad();
      loaded.resolve();
      editor?.dispose();
      images.clear();
      frame.remove();
    },
  };
}
