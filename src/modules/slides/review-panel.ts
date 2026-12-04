import { showReviewFileHistory } from "../file-history-ui";
import { writeExclusive } from "../research-package/repository";
import { FeedbackAwaitingAcknowledgment } from "../mcp/feedback-receipts";
import { getString } from "../../utils/locale";
import { button, element } from "../research-package/ui-content";
import {
  assertReviewAuthor,
  currentReviewAuthor,
  matchesReviewAuthor,
  ownsReviewMessage,
} from "../markdown/review-identity";
import {
  MAX_REVIEW_MESSAGE_LENGTH,
  type ReviewAuthor,
} from "../markdown/review-model";
import {
  slidesReview,
  type SaveSlideReviewDraft,
  type SlideReviewLocation,
  type SlideReviewThread,
} from "./review";
import { slidesService, type SlidesSnapshot } from "./service";
import {
  createSessionRecordButton,
  mountSourceHistory,
} from "../source-history";

type Draft = {
  author: ReviewAuthor;
  revision: string;
  context: string;
  target:
    { anchor: SlideReviewLocation } | { threadId: string; messageId: string };
  body: string;
};

export function mountSlidesReview(
  panel: HTMLElement,
  options: {
    item: Zotero.Item;
    editable(): boolean;
    isSelected(): boolean;
    getSnapshot(): SlidesSnapshot;
    getSlideId(): string;
    locate(location: SlideReviewLocation): void;
    onClose(): void;
    onChanged(threads: SlideReviewThread[], busy: boolean): void;
  },
) {
  const { item, editable } = options;
  const itemID = item.id;
  const doc = panel.ownerDocument;
  const win = doc.defaultView!;
  const composer = element(doc, "form");
  composer.hidden = true;
  const quote = element(doc, "blockquote");
  const box = element(doc, "textarea");
  box.required = true;
  box.maxLength = MAX_REVIEW_MESSAGE_LENGTH;
  const save = element(doc, "button", getString("markdown-review-save-draft"));
  save.type = "submit";
  const cancel = button(doc, getString("markdown-review-cancel"), () => {
    const draft = currentDraft();
    if (draft) drafts.delete(draft.author);
    paintDraft();
  });
  composer.append(quote, box, save, cancel);
  const status = element(doc, "p");
  status.setAttribute("role", "status");
  const threadsEl = element(doc, "div");
  const heading = element(doc, "h2", getString("markdown-review-title"));
  const close = button(doc, getString("markdown-review-close"), () => {
    panel.hidden = true;
    options.onClose();
  });
  panel.append(heading, close, composer, status, threadsEl);
  const history = mountSourceHistory(panel, status);
  let threads: SlideReviewThread[] = [];
  let displayedAuthor = currentReviewAuthor();
  let loaded = false;
  let closed = false;
  let loadVersion = 0;
  let pending: Promise<void> | undefined;
  let flushing: Promise<void> | undefined;
  const drafts = new Map<ReviewAuthor, Draft>();
  const attach = createSessionRecordButton(
    doc,
    item,
    status,
    () => !closed && options.isSelected(),
  );
  if (attach) panel.append(attach);
  let closeFiles: (() => void) | undefined;
  const filesButton = button(
    doc,
    getString("file-history-review"),
    async () => {
      try {
        closeFiles?.();
        closeFiles = await showReviewFileHistory(
          win,
          item,
          () => !closed && options.isSelected(),
        );
      } catch (error) {
        status.textContent = String(error);
      }
    },
  );
  const exportReview = button(
    doc,
    getString("markdown-review-export"),
    async () => {
      const selected = options.getSnapshot();
      exportReview.disabled = true;
      const current = () =>
        !closed &&
        options.isSelected() &&
        options.getSnapshot().revision === selected.revision;
      try {
        const path = await new ztoolkit.FilePicker(
          getString("markdown-review-export"),
          "save",
          [["JSON", "*.json"]],
          "slides-feedback-" + selected.revision.slice(0, 10) + ".json",
          win,
        ).open();
        if (!path || !current()) return;
        const data = await slidesReview.exportSubmitted(
          item.id,
          selected.revision,
        );
        if (current()) {
          await writeExclusive(
            path,
            new TextEncoder().encode(JSON.stringify(data, null, 2)),
          );
          status.textContent = getString("markdown-review-exported");
        }
      } catch (error) {
        status.textContent = getString("slides-feedback-export-failed");
        ztoolkit.log("Could not export slide feedback", error);
      } finally {
        exportReview.disabled = false;
      }
    },
  );
  panel.append(filesButton, exportReview);
  let historyRevision: string | undefined;
  let revisions: Awaited<ReturnType<typeof slidesService.listSourceRevisions>> =
    [];
  let historyRequest = 0;

  function paintHistory() {
    const snapshot = options.getSnapshot();
    const known = new Map(revisions.map((entry) => [entry.revision, entry]));
    if (snapshot.source)
      known.set(snapshot.revision, {
        revision: snapshot.revision,
        source: snapshot.source,
        createdAt: snapshot.createdAt,
      });
    history.render([
      ...[...known.values()].flatMap((entry) =>
        entry.source ? [{ ...entry, source: entry.source }] : [],
      ),
      ...threads.flatMap(({ messages, anchor }) =>
        messages
          .filter(({ state }) => state === "submitted")
          .map(({ source, body }) => ({
            source,
            review: body,
            locate: hasLocation(anchor)
              ? () => options.locate(anchor)
              : undefined,
          })),
      ),
    ]);
    // A human-authored latest revision can still have earlier agent sessions.
    if (snapshot.parentRevision && historyRevision !== snapshot.revision)
      history.details.hidden = false;
  }

  async function loadHistory() {
    const snapshot = options.getSnapshot();
    if (
      closed ||
      !history.details.open ||
      snapshot.issue ||
      snapshot.revision === historyRevision
    )
      return;
    const version = ++historyRequest;
    try {
      const listed = await slidesService.listSourceRevisions(itemID);
      if (
        closed ||
        version !== historyRequest ||
        options.getSnapshot().revision !== snapshot.revision
      )
        return;
      historyRevision = snapshot.revision;
      revisions = listed;
      paintHistory();
    } catch (error) {
      if (!closed && version === historyRequest) {
        ztoolkit.log("Load slide source history", error);
        status.textContent = getString("source-history-load-failed");
      }
    }
  }
  history.details.addEventListener("toggle", () => void loadHistory());
  function currentDraft() {
    const author = currentReviewAuthor();
    return [...drafts.values()].find((draft) =>
      matchesReviewAuthor(draft.author, author),
    );
  }
  function paintDraft() {
    const draft = currentDraft();
    composer.hidden = !draft;
    quote.textContent = draft?.context ?? "";
    quote.hidden = !draft?.context;
    box.value = draft?.body ?? "";
    box.setAttribute(
      "aria-label",
      getString(
        draft && "threadId" in draft.target
          ? "markdown-review-reply"
          : "slides-view-comment",
      ),
    );
  }

  function updateAuthor() {
    const author = currentReviewAuthor();
    if (displayedAuthor === author) return false;
    displayedAuthor = author;
    loaded = false;
    threads = [];
    status.textContent = "";
    paintDraft();
    paintThreads();
    return true;
  }

  function start(target: Draft["target"], context: string) {
    if (!editable() || closed || pending || flushing) return;
    if (updateAuthor()) void refresh();
    panel.hidden = false;
    if (!currentDraft()?.body.trim()) {
      const draft: Draft = {
        author: currentReviewAuthor(),
        revision: options.getSnapshot().revision,
        context,
        target,
        body: "",
      };
      drafts.set(draft.author, draft);
      paintDraft();
    }
    box.focus();
  }

  function hasLocation(location: SlideReviewLocation) {
    const slide = options
      .getSnapshot()
      .deck.slides.find(({ id }) => id === location.slideId);
    return (
      !!slide &&
      (!location.blockId ||
        slide.blocks.some(({ id }) => id === location.blockId))
    );
  }

  function paintThreads() {
    const author = currentReviewAuthor();
    const slideId = options.getSlideId();
    const ordered = [
      ...threads.filter(({ anchor }) => anchor.slideId === slideId),
      ...threads.filter(({ anchor }) => anchor.slideId !== slideId),
    ];
    threadsEl.replaceChildren(
      ...ordered.map((thread) => {
        const node = element(doc, "article");
        node.dataset.threadId = thread.id;
        const title = getString(
          thread.kind === "question"
            ? "markdown-review-question"
            : "markdown-review-comment",
        );
        node.append(element(doc, "h3", title));
        const context = element(doc, "blockquote", thread.anchor.snapshot.text);
        if (thread.anchor.snapshot.text) node.append(context);
        const located = hasLocation(thread.anchor);
        if (!located)
          node.append(element(doc, "p", getString("slides-view-anchor-lost")));
        if (thread.resolved)
          node.append(element(doc, "p", getString("markdown-review-resolved")));
        const actions = element(doc, "footer");
        if (located)
          actions.append(
            button(doc, getString("markdown-review-locate"), () =>
              options.locate(thread.anchor),
            ),
          );
        for (const message of thread.messages) {
          const own = ownsReviewMessage(message, author);
          const human = message.source.agent === "human";
          const by = human
            ? getString(
                own ? "markdown-review-you" : "markdown-review-researcher",
              )
            : message.source.agent;
          const entry = element(doc, "section");
          const label =
            message.state === "draft"
              ? [by, getString("markdown-review-private")].join(" · ")
              : by;
          entry.append(
            element(doc, "small", label),
            element(doc, "p", message.body),
          );
          if (editable() && !thread.resolved && own) {
            const type = message.state === "draft" ? "submit" : "withdraw";
            const control = button(
              doc,
              getString(
                type === "submit"
                  ? "markdown-review-submit"
                  : "markdown-review-withdraw",
              ),
              () =>
                void mutate(() =>
                  slidesReview[type](itemID, thread.id, message.id),
                ),
            );
            control.disabled = !!pending;
            entry.append(control);
          }
          node.append(entry);
          if (editable() && !thread.resolved && message.state === "submitted") {
            const control = button(
              doc,
              getString(
                thread.kind === "question" && !human
                  ? "markdown-review-answer"
                  : "markdown-review-reply",
              ),
              () =>
                start(
                  { threadId: thread.id, messageId: message.id },
                  thread.anchor.snapshot.text,
                ),
            );
            control.disabled = !!pending;
            entry.append(control);
          }
        }
        if (editable()) {
          const action = button(
            doc,
            getString(
              thread.resolved
                ? "markdown-review-reopen"
                : "markdown-review-resolve",
            ),
            () =>
              void mutate(() =>
                slidesReview.resolve(itemID, thread.id, !thread.resolved),
              ),
          );
          action.disabled = !!pending;
          actions.append(action);
        }
        node.append(actions);
        return node;
      }),
    );
    if (loaded && !threads.length)
      threadsEl.append(
        element(
          doc,
          "p",
          getString(
            editable()
              ? "markdown-review-empty"
              : "markdown-review-empty-read-only",
          ),
        ),
      );
    options.onChanged(threads, !!pending || !!flushing);
  }

  async function refresh() {
    if (closed || options.getSnapshot().issue) return;
    updateAuthor();
    const author = displayedAuthor;
    const version = ++loadVersion;
    try {
      const next = await slidesReview.list(itemID);
      if (closed || version !== loadVersion || currentReviewAuthor() !== author)
        return;
      loaded = true;
      threads = next.threads.filter((thread) => thread.messages.length);
      if (status.textContent === getString("markdown-review-load-failed"))
        status.textContent = "";
      paintThreads();
      paintHistory();
      void loadHistory();
    } catch (error) {
      if (closed || version !== loadVersion) return;
      ztoolkit.log("Could not load slide review", error);
      status.textContent = getString("markdown-review-load-failed");
    }
  }

  function write(draft: Draft) {
    const author = currentReviewAuthor();
    if (!matchesReviewAuthor(draft.author, author))
      throw new Error(getString("markdown-review-account-draft"));
    assertReviewAuthor(author);
    const next: SaveSlideReviewDraft = {
      ...draft.target,
      expectedRevision: draft.revision,
      allowPrevious: true,
      body: draft.body.trim(),
    };
    return slidesReview.saveDraft(itemID, next);
  }

  async function mutate(run: () => Promise<unknown>) {
    if (closed || pending || flushing || !editable() || updateAuthor()) return;
    const author = displayedAuthor;
    status.textContent = "";
    box.readOnly = true;
    save.disabled = cancel.disabled = true;
    pending = (async () => {
      try {
        await Promise.resolve().then(() => {
          assertReviewAuthor(author);
          return run();
        });
      } catch (error) {
        if (!closed) {
          ztoolkit.log("Could not save slide review", error);
          status.textContent = getString(
            error instanceof FeedbackAwaitingAcknowledgment
              ? "review-awaiting-acknowledgment"
              : "markdown-review-save-failed",
          );
        }
      } finally {
        pending = undefined;
        box.readOnly = !!flushing;
        save.disabled = cancel.disabled = !!flushing;
        if (!closed) await refresh();
      }
    })();
    paintThreads();
    await pending;
  }

  box.addEventListener("input", () => {
    if (updateAuthor()) {
      void refresh();
      return;
    }
    const draft = currentDraft();
    if (draft) draft.body = box.value;
  });

  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    const draft = currentDraft();
    if (draft?.body.trim())
      void mutate(async () => {
        await write(draft);
        drafts.delete(draft.author);
        paintDraft();
      });
  });

  async function flushDraft() {
    await pending;
    const unsaved = [...drafts.values()].filter((candidate) =>
      candidate.body.trim(),
    );
    if (!unsaved.length) return;
    const draft = currentDraft();
    if (unsaved.some((row) => row !== draft)) {
      panel.hidden = false;
      status.textContent = getString("markdown-review-account-draft");
      throw new Error(status.textContent);
    }
    if (!draft?.body.trim()) return;
    try {
      await write(draft);
      drafts.delete(draft.author);
      paintDraft();
    } catch (error) {
      panel.hidden = false;
      status.textContent = getString("markdown-review-save-failed");
      throw new Error(status.textContent, { cause: error });
    }
  }

  function flush() {
    if (flushing) return flushing;
    box.readOnly = true;
    save.disabled = cancel.disabled = true;
    flushing = flushDraft().finally(() => {
      flushing = undefined;
      box.readOnly = false;
      save.disabled = cancel.disabled = false;
      if (!closed) paintThreads();
    });
    if (!closed) paintThreads();
    return flushing;
  }

  const stop = slidesReview.subscribe(itemID, () => void refresh());
  const onFocus = () => {
    if (updateAuthor() || !loaded) void refresh();
  };
  win.addEventListener("focus", onFocus);
  panel.addEventListener("focusin", onFocus);
  void refresh();

  return {
    start,
    refresh,
    locationChanged: paintThreads,
    needsSave: () =>
      !!pending || [...drafts.values()].some(({ body }) => !!body.trim()),
    flush,
    isBusy: () => !!pending || !!flushing,
    async dispose() {
      if (closed) return;
      closed = true;
      closeFiles?.();
      stop();
      win.removeEventListener("focus", onFocus);
      panel.removeEventListener("focusin", onFocus);
      await flush();
    },
  };
}
