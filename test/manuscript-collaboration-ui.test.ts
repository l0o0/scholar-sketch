import { reviewRevision } from "../src/modules/markdown/review-model.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  showSuggestions,
  suggestionDecorations,
} from "../src/editor/suggestion-widgets.ts";
import { mountCollaboration } from "../src/modules/markdown/collab-panel.ts";
import { collabService } from "../src/modules/markdown/collab-service.ts";
import type { CollabState } from "../src/modules/markdown/collab-model.ts";
import type { EditorSuggestionAction } from "../src/modules/markdown/editor-protocol.ts";
import { getString } from "../src/utils/locale.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("CodeMirror renders alternatives at their shared range and removes actions as soon as its text changes", async (t) => {
  const win = new Window();
  const globals = Object.entries({
    window: win,
    document: win.document,
    MutationObserver: win.MutationObserver,
  });
  const old = globals.map(
    ([key]) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  for (const [key, value] of globals)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  const view = new EditorView({
    parent: win.document.body as unknown as HTMLElement,
    state: EditorState.create({
      doc: "Before\nOriginal text\nAfter",
      extensions: suggestionDecorations,
    }),
  });
  t.after(async () => {
    view.destroy();
    await win.happyDOM.close();
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  const actions: EditorSuggestionAction[] = [];
  view.dispatch({
    effects: showSuggestions(
      view.state.doc,
      [
        {
          from: 7,
          to: 15,
          before: "Original",
          id: "proposal",
          label: "Suggested edit",
          editable: true,
          acceptLabel: "Accept",
          rejectLabel: "Reject",
          candidates: [
            { id: "one", replacement: "Short", reason: "Brevity", warning: "" },
            {
              id: "two",
              replacement: "<b>Supported</b>",
              reason: "Evidence",
              warning: "Missing @zotero-ABC",
            },
          ],
        },
      ],
      (action) => actions.push(action),
    ),
  });
  const marked = view.dom.querySelector(".zmd-suggestion-range");
  assert.equal(marked?.textContent, "Original");
  const inline = view.dom.querySelector<HTMLDetailsElement>(
    ".zmd-suggestion-widget",
  )!;
  assert.equal(inline.previousElementSibling?.textContent, "Original text");
  inline.open = true;
  const candidates = inline.querySelectorAll("section");
  assert.equal(candidates.length, 2);
  assert.equal(
    candidates[1].querySelector(".zmd-suggestion-warning")?.textContent,
    "Missing @zotero-ABC",
  );
  assert.ok(candidates[1].textContent?.includes("<b>Supported</b>"));
  assert.equal(candidates[1].querySelector("b"), null);
  candidates[1].querySelector("button")!.click();
  assert.deepEqual(actions, [
    { action: "accept", suggestionID: "proposal", candidateID: "two" },
  ]);
  assert.equal(view.state.doc.toString(), "Before\nOriginal text\nAfter");
  view.dispatch({ changes: { from: 7, to: 15, insert: "Edited" } });
  assert.equal(view.dom.querySelector(".zmd-suggestion-widget"), null);
});

test("review controls show the missing-citation warning, separate candidates, an expired range, and session history", async (t) => {
  const win = new Window();
  const doc = win.document as unknown as Document;
  const panel = doc.createElement("aside");
  const toggle = doc.createElement("button");
  const suggestions = doc.createElement("div");
  const history = doc.createElement("details");
  history.open = true;
  panel.append(suggestions, history);
  doc.body.append(toggle, panel);
  const source = {
    agent: "Agent",
    sessionId: "session-42",
    at: "2026-12-01T14:30:00Z",
  };
  const anchor = {
    from: 0,
    to: 8,
    quote: "Original",
    heading: "",
    prefix: "",
    suffix: "",
  };
  const state: CollabState = {
    mode: "human",
    suggestions: [
      {
        id: "proposal",
        source,
        anchor,
        baseRevision: "revision",
        feedbackIds: [],
        status: "pending",
        range: { from: 0, to: 8 },
        stale: false,
        candidates: [
          {
            id: "one",
            assets: [],
            replacement: "Revised",
            reason: "Clarity",
            status: "pending",
            citations: [],
          },
          {
            id: "two",
            assets: [],
            replacement: "Evidence [@zotero-ABCD]",
            reason: "Detail",
            status: "pending",
            citations: [{ id: "zotero-ABCD", exists: false }],
          },
        ],
      },
    ],
    contributions: [
      {
        id: "write",
        anchor,
        before: "Earlier",
        replacement: "Original",
        source,
        feedbackIds: [],
        kind: "direct",
        reverted: false,
        beforeRevision: "before",
        afterRevision: "after",
        range: { from: 0, to: 8 },
        stale: false,
      },
    ],
    summaries: [{ source, body: "Reviewed this paragraph." }],
  };
  t.mock.method(collabService, "getState", async () => state);
  Object.defineProperty(win, "confirm", { value: () => true });
  const mode = t.mock.method(collabService, "setMode", async () => {
    assert.equal(saved, true);
    state.mode = "auto";
    state.checkpoint = { revision: "protected", at: source.at };
  });
  const accept = t.mock.method(
    collabService,
    "acceptCandidate",
    async () => {},
  );
  const reject = t.mock.method(
    collabService,
    "rejectCandidate",
    async () => {},
  );
  const revert = t.mock.method(
    collabService,
    "revertContribution",
    async () => {},
  );
  let saved = false;
  const restore = t.mock.method(
    collabService,
    "restoreCheckpoint",
    async () => {},
  );
  const ui = mountCollaboration({
    item: { id: 42, parentItem: false } as Zotero.Item,
    initialContent: "Original",
    sourceID: "tab:42",
    editable: true,
    toggle,
    suggestions,
    history,
    editor: () => undefined,
    reveal: () => {},
    save: async () => {
      saved = true;
    },
    open: () => {},
    isCurrent: () => true,
    isClosing: () => false,
  });
  t.after(async () => {
    ui.dispose();
    await win.happyDOM.close();
  });
  await ui.refresh();
  assert.equal(suggestions.querySelectorAll("article section").length, 2);
  assert.ok(suggestions.querySelector(".zmd-suggestion-warning"));
  const controls = (
    label: Parameters<typeof getString>[0],
    root: ParentNode = doc,
  ) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>("button")).filter(
      (button) => button.textContent === getString(label),
    );
  controls("markdown-collab-accept", suggestions)[0].click();
  await flush();
  assert.deepEqual(accept.mock.calls[0].arguments, [
    42,
    "proposal",
    "one",
    "tab:42",
  ]);
  state.suggestions[0].stale = true;
  state.suggestions[0].range = null;
  await ui.refresh();
  assert.ok(
    suggestions.textContent?.includes(getString("markdown-collab-expired")),
  );
  assert.ok(
    controls("markdown-collab-accept", suggestions).every(
      ({ disabled }) => disabled,
    ),
  );
  controls("markdown-collab-reject", suggestions)[1].click();
  await flush();
  assert.deepEqual(reject.mock.calls[0].arguments, [42, "proposal", "two"]);

  controls("markdown-collab-human")[0].click();
  await flush();
  assert.deepEqual(mode.mock.calls[0].arguments, [42, "auto"]);
  assert.equal(controls("markdown-collab-auto").length, 1);
  assert.equal(history.querySelector("code")?.textContent, "session-42");
  assert.ok(history.textContent?.includes("Reviewed this paragraph."));
  controls("markdown-collab-revert", history)[0].click();
  await ui.flush();
  assert.deepEqual(revert.mock.calls[0].arguments, [42, "write", "tab:42"]);
  controls("markdown-collab-restore", history)[0].click();
  await ui.flush();
  assert.deepEqual(restore.mock.calls[0].arguments, [
    42,
    await reviewRevision("Original"),
    "tab:42",
    "protected",
  ]);
});
