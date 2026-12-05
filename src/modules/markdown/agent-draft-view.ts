import {
  subscribeAgentEdit,
  type AgentEditPreview,
} from "../agent-edit-activity";
import { getString } from "../../utils/locale";
import type { MarkdownEditorHandle } from "./editor";
import type { EditorAgentDraft } from "./editor-protocol";
import {
  createAgentDraftCard,
  updateAgentDraftCard,
} from "./agent-draft-display";
import { stripFrontmatter } from "./frontmatter";
import { reviewRevision } from "./review-model";

type Draft = Extract<AgentEditPreview, { kind: "markdown" }>;

export function mountMarkdownAgentDraft(
  itemID: number,
  editor: Pick<
    MarkdownEditorHandle,
    "getValue" | "setAgentDraft" | "revealPosition" | "isComposing"
  >,
  preview: HTMLElement,
  statusAnchor: HTMLElement,
) {
  const doc = preview.ownerDocument;
  const button = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "button",
  ) as HTMLButtonElement;
  button.type = "button";
  button.className = "zmd-agent-status";
  button.title = getString("markdown-agent-locate");
  button.hidden = true;
  statusAnchor.before(button);
  let visible: EditorAgentDraft | null = null;
  let reading: string | null = null;
  let marked: Element | undefined;
  let card: HTMLElement | undefined;
  let version = 0;
  let cached:
    { raw: string; source: string; hash: Promise<string> } | undefined;

  function clearReading() {
    marked?.classList.remove("zmd-agent-range");
    marked = undefined;
    card?.remove();
    card = undefined;
  }
  function paintReading() {
    const article = preview.querySelector(".zotero-markdown-preview-inner");
    if (
      !visible ||
      reading === null ||
      reading !== cached?.source ||
      !article
    ) {
      clearReading();
      return;
    }
    const body = stripFrontmatter(reading).body;
    const pos = visible.from - (reading.length - body.length);
    const line = pos < 0 ? -1 : body.slice(0, pos).split("\n").length - 1;
    // Keep the live card outside Markdown lists, tables and review anchors.
    const blocks = article.querySelectorAll<HTMLElement>(
      "[data-zmd-source-lines]",
    );
    let block: HTMLElement | undefined;
    let next: HTMLElement | undefined;
    for (const candidate of blocks) {
      const [start, end] = candidate.dataset
        .zmdSourceLines!.split(":")
        .map(Number);
      if (line >= start && line < end) block = candidate;
      else if (start > line) {
        next = candidate;
        break;
      }
    }
    if (marked !== block) {
      marked?.classList.remove("zmd-agent-range");
      block?.classList.add("zmd-agent-range");
      marked = block;
    }
    if (!card) card = createAgentDraftCard(doc, visible);
    else updateAgentDraftCard(card, visible);
    let anchor = block ?? next;
    while (anchor?.parentElement && anchor.parentElement !== article)
      anchor = anchor.parentElement;
    const before = anchor ? (block ? anchor.nextElementSibling : anchor) : null;
    if (
      before !== card &&
      (card.parentElement !== article || card.nextElementSibling !== before)
    )
      article.insertBefore(card, before);
  }
  function display(draft: EditorAgentDraft | null) {
    if (visible === null && draft === null) return;
    visible = draft;
    editor.setAgentDraft(draft);
    button.hidden = !draft;
    if (draft && button.textContent !== draft.label)
      button.textContent = draft.label;
    paintReading();
  }
  function accept(draft: Draft | null) {
    const request = ++version;
    if (!draft || editor.isComposing()) {
      cached = undefined;
      display(null);
      return;
    }
    const raw = editor.getValue();
    if (!cached || cached.raw !== raw) {
      const source = raw.replace(/\r\n?/g, "\n");
      cached = { raw, source, hash: reviewRevision(source) };
    }
    const { source, hash } = cached;
    void hash
      .then((revision) => {
        if (request !== version || editor.getValue() !== raw) return;
        if (
          revision !== draft.expectedRevision ||
          draft.to > source.length ||
          source.slice(draft.from, draft.to) !== draft.quote
        ) {
          display(null);
          return;
        }
        const label = getString("markdown-agent-editing", {
          args: { agent: draft.agent },
        });
        display({
          from: draft.from,
          to: draft.to,
          quote: draft.quote,
          text: draft.text,
          label,
        });
      })
      .catch((error) => {
        if (request !== version) return;
        display(null);
        ztoolkit.log(
          "Could not match the live Markdown preview to this editor",
          error,
        );
      });
  }
  const stop = subscribeAgentEdit(itemID, (entry) =>
    accept(entry?.kind === "markdown" ? entry : null),
  );
  button.addEventListener("click", () => {
    if (!visible) return;
    if (reading !== null) card?.scrollIntoView({ block: "center" });
    else editor.revealPosition(visible.from);
  });
  return {
    contentChanged() {
      ++version;
      cached = undefined;
      display(null);
    },
    showPreview(value: string | null) {
      reading = value === null ? null : value.replace(/\r\n?/g, "\n");
      paintReading();
    },
    dispose() {
      ++version;
      stop();
      display(null);
      button.remove();
    },
  };
}
