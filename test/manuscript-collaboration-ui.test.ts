import { reviewRevision } from "../src/modules/markdown/review-model.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undoDepth } from "@codemirror/commands";
import { createFakeZotero } from "../packages/fake-zotero/dist/index.js";
import { writeAgentPointers } from "../src/modules/agent-pointer-settings.ts";
import {
  publishAgentEdit,
  publishAgentStatus,
  beginAgentEditCommit,
  clearAgentEdits,
  withdrawAgentEdit,
} from "../src/modules/agent-edit-activity.ts";
import {
  agentNavigation,
  reportAgentInput,
  agentCommittedDecorations,
  showAgentRange,
  showAgentDraft,
  agentDraftDecorations,
} from "../src/editor/agent-draft.ts";
import { mountMarkdownAgentDraft } from "../src/modules/markdown/agent-draft-view.ts";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core.ts";
import {
  showSuggestions,
  suggestionDecorations,
} from "../src/editor/suggestion-widgets.ts";
import { mountCollaboration } from "../src/modules/markdown/collab-panel.ts";
import { collabService } from "../src/modules/markdown/collab-service.ts";
import { SaveCoordinator } from "../src/modules/markdown/save-coordinator.ts";
import type { CollabState } from "../src/modules/markdown/collab-model.ts";
import type { EditorSuggestionAction } from "../src/modules/markdown/editor-protocol.ts";
import { getString } from "../src/utils/locale.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function makeEditor(t: TestContext, doc: string, extensions: Extension) {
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
      doc,
      extensions,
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

  return view;
}

