import { getString } from "../../utils/locale";
import { button, element } from "../artifacts/ui-content";
import { mountSlidesReviewView } from "./review-view";
import type { SlideDeckStyle } from "./schema";
import { slidesService, type SlidesSnapshot } from "./service";
import {
  readSlideStyleSettings,
  watchSlideStyleSettings,
} from "./style-preferences";
import { BUILTIN_SLIDE_PRESETS, selectedSlidePreset } from "./style-settings";
import { mountSlidesTabEditor } from "./tab-editor";

/** The tab owns one active surface and preserves the selected revision across tools. */
export function mountSlidesWorkspace(
  host: HTMLElement,
  item: Zotero.Item,
  initial: SlidesSnapshot,
  preferredSlideId: string | undefined,
  onLocation: (slideId: string, title: string) => void,
  isSelected: () => boolean,
) {
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const root = element(doc, "div");
  root.className = "zmd-slides-workspace";
  root.style.cssText =
    "display:flex;flex:1;flex-direction:column;min-width:0;min-height:0;height:100%;";
  const notice = element(doc, "div");
  notice.setAttribute("role", "status");
  notice.style.cssText =
    "flex:none;padding:6px 14px;font:menu;color:CanvasText;background:Canvas";
  const surface = element(doc, "div");
  surface.style.cssText =
    "display:flex;flex:1;min-width:0;min-height:0;position:relative;";
  root.append(notice, surface);
  host.append(root);

  let snapshot = initial;
  let latest: SlidesSnapshot | undefined = initial;
  let slideId =
    initial.deck.slides.find((slide) => slide.id === preferredSlideId)?.id ??
    initial.deck.slides[0].id;
  let preview: SlideDeckStyle | undefined;
  let editor: ReturnType<typeof mountSlidesTabEditor> | undefined;
  let editorWritable = false;
  let review: ReturnType<typeof mountSlidesReviewView> | undefined;
  let switching: Promise<void> | undefined;
  let closed = false;
  let latestRequest = 0;

  function updateLocation(id: string, title = snapshot.deck.title) {
    if (closed) return;
    slideId = id;
    onLocation(id, title);
  }

  function currentStyle() {
    return (
      preview?.css ??
      snapshot.deck.style?.css ??
      (snapshot.styleIssue
        ? BUILTIN_SLIDE_PRESETS[0]
        : selectedSlidePreset(readSlideStyleSettings())
      ).css
    );
  }

  function notify(message?: string, ...actions: HTMLButtonElement[]) {
    notice.replaceChildren(
      ...(message ? [doc.createTextNode(message + " ")] : []),
      ...actions,
    );
    notice.hidden = !message;
  }

  function displayStatus() {
    if (review) return notify();
    if (
      latest &&
      (latest.revision !== snapshot.revision || latest.issue !== snapshot.issue)
    )
      return notify(
        getString("slides-view-newer"),
        button(doc, getString("slides-view-load-new"), reload),
      );
    if (snapshot.styleIssue)
      return notify(getString("slides-reader-invalid-style"));
    if (snapshot.issue)
      return notify(
        getString(
          snapshot.issue === "portable"
            ? "slides-view-portable"
            : "slides-view-damaged",
        ),
      );
    notify();
  }

  async function checkLatest() {
    if (closed || !editor) return;
    const request = ++latestRequest;
    try {
      const result = await slidesService.read(item.id);
      if (closed || !editor || latestRequest !== request) return;
      latest = result;
      if (!switching && !editor.needsSave() && editorWritable !== canEdit()) {
        slideId = editor.currentSlideId();
        editor.dispose();
        mountEditor();
      } else displayStatus();
    } catch (error) {
      if (closed || !editor || latestRequest !== request) return;
      ztoolkit.log("Checking slide revision failed", error);
      notify(
        getString("slides-view-reload-failed"),
        button(
          doc,
          getString("markdown-review-retry"),
          () => void checkLatest(),
        ),
      );
    }
  }

  function canEdit() {
    const library = Zotero.Libraries.get(item.libraryID);
    return (
      !snapshot.issue &&
      latest?.revision === snapshot.revision &&
      !item.deleted &&
      item.isEditable() &&
      !!library &&
      library.editable &&
      library.filesEditable
    );
  }

  function mountEditor() {
    editorWritable = canEdit();
    editor = mountSlidesTabEditor(surface, item, snapshot, {
      slideId,
      styleCss: currentStyle(),
      editable: editorWritable,
      onSlideChange: updateLocation,
      onSaved(saved) {
        if (closed) return;
        latestRequest++;
        snapshot = latest = saved;
        updateLocation(editor!.currentSlideId());
        displayStatus();
      },
      onOpenTools: openTools,
      onReload: reload,
      onError(error) {
        if (closed || !editor) return;
        ztoolkit.log("Opening tab slide editor failed", error);
        notify(
          getString("slides-view-page-failed"),
          button(doc, getString("markdown-review-retry"), reload),
          button(doc, getString("slides-review-tools"), openTools),
        );
      },
    });
    updateLocation(slideId);
    displayStatus();
  }

  function transition(operation: () => Promise<void>) {
    if (closed || switching) return;
    surface.inert = true;
    switching = operation()
      .catch((error) => {
        if (!closed) {
          ztoolkit.log("Changing slide tab view failed", error);
          notify(getString("slides-tab-switch-failed"));
        }
      })
      .finally(() => {
        switching = undefined;
        surface.inert = false;
        if (!closed && editor) void checkLatest();
        if (!closed && isSelected()) {
          if (review) review.focus();
          else editor?.focus();
        }
      });
  }

  function openTools() {
    transition(async () => {
      if (!editor) return;
      await editor.flush();
      if (closed) return;
      slideId = editor.currentSlideId();
      latestRequest++;
      notify();
      const toolsView = mountSlidesReviewView(
        surface,
        item,
        snapshot,
        slideId,
        updateLocation,
        isSelected,
        { latest, preview, returnToEditor },
      );
      editor.dispose();
      editor = undefined;
      review = toolsView;
    });
  }

  function returnToEditor() {
    transition(async () => {
      if (!review) return;
      await review.flush();
      if (closed) return;
      ({ snapshot, latest, slideId, preview } = review.readingState());
      await review.dispose();
      review = undefined;
      if (closed) return;
      mountEditor();
    });
  }

  function reload() {
    transition(async () => {
      if (!editor) return;
      // Wait only for a write already started. Reload can discard an invalid draft.
      await editor.waitForPendingSave();
      if (closed) return;
      const next = await slidesService.read(item.id);
      if (closed) return;
      if (editor.needsSave() && !win.confirm(getString("slides-tab-discard")))
        return;
      const previous = editor.currentSlideId();
      editor.dispose();
      snapshot = latest = next;
      latestRequest++;
      preview = undefined;
      slideId =
        next.deck.slides.find((slide) => slide.id === previous)?.id ??
        next.deck.slides[0].id;
      mountEditor();
    });
  }

  const stop = slidesService.subscribe(item.id, () => void checkLatest());
  const onFocus = () => void checkLatest();
  win.addEventListener("focus", onFocus);
  const observer = Zotero.Notifier?.registerObserver(
    {
      notify(event, _type, ids) {
        if (event === "modify" && ids.some((id) => Number(id) === item.id))
          void checkLatest();
      },
    },
    ["item"],
    "scholar-sketch-slide-editor",
  );
  const stopTheme = watchSlideStyleSettings(() => {
    if (editor && !preview && !snapshot.deck.style)
      editor.setStyle(currentStyle());
  });
  mountEditor();

  return {
    goTo(id: string) {
      if (review) review.goTo(id);
      else editor?.selectSlide(id);
    },
    focus() {
      if (review) review.focus();
      else editor?.focus();
    },
    needsSave: () =>
      !!switching || !!editor?.needsSave() || !!review?.needsSave(),
    async flush() {
      await switching;
      if (review) await review.flush();
      else await editor?.flush();
    },
    async dispose() {
      if (closed) return;
      closed = true;
      stop();
      stopTheme();
      win.removeEventListener("focus", onFocus);
      if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer);
      try {
        await switching;
        if (review) await review.dispose();
        if (editor?.needsSave()) {
          try {
            await editor.flush();
          } catch {
            await editor.preserveDraft();
          }
        }
      } finally {
        editor?.dispose();
        root.remove();
      }
    },
  };
}
