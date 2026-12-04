import { createSuggestionDiff } from "../../editor/suggestion-diff";
import { getString } from "../../utils/locale";
import { createSessionRecordButton } from "../source-history";
import { collabService } from "./collab-service";
import type { MarkdownEditorHandle } from "./editor";
import { reviewRevision } from "./review-model";
import type {
  EditorSuggestionAction,
  EditorSuggestionRange,
} from "./editor-protocol";

type State = Awaited<ReturnType<typeof collabService.getState>>;
type Mode = State["mode"];

export function mountCollaboration(options: {
  item: Zotero.Item;
  initialContent: string;
  sourceID: string;
  editable: boolean;
  statusBar: HTMLElement;
  suggestions: HTMLElement;
  history: HTMLDetailsElement;
  editor():
    | Pick<MarkdownEditorHandle, "requestSnapshot" | "setSuggestionRanges">
    | undefined;
  reveal(position: number): void;
  save(): Promise<void>;
  open(): void;
  isCurrent(): boolean;
  isClosing(): boolean;
}) {
  const { item, statusBar, suggestions, history, editable, sourceID } = options;
  const itemID = item.id;
  const doc = statusBar.ownerDocument;
  const win = doc.defaultView!;
  const canAct = () => options.isCurrent() && !options.isClosing() && editable;
  let content = options.initialContent.replace(/\r\n?/g, "\n");
  let state: State | undefined;
  let locatedContent: string | undefined;
  let pending: Promise<void> | undefined;
  let loading = 0;
  let refreshing = false;
  let timer: number | undefined;
  const openGroups = new Set<string>();
  const status = element("p");
  status.setAttribute("role", "status");
  suggestions.before(status);
  const historyList = element("div");
  const tools = element("div");
  tools.className = "zmd-collab-byline";
  const isCurrent = () => options.isCurrent() && !options.isClosing();
  const attach = createSessionRecordButton(doc, item, status, isCurrent);
  if (attach) tools.append(attach);
  const exportAttribution = button(getString("source-history-export"), () => {
    if (!isCurrent() || exportAttribution.disabled) return;
    exportAttribution.disabled = true;
    void (async () => {
      const destination = await new ztoolkit.FilePicker(
        getString("source-history-export"),
        "save",
        [],
        "ai-attribution.json",
        win,
      ).open();
      if (!destination || !isCurrent()) return;
      await collabService.exportAttribution(itemID, destination, () => {
        if (!isCurrent()) throw new Error("Manuscript view closed");
      });
      if (isCurrent())
        status.textContent = getString("source-history-exported");
    })()
      .catch((error) => {
        if (isCurrent()) {
          ztoolkit.log("Export AI attribution history", error);
          status.textContent = getString("source-history-export-failed");
        }
      })
      .finally(() => {
        if (isCurrent()) exportAttribution.disabled = false;
      });
  });
  exportAttribution.hidden = true;
  tools.append(exportAttribution);
  history.append(tools, historyList);
  history.hidden = true;
  const onHistoryToggle = () => {
    if (history.open) void refresh();
  };
  history.addEventListener("toggle", onHistoryToggle);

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

  function button(label: string, run: () => void) {
    const control = element("button", label);
    control.type = "button";
    control.addEventListener("click", run);
    return control;
  }

  const switchMode = button(getString("markdown-collab-mode"), () => {
    if (!state || pending || !canAct()) return;
    const next: Mode = state.mode === "human" ? "auto" : "human";
    if (
      next === "auto" &&
      !win.confirm(getString("markdown-collab-enable-auto"))
    )
      return;
    act(async () => {
      if (next === "auto") {
        // The iframe may have changed before the host's save queue sees the edit.
        await options.editor()?.requestSnapshot();
        if (!canAct()) return;
        await options.save();
      }
      if (canAct()) await collabService.setMode(itemID, next);
    });
  });
  switchMode.className = "zmd-collab-mode";
  switchMode.disabled = true;
  statusBar.append(switchMode);

  function act(run: () => Promise<unknown>) {
    if (pending || !canAct()) return;
    status.textContent = "";
    pending = (async () => {
      try {
        await Promise.resolve().then(run);
      } catch (error) {
        failure("markdown-collab-action-failed", error);
      } finally {
        pending = undefined;
        if (options.isCurrent()) await refresh();
      }
    })();
    syncControls();
  }

  function failure(
    label: "markdown-collab-action-failed" | "markdown-collab-load-failed",
    error: unknown,
  ) {
    if (!options.isCurrent()) return;
    ztoolkit.log("Markdown collaboration", error);
    status.textContent = getString(label);
    options.open();
  }

  function suggestionAction({
    suggestionID,
    candidateID,
    action,
  }: EditorSuggestionAction) {
    // The domain operation independently validates the live range and performs
    // the cross-surface transaction. This check also protects delayed UI actions.
    const row = state?.suggestions.find((entry) => entry.id === suggestionID);
    if (
      locatedContent !== content ||
      !row ||
      row.status !== "pending" ||
      (row.stale && action === "accept")
    )
      return;
    act(() =>
      action === "accept"
        ? collabService.acceptCandidate(
            itemID,
            suggestionID,
            candidateID,
            sourceID,
          )
        : collabService.rejectCandidate(itemID, suggestionID, candidateID),
    );
  }

  function syncControls() {
    switchMode.disabled = !state || !canAct() || !!pending;
    for (const container of [suggestions, historyList]) {
      for (const control of container.querySelectorAll<HTMLButtonElement>(
        "button[data-collab-write]",
      ))
        control.disabled =
          !!pending ||
          !canAct() ||
          locatedContent !== content ||
          control.dataset.stale === "true";
    }
    paint();
  }

  function actionButton(label: string, run: () => void, stale = false) {
    const control = button(label, run);
    control.dataset.collabWrite = "";
    control.dataset.stale = String(stale);
    control.disabled =
      !canAct() || !!pending || stale || locatedContent !== content;
    return control;
  }

  function candidateDisplay(
    candidate: State["suggestions"][number]["candidates"][number],
  ) {
    const missing = candidate.citations
      .filter(({ exists }) => !exists)
      .map(({ id }) => id);
    return {
      id: candidate.id,
      reason: candidate.reason,
      replacement: candidate.replacement,
      warning: missing.length
        ? getString("markdown-collab-missing-citations", {
            args: { ids: missing.join(", ") },
          })
        : "",
    };
  }

  function paint() {
    const ranges: EditorSuggestionRange[] = [];
    if (state && locatedContent === content) {
      for (const suggestion of state.suggestions) {
        if (
          suggestion.status !== "pending" ||
          suggestion.stale ||
          !suggestion.range
        )
          continue;
        const candidates = suggestion.candidates.filter(
          ({ status }) => status === "pending",
        );
        if (!candidates.length) continue;
        ranges.push({
          ...suggestion.range,
          id: suggestion.id,
          before: suggestion.anchor.quote,
          label: getString("markdown-collab-suggestion"),
          editable: canAct() && !pending,
          acceptLabel: getString("markdown-collab-accept"),
          rejectLabel: getString("markdown-collab-reject"),
          candidates: candidates.map(candidateDisplay),
        });
      }
    }
    options.editor()?.setSuggestionRanges(ranges);
  }

  function render() {
    if (!state) return;
    const currentMode = getString(
      state.mode === "human" ? "markdown-collab-human" : "markdown-collab-auto",
    );
    switchMode.textContent = currentMode;
    switchMode.setAttribute(
      "aria-label",
      getString("markdown-collab-mode-label", { args: { mode: currentMode } }),
    );
    switchMode.title = getString(
      state.mode === "human"
        ? "markdown-collab-human-description"
        : "markdown-collab-auto-description",
    );
    const cards = state.suggestions
      .filter(({ status }) => status === "pending")
      .map((suggestion) => {
        const card = element("article");
        card.className = "zmd-collab-card";
        const { range, stale } = suggestion;
        card.append(
          element(
            "strong",
            getString(
              stale ? "markdown-collab-expired" : "markdown-collab-suggestion",
            ),
          ),
        );
        appendSource(card, suggestion.source);
        if (range && !stale)
          card.append(
            button(getString("markdown-review-locate"), () =>
              options.reveal(range.from),
            ),
          );
        appendFeedback(card, suggestion.feedbackIds);
        for (const candidate of suggestion.candidates.filter(
          ({ status }) => status === "pending",
        )) {
          const entry = element("section");
          const { reason, warning, replacement } = candidateDisplay(candidate);
          entry.append(
            createSuggestionDiff(doc, suggestion.anchor.quote, replacement),
            element("p", reason),
          );
          if (warning) {
            const message = element("p", warning);
            message.className = "zmd-suggestion-warning";
            entry.append(message);
          }
          if (editable) {
            const controls = element("footer");
            controls.append(
              actionButton(
                getString("markdown-collab-accept"),
                () =>
                  suggestionAction({
                    suggestionID: suggestion.id,
                    candidateID: candidate.id,
                    action: "accept",
                  }),
                stale,
              ),
              actionButton(getString("markdown-collab-reject"), () =>
                suggestionAction({
                  suggestionID: suggestion.id,
                  candidateID: candidate.id,
                  action: "reject",
                }),
              ),
            );
            entry.append(controls);
          }
          card.append(entry);
        }
        return card;
      });
    suggestions.replaceChildren(...cards);
    exportAttribution.hidden = !state.origin && !state.contributions.length;
    history.hidden =
      !state.checkpoint &&
      !state.origin &&
      !state.contributions.length &&
      !state.summaries.length &&
      !state.suggestions.length &&
      !attach;
    if (history.open) renderHistory(state);
    syncControls();
  }

  function appendSource(
    row: HTMLElement,
    source: State["suggestions"][number]["source"],
  ) {
    const date = element("time", new Date(source.at).toLocaleString());
    date.dateTime = source.at;
    const caption = element(
      "small",
      [source.agent, source.model].filter(Boolean).join(" · "),
    );
    const byline = element("div");
    byline.className = "zmd-collab-byline";
    byline.append(caption, date);
    row.append(byline);
  }

  function appendFeedback(row: HTMLElement, ids: string[]) {
    for (const id of ids) {
      row.append(
        button(getString("markdown-collab-feedback"), () => {
          const thread = Array.from(
            row
              .closest("aside")
              ?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [],
          ).find((candidate) => candidate.dataset.messageId === id);
          thread?.scrollIntoView({ block: "nearest" });
          thread
            ?.closest<HTMLElement>("article")
            ?.focus({ preventScroll: true });
        }),
      );
    }
  }

  function renderHistory({
    checkpoint,
    origin,
    contributions,
    summaries,
    suggestions: proposals,
  }: State) {
    const groups = new Map<string, HTMLDetailsElement>();
    const nodes: HTMLElement[] = [];
    function group(source: State["suggestions"][number]["source"]) {
      const key = JSON.stringify([source.agent, source.sessionId]);
      const existing = groups.get(key);
      if (existing) return existing;
      const details = element("details");
      details.open = openGroups.has(key);
      details.addEventListener("toggle", () => {
        if (details.open) openGroups.add(key);
        else openGroups.delete(key);
      });
      const title = element("summary", source.agent);
      title.append(
        doc.createTextNode(" · "),
        element("code", source.sessionId),
      );
      details.append(title);
      const copy = button(getString("markdown-review-copy-session"), () => {
        try {
          new ztoolkit.Clipboard()
            .addText(source.sessionId, "text/unicode")
            .copy();
          status.textContent = getString("markdown-review-session-copied");
        } catch (error) {
          ztoolkit.log("Copy Markdown collaboration session", error);
          status.textContent = getString("markdown-review-session-copy-failed");
        }
      });
      const session = element("div");
      session.className = "zmd-collab-byline";
      session.append(copy);
      details.append(session);
      groups.set(key, details);
      return details;
    }
    const checkpointRow = checkpoint && element("section");
    if (checkpoint && checkpointRow) {
      checkpointRow.className = "zmd-collab-card";
      checkpointRow.append(
        element("strong", getString("markdown-collab-checkpoint")),
        element("p", new Date(checkpoint.at).toLocaleString()),
      );
      if (editable)
        checkpointRow.append(
          actionButton(getString("markdown-collab-restore"), () => {
            const expectedContent = content;
            if (!win.confirm(getString("markdown-collab-restore-confirm")))
              return;
            act(async () => {
              const revision = await reviewRevision(expectedContent);
              if (canAct())
                await collabService.restoreCheckpoint(
                  itemID,
                  revision,
                  sourceID,
                  checkpoint.revision,
                );
            });
          }),
        );
      nodes.push(checkpointRow);
    }
    if (origin) {
      const row = element("section");
      row.className = "zmd-collab-card";
      row.append(element("strong", getString("markdown-collab-created")));
      appendSource(row, origin);
      group(origin).append(row);
    }
    for (const contribution of contributions) {
      const row = element("section");
      row.className = "zmd-collab-card";
      const label = contribution.reverted
        ? "markdown-collab-reverted"
        : contribution.stale
          ? "markdown-collab-expired"
          : contribution.kind === "direct"
            ? "markdown-collab-direct"
            : "markdown-collab-accepted";
      row.append(
        element("strong", getString(label)),
        createSuggestionDiff(
          doc,
          contribution.before,
          contribution.replacement,
        ),
      );
      appendSource(row, contribution.source);
      appendFeedback(row, contribution.feedbackIds);
      const range = contribution.range;
      if (range && !contribution.stale)
        row.append(
          button(getString("markdown-review-locate"), () =>
            options.reveal(range.from),
          ),
        );
      if (editable && !contribution.reverted)
        row.append(
          actionButton(
            getString("markdown-collab-revert"),
            () =>
              act(() =>
                collabService.revertContribution(
                  itemID,
                  contribution.id,
                  sourceID,
                ),
              ),
            contribution.stale,
          ),
        );
      group(contribution.source).append(row);
    }
    for (const proposal of proposals) {
      const row = element("section");
      row.className = "zmd-collab-card";
      const label =
        proposal.status === "pending"
          ? "markdown-collab-suggestion"
          : proposal.status === "accepted"
            ? "markdown-collab-accepted"
            : "markdown-collab-rejected";
      row.append(
        element("strong", getString(label)),
        element("p", proposal.anchor.quote),
      );
      appendSource(row, proposal.source);
      appendFeedback(row, proposal.feedbackIds);
      group(proposal.source).append(row);
    }
    for (const { source, body } of summaries) {
      const row = element("section");
      row.className = "zmd-collab-card";
      row.append(element("p", body));
      appendSource(row, source);
      group(source).append(row);
    }
    historyList.replaceChildren(...nodes, ...groups.values());
  }

  async function refresh() {
    if (!options.isCurrent() || options.isClosing()) return;
    const request = ++loading;
    refreshing = true;
    const requestedContent = content;
    try {
      const next = await collabService.getState(
        itemID,
        requestedContent,
        history.open,
      );
      if (
        !options.isCurrent() ||
        request !== loading ||
        requestedContent !== content
      )
        return;
      state = next;
      locatedContent = requestedContent;
      if (status.textContent === getString("markdown-collab-load-failed"))
        status.textContent = "";
      render();
    } catch (error) {
      if (request === loading) failure("markdown-collab-load-failed", error);
    } finally {
      if (request === loading) refreshing = false;
    }
  }

  function setContent(value: string) {
    const normalized = value.replace(/\r\n?/g, "\n");
    if (normalized === content) return;
    content = normalized;
    if (
      state &&
      !refreshing &&
      !state.suggestions.some(({ status }) => status === "pending") &&
      (!history.open || !state.contributions.some(({ reverted }) => !reverted))
    ) {
      locatedContent = content;
      return;
    }
    // The iframe clears widgets in the editing transaction. Disable sidebar
    // actions until the re-resolved proposal locations arrive as well.
    for (const container of [suggestions, history]) {
      for (const control of container.querySelectorAll<HTMLButtonElement>(
        "button[data-collab-write]",
      ))
        control.disabled = true;
    }
    win.clearTimeout(timer);
    timer = win.setTimeout(() => void refresh(), 160);
  }

  const stop = collabService.subscribe(itemID, () => void refresh());
  return {
    refresh,
    setContent,
    suggestionAction,
    async flush() {
      await pending;
    },
    dispose() {
      win.clearTimeout(timer);
      stop();
      history.removeEventListener("toggle", onHistoryToggle);
      switchMode.remove();
    },
  };
}