test("CodeMirror renders alternatives at their shared range and removes actions as soon as its text changes", async (t) => {
  const view = makeEditor(
    t,
    "Before\nOriginal text\nAfter",
    suggestionDecorations,
  );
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
  const statusBar = doc.createElement("footer");
  const suggestions = doc.createElement("div");
  const history = doc.createElement("details");
  history.open = true;
  panel.append(suggestions, history);
  doc.body.append(panel, statusBar);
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
  let confirmed = false;
  Object.defineProperty(win, "confirm", { value: () => confirmed });
  const changedText = "Original, edited immediately before switching mode.";
  const pendingChange = Promise.withResolvers<string>();
  const editor = {
    requestSnapshot: () => pendingChange.promise,
    setSuggestionRanges() {},
  };
  let persisted = "Original";
  const save = new SaveCoordinator({
    getSnapshot: async () => {
      const value = await editor.requestSnapshot();
      return { value, rev: save.currentRev };
    },
    write: async (value) => {
      persisted = value;
    },
  });
  let checkpointContent: string | undefined;
  const mode = t.mock.method(collabService, "setMode", async () => {
    checkpointContent = persisted;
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
    statusBar,
    suggestions,
    history,
    editor: () => editor,
    reveal: () => {},
    save: () => save.request(),
    open: () => {},
    isCurrent: () => true,
    isClosing: () => false,
  });
  t.after(async () => {
    ui.dispose();
    assert.equal(statusBar.childElementCount, 0);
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

  const [modeButton] = controls("markdown-collab-human", statusBar);
  assert.equal(
    modeButton.title,
    getString("markdown-collab-human-description"),
  );
  modeButton.click();
  assert.equal(persisted, "Original");
  assert.equal(mode.mock.callCount(), 0);
  confirmed = true;
  modeButton.click();
  await flush();
  // The iframe delivers its change after the click, before its snapshot reply.
  save.markChanged();
  pendingChange.resolve(changedText);
  await ui.flush();
  assert.equal(checkpointContent, changedText);
  assert.deepEqual(mode.mock.calls[0].arguments, [42, "auto"]);
  assert.deepEqual(controls("markdown-collab-auto", statusBar), [modeButton]);
  assert.equal(modeButton.title, getString("markdown-collab-auto-description"));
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

test("live Markdown drafts highlight edits and follow the latest change inside a sentence", (t) => {
  const quote = "树荫让街道变凉。 The blue umbrella 👩‍🔬 stays here.";
  const view = makeEditor(t, quote, [history(), agentDraftDecorations]);
  const show = (text: string, original = quote) =>
    view.dispatch({
      effects: showAgentDraft(view.state.doc, {
        from: 0,
        to: original.length,
        quote: original,
        text,
        label: "Editor",
        pointer: "cat",
      }),
    });
  const fragments = (selector: string) =>
    Array.from(view.dom.querySelectorAll(selector), (el) => el.textContent);
  const first = "树荫让街道变凉。 The red umbrella 👩‍💻 stays here.";
  show(first);
  assert.deepEqual(fragments(".zmd-agent-removed"), ["blue", "👩‍🔬"]);
  assert.deepEqual(fragments(".zmd-agent-draft-text ins"), ["red", "👩‍💻"]);
  const second = first.replace("街道", "街区");
  show(second);
  assert.deepEqual(fragments(".zmd-agent-draft-text"), [second]);
  assert.deepEqual(fragments(".zmd-agent-draft-text ins"), ["区", "red", "👩‍💻"]);
  const caret = view.dom.querySelector(".zmd-agent-draft-caret")!;
  assert.equal(caret.previousSibling?.textContent, "区");
  assert.ok(caret.querySelector('[data-agent-pointer="cat"]'));
  show("");
  assert.deepEqual(fragments(".zmd-agent-draft del"), [quote]);
  show("Added", "");
  show("Added text", "");
  assert.deepEqual(fragments(".zmd-agent-draft-change"), [" text"]);
  assert.equal(view.state.doc.toString(), quote);
  assert.equal(undoDepth(view.state), 0);
});

test("a late-opening Markdown window replays the current draft in CodeMirror and the reading view without editing the document", async (t) => {
  t.after(createFakeZotero().install());
  writeAgentPointers({ Editor: "cat" });
  const source = "2. 在第2页\n\nOriginal text\n\nAfter";
  const itemID = 9226;
  const owner = "live-markdown-test";
  const event = {
    kind: "markdown" as const,
    agent: "Editor",
    sessionId: "s1",
    expectedRevision: await reviewRevision(source),
    from: source.indexOf("Original"),
    to: source.indexOf("Original") + 8,
    quote: "Original",
    text: "Candidate",
    sequence: 1,
  };
  publishAgentEdit(itemID, event, owner);
  t.after(() => clearAgentEdits(owner));
  const view = makeEditor(t, source, [history(), agentDraftDecorations]);
  const doc = view.dom.ownerDocument;
  const highlights = new Map<string, Set<Range>>();
  Object.defineProperty(doc.defaultView!, "CSS", {
    value: Object.assign(doc.defaultView!.CSS, { highlights }),
    configurable: true,
  });
  Object.defineProperty(doc.defaultView!, "Highlight", {
    value: Set,
    configurable: true,
  });
  const markedText = () =>
    [...highlights.values()].flatMap((set) =>
      Array.from(set, (range) => range.toString()),
    );
  const preview = doc.createElement("div");
  const article = doc.createElement("article");
  article.className = "zotero-markdown-preview-inner";
  article.innerHTML = renderMarkdownCore(source, undefined, {
    reviewSourceLines: true,
  });
  preview.append(article);
  const status = doc.createElement("span");
  doc.body.append(preview, status);
  let located = -1;
  const passive: {
    from: number;
    to: number;
    follow: boolean;
    committed: boolean;
  }[] = [];
  let resolvePaint: (() => void) | undefined;
  const painted = () =>
    new Promise<void>((resolve) => {
      resolvePaint = resolve;
    });
  const firstPaint = painted();
  const surface = mountMarkdownAgentDraft(
    itemID,
    {
      getValue: () => view.state.doc.toString(),
      showAgentRange: (range) => {
        if (range) passive.push(range);
      },
      isComposing: () => false,
      revealPosition: (pos) => {
        located = pos;
      },
      setAgentDraft: (draft) => {
        view.dispatch({ effects: showAgentDraft(view.state.doc, draft) });
        resolvePaint?.();
      },
    },
    preview,
    status,
    { before: preview, isDirty: () => false, openQuestion: () => {} },
  );
  t.after(() => surface.dispose());
  await firstPaint;
  const capsule = doc.querySelector<HTMLElement>(".zmd-agent-presence")!;
  const follow = capsule.querySelector<HTMLButtonElement>(
    '[data-action="follow"]',
  )!;
  assert.equal(capsule.dataset.state, "working");
  assert.equal(passive.length, 0);
  follow.click();
  assert.equal(passive.at(-1)?.follow, true);
  assert.equal(located, -1);
  const badge = status.previousElementSibling as HTMLButtonElement;
  assert.equal(badge.hidden, false);
  badge.click();
  assert.equal(located, event.from);
  assert.equal(
    view.dom.querySelector(".zmd-agent-range")?.textContent,
    event.quote,
  );
  assert.equal(
    view.dom.querySelector(".zmd-agent-draft-text")?.textContent,
    "Candidate",
  );
  surface.showPreview(source);
  assert.deepEqual(markedText(), ["Original"]);
  assert.equal(
    article.querySelector(".zmd-agent-range")?.textContent,
    "Original text",
  );
  const card = article.querySelector(".zmd-agent-draft")!;
  assert.equal(card.previousElementSibling?.textContent, "Original text");
  const pointers = () =>
    [view.dom, article, capsule].map((area) =>
      area
        .querySelector("svg[data-agent-pointer]")
        ?.getAttribute("data-agent-pointer"),
    );
  assert.deepEqual(pointers(), ["cat", "cat", "cat"]);
  const focus = doc.activeElement;
  const ranges = passive.length;
  for (const pointer of ["none", "owl"] as const) {
    const changed = painted();
    writeAgentPointers({ Editor: pointer });
    await changed;
    assert.deepEqual(
      pointers(),
      Array(3).fill(pointer === "none" ? undefined : pointer),
    );
    assert.equal(doc.activeElement, focus);
    assert.equal(passive.length, ranges);
  }
  const next = painted();
  publishAgentEdit(
    itemID,
    { ...event, text: "<i>Candidate extended</i>", sequence: 2 },
    owner,
  );
  await next;
  assert.equal(article.querySelector(".zmd-agent-draft"), card);
  assert.equal(
    card.querySelector(".zmd-agent-draft-text")?.textContent,
    "<i>Candidate extended</i>",
  );
  assert.equal(card.querySelector("i"), null);
  assert.equal(view.state.doc.toString(), source);
  assert.equal(undoDepth(view.state), 0);
  // Selection in another Zotero panel leaves the reading surface available.
  const other = doc.createElement("div");
  other.textContent = "Library selection";
  doc.body.append(other);
  const selection = doc.getSelection()!;
  const range = doc.createRange();
  range.selectNodeContents(other);
  selection.removeAllRanges();
  selection.addRange(range);
  doc.dispatchEvent(new doc.defaultView!.Event("selectionchange"));
  assert.equal(follow.disabled, false);
  selection.removeAllRanges();
  withdrawAgentEdit(itemID, { ...event, sequence: 3 }, owner);
  assert.deepEqual(markedText(), []);
  assert.equal(badge.hidden, true);
  assert.deepEqual(pointers(), [undefined, undefined, undefined]);
  assert.equal(article.querySelector(".zmd-agent-draft"), null);
  assert.equal(view.dom.querySelector(".zmd-agent-range"), null);

  const third = painted();
  // A list marker is invisible in the reading DOM. Don't strike out the page number.
  publishAgentEdit(
    itemID,
    { ...event, sequence: 4, from: 0, to: 1, quote: "2", text: "3" },
    owner,
  );
  await third;
  assert.equal(
    article.querySelector(".zmd-agent-draft-text")?.textContent,
    "3",
  );
  assert.deepEqual(markedText(), []);
  view.dispatch({ changes: { from: source.length, insert: "!" } });
  assert.equal(view.dom.querySelector(".zmd-agent-draft"), null);
  surface.contentChanged();
  publishAgentEdit(itemID, { ...event, sequence: 5 }, owner);
  // The range still matches, but the full document revision is now different.
  await reviewRevision(source + "!");
  await flush();
  assert.equal(badge.hidden, true);
  assert.equal(article.querySelector(".zmd-agent-draft"), null);
  assert.equal(view.state.doc.toString(), source + "!");
  surface.showPreview(null);
  const revision = await reviewRevision(source + "!");
  publishAgentStatus(
    itemID,
    {
      agent: event.agent,
      sessionId: event.sessionId,
      sequence: 6,
      state: "working",
      expectedRevision: revision,
      title: "<b>步骤</b>",
      progress: 70,
    },
    owner,
  );
  assert.ok(capsule.textContent?.includes("<b>步骤</b>"));
  assert.equal(capsule.querySelector("b"), null);
  assert.match(capsule.textContent!, /70%/);
  const finish = beginAgentEditCommit(
    itemID,
    {
      agent: event.agent,
      sessionId: event.sessionId,
      expectedRevision: revision,
    },
    owner,
  );
  finish(revision, { from: 0, to: 3 });
  await flush();
  await reviewRevision(source + "!");
  await flush();
  assert.equal(capsule.dataset.state, "done");
  assert.deepEqual(passive.at(-1), {
    from: 0,
    to: 3,
    follow: false,
    committed: true,
  });
  capsule.querySelector<HTMLButtonElement>('[data-action="dismiss"]')!.click();
  assert.equal(capsule.hidden, true);
});

test("committed Markdown highlights exactly the new text, expires, and leaves selection and undo intact", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = makeEditor(t, "old, verified phrase, rest", [
    history(),
    agentCommittedDecorations,
  ]);
  const initial = view.state.selection.toJSON();
  showAgentRange(view, { from: 5, to: 20, committed: true, follow: false });
  assert.equal(
    view.dom.querySelector(".zmd-agent-updated")?.textContent,
    "verified phrase",
  );
  assert.deepEqual(view.state.selection.toJSON(), initial);
  assert.equal(undoDepth(view.state), 0);
  t.mock.timers.tick(1500);
  assert.equal(view.dom.querySelector(".zmd-agent-updated"), null);
  view.dispatch({ selection: { anchor: 0, head: 3 } });
  showAgentRange(view, { from: 5, to: 20, committed: true, follow: true });
  assert.equal(view.dom.querySelector(".zmd-agent-updated"), null);
  assert.equal(view.state.selection.main.to, 3);
});

test("a Markdown session retains follow or explicit pause across intermediate commits", async (t) => {
  const source = "original",
    revision = await reviewRevision(source);
  const view = makeEditor(t, source, []),
    doc = view.dom.ownerDocument;
  const region = doc.createElement("div"),
    anchor = doc.createElement("span");
  doc.body.append(region, anchor);
  const item = 99351,
    owner = "follow-across-commit";
  const session = {
    sessionId: "one",
    agent: "Writer",
    expectedRevision: revision,
  };
  let shown: string | null = null;
  const surface = mountMarkdownAgentDraft(
    item,
    {
      getValue: () => source,
      isComposing: () => false,
      revealPosition: () => {},
      showAgentRange: () => {},
      setAgentDraft: (draft) => {
        shown = draft?.text ?? null;
      },
    },
    region,
    anchor,
    { before: region, isDirty: () => false, openQuestion: () => {} },
  );
  t.after(() => {
    surface.dispose();
    clearAgentEdits(owner);
  });
  const draft = async (sequence: number) => {
    publishAgentEdit(
      item,
      {
        ...session,
        kind: "markdown",
        sequence,
        from: 0,
        to: 8,
        quote: source,
        text: "v" + sequence,
      },
      owner,
    );
    await reviewRevision(source);
    await flush();
  };
  await draft(1);
  const follow = doc.querySelector<HTMLButtonElement>(
      '[data-action="follow"]',
    )!,
    pause = doc.querySelector<HTMLButtonElement>('[data-action="pause"]')!;
  follow.click();
  beginAgentEditCommit(item, session, owner)(revision);
  await draft(2);
  assert.equal(follow.getAttribute("aria-pressed"), "true");
  pause.click();
  beginAgentEditCommit(item, session, owner)(revision);
  await draft(3);
  assert.equal(shown, null);
  pause.click();
  await reviewRevision(source);
  await flush();
  assert.equal(shown, "v3");
});

test("an ordinary pointer click leaves Markdown preview available, while selecting text interrupts follow", (t) => {
  const activity: boolean[] = [];
  const view = makeEditor(t, "select text", [
    agentNavigation,
    reportAgentInput.of((active) => activity.push(active)),
  ]);
  const win = view.dom.ownerDocument.defaultView!;
  view.contentDOM.dispatchEvent(
    new win.PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 4,
      clientY: 4,
    }),
  );
  win.dispatchEvent(
    new win.PointerEvent("pointerup", { button: 0, clientX: 4, clientY: 4 }),
  );
  assert.deepEqual(activity, []);
  view.dispatch({ selection: { anchor: 0, head: 6 } });
  assert.deepEqual(activity, [true]);
});

test("an edit which removes the commit mark cancels its outstanding timer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let transactions = 0;
  const view = makeEditor(t, "a phrase", [
    agentCommittedDecorations,
    EditorView.updateListener.of(
      (update) => (transactions += update.transactions.length),
    ),
  ]);
  showAgentRange(view, { from: 0, to: 1, committed: true, follow: false });
  view.dispatch({ changes: { from: 0, to: 1, insert: "b" } });
  const after = transactions;
  t.mock.timers.tick(1500);
  assert.equal(transactions, after);
});
