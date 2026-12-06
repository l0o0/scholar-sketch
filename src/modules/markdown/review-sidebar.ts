import type { AgentActivityStatus } from "../agent-edit-activity";
import { FeedbackAwaitingAcknowledgment } from "../mcp/feedback-receipts";
import { mountCollaboration } from "./collab-panel";
import { ChangeSet } from "@codemirror/state";
import { writeExclusive } from "../research-package/repository";
import { getString } from "../../utils/locale";
import type { MarkdownEditorHandle } from "./editor";
import type {
  EditorDocChange,
  EditorReviewRange,
  EditorTextSelection,
} from "./editor-protocol";
import {
  createReviewAnchor,
  locateReviewAnchor,
  MAX_REVIEW_MESSAGE_LENGTH,
  reviewRevision,
  type ReviewAnchor,
  type ReviewAuthor,
  type ReviewThread,
} from "./review-model";
import {
  assertReviewAuthor,
  currentReviewAuthor,
  isReviewAttachment,
  matchesReviewAuthor,
  ownsReviewMessage,
} from "./review-identity";
import { citedReferences } from "./paper/cited-references";
import { paintPreviewReview } from "./review-preview";
import { reviewService } from "./review";

const normalize = (value: string) => value.replace(/\r\n?/g, "\n");
type ComposerTarget =
  { anchor: ReviewAnchor; source: string } | { threadID: string };
interface ReviewComposerDraft {
  author: ReviewAuthor;
  target: ComposerTarget;
  label: string;
  quote: string;
  body: string;
}

