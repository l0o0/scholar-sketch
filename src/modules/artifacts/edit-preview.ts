import { watchArtifactEdits, type ArtifactEditActivity } from "./edit-activity";
import { artifactString as label } from "./i18n";
import type { ArtifactRef } from "./schema";
import { button, element } from "./ui-content";

export function mountArtifactEditPreview(
  header: HTMLElement,
  article: HTMLElement,
  ref: ArtifactRef,
  viewedRevision: () => string,
  latestRevision: () => string,
  blockElement: (id: string) => HTMLElement | undefined,
) {
  const doc = header.ownerDocument;
  const historyHint = label("edit-preview-latest");
  const status = element(doc, "div");
  status.className = "sketch-artifact-edit-status";
  status.setAttribute("role", "status");
  header.append(status);
  const unanchored = element(doc, "div");
  unanchored.className = "sketch-artifact-edit-unanchored";
  article.before(unanchored);

  function createRow() {
    const preview = element(doc, "div");
    preview.className = "sketch-artifact-edit-preview";
    const byline = element(doc, "span");
    byline.className = "sketch-artifact-edit-byline";
    const passage = element(doc, "p");
    const text = doc.createTextNode("");
    passage.append(text);
    preview.append(byline, passage);
    const indicator = button(doc, "", () => {
      preview.scrollIntoView({ block: "center" });
    });
    status.append(indicator);
    return { preview, byline, passage, text, indicator };
  }

  const rows = new Map<string, ReturnType<typeof createRow>>();
  let edits: readonly ArtifactEditActivity[] = [];

  function refresh() {
    const latest = latestRevision();
    const viewingLatest = viewedRevision() === latest;
    const currentEdits = edits.filter(
      (edit) => edit.expectedRevision === latest,
    );
    const active = new Set(currentEdits.map((edit) => edit.id));
    for (const [id, row] of rows) {
      if (!active.has(id)) {
        row.indicator.remove();
        row.preview.remove();
        rows.delete(id);
      }
    }
    for (const edit of currentEdits) {
      const row = rows.get(edit.id) ?? createRow();
      rows.set(edit.id, row);
      const { indicator, preview, byline, passage, text } = row;
      const phase = label(
        edit.phase === "saving" ? "edit-saving" : "edit-writing",
        { agent: edit.agent },
      );
      // The status announces a writer or phase change, never each text update.
      if (indicator.textContent !== phase) indicator.textContent = phase;
      const visible = !!edit.text && viewingLatest;
      indicator.disabled = !visible;
      indicator.title = edit.text && !viewingLatest ? historyHint : "";
      if (!visible) {
        preview.remove();
        continue;
      }
      const parent = (edit.blockId && blockElement(edit.blockId)) || unanchored;
      if (preview.parentElement !== parent) parent.append(preview);
      preview.dataset.phase = edit.phase;
      const author = label("edit-draft", { agent: edit.agent });
      if (byline.textContent !== author) byline.textContent = author;
      const next = edit.text!;
      if (next === text.data) continue;
      if (text.length && next.startsWith(text.data)) {
        const atEnd =
          passage.scrollTop + passage.clientHeight >= passage.scrollHeight - 1;
        text.appendData(next.slice(text.length));
        if (atEnd) passage.scrollTop = passage.scrollHeight;
      } else {
        text.data = next;
        passage.scrollTop = 0;
      }
    }
  }
  const unsubscribe = watchArtifactEdits(ref, (snapshot) => {
    edits = snapshot;
    refresh();
  });
  return {
    refresh,
    dispose() {
      unsubscribe();
      edits = [];
      refresh();
      status.remove();
      unanchored.remove();
    },
  };
}
