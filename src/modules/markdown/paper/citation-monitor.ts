import type { EditorPaperCitation } from "../editor-protocol";
import {
  citationOccurrences,
  resolveManuscriptCitations,
  type ManuscriptCitation,
} from "./citations";

/** One Zotero lookup per distinct citation, owned by the mounted editor. */
export function watchPaperCitations(
  win: Window,
  getSource: () => string,
  publish: (
    marks: EditorPaperCitation[],
    references: ManuscriptCitation[],
  ) => void,
) {
  let timer: number | undefined;
  let pending: AbortController | undefined;
  let observer: string | undefined;
  let displayed = false;
  function unsubscribe() {
    if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer);
    observer = undefined;
  }
  function schedule() {
    if (timer !== undefined) win.clearTimeout(timer);
    pending?.abort();
    const text = getSource();
    if (!text.includes("@zotero-")) {
      unsubscribe();
      if (displayed) publish([], []);
      displayed = false;
      return;
    }
    displayed = true;
    if (
      observer === undefined &&
      typeof Zotero !== "undefined" &&
      Zotero.Notifier?.registerObserver
    ) {
      observer = Zotero.Notifier.registerObserver(
        { notify: () => schedule() },
        ["item", "group"],
        "scholar-sketch-paper-citations",
      );
    }
    const request = new AbortController();
    pending = request;
    timer = win.setTimeout(async () => {
      timer = undefined;
      try {
        const refs = citationOccurrences(text.replace(/\r\n?/g, "\n"));
        const resolved = await resolveManuscriptCitations(
          refs.map((r) => r.id),
          request.signal,
        );
        if (request.signal.aborted || getSource() !== text) return;
        const byID = new Map(resolved.map((c) => [c.id, c]));
        publish(
          refs.map((range) => ({ ...range, href: byID.get(range.id)?.href })),
          resolved,
        );
      } catch (error) {
        if (!request.signal.aborted)
          ztoolkit.log("Could not read manuscript citations", error);
      }
    }, 160);
  }
  return {
    schedule,
    dispose() {
      if (timer !== undefined) win.clearTimeout(timer);
      pending?.abort();
      unsubscribe();
    },
  };
}