export function mountMarkdownReview(options: {
  item: Zotero.Item;
  sourceID: string;
  initialContent: string;
  panel: HTMLElement;
  tab: HTMLButtonElement;
  open(): void;
  statusBar: HTMLElement;
  preview: HTMLElement;
  editor(): MarkdownEditorHandle | undefined;
  reveal(position: number): void;
  save(): Promise<void>;
  openReference(href: string): void;
  isCurrent(): boolean;
  isClosing(): boolean;
}) {
  const { item, panel, tab, preview } = options;
  const doc = panel.ownerDocument;
  const itemID = item.id;
  const supported = isReviewAttachment(item);
  const library = supported ? Zotero.Libraries.get(item.libraryID) : undefined;
  const editable = !!(
    library &&
    library.editable &&
    library.filesEditable &&
    item.isEditable()
  );
  let content = normalize(options.initialContent);
  let visibleAuthor: ReviewAuthor | undefined;
  let previewContent: string | null = null;
  let threads: ReviewThread[] = [];
  let locations = new Map<string, EditorReviewRange>();
  let previewLocations = new Map<string, HTMLElement>();
  let loaded = false;
  let exporting = false;
  let disposed = false;
  let pending: Promise<void> | undefined;
  let loadID = 0;
  const composers = new Map<ReviewAuthor, ReviewComposerDraft>();
  let visibleComposer: ReviewComposerDraft | undefined;
  const isCurrent = () => !disposed && options.isCurrent();

  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label: string, clicked: () => void): HTMLButtonElement {
    const node = element("button", label);
    node.type = "button";
    node.addEventListener("click", clicked);
    return node;
  }

  const status = element("p");
  status.setAttribute("role", "status");
  const composer = element("form");
  composer.hidden = true;
  const composerQuote = element("blockquote");
  const input = element("textarea");
  input.rows = 3;
  input.required = true;
  input.maxLength = MAX_REVIEW_MESSAGE_LENGTH;
  input.addEventListener("beforeinput", (event) => {
    if (refreshAuthor()) event.preventDefault();
  });
  const controls = element("div");
  const save = element("button", getString("markdown-review-save-draft"));
  save.type = "submit";
  const cancel = button(getString("markdown-review-cancel"), () => {
    if (refreshAuthor()) return;
    if (visibleComposer) finishComposer(visibleComposer);
    tab.focus();
  });
  controls.append(save, cancel);
  composer.append(composerQuote, input, controls);
  const list = element("div");
  list.className = "zmd-review-list";
  const secondary = element("div");
  secondary.className = "zmd-review-secondary";
  const history = element("details");
  const historyList = element("div");
  history.append(
    element("summary", getString("markdown-review-history")),
    historyList,
  );
  history.addEventListener("toggle", () => {
    if (history.open) void loadHistory();
  });
  const exportButton = button(getString("markdown-review-export"), () => {
    void exportFeedback();
  });
  const sessions = element("details");
  const sessionsList = element("div");
  sessions.append(
    element("summary", getString("markdown-review-sessions")),
    sessionsList,
  );
  sessions.hidden = true;
  async function exportFeedback(threadID?: string) {
    if (exporting || !isCurrent() || options.isClosing()) return;
    exporting = true;
    exportButton.disabled = true;
    status.textContent = "";
    try {
      const path = await new ztoolkit.FilePicker(
        getString("markdown-review-export"),
        "save",
        [],
        `markdown-review-${item.key}.json`,
        doc.defaultView!,
      ).open();
      if (!path || !isCurrent() || options.isClosing()) return;
      const bundle = threadID
        ? await reviewService.exportSubmitted(itemID, [threadID])
        : await reviewService.getReviewBundle(itemID);
      if (!isCurrent() || options.isClosing()) return;
      await writeExclusive(
        path,
        new TextEncoder().encode(JSON.stringify(bundle, null, 2)),
      );
      if (isCurrent())
        status.textContent = getString("markdown-review-exported");
    } catch (error) {
      if (isCurrent()) showError(error, false);
    } finally {
      exporting = false;
      if (isCurrent()) exportButton.disabled = false;
    }
  }
  exportButton.hidden = true;
  const cited = citedReferences(doc, options.openReference);
  secondary.append(cited.details, exportButton, sessions, history);
  secondary.hidden = !supported;
  const suggestions = element("div");
  suggestions.className = "zmd-collab-suggestions";
  const collaborationDetails = element("details");
  collaborationDetails.append(
    element("summary", getString("markdown-collab-history")),
  );
  if (supported) secondary.insertBefore(collaborationDetails, history);
  panel.append(status, composer, suggestions, list, secondary);
  const collab = supported
    ? mountCollaboration({
        item,
        initialContent: content,
        sourceID: options.sourceID,
        editable,
        statusBar: options.statusBar,
        suggestions,
        history: collaborationDetails,
        editor: options.editor,
        reveal: options.reveal,
        save: options.save,
        open: options.open,
        isCurrent,
        isClosing: options.isClosing,
      })
    : undefined;

  function rememberComposer() {
    if (visibleComposer) visibleComposer.body = input.value;
    return visibleComposer;
  }

  function composerFor(author: ReviewAuthor) {
    return (
      composers.get(author) ??
      [...composers.values()].find((draft) =>
        matchesReviewAuthor(draft.author, author),
      )
    );
  }

  function showComposer(draft: ReviewComposerDraft | undefined) {
    visibleComposer = draft;
    composer.hidden = !draft;
    input.value = draft?.body ?? "";
    composerQuote.hidden = !draft?.quote;
    composerQuote.textContent = draft?.quote ?? "";
    input.placeholder = draft?.label ?? "";
    if (draft) input.setAttribute("aria-label", draft.label);
    else input.removeAttribute("aria-label");
  }

  function finishComposer(draft: ReviewComposerDraft) {
    composers.delete(draft.author);
    if (visibleComposer === draft && visibleAuthor)
      showComposer(composerFor(visibleAuthor));
  }

  function startComposer(target: ComposerTarget, label: string, quote: string) {
    if (!isCurrent() || options.isClosing() || !editable || pending) return;
    options.open();
    const previous = rememberComposer();
    if (previous?.body.trim()) {
      input.focus();
      return;
    }
    if (previous) composers.delete(previous.author);
    const author = currentReviewAuthor();
    const draft = { author, target, label, quote, body: "" };
    composers.set(author, draft);
    showComposer(draft);
    input.focus();
  }

  function openComment(selection: EditorTextSelection) {
    const current = normalize(options.editor()?.getValue() ?? content);
    const anchor =
      current.slice(selection.from, selection.to) === selection.text
        ? createReviewAnchor(current, selection.from, selection.to)
        : null;
    if (!anchor) {
      options.open();
      status.textContent = getString("markdown-review-location-lost");
      return;
    }
    startComposer(
      { anchor, source: current },
      getString("markdown-review-add-comment"),
      anchor.quote,
    );
  }

  async function loadHistory() {
    historyList.replaceChildren(
      element("p", getString("markdown-review-loading")),
    );
    try {
      const snapshots = await reviewService.listHistory(itemID);
      if (!isCurrent() || !history.open) return;
      historyList.replaceChildren(
        ...(snapshots.length
          ? snapshots.map((snapshot) => {
              const row = element("div");
              const time = element(
                "time",
                new Date(snapshot.created).toLocaleString(),
              );
              time.dateTime = snapshot.created;
              row.append(time);
              if (editable)
                row.append(
                  button(getString("markdown-review-restore-private"), () => {
                    void mutate(() =>
                      reviewService.restoreHistory(itemID, snapshot.id),
                    );
                  }),
                );
              return row;
            })
          : [element("p", getString("markdown-review-no-history"))]),
      );
    } catch (error) {
      if (!isCurrent() || !history.open) return;
      showError(error, true);
      historyList.replaceChildren(
        button(getString("markdown-review-retry"), () => void loadHistory()),
      );
    }
  }

  function showError(error: unknown, load: boolean) {
    ztoolkit.log("Markdown review", error);
    status.textContent = getString(
      error instanceof FeedbackAwaitingAcknowledgment
        ? "review-awaiting-acknowledgment"
        : load
          ? "markdown-review-load-failed"
          : "markdown-review-save-failed",
    );
  }

  async function mutate(write: () => Promise<unknown>, after?: () => void) {
    if (pending || !isCurrent() || options.isClosing() || refreshAuthor())
      return;
    const author = currentReviewAuthor();
    panel.setAttribute("aria-busy", "true");
    status.textContent = "";
    input.readOnly = true;
    save.disabled = cancel.disabled = true;
    pending = (async () => {
      try {
        await Promise.resolve().then(() => {
          assertReviewAuthor(author);
          return write();
        });
        if (!isCurrent()) return;
        // A successful write owns its original composer even if another
        // account is now visible.
        after?.();
        await refresh();
      } catch (error) {
        if (isCurrent()) {
          refreshAuthor();
          showError(error, false);
        }
      } finally {
        pending = undefined;
        if (isCurrent()) {
          panel.removeAttribute("aria-busy");
          input.readOnly = false;
          save.disabled = cancel.disabled = false;
        }
      }
    })();
    await pending;
  }

  async function writeComposer(
    draft: ReviewComposerDraft,
    author: ReviewAuthor,
  ) {
    const { target } = draft;
    const body = draft.body.trim();
    if ("threadID" in target) {
      assertReviewAuthor(author);
      await reviewService.addDraft(itemID, target.threadID, body);
    } else {
      const baseRevision = await reviewRevision(target.source);
      assertReviewAuthor(author);
      await reviewService.createDraft(itemID, {
        anchor: target.anchor,
        body,
        baseRevision,
      });
    }
  }

  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    if (refreshAuthor()) return;
    const draft = rememberComposer();
    if (!draft?.body.trim()) return;
    const author = currentReviewAuthor();
    void mutate(
      () => writeComposer(draft, author),
      () => finishComposer(draft),
    );
  });

  function installThreads(next: ReviewThread[]) {
    const previous = new Map(
      threads.map((thread) => [thread.id, thread.anchor]),
    );
    const mapped = new Map<string, EditorReviewRange>();
    for (const thread of next) {
      const old = previous.get(thread.id);
      const prior =
        old && JSON.stringify(old) === JSON.stringify(thread.anchor)
          ? locations.get(thread.id)
          : undefined;
      const range = prior ?? locateReviewAnchor(content, thread.anchor);
      if (range) mapped.set(thread.id, range);
    }
    locations = mapped;
    threads = next;
    paint();
    render();
  }

  function refreshAuthor(): boolean {
    if (!supported || !isCurrent() || visibleAuthor === currentReviewAuthor())
      return false;
    void refresh();
    return true;
  }

  async function refresh() {
    if (!supported || !isCurrent()) return;
    const request = ++loadID;
    const author = currentReviewAuthor();
    if (visibleAuthor !== author) {
      const previous = rememberComposer();
      if (previous && !previous.body.trim()) composers.delete(previous.author);
      visibleAuthor = author;
      loaded = false;
      showComposer(composerFor(author));
      status.textContent = "";
      installThreads([]);
    }
    try {
      const next = await reviewService.listLocal(itemID);
      if (
        !isCurrent() ||
        request !== loadID ||
        author !== currentReviewAuthor()
      )
        return;
      loaded = true;
      if (status.textContent === getString("markdown-review-load-failed"))
        status.textContent = "";
      installThreads(
        next.flatMap((thread) => {
          const messages = thread.messages.filter(
            (message) =>
              message.state === "submitted" ||
              ownsReviewMessage(message, author),
          );
          return messages.length ? [{ ...thread, messages }] : [];
        }),
      );
      exportButton.hidden = !next.some((thread) =>
        thread.messages.some((message) => message.state === "submitted"),
      );
    } catch (error) {
      if (isCurrent() && request === loadID) {
        showError(error, true);
        render();
      }
    }
  }

  function paint() {
    const unresolved = threads.filter((thread) => !thread.resolved);
    options
      .editor()
      ?.setReviewRanges(
        unresolved.flatMap((thread) => locations.get(thread.id) ?? []),
      );
    if (previewContent === null) return;
    const ranges = new Map<string, EditorReviewRange>();
    for (const thread of threads) {
      const range =
        previewContent === content
          ? locations.get(thread.id)
          : locateReviewAnchor(previewContent, thread.anchor);
      if (range && !thread.resolved) ranges.set(thread.id, range);
    }
    previewLocations = paintPreviewReview(preview, previewContent, ranges);
  }

  function locate(thread: ReviewThread) {
    const target = previewLocations.get(thread.id);
    if (previewContent !== null && target?.isConnected) {
      target.scrollIntoView({ block: "center" });
      return;
    }
    const range = locations.get(thread.id);
    if (range) options.reveal(range.from);
  }

  function renderSessions(cards: Map<string, HTMLElement>) {
    const groups = new Map<
      string,
      { agent: string; sessionId: string; threads: Set<ReviewThread> }
    >();
    for (const thread of threads) {
      for (const { source } of thread.messages) {
        if (source.agent === "human") continue;
        const key = JSON.stringify([source.agent, source.sessionId]);
        const group = groups.get(key);
        if (group) group.threads.add(thread);
        else
          groups.set(key, {
            agent: source.agent,
            sessionId: source.sessionId,
            threads: new Set([thread]),
          });
      }
    }
    sessions.hidden = !groups.size;
    sessionsList.replaceChildren(
      ...[...groups.values()].map((group) => {
        const row = element("section");
        row.className = "zmd-review-session";
        row.append(
          element("strong", group.agent),
          element("code", group.sessionId),
          button(getString("markdown-review-copy-session"), () => {
            try {
              new ztoolkit.Clipboard()
                .addText(group.sessionId, "text/unicode")
                .copy();
              status.textContent = getString("markdown-review-session-copied");
            } catch (error) {
              ztoolkit.log("Copy Markdown review session", error);
              status.textContent = getString(
                "markdown-review-session-copy-failed",
              );
            }
          }),
        );
        for (const thread of group.threads) {
          const quote = thread.anchor.quote;
          row.append(
            button(quote.length > 72 ? `${quote.slice(0, 72)}…` : quote, () => {
              const card = cards.get(thread.id);
              card?.scrollIntoView({ block: "nearest" });
              card?.focus({ preventScroll: true });
            }),
          );
        }
        return row;
      }),
    );
  }

  function render() {
    if (panel.hidden || panel.parentElement?.hidden || refreshAuthor()) return;
    if (!supported) {
      list.replaceChildren(element("p", getString("markdown-review-linked")));
      return;
    }
    if (!loaded && !threads.length) {
      list.replaceChildren(
        status.textContent
          ? button(getString("markdown-review-retry"), () => {
              status.textContent = "";
              void refresh();
              render();
            })
          : element("p", getString("markdown-review-loading")),
      );
      return;
    }
    if (!threads.length) {
      renderSessions(new Map());
      list.replaceChildren(
        element(
          "p",
          getString(
            editable
              ? "markdown-review-empty"
              : "markdown-review-empty-read-only",
          ),
        ),
      );
      return;
    }
    const author = currentReviewAuthor();
    const cards = new Map<string, HTMLElement>();
    list.replaceChildren(
      ...threads.map((thread) => {
        const card = element("article");
        card.tabIndex = -1;
        card.dataset.threadId = thread.id;
        cards.set(thread.id, card);
        card.append(
          element(
            "h3",
            getString(
              thread.kind === "question"
                ? "markdown-review-question"
                : "markdown-review-comment",
            ),
          ),
        );
        if (thread.resolved)
          card.append(element("p", getString("markdown-review-resolved")));
        const quote = element("blockquote", thread.anchor.quote);
        card.append(quote);
        const located = locations.has(thread.id);
        if (!located)
          card.append(element("p", getString("markdown-review-location-lost")));
        for (const message of thread.messages) {
          const entry = element("section");
          entry.className = "zmd-review-message";
          entry.dataset.messageId = message.id;
          const human = message.source.agent === "human";
          const own = ownsReviewMessage(message, author);
          const name = human
            ? getString(
                own ? "markdown-review-you" : "markdown-review-researcher",
              )
            : message.source.agent;
          const label = human
            ? `${name} · ${getString(message.state === "draft" ? "markdown-review-private" : "markdown-review-shared")}`
            : name;
          const byline = element("small", label);
          if (!human) byline.title = message.source.sessionId;
          entry.append(byline, element("p", message.body));
          if (own && editable && !thread.resolved) {
            entry.append(
              message.state === "draft"
                ? button(getString("markdown-review-submit"), () => {
                    void mutate(() =>
                      reviewService.submit(itemID, thread.id, message.id),
                    );
                  })
                : button(getString("markdown-review-withdraw"), () => {
                    void mutate(() =>
                      reviewService.withdraw(itemID, thread.id, message.id),
                    );
                  }),
            );
          }
          card.append(entry);
        }
        const actions = element("footer");
        if (located)
          actions.append(
            button(getString("markdown-review-locate"), () => locate(thread)),
          );
        if (thread.messages.some((message) => message.state === "submitted")) {
          actions.append(
            button(getString("markdown-review-export-thread"), () => {
              void exportFeedback(thread.id);
            }),
          );
        }
        if (editable) {
          if (!thread.resolved) {
            const label = getString(
              thread.kind === "question"
                ? "markdown-review-answer"
                : "markdown-review-reply",
            );
            actions.append(
              button(label, () =>
                startComposer({ threadID: thread.id }, label, ""),
              ),
            );
          }
          actions.append(
            button(
              getString(
                thread.resolved
                  ? "markdown-review-reopen"
                  : "markdown-review-resolve",
              ),
              () => {
                void mutate(() =>
                  reviewService.setResolved(
                    itemID,
                    thread.id,
                    !thread.resolved,
                  ),
                );
              },
            ),
          );
        }
        card.append(actions);
        return card;
      }),
    );
    renderSessions(cards);
  }

  const stop = supported
    ? reviewService.subscribe(itemID, () => void refresh())
    : undefined;
  const onFocus = () => {
    if (visibleAuthor !== undefined) refreshAuthor();
  };
  if (supported) {
    doc.defaultView?.addEventListener("focus", onFocus);
    panel.addEventListener("focusin", onFocus);
  }
  return {
    editable,
    setPaperCitations: cited.update,
    openComment,
    async openAgentQuestion(status: AgentActivityStatus) {
      options.open();
      await refresh();
      if (!isCurrent() || panel.hidden || panel.parentElement?.hidden) return;
      const { from, to } = status.target ?? {};
      const thread = [...threads].reverse().find((thread) => {
        const source = thread.messages[0]?.source;
        return (
          thread.kind === "question" &&
          !thread.resolved &&
          source?.sessionId === status.sessionId &&
          source.agent === status.agent &&
          (from === undefined ||
            (thread.anchor.from === from && thread.anchor.to === to))
        );
      });
      if (!thread) return;
      const card = Array.from(
        list.querySelectorAll<HTMLElement>("[data-thread-id]"),
      ).find((node) => node.dataset.threadId === thread.id);
      card?.scrollIntoView({ block: "nearest" });
      card?.focus({ preventScroll: true });
    },
    shown() {
      if (supported) void refresh();
      render();
    },
    async refresh() {
      await Promise.all([refresh(), collab?.refresh()]);
    },
    suggestionAction: collab?.suggestionAction,
    async flush(saveComposer: boolean) {
      await Promise.all([pending, collab?.flush()]);
      if (!supported) return;
      refreshAuthor();
      rememberComposer();
      input.readOnly = true;
      save.disabled = cancel.disabled = true;
      const drafts = [...composers.values()].filter((draft) =>
        draft.body.trim(),
      );
      if (!drafts.length) return;
      const author = currentReviewAuthor();
      if (drafts.some((draft) => !matchesReviewAuthor(draft.author, author))) {
        const message = getString("markdown-review-account-draft");
        if (isCurrent()) {
          options.open();
          status.textContent = message;
        }
        throw new Error(message);
      }
      const message = getString("markdown-review-save-failed");
      if (!saveComposer) throw new Error(message);
      try {
        for (const draft of drafts) {
          await writeComposer(draft, author);
          if (isCurrent()) finishComposer(draft);
        }
      } catch (error) {
        if (isCurrent()) {
          options.open();
          showError(error, false);
          if (visibleComposer) input.focus();
        }
        throw new Error(message, { cause: error });
      }
    },
    resumeAfterCloseFailure() {
      input.readOnly = false;
      save.disabled = cancel.disabled = false;
    },
    edited(value: string, changes: readonly EditorDocChange[]) {
      const next = normalize(value);
      // CodeMirror reports positions in the pre-transaction LF buffer.
      const mapping = ChangeSet.of(changes, content.length);
      let statusChanged = false;
      for (const [id, range] of locations) {
        const from = mapping.mapPos(range.from, 1);
        const to = mapping.mapPos(range.to, -1);
        const completelyRewritten = changes.some(
          (change) =>
            change.from <= range.from &&
            change.to >= range.to &&
            content.slice(range.from, range.to) !== next.slice(from, to),
        );
        if (to > from && !completelyRewritten) locations.set(id, { from, to });
        else {
          locations.delete(id);
          statusChanged = true;
        }
      }
      content = next;
      for (const thread of threads) {
        if (locations.has(thread.id)) continue;
        const restored = locateReviewAnchor(content, thread.anchor);
        if (restored) {
          locations.set(thread.id, restored);
          statusChanged = true;
        }
      }
      collab?.setContent(content);
      if (statusChanged) {
        paint();
        render();
      }
    },
    replaced(value: string) {
      content = normalize(value);
      collab?.setContent(content);
      locations = new Map();
      for (const thread of threads) {
        const range = locateReviewAnchor(content, thread.anchor);
        if (range) locations.set(thread.id, range);
      }
      paint();
      render();
    },
    showPreview(source: string | null) {
      previewContent = source === null ? null : normalize(source);
      paint();
    },
    dispose() {
      disposed = true;
      stop?.();
      collab?.dispose();
      doc.defaultView?.removeEventListener("focus", onFocus);
      panel.removeEventListener("focusin", onFocus);
      panel.replaceChildren();
      panel.removeAttribute("aria-busy");
    },
  };
}
