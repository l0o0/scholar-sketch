import {
  subscribeAgentEdit,
  subscribeAgentEditCommit,
  subscribeAgentStatus,
  type AgentActivityStatus,
  type AgentEditPreview,
} from "../agent-edit-activity";
import {
  agentPointerFor,
  subscribeAgentPointers,
} from "../agent-pointer-settings";
import { getString } from "../../utils/locale";
import type { MarkdownEditorHandle } from "./editor";
import type { EditorAgentDraft } from "./editor-protocol";
import {
  createAgentDraftCard,
  disposeAgentDraftCard,
  updateAgentDraftCard,
} from "./agent-draft-display";
import { mountAgentPresence } from "./agent-presence";
import { agentDraftDiff } from "./agent-draft-diff";
import { stripFrontmatter } from "./frontmatter";
import { reviewRevision } from "./review-model";

type Draft = Extract<AgentEditPreview, { kind: "markdown" }>;

export function mountMarkdownAgentDraft(
  itemID: number,
  editor: Pick<
    MarkdownEditorHandle,
    | "getValue"
    | "setAgentDraft"
    | "showAgentRange"
    | "revealPosition"
    | "isComposing"
  >,
  preview: HTMLElement,
  statusAnchor: HTMLElement,
  options: {
    before: HTMLElement;
    isDirty(): boolean;
    openQuestion(status: AgentActivityStatus): void;
  },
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

  let status: AgentActivityStatus | null = null;
  let sessionId: string | undefined;
  let latest: Draft | null = null;
  let following = false,
    paused = false,
    selected = false;
  let commitRequest = 0;
  let readingCommit:
    { raw: string; from: number; to: number; followed: boolean } | undefined;
  let commitTimer: ReturnType<typeof setTimeout> | undefined;
  const root = options.before.closest(".zotero-markdown-root") ?? preview;
  function hostInput(node: EventTarget | null) {
    const el = node as Element | null;
    return (
      !!el?.closest?.("input, textarea, select, [contenteditable=true]") &&
      root.contains(el)
    );
  }
  let formActive = hostInput(doc.activeElement);
  function onHostFocus(event: Event) {
    const focus = event as FocusEvent;
    formActive = hostInput(
      focus.type === "focusin" ? focus.target : focus.relatedTarget,
    );
    if (formActive) onLocalInteraction();
    else refreshProtection();
  }
  function hasReadingSelection() {
    if (reading === null) return false;
    const selection = doc.getSelection();
    return Boolean(
      selection &&
      !selection.isCollapsed &&
      (preview.contains(selection.anchorNode) ||
        preview.contains(selection.focusNode)),
    );
  }
  function protectedInput() {
    return (
      options.isDirty() ||
      selected ||
      formActive ||
      editor.isComposing() ||
      hasReadingSelection()
    );
  }
  function stopFollowing() {
    if (following) editor.showAgentRange(null);
    following = false;
  }
  const capsule = mountAgentPresence(options.before, {
    follow() {
      if (following) stopFollowing();
      else following = !protectedInput();
      if (following) {
        paused = false;
        if (visible) locateRange(visible, false);
        else accept(latest);
      }
      render();
    },
    pause() {
      paused = !paused;
      stopFollowing();
      accept(latest);
      render();
    },
    question() {
      if (status?.state === "blocked" && status.kind === "question")
        options.openQuestion(status);
    },
    dismiss() {
      status = null;
      render();
    },
  });
  function render() {
    capsule.render(status, !!latest, following, paused, protectedInput());
  }
  function onLocalInteraction() {
    if (!status && !latest && !readingCommit && !following) return;
    if (status?.state === "done" || status?.state === "error") status = null;
    stopFollowing();
    ++version;
    ++commitRequest;
    display(null);
    clearCommit();
    render();
  }
  function refreshProtection() {
    if (latest && !visible && !paused && !protectedInput()) accept(latest);
    render();
  }
  function selectionChanged() {
    if (hasReadingSelection()) onLocalInteraction();
    else refreshProtection();
  }
  root.addEventListener("focusin", onHostFocus, true);
  root.addEventListener("focusout", onHostFocus, true);
  root.addEventListener("beforeinput", onLocalInteraction, true);
  root.addEventListener("compositionstart", onLocalInteraction, true);
  root.addEventListener("dragstart", onLocalInteraction, true);
  doc.addEventListener("selectionchange", selectionChanged);

  function clearCommit() {
    if (!readingCommit) return;
    clearTimeout(commitTimer);
    readingCommit = undefined;
    for (const node of preview.querySelectorAll(".zmd-agent-updated"))
      node.classList.remove("zmd-agent-updated");
  }
  function blockAt(source: string, position: number) {
    const body = stripFrontmatter(source).body;
    const pos = position - (source.length - body.length);
    const line = pos < 0 ? -1 : body.slice(0, pos).split("\n").length - 1;
    const blocks = preview.querySelectorAll<HTMLElement>(
      ".zotero-markdown-preview-inner [data-zmd-source-lines]",
    );
    let block: HTMLElement | undefined, next: HTMLElement | undefined;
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
    return { block, next };
  }
  function locateRange(
    range: { from: number; to: number },
    committed: boolean,
  ) {
    if (protectedInput()) return;
    if (
      !committed &&
      reading !== null &&
      reading === cached?.source &&
      following
    )
      scrollReading(reading, range.from);
    editor.showAgentRange({
      from: range.from,
      to: range.to,
      committed,
      follow: reading === null && following,
    });
  }
  function scrollReading(source: string, from: number) {
    const { block, next } = blockAt(source, from);
    (block ?? next)?.scrollIntoView({
      block: "nearest",
      behavior: doc.defaultView?.matchMedia("(prefers-reduced-motion: reduce)")
        ?.matches
        ? "instant"
        : "smooth",
    });
  }
  function paintReadingCommit() {
    if (!readingCommit || reading === null || readingCommit.raw !== reading)
      return;
    if (readingCommit.to > readingCommit.from)
      blockAt(reading, readingCommit.from).block?.classList.add(
        "zmd-agent-updated",
      );
    if (following && !readingCommit.followed && !protectedInput()) {
      scrollReading(reading, readingCommit.from);
      readingCommit.followed = true;
    }
  }
  // The registry is shared by every tab in this window. Own only our ranges
  // and leave the rendered DOM, links and the reader's selection untouched.
  const readingMarks: Range[] = [];
  const removedKey = "zmd-agent-removed";
  function clearReadingMarks() {
    if (!readingMarks.length) return;
    const registry = doc.defaultView!.CSS.highlights;
    const marks = registry.get(removedKey);
    for (const range of readingMarks) marks?.delete(range);
    readingMarks.length = 0;
    if (marks?.size === 0) registry.delete(removedKey);
  }
  function markRemoved(
    block: HTMLElement,
    source: string,
    draft: EditorAgentDraft,
    removed: { from: number; to: number }[],
  ) {
    const win = doc.defaultView!;
    const registry = win.CSS?.highlights;
    const { quote } = draft;
    if (!registry || !removed.length || !quote) return;
    // A formatted or ambiguous fragment keeps the block-level highlight.
    const node = block.firstChild;
    if (!node || node !== block.lastChild || node.nodeType !== 3) return;
    const text = node.nodeValue!;
    const start = text.indexOf(quote);
    // A hidden list marker can equal a digit or hyphen in the visible body.
    // Only project when this exact run matches the complete source line(s).
    const base = draft.from - start;
    if (
      start < 0 ||
      text.lastIndexOf(quote) !== start ||
      (base !== 0 && source[base - 1] !== "\n") ||
      !source.startsWith(text, base) ||
      (base + text.length !== source.length &&
        source[base + text.length] !== "\n")
    )
      return;
    const marks = registry.get(removedKey) ?? new win.Highlight();
    for (const { from, to } of removed) {
      const range = doc.createRange();
      range.setStart(node, start + from);
      range.setEnd(node, start + to);
      marks.add(range);
      readingMarks.push(range);
    }
    registry.set(removedKey, marks);
  }
  function clearReading() {
    clearReadingMarks();
    marked?.classList.remove("zmd-agent-range");
    marked = undefined;
    if (card) {
      disposeAgentDraftCard(card);
      card.remove();
    }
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
    const { block, next } = blockAt(reading, visible.from);
    if (marked !== block) {
      marked?.classList.remove("zmd-agent-range");
      block?.classList.add("zmd-agent-range");
      marked = block;
    }
    const changes = agentDraftDiff(visible.quote, visible.text);
    clearReadingMarks();
    if (block) markRemoved(block, reading, visible, changes.removed);
    if (!card) card = createAgentDraftCard(doc, visible, changes);
    else updateAgentDraftCard(card, visible, changes);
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
  function accept(draft: Draft | null, locate = true) {
    const request = ++version;
    if (!draft || paused || protectedInput()) {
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
        if (
          request !== version ||
          editor.getValue() !== raw ||
          protectedInput()
        )
          return;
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
          pointer: agentPointerFor(draft.agent),
        });
        if (following && locate) locateRange(draft, false);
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
  const stopStatus = subscribeAgentStatus(itemID, (next) => {
    if (sessionId !== next?.sessionId) {
      stopFollowing();
      paused = false;
    }
    sessionId = next?.sessionId;
    status = next;
    render();
  });
  const stop = subscribeAgentEdit(itemID, (entry) => {
    latest = entry?.kind === "markdown" ? entry : null;
    accept(latest);
    render();
  });
  const stopPointers = subscribeAgentPointers(() => {
    if (visible && latest && visible.pointer !== agentPointerFor(latest.agent))
      accept(latest, false);
    render();
  });
  const stopCommit = subscribeAgentEditCommit(
    itemID,
    (revision, _base, target) => {
      if (
        target?.from === undefined ||
        target.to === undefined ||
        protectedInput()
      )
        return;
      const { from, to } = target;
      const request = ++commitRequest;
      const raw = editor.getValue();
      const source = raw.replace(/\r\n?/g, "\n");
      void reviewRevision(source)
        .then((hash) => {
          if (
            request !== commitRequest ||
            hash !== revision ||
            raw !== editor.getValue() ||
            to > source.length ||
            protectedInput()
          )
            return;
          clearCommit();
          readingCommit = { raw: source, from, to, followed: false };
          locateRange({ from, to }, true);
          paintReadingCommit();
          commitTimer = setTimeout(clearCommit, 1500);
        })
        .catch((error) =>
          ztoolkit.log("Could not match committed Markdown range", error),
        );
    },
  );
  button.addEventListener("click", () => {
    if (!visible) return;
    if (reading !== null) card?.scrollIntoView({ block: "center" });
    else editor.revealPosition(visible.from);
  });
  return {
    contentChanged(local = true) {
      if (local) onLocalInteraction();
      ++version;
      cached = undefined;
      display(null);
    },
    selection(active: boolean) {
      selected = active;
      if (active) onLocalInteraction();
      else refreshProtection();
    },
    refreshProtection,
    showPreview(value: string | null) {
      reading = value === null ? null : value.replace(/\r\n?/g, "\n");
      paintReading();
      paintReadingCommit();
    },
    dispose() {
      ++version;
      ++commitRequest;
      clearCommit();
      stop();
      stopStatus();
      stopPointers();
      stopCommit();
      capsule.dispose();
      root.removeEventListener("focusin", onHostFocus, true);
      root.removeEventListener("focusout", onHostFocus, true);
      root.removeEventListener("beforeinput", onLocalInteraction, true);
      root.removeEventListener("compositionstart", onLocalInteraction, true);
      root.removeEventListener("dragstart", onLocalInteraction, true);
      doc.removeEventListener("selectionchange", selectionChanged);
      display(null);
      button.remove();
    },
  };
}
