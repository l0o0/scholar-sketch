import { initializeAutoDraft } from "../src/modules/markdown/collab-storage.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import {
  clearAgentEdits,
  publishAgentStatus,
} from "../src/modules/agent-edit-activity.ts";
import { mountMarkdownAgentDraft } from "../src/modules/markdown/agent-draft-view.ts";
import { mountMarkdownReview } from "../src/modules/markdown/review-sidebar.ts";
import type { MarkdownEditorHandle } from "../src/modules/markdown/editor.ts";
import { registerRangeEditSurface } from "../src/modules/markdown/collab-transaction.ts";
import { collabService } from "../src/modules/markdown/collab-service.ts";
import { acquireDeletedImageAssets } from "../src/modules/markdown/images/deleted-assets.ts";
import { persistMarkdownContent } from "../src/modules/markdown/persist.ts";
import { markdownApi } from "../src/modules/markdown/api.ts";
import {
  createReviewAnchor,
  locateReviewAnchor,
  reviewRevision,
} from "../src/modules/markdown/review-model.ts";
import { reviewService } from "../src/modules/markdown/review.ts";
import {
  sessionRegistry,
  type OpenSession,
} from "../src/modules/markdown/session-registry.ts";
import { SaveCoordinator } from "../src/modules/markdown/save-coordinator.ts";

const doc = "# Methods\n\nThe sample included twelve mice.\n";
const source = {
  agent: "Test Agent",
  sessionId: "test-session",
  at: "2026-12-01T08:00:00Z",
};

async function setup(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "markdown-review-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const storage = path.join(root, "storage");
  const file = path.join(storage, "Manuscript.md");
  const review = path.join(storage, "review", "markdown-review.json");
  await fs.mkdir(storage);
  await fs.writeFile(file, doc);
  let currentUser = 42;
  const prefs = new Map<string, unknown>();
  const library = { libraryType: "group", editable: true, filesEditable: true };
  let failUpload = false;
  let onReadSidecar: (() => Promise<void>) | undefined;
  let sequence = 0;
  let failWrite: ((target: string) => boolean) | undefined;
  let onWrite: ((target: string) => Promise<void>) | undefined;
  let title = "Manuscript.md";
  const item = {
    id: 1,
    libraryID: 5,
    key: "TESTNOTE",
    attachmentFilename: "Manuscript.md",
    attachmentContentType: "text/markdown",
    isEditable: () => library.editable,
    attachmentLinkMode: 0,
    attachmentSyncState: 2,
    isAttachment: () => true,
    isStoredFileAttachment: () => item.attachmentLinkMode < 2,
    getFilePathAsync: async () => file,
    getField: () => title,
    setField: (_key: string, value: string) => {
      title = value;
    },
    saveTx: async () => {
      if (failUpload) throw new Error("Could not mark attachment");
    },
  };
  const write = async (
    target: string,
    bytes: string | Uint8Array,
    options?: { tmpPath?: string },
  ) => {
    if (failWrite?.(target)) throw new Error("Simulated file write failure");
    await fs.writeFile(options?.tmpPath ?? target, bytes);
    if (options?.tmpPath) await fs.rename(options.tmpPath, target);
    await onWrite?.(target);
  };
  const globals = {
    PathUtils: {
      tempDir: root,
      join: path.join,
      parent: path.dirname,
      filename: path.basename,
    },
    IOUtils: {
      exists: async (target: string) =>
        fs.access(target).then(
          () => true,
          () => false,
        ),
      stat: async (target: string) => {
        const info = await fs.stat(target);
        return {
          size: info.size,
          type: info.isDirectory() ? "directory" : "regular",
          lastModified: info.mtimeMs,
        };
      },
      copy: fs.copyFile,
      createUniqueDirectory: (parent: string, prefix: string) =>
        fs.mkdtemp(path.join(parent, prefix)),
      read: (target: string) => fs.readFile(target),
      readUTF8: (target: string) => fs.readFile(target, "utf8"),
      getChildren: async (target: string) =>
        (await fs.readdir(target)).map((entry) => path.join(target, entry)),
      remove: (target: string, options?: { recursive?: boolean }) =>
        fs.rm(target, { force: true, recursive: options?.recursive ?? false }),
      createUniqueFile: async (dir: string, prefix: string) => {
        const target = path.join(dir, prefix + sequence++);
        await fs.writeFile(target, "", { flag: "wx" });
        return target;
      },
      move: async (from: string, to: string) => {
        await fs.link(from, to);
        await fs.unlink(from);
      },
      makeDirectory: (target: string) => fs.mkdir(target, { recursive: true }),
      write,
      writeUTF8: write,
      setModificationTime: async (target: string, time: number) =>
        fs.utimes(target, new Date(), new Date(time)),
    },
    Zotero: {
      Prefs: {
        get: (key: string) => prefs.get(key),
        set: (key: string, value: unknown) => prefs.set(key, value),
        clear: (key: string) => prefs.delete(key),
      },
      DataDirectory: { dir: root },
      Items: {
        get: (id: number) => (id === 1 ? item : false),
        getAsync: async (id: number) => (id === 1 ? item : false),
        getByLibraryAndKeyAsync: async () => false,
      },
      Libraries: { userLibraryID: 1, get: () => library },
      Groups: { getGroupIDFromLibraryID: () => 17 },
      Users: {
        getCurrentUserID: () => currentUser,
        getLocalUserKey: () => "LOCALKEY",
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        LINK_MODE_IMPORTED_URL: 1,
        LINK_MODE_LINKED_FILE: 2,
        LINK_MODE_LINKED_URL: 3,
        getStorageDirectory: () => ({ path: storage }),
      },
      File: {
        pathToFile: (target: string) => ({
          isSymlink: () =>
            lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ??
            false,
        }),
        getContentsAsync: async (target: string) => {
          if (target === review && onReadSidecar) {
            const replace = onReadSidecar;
            onReadSidecar = undefined;
            await replace();
          }
          return fs.readFile(target, "utf8");
        },
      },
    },
    ztoolkit: { log: () => {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const revision = await reviewRevision(doc);
  const from = doc.indexOf("twelve mice");
  const to = from + "twelve mice".length;
  const anchor = createReviewAnchor(doc, from, to)!;
  const draft = (body: string) =>
    reviewService.createDraft(1, { anchor, body, baseRevision: revision });
  const question = () =>
    markdownApi.postQuestion(1, {
      expectedRevision: revision,
      from,
      to,
      body: "How many mice?",
      source,
    });
  return {
    file,
    storage,
    review,
    from,
    to,
    afterWrite: (callback: typeof onWrite) => {
      onWrite = callback;
    },
    setWriteFailure: (fail?: (target: string) => boolean) => {
      failWrite = fail;
    },
    revision,
    draft,
    question,
    item,
    library,
    setUser: (id: number) => {
      currentUser = id;
    },
    setLinked: () => {
      item.attachmentLinkMode = 2;
    },
    setFailUpload: (fail: boolean) => {
      failUpload = fail;
    },
    beforeReviewHistoryCheck: (fn: () => Promise<void>) => {
      onReadSidecar = fn;
    },
  };
}

test("review anchors disambiguate repeated quotes, survive offsets, and show lost locations", () => {
  const original = "# First\n\nEarlier result.\n\n# Second\n\nFinal result.";
  const from = original.lastIndexOf("result");
  const anchor = createReviewAnchor(original, from, from + "result".length)!;
  const moved = "Intro\n\n" + original;
  assert.equal(anchor.heading, "Second");
  assert.deepEqual(locateReviewAnchor(moved, anchor), {
    from: from + 7,
    to: from + 13,
  });
  assert.equal(locateReviewAnchor("No matching text", anchor), null);
  assert.equal(
    locateReviewAnchor("result result", {
      ...anchor,
      prefix: "",
      suffix: "",
      heading: "",
    }),
    null,
  );
});

function mountReviewPanel(
  t: TestContext,
  item: Awaited<ReturnType<typeof setup>>["item"],
  setReviewRanges: (ranges: { from: number; to: number }[]) => void = () => {},
) {
  const win = new Window();
  const dom = win.document as unknown as Document;
  const tab = dom.createElement("button");
  const tabPanel = dom.createElement("div");
  tabPanel.hidden = true;
  const preview = dom.createElement("div");
  const statusBar = dom.createElement("footer");
  dom.body.append(tab, tabPanel, preview, statusBar);
  const panel = mountMarkdownReview({
    item: item as unknown as Zotero.Item,
    sourceID: "test-review-panel",
    initialContent: doc,
    panel: tabPanel,
    tab,
    open() {
      tabPanel.hidden = false;
      panel.shown();
    },
    statusBar,
    preview,
    editor: () =>
      ({
        setReviewRanges,
        setSuggestionRanges() {},
      }) as MarkdownEditorHandle,
    reveal() {},
    save: async () => {},
    openReference() {},
    isCurrent: () => true,
    isClosing: () => false,
  });
  t.after(async () => {
    panel.dispose();
    await win.happyDOM.close();
  });
  return { panel, dom, tabPanel, preview, statusBar };
}

test("a blocked agent question opens the review sidebar and focuses its matching thread", async (t) => {
  const f = await setup(t);
  const target = await f.question();
  const addQuestion = (from: number, to: number, sessionId: string) =>
    markdownApi.postQuestion(1, {
      expectedRevision: f.revision,
      from,
      to,
      body: "Another question",
      source: { ...source, sessionId },
    });
  await addQuestion(2, 9, source.sessionId);
  await addQuestion(f.from, f.to, "different-session");
  const { dom, tabPanel, panel, preview, statusBar } = mountReviewPanel(
    t,
    f.item,
  );
  let navigation: Promise<void> | undefined;
  const presence = mountMarkdownAgentDraft(
    1,
    {
      getValue: () => doc,
      setAgentDraft() {},
      showAgentRange() {},
      revealPosition() {},
      isComposing: () => false,
    },
    preview,
    statusBar,
    {
      before: preview,
      isDirty: () => false,
      openQuestion(status) {
        navigation = panel.openAgentQuestion(status);
      },
    },
  );
  t.after(() => {
    presence.dispose();
    clearAgentEdits("review-agent");
  });
  publishAgentStatus(
    1,
    {
      agent: source.agent,
      sessionId: source.sessionId,
      state: "blocked",
      kind: "question",
      sequence: 1,
      target: { from: f.from, to: f.to },
    },
    "review-agent",
  );
  const button = dom.querySelector<HTMLButtonElement>(
    '[data-action="question"]',
  )!;
  assert.equal(tabPanel.hidden, true);
  assert.equal(button.hidden, false);
  button.click();
  assert.ok(navigation);
  await navigation;
  assert.equal(tabPanel.hidden, false);
  assert.equal(dom.activeElement?.getAttribute("data-thread-id"), target.id);
});

test("undo restores a review anchor after its entire quote was deleted", async (t) => {
  const f = await setup(t);
  await f.question();
  let ranges: Array<{ from: number; to: number }> = [];
  const { panel } = mountReviewPanel(t, f.item, (next) => {
    ranges = next;
  });
  await panel.refresh();
  const original = { from: f.from, to: f.to };
  assert.deepEqual(ranges, [original]);
  panel.edited(doc.slice(0, f.from) + doc.slice(f.to), [
    { ...original, insert: "" },
  ]);
  assert.deepEqual(ranges, []);
  panel.edited(doc, [
    { from: f.from, to: f.from, insert: doc.slice(f.from, f.to) },
  ]);
  assert.deepEqual(ranges, [original]);
});

test("a matching quote in another section cannot inherit a rewritten sentence's review", () => {
  const both =
    "# Intervention\n\nResults were unchanged.\n\n# Placebo\n\nResults were unchanged.";
  const quote = "Results were unchanged.";
  const from = both.indexOf(quote);
  const anchor = createReviewAnchor(both, from, from + quote.length)!;
  assert.equal(
    locateReviewAnchor(
      both.replace(quote, "A difference was observed."),
      anchor,
    ),
    null,
  );
});

test("a sidecar replaced during protected review history is preserved and the draft can be retried", async (t) => {
  const f = await setup(t);
  const first = await f.draft("First comment");
  await reviewService.submit(1, first.id, first.messages[0].id);
  const replacement = JSON.stringify({ schemaVersion: 1, threads: [] });
  const next = await f.draft("Second comment");
  f.item.attachmentSyncState = 2;
  f.afterWrite(async (target) => {
    if (!target.includes(path.sep + "history" + path.sep)) return;
    f.afterWrite(undefined);
    await fs.writeFile(f.review, replacement);
  });
  await assert.rejects(reviewService.submit(1, next.id, next.messages[0].id), {
    code: "WRITE_CONFLICT",
  });
  assert.equal(await fs.readFile(f.review, "utf8"), replacement);
  assert.ok(
    (await reviewService.listLocal(1)).some(
      (thread) => thread.id === next.id && thread.messages[0].state === "draft",
    ),
  );
});

test("an external reply remains unpublished when the body changes during review history I/O", async (t) => {
  const f = await setup(t);
  const thread = await f.question();
  const prior = await fs.readFile(f.review, "utf8");
  f.beforeReviewHistoryCheck(() =>
    fs.writeFile(f.file, doc + "Human correction."),
  );
  await assert.rejects(
    markdownApi.replyThread(1, {
      threadId: thread.id,
      body: "Reply based on old text",
      source,
      expectedRevision: f.revision,
    }),
    { code: "WRITE_CONFLICT" },
  );
  assert.equal(await fs.readFile(f.review, "utf8"), prior);
  assert.ok((await fs.readFile(f.file, "utf8")).endsWith("Human correction."));
});

test("drafts remain per-user and private until each message is shared; withdrawal is reversible", async (t) => {
  const { draft, file, item, review, revision } = await setup(t);
  const thread = await draft("Check the sample count.");
  assert.equal((await markdownApi.getReviewBundle(1)).threads.length, 0);
  await assert.rejects(fs.access(review));
  assert.equal(
    (await reviewService.listLocal(1))[0].messages[0].state,
    "draft",
  );

  await reviewService.submit(1, thread.id, thread.messages[0].id);
  await reviewService.addDraft(1, thread.id, "Private follow-up");
  const shared = await markdownApi.getReviewBundle(1);
  assert.deepEqual(shared.target, {
    type: "markdown",
    library: { type: "group", groupID: 17 },
    key: "TESTNOTE",
  });
  assert.equal(item.attachmentSyncState, "to_upload");
  assert.equal(shared.revision, revision);
  assert.deepEqual(
    shared.threads[0].messages.map(({ body }) => body),
    ["Check the sample count."],
  );
  assert.deepEqual(
    (await reviewService.exportSubmitted(1, [thread.id])).threads,
    shared.threads,
  );
  await markdownApi.replyThread(1, {
    expectedRevision: revision,
    threadId: thread.id,
    body: "Cite the spreadsheet.",
    source,
  });
  await reviewService.withdraw(1, thread.id, thread.messages[0].id);
  assert.deepEqual(
    (await markdownApi.getReviewBundle(1)).threads[0].messages.map(
      ({ body }) => body,
    ),
    ["Cite the spreadsheet."],
  );
  assert.deepEqual(
    new Set(
      (await reviewService.listLocal(1))[0].messages.map(({ body }) => body),
    ),
    new Set([
      "Check the sample count.",
      "Private follow-up",
      "Cite the spreadsheet.",
    ]),
  );
  assert.equal(await fs.readFile(file, "utf8"), doc);
});

test("AI questions, concurrent answers, local history recovery, and group permissions", async (t) => {
  const { review, revision, question, setUser, library, setLinked } =
    await setup(t);
  const thread = await question();
  assert.equal(thread.kind, "question");
  await Promise.all([
    reviewService.addDraft(1, thread.id, "We recruited twelve."),
    reviewService.addDraft(1, thread.id, "Protocol has the details."),
  ]);
  const local = (await reviewService.listLocal(1))[0];
  assert.equal(local.messages.length, 3);
  assert.equal(
    (await markdownApi.getReviewBundle(1)).threads[0].messages.length,
    1,
  );
  setUser(53);
  assert.equal((await reviewService.listLocal(1))[0].messages.length, 1);
  setUser(42);
  const answer = local.messages.find(({ body }) => body.startsWith("We"))!;
  await reviewService.submit(1, thread.id, answer.id);
  await reviewService.setResolved(1, thread.id, true);
  await assert.rejects(
    markdownApi.replyThread(1, {
      expectedRevision: revision,
      threadId: thread.id,
      body: "Thanks.",
      source,
    }),
    { code: "INVALID_STATE" },
  );

  // A package chosen during Zotero conflict resolution may have no review file.
  await fs.rm(review);
  const [version] = await reviewService.listHistory(1);
  assert.equal(
    version.threads[0].messages.some(({ id }) => id === answer.id),
    true,
  );
  await reviewService.restoreHistory(1, version.id);
  assert.equal(
    (await reviewService.listLocal(1))[0].messages.find(
      ({ id }) => id === answer.id,
    )?.state,
    "draft",
  );
  assert.deepEqual((await markdownApi.getReviewBundle(1)).threads, []);

  library.filesEditable = false;
  await assert.rejects(question(), { code: "READ_ONLY", retryable: false });
  await assert.rejects(reviewService.addDraft(1, thread.id, "blocked"), {
    code: "READ_ONLY",
  });
  setLinked();
  await assert.rejects(reviewService.listLocal(1), {
    code: "UNSUPPORTED_ATTACHMENT",
  });
});

test("stale or dirty Markdown surfaces reject external writes without changing the review package", async (t) => {
  const { file, review, question, afterWrite } = await setup(t);
  await fs.writeFile(file, doc + "Updated");
  await assert.rejects(question(), { code: "WRITE_CONFLICT", retryable: true });
  await fs.writeFile(file, doc);

  for (const [index, win] of [{}, {}].entries()) {
    const save = new SaveCoordinator({
      getSnapshot: () => ({ rev: save.currentRev, value: doc }),
      write: async () => {},
    });
    if (index === 1)
      afterWrite(async (target) => {
        if (target.includes(path.sep + "history" + path.sep)) {
          afterWrite(undefined);
          save.markChanged();
        }
      });
    const tabID = `review-${index}`;
    sessionRegistry.register({
      itemID: 1,
      tabID,
      win,
      surface: "tab",
      save,
      editor: {
        getValue: () => doc,
        isComposing: () => false,
        requestSnapshot: async () => doc,
      },
    } as unknown as OpenSession);
    t.after(() => sessionRegistry.unregister(tabID));
  }
  await assert.rejects(question(), { code: "WRITE_CONFLICT", retryable: true });
  await assert.rejects(fs.access(review));
  assert.equal(await fs.readFile(file, "utf8"), doc);
});

test("upload-state failure retains one completed publication after retry", async (t) => {
  const { draft, setFailUpload } = await setup(t);
  const thread = await draft("Local comment");
  setFailUpload(true);
  await reviewService.submit(1, thread.id, thread.messages[0].id);
  const [published] = (await markdownApi.getReviewBundle(1)).threads;
  setFailUpload(false);
  await reviewService.submit(1, thread.id, thread.messages[0].id);
  assert.deepEqual((await markdownApi.getReviewBundle(1)).threads, [published]);
  assert.equal(
    (await markdownApi.getReviewBundle(1)).threads[0].messages[0].state,
    "submitted",
  );
});

test("legacy offline drafts migrate on first sign-in and do not reappear after sign-out", async (t) => {
  const f = await setup(t);
  f.setUser(0);
  const offline = await f.draft("Offline review");
  const localPath = path.join(
    Zotero.DataDirectory.dir,
    "scholar-sketch",
    "markdown-review",
    "local",
    "5",
    f.item.key,
    "markdown-review.json",
  );
  const stored = JSON.parse(await fs.readFile(localPath, "utf8"));
  delete stored.threads[0].messages[0].author;
  await fs.writeFile(localPath, JSON.stringify(stored));
  f.setUser(42);
  assert.equal(
    (await reviewService.listLocal(1))[0].messages[0].author,
    "zotero:42",
  );
  await reviewService.submit(1, offline.id, offline.messages[0].id);
  f.setUser(0);
  assert.equal(
    (await reviewService.listLocal(1))[0].messages[0].state,
    "submitted",
  );
  const nextDraft = await f.draft("New offline review");
  assert.ok(
    (await reviewService.listLocal(1)).some(({ id }) => id === nextDraft.id),
  );
  f.setUser(51);
  assert.ok(
    (await reviewService.listLocal(1)).every(({ id }) => id !== nextDraft.id),
  );
});

test("a group member cannot claim another author's feedback or legacy published messages", async (t) => {
  const { draft, review, setUser, revision, item } = await setup(t);
  const thread = await draft("Author A's feedback");
  const messageID = thread.messages[0].id;
  await reviewService.submit(1, thread.id, messageID);
  assert.equal(
    (await markdownApi.getReviewBundle(1)).threads[0].messages[0].author,
    "zotero:42",
  );

  setUser(53);
  await assert.rejects(reviewService.withdraw(1, thread.id, messageID), {
    code: "INVALID_STATE",
  });
  await assert.rejects(reviewService.submit(1, thread.id, messageID), {
    code: "INVALID_STATE",
  });
  const history = await reviewService.listHistory(1);
  assert.ok(history.length);
  const packageBefore = await fs.readFile(review, "utf8");
  await fs.writeFile(review, JSON.stringify({ schemaVersion: 1, threads: [] }));
  assert.deepEqual(await reviewService.restoreHistory(1, history[0].id), []);
  await fs.writeFile(review, packageBefore);

  setUser(42);
  assert.equal(
    (await reviewService.withdraw(1, thread.id, messageID)).messages[0].state,
    "draft",
  );
  const legacy = JSON.parse(packageBefore);
  delete legacy.threads[0].messages[0].author;
  await fs.writeFile(review, JSON.stringify(legacy));
  assert.equal(
    (await markdownApi.getReviewBundle(1)).threads[0].messages[0].body,
    "Author A's feedback",
  );
  await assert.rejects(reviewService.withdraw(1, thread.id, messageID), {
    code: "INVALID_STATE",
  });
  await assert.rejects(
    markdownApi.postQuestion(1, {
      expectedRevision: revision,
      from: 0,
      to: 1,
      body: "Pretend to be a reviewer",
      source: { ...source, agent: " HUMAN " },
    }),
    { code: "INVALID_ARGUMENT" },
  );

  item.attachmentLinkMode = 1;
  assert.equal(item.isStoredFileAttachment(), true);
  await assert.rejects(reviewService.listLocal(1), {
    code: "UNSUPPORTED_ATTACHMENT",
  });
  await assert.rejects(draft("This is stored, but imported from URL."), {
    code: "UNSUPPORTED_ATTACHMENT",
  });
  await assert.rejects(markdownApi.getReviewBundle(1), {
    code: "UNSUPPORTED_ATTACHMENT",
  });
});

test("first account binding keeps offline drafts, while an in-flight publication is refused before commit", async (t) => {
  const { draft, review, setUser, afterWrite, item } = await setup(t);
  setUser(0);
  const beforeLogin = await draft("Already published offline");
  await reviewService.submit(1, beforeLogin.id, beforeLogin.messages[0].id);
  const before = await fs.readFile(review, "utf8");
  const remaining = await draft("Still private");
  item.attachmentSyncState = 2; // Native sync has completed the first upload.
  afterWrite(async (target) => {
    if (!target.includes(path.sep + "history" + path.sep)) return;
    afterWrite(undefined);
    setUser(42);
  });
  await assert.rejects(
    reviewService.submit(1, remaining.id, remaining.messages[0].id),
    { code: "READ_ONLY" },
  );
  assert.equal(await fs.readFile(review, "utf8"), before);
  assert.equal(
    (await reviewService.listLocal(1)).find((t) => t.id === remaining.id)
      ?.messages[0].state,
    "draft",
  );
  await reviewService.withdraw(1, beforeLogin.id, beforeLogin.messages[0].id);
  await reviewService.submit(1, remaining.id, remaining.messages[0].id);
  assert.equal((await markdownApi.getReviewBundle(1)).threads.length, 1);
  setUser(51);
  assert.deepEqual(
    (await reviewService.listLocal(1)).map((t) => t.id),
    [remaining.id],
  );
  await assert.rejects(
    reviewService.withdraw(1, remaining.id, remaining.messages[0].id),
    { code: "INVALID_STATE" },
  );
});

test("human-authored edits queue alternatives, verify feedback and citations, and accept one reversible contribution", async (t) => {
  const f = await setup(t);
  const draft = await f.draft("Check the true sample size");
  const feedbackID = draft.messages[0].id;
  const payload = {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    feedbackIds: [feedbackID],
    candidates: [
      { replacement: "thirteen mice", reason: "Change from count sheet" },
      { replacement: "14 mice [@zotero-user-ABC12345]", reason: "Cite source" },
    ],
    summary: "Reviewed samples",
  };
  await assert.rejects(markdownApi.submitEdit(1, payload), {
    code: "FEEDBACK_NOT_FOUND",
  });
  await reviewService.submit(1, draft.id, feedbackID);
  const result = await markdownApi.submitEdit(1, payload);
  assert.equal(result.kind, "suggestion");
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  const state = await collabService.getState(1);
  const suggestion = state.suggestions[0];
  assert.equal(suggestion.source.sessionId, source.sessionId);
  assert.deepEqual(suggestion.feedbackIds, [feedbackID]);
  assert.equal(state.summaries[0].body, "Reviewed samples");
  assert.equal(suggestion.candidates[1].citations[0].exists, false);
  assert.equal(suggestion.candidates[1].reason, "Cite source");
  assert.equal(
    (await markdownApi.getReviewBundle(1)).threads[0].messages[0].id,
    feedbackID,
  );
  await collabService.rejectCandidate(
    1,
    suggestion.id,
    suggestion.candidates[0].id,
  );
  const contribution = await collabService.acceptCandidate(
    1,
    suggestion.id,
    suggestion.candidates[1].id,
  );
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    doc.replace("twelve mice", suggestion.candidates[1].replacement),
  );
  assert.deepEqual(
    (await collabService.getState(1)).suggestions[0].candidates.map(
      (entry) => entry.status,
    ),
    ["rejected", "accepted"],
  );
  const afterAI = await fs.readFile(f.file, "utf8");
  assert.deepEqual(
    (await markdownApi.getReviewBundle(1, f.revision)).changes?.changes,
    [],
  );
  const humanAddition = "\nThe researcher then added a paragraph.\n";
  await persistMarkdownContent(
    f.item as unknown as Zotero.Item,
    afterAI + humanAddition,
    { revision: { content: afterAI } },
  );
  const bundle = await markdownApi.getReviewBundle(1, f.revision);
  assert.deepEqual(
    bundle.changes?.changes.map(({ inserted, deleted }) => [inserted, deleted]),
    [[humanAddition, ""]],
  );
  assert.equal(
    JSON.stringify(bundle).includes("Change from count sheet"),
    false,
  );
  await collabService.revertContribution(1, contribution.id);
  assert.equal(await fs.readFile(f.file, "utf8"), doc + humanAddition);
  assert.equal(
    (await collabService.getState(1)).contributions[0].reverted,
    true,
  );
});

test("the human checkpoint outlives history rotation, and new edits reject old revisions", async (t) => {
  const f = await setup(t);
  assert.equal(await collabService.setMode(1, "auto"), "auto");
  const checkpoint = await collabService.readCheckpoint(1);
  assert.equal(checkpoint?.content, doc);
  const payload = {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [
      { replacement: "thirteen mice", reason: "Use recorded count" },
    ],
  };
  const suggestion = await markdownApi.suggest(1, payload);
  assert.equal(suggestion.kind, "suggestion");
  const direct = await markdownApi.submitEdit(1, payload);
  assert.equal(direct.kind, "applied");
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    doc.replace("twelve mice", "thirteen mice"),
  );
  const currentDoc = await fs.readFile(f.file, "utf8");
  await assert.rejects(markdownApi.submitEdit(1, payload), {
    code: "WRITE_CONFLICT",
    currentRevision: await reviewRevision(currentDoc),
  });
  await assert.rejects(markdownApi.suggest(1, payload), {
    code: "WRITE_CONFLICT",
  });
  const pending = (await collabService.getState(1)).suggestions;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].stale, true);

  let previous = await fs.readFile(f.file, "utf8");
  for (let count = 0; count < 51; count++) {
    const next =
      previous.replace(/draft count \d+\n$/, "") + `\ndraft count ${count}\n`;
    await persistMarkdownContent(f.item as unknown as Zotero.Item, next, {
      revision: { content: previous },
    });
    previous = next;
  }
  assert.equal(
    (await markdownApi.getReviewBundle(1, f.revision)).changes?.available,
    false,
  );
  assert.equal((await collabService.readCheckpoint(1))?.revision, f.revision);
  await collabService.restoreCheckpoint(
    1,
    await reviewRevision(previous),
    undefined,
    f.revision,
  );
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  await collabService.setMode(1, "human");
  await collabService.setMode(1, "auto");
  assert.deepEqual(await collabService.readCheckpoint(1), checkpoint);
});

test("staged images survive explicit cleanup and acceptance recovers a post-commit sidecar failure", async (t) => {
  const f = await setup(t);
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const result = await markdownApi.suggest(1, {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    assets: [{ id: "figure", mimeType: "image/png", base64 }],
    candidates: [
      {
        replacement: "![Figure](review/figure)",
        reason: "Show the measurement",
      },
    ],
  });
  assert.equal(result.kind, "suggestion");
  if (result.kind !== "suggestion") return;
  const { suggestion } = result;
  const candidate = suggestion.candidates[0];
  const staged = candidate.replacement.match(/review\/[a-f0-9]{64}\.png/)?.[0];
  assert.ok(staged);
  const promoted = staged.replace("review/", "assets/");
  assert.deepEqual(
    await fs.readFile(path.join(f.storage, staged)),
    Buffer.from(base64, "base64"),
  );
  await persistMarkdownContent(f.item as unknown as Zotero.Item, doc, {
    cleanupImages: true,
    revision: { content: doc },
  });
  await assert.rejects(fs.access(path.join(f.storage, promoted)));
  assert.deepEqual(
    await fs.readFile(path.join(f.storage, staged)),
    Buffer.from(base64, "base64"),
  );

  f.setWriteFailure((target) => target === f.file);
  await assert.rejects(
    collabService.acceptCandidate(1, suggestion.id, candidate.id),
    { code: "OPERATION_FAILED" },
  );
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  f.setWriteFailure();
  assert.equal(
    (await collabService.getState(1)).suggestions[0].status,
    "pending",
  );
  await assert.rejects(fs.access(path.join(f.storage, promoted)));
  assert.deepEqual(
    await fs.readFile(path.join(f.storage, staged)),
    Buffer.from(base64, "base64"),
  );

  f.setWriteFailure((target) => target.endsWith("markdown-collaboration.json"));
  await assert.rejects(
    collabService.acceptCandidate(1, suggestion.id, candidate.id),
    { code: "OPERATION_FAILED" },
  );
  const edited = doc.replace("twelve mice", `![Figure](${promoted})`);
  assert.equal(await fs.readFile(f.file, "utf8"), edited);
  assert.deepEqual(
    await fs.readFile(path.join(f.storage, promoted)),
    Buffer.from(base64, "base64"),
  );
  f.setWriteFailure();
  const recovered = await collabService.acceptCandidate(
    1,
    suggestion.id,
    candidate.id,
  );
  assert.equal(recovered.kind, "accepted");
  assert.equal((await collabService.getState(1)).contributions.length, 1);
  assert.equal(await fs.readFile(f.file, "utf8"), edited);
  await assert.rejects(fs.access(path.join(f.storage, staged)));
});

test("auto drafting turns an overlapping unsaved editor change into a stale suggestion without changing either buffer", async (t) => {
  const f = await setup(t);
  await collabService.setMode(1, "auto");
  const human = doc.replace("twelve mice", "eleven mice");
  const save = new SaveCoordinator({
    getSnapshot: () => ({ rev: save.currentRev, value: human }),
    write: async () => {},
  });
  save.markChanged();
  const editor = {
    getValue: () => human,
    isComposing: () => false,
    requestSnapshot: async () => human,
    reserveRangeEdit: async () => ({
      value: human,
      commit: async () => {
        throw new Error("An overlapping range must not commit");
      },
      release() {},
    }),
  } as unknown as NonNullable<OpenSession["editor"]>;
  const tabID = "collab-dirty";
  sessionRegistry.register({
    itemID: 1,
    tabID,
    win: {},
    surface: "tab",
    save,
    editor,
  } as unknown as OpenSession);
  t.after(() => sessionRegistry.unregister(tabID));
  t.after(
    registerRangeEditSurface(1, {
      sourceID: "dirty-surface",
      diskBase: () => doc,
      editor,
      save,
      adopt() {},
    }),
  );

  const reply = await markdownApi.submitEdit(1, {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [
      { replacement: "Thirteen mice", reason: "Suggest revised count" },
    ],
  });
  assert.equal(reply.kind, "suggestion");
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  assert.equal(editor.getValue(), human);
  assert.equal(
    (await collabService.getState(1, human)).suggestions[0].stale,
    true,
  );
});

async function proposeCorrection(
  f: Awaited<ReturnType<typeof setup>>,
  feedbackIds?: string[],
) {
  const result = await markdownApi.suggest(1, {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    feedbackIds,
    candidates: [
      { replacement: "thirteen mice", reason: "Confirm against records" },
    ],
  });
  assert.equal(result.kind, "suggestion");
  if (result.kind !== "suggestion") throw new Error("Expected suggestion");
  const { suggestion } = result;
  const pathname = path.join(
    f.storage,
    "review",
    "markdown-collaboration.json",
  );
  return {
    suggestion,
    accept: () =>
      collabService.acceptCandidate(
        1,
        suggestion.id,
        suggestion.candidates[0].id,
      ),
    pathname,
    async rejectInDownloadedSidecar() {
      const data = JSON.parse(await fs.readFile(pathname, "utf8"));
      data.suggestions[0].status = "rejected";
      data.suggestions[0].candidates[0].status = "rejected";
      await fs.writeFile(pathname, JSON.stringify(data));
    },
  };
}

test("a downloaded rejection during journal preparation prevents the range write", async (t) => {
  const f = await setup(t);
  const correction = await proposeCorrection(f);
  f.item.attachmentSyncState = 2;
  f.afterWrite(async (target) => {
    if (!target.endsWith("transaction.json")) return;
    f.afterWrite(undefined);
    await correction.rejectInDownloadedSidecar();
  });
  await assert.rejects(correction.accept(), { code: "WRITE_CONFLICT" });
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  const state = await collabService.getState(1);
  assert.equal(state.suggestions[0].status, "rejected");
  assert.deepEqual(state.contributions, []);
  assert.equal(await collabService.setMode(1, "auto"), "auto");
});

test("a permission loss during journal preparation leaves the manuscript unchanged and the review readable", async (t) => {
  const f = await setup(t);
  const correction = await proposeCorrection(f);
  f.item.attachmentSyncState = 2;
  f.afterWrite(async (target) => {
    if (target.endsWith("transaction.json")) f.library.filesEditable = false;
  });
  await assert.rejects(correction.accept(), { code: "READ_ONLY" });
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  const state = await collabService.getState(1);
  assert.equal(state.suggestions[0].status, "pending");
  assert.deepEqual(state.contributions, []);
});

async function proposeSameImage(f: Awaited<ReturnType<typeof setup>>) {
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const bytes = Buffer.from(base64, "base64");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const image = `assets/${hash}.png`;
  const quote = `![Figure](${image})`;
  const body = doc.replace("twelve mice", quote);
  await fs.mkdir(path.join(f.storage, "assets"));
  await fs.writeFile(path.join(f.storage, image), bytes);
  await fs.writeFile(f.file, body);
  const result = await markdownApi.suggest(1, {
    expectedRevision: await reviewRevision(body),
    from: f.from,
    to: f.from + quote.length,
    quote,
    source,
    assets: [{ id: "figure", mimeType: "image/png", base64 }],
    candidates: [
      { replacement: "![Figure](review/figure)", reason: "Same image bytes" },
    ],
  });
  assert.equal(result.kind, "suggestion");
  if (result.kind !== "suggestion") throw new Error("Expected suggestion");
  const {
    id,
    candidates: [candidate],
  } = result.suggestion;
  const sidecar = path.join(f.storage, "review", "markdown-collaboration.json");
  return {
    body,
    accept: () => collabService.acceptCandidate(1, id, candidate.id),
    changeSidecarBeforeCommit() {
      f.afterWrite(async (target) => {
        if (!target.endsWith("transaction.json")) return;
        f.afterWrite(undefined);
        const data = JSON.parse(await fs.readFile(sidecar, "utf8"));
        data.summaries.push({ body: "Concurrent summary", source });
        await fs.writeFile(sidecar, JSON.stringify(data));
      });
    },
  };
}

test("a same-image range conflict cannot publish acceptance provenance", async (t) => {
  const f = await setup(t);
  const correction = await proposeSameImage(f);
  correction.changeSidecarBeforeCommit();
  await assert.rejects(correction.accept(), { code: "WRITE_CONFLICT" });
  assert.equal(await fs.readFile(f.file, "utf8"), correction.body);
  const state = await collabService.getState(1);
  assert.equal(state.suggestions[0].candidates[0].status, "pending");
  assert.deepEqual(state.contributions, []);
});

test("losing write permission before a same-image commit cannot publish acceptance", async (t) => {
  const f = await setup(t);
  const correction = await proposeSameImage(f);
  f.afterWrite(async (target) => {
    if (target.endsWith("transaction.json")) f.library.filesEditable = false;
  });
  await assert.rejects(correction.accept(), { code: "READ_ONLY" });
  f.library.filesEditable = true;
  const state = await collabService.getState(1);
  assert.equal(state.suggestions[0].candidates[0].status, "pending");
  assert.deepEqual(state.contributions, []);
  assert.equal(await fs.readFile(f.file, "utf8"), correction.body);
});

test("a same-image reversion conflict preserves the published contribution", async (t) => {
  const f = await setup(t);
  const correction = await proposeSameImage(f);
  const accepted = await correction.accept();
  correction.changeSidecarBeforeCommit();
  await assert.rejects(collabService.revertContribution(1, accepted.id), {
    code: "WRITE_CONFLICT",
  });
  const state = await collabService.getState(1);
  assert.equal(state.contributions[0].id, accepted.id);
  assert.equal(state.contributions[0].reverted, false);
  assert.equal(state.summaries[0].body, "Concurrent summary");
  assert.equal(await fs.readFile(f.file, "utf8"), correction.body);
});

test("post-commit reconciliation preserves a downloaded rejection and records the committed AI range", async (t) => {
  const f = await setup(t);
  const draft = await f.draft("Check records");
  await reviewService.submit(1, draft.id, draft.messages[0].id);
  const correction = await proposeCorrection(f, [draft.messages[0].id]);
  f.afterWrite(async (target) => {
    if (target !== f.file) return;
    f.afterWrite(undefined);
    await correction.rejectInDownloadedSidecar();
    await fs.writeFile(
      f.review,
      JSON.stringify({ schemaVersion: 1, threads: [] }),
    );
  });
  const contribution = await correction.accept();
  const delta = await markdownApi.getReviewBundle(1, f.revision);
  assert.deepEqual(delta.threads, []);
  assert.deepEqual(delta.changes?.changes, []);
  const state = await collabService.getState(1);
  assert.equal(state.suggestions[0].status, "rejected");
  assert.deepEqual(
    state.contributions.map((entry) => entry.id),
    [contribution.id],
  );
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    doc.replace("twelve mice", "thirteen mice"),
  );
  await collabService.revertContribution(1, contribution.id);
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
});

test("the public bundle recovers committed AI provenance before computing human changes", async (t) => {
  const f = await setup(t);
  const correction = await proposeCorrection(f);
  f.setWriteFailure((target) => target === correction.pathname);
  await assert.rejects(correction.accept(), { code: "OPERATION_FAILED" });
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    doc.replace("twelve mice", "thirteen mice"),
  );
  f.setWriteFailure();
  const delta = await markdownApi.getReviewBundle(1, f.revision);
  assert.deepEqual(delta.changes?.changes, []);
  assert.equal((await collabService.getState(1)).contributions.length, 1);
});

test("a failed second switch to auto preserves the previous human checkpoint until a successful retry", async (t) => {
  const f = await setup(t);
  await collabService.setMode(1, "auto");
  await collabService.setMode(1, "human");
  const secondDraft = doc + "\nSecond human draft.\n";
  await persistMarkdownContent(f.item as unknown as Zotero.Item, secondDraft, {
    revision: { content: doc },
  });
  f.setWriteFailure((target) => target.endsWith("markdown-collaboration.json"));
  await assert.rejects(collabService.setMode(1, "auto"), {
    code: "OPERATION_FAILED",
  });
  assert.equal((await collabService.getState(1)).mode, "human");
  assert.equal((await collabService.readCheckpoint(1))?.content, doc);
  f.setWriteFailure((target) => path.basename(target) === "checkpoint.json");
  assert.equal(await collabService.setMode(1, "auto"), "auto");
  f.setWriteFailure();
  const checkpoint = await collabService.readCheckpoint(1);
  assert.equal(checkpoint?.content, secondDraft);
  assert.equal(
    (await collabService.getState(1)).checkpoint?.revision,
    checkpoint?.revision,
  );
});

test("autosaving a selected-image deletion keeps a pending suggestion usable", async (t) => {
  const f = await setup(t);
  const item = f.item as unknown as Zotero.Item;
  const image = "assets/1770000000000-0000001.gif";
  const bytes = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  const before = doc + `\n![Figure](${image})\n`;
  await fs.mkdir(path.join(f.storage, "assets"));
  await fs.writeFile(path.join(f.storage, image), bytes);
  await fs.writeFile(f.file, before);
  const result = await markdownApi.suggest(1, {
    expectedRevision: await reviewRevision(before),
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [
      { replacement: `![Figure](${image})`, reason: "Include image" },
    ],
  });
  assert.equal(result.kind, "suggestion");
  if (result.kind !== "suggestion") return;
  const deletedImages = acquireDeletedImageAssets(item);
  try {
    deletedImages.record([image]);
    await persistMarkdownContent(item, doc, {
      revision: { content: before },
      deletedImages,
      canDeleteImages: () => true,
    });
    assert.equal(await fs.readFile(f.file, "utf8"), doc);
    assert.deepEqual(await fs.readFile(path.join(f.storage, image)), bytes);
    await collabService.acceptCandidate(
      1,
      result.suggestion.id,
      result.suggestion.candidates[0].id,
    );
    assert.ok(
      (await fs.readFile(f.file, "utf8")).includes(`![Figure](${image})`),
    );
  } finally {
    await deletedImages.release();
  }
});

test("autosave keeps the text and the selected image when collaboration data is damaged", async (t) => {
  const f = await setup(t);
  const item = f.item as unknown as Zotero.Item;
  const image = "assets/1770000000000-0000001.gif";
  const original = path.join(f.storage, image);
  const sidecar = path.join(f.storage, "review", "markdown-collaboration.json");
  const bytes = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  const before = doc + `\n![Figure](${image})\n`;
  await fs.mkdir(path.dirname(original));
  await fs.mkdir(path.dirname(sidecar));
  await fs.writeFile(original, bytes);
  await fs.writeFile(sidecar, "{");
  await fs.writeFile(f.file, before);
  const deletedImages = acquireDeletedImageAssets(item);
  t.after(() => deletedImages.release());
  deletedImages.record([image]);
  const options = {
    revision: { content: before },
    deletedImages,
    canDeleteImages: () => true,
  };
  await persistMarkdownContent(item, doc, options);
  assert.equal((await markdownApi.read(1)).content, doc);
  assert.deepEqual(await fs.readFile(original), bytes);
  const next = doc + "Follow-up observation.\n";
  await persistMarkdownContent(item, next, options);
  assert.equal((await markdownApi.read(1)).content, next);
  assert.deepEqual(await fs.readFile(original), bytes);
  assert.equal(await fs.readFile(sidecar, "utf8"), "{");
  await assert.rejects(collabService.getState(1), {
    code: "INCOMPLETE_PACKAGE",
  });
});

test("explicit cleanup retains reusable pending images and acceptance still renders the original file", async (t) => {
  const f = await setup(t);
  const assets = path.join(f.storage, "assets");
  const name = "1770000000000-0000001.gif";
  const removable = "1770000000000-0000002.gif";
  const pixels = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, name), pixels);
  await fs.writeFile(path.join(assets, removable), pixels);
  const kept = await markdownApi.suggest(1, {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [
      {
        replacement: `![[assets/%31${name.slice(1)}|Study]]`,
        reason: "Reuse the existing image",
      },
      {
        replacement: `<img alt="Unused" src="assets/${removable}">`,
        reason: "Alternative existing image",
      },
    ],
  });
  assert.equal(kept.kind, "suggestion");
  if (kept.kind !== "suggestion") return;
  await collabService.rejectCandidate(
    1,
    kept.suggestion.id,
    kept.suggestion.candidates[1].id,
  );
  const sidecar = path.join(f.storage, "review", "markdown-collaboration.json");
  const good = await fs.readFile(sidecar);
  await fs.writeFile(sidecar, "{");
  await assert.rejects(
    persistMarkdownContent(f.item as unknown as Zotero.Item, doc, {
      cleanupImages: true,
      revision: { content: doc },
    }),
  );
  assert.deepEqual(await fs.readFile(path.join(assets, name)), pixels);
  assert.deepEqual(await fs.readFile(path.join(assets, removable)), pixels);
  await fs.writeFile(sidecar, good);
  await persistMarkdownContent(f.item as unknown as Zotero.Item, doc, {
    cleanupImages: true,
    revision: { content: doc },
  });
  assert.deepEqual(await fs.readFile(path.join(assets, name)), pixels);
  await assert.rejects(fs.access(path.join(assets, removable)));
  const accepted = await collabService.acceptCandidate(
    1,
    kept.suggestion.id,
    kept.suggestion.candidates[0].id,
  );
  assert.equal(accepted.kind, "accepted");
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    doc.replace("twelve mice", kept.suggestion.candidates[0].replacement),
  );
  assert.deepEqual(await fs.readFile(path.join(assets, name)), pixels);
});

test("accept and auto mode reject missing or unsafe new local pictures while leaving existing broken examples alone", async (t) => {
  const f = await setup(t);
  const assets = path.join(f.storage, "assets");
  const name = "1770000000000-0000001.gif";
  const pixels = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  await fs.mkdir(assets);
  await fs.writeFile(path.join(assets, name), pixels);
  const edit = (replacement: string) => ({
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [{ replacement, reason: "Insert result figure" }],
  });
  const created = await markdownApi.suggest(
    1,
    edit(`![Study][chart]\n\n[chart]: assets/${name}\n`),
  );
  assert.equal(created.kind, "suggestion");
  if (created.kind !== "suggestion") return;
  await fs.unlink(path.join(assets, name));
  await assert.rejects(
    collabService.acceptCandidate(
      1,
      created.suggestion.id,
      created.suggestion.candidates[0].id,
    ),
    { code: "INCOMPLETE_PACKAGE" },
  );
  await collabService.setMode(1, "auto");
  await assert.rejects(
    markdownApi.submitEdit(1, edit(`<img src="assets/${name}">`)),
    { code: "INCOMPLETE_PACKAGE" },
  );
  const outside = path.join(f.storage, "outside.gif");
  await fs.writeFile(outside, pixels);
  await fs.symlink(outside, path.join(assets, name));
  await assert.rejects(
    markdownApi.submitEdit(1, edit(`![Study](assets/${name})`)),
    { code: "INCOMPLETE_PACKAGE" },
  );
  assert.equal(await fs.readFile(f.file, "utf8"), doc);

  const legacy = doc + "\n![Missing](assets/old.gif)\n";
  await fs.writeFile(f.file, legacy);
  const replacement = "fourteen mice `![example](assets/absent.gif)`";
  const direct = await markdownApi.submitEdit(1, {
    ...edit(replacement),
    expectedRevision: await reviewRevision(legacy),
  });
  assert.equal(direct.kind, "applied");
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    legacy.replace("twelve mice", replacement),
  );
});

test("reconciliation merges acceptance with rejection of another candidate and retries do not reapply undone text", async (t) => {
  const f = await setup(t);
  const response = await markdownApi.suggest(1, {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    candidates: [
      { replacement: "thirteen mice", reason: "Methods notebook" },
      { replacement: "fourteen mice", reason: "Published supplement" },
    ],
  });
  assert.equal(response.kind, "suggestion");
  if (response.kind !== "suggestion") return;
  const { suggestion } = response;
  const [first, second] = suggestion.candidates;
  const metadata = path.join(
    f.storage,
    "review",
    "markdown-collaboration.json",
  );
  f.afterWrite(async (target) => {
    if (target !== f.file) return;
    f.afterWrite(undefined);
    const downloaded = JSON.parse(await fs.readFile(metadata, "utf8"));
    downloaded.suggestions[0].candidates[1].status = "rejected";
    await fs.writeFile(metadata, JSON.stringify(downloaded));
  });

  const accepted = await collabService.acceptCandidate(
    1,
    suggestion.id,
    first.id,
  );
  const edited = doc.replace("twelve mice", "thirteen mice");
  assert.equal(await fs.readFile(f.file, "utf8"), edited);
  const beforeUndo = await collabService.getState(1);
  assert.equal(beforeUndo.suggestions[0].status, "accepted");
  assert.deepEqual(
    beforeUndo.suggestions[0].candidates.map(({ id, status }) => [id, status]),
    [
      [first.id, "accepted"],
      [second.id, "rejected"],
    ],
  );

  // An editor undo saves the original text without changing the review decision.
  await persistMarkdownContent(f.item as unknown as Zotero.Item, doc, {
    revision: { content: edited },
  });
  assert.equal(
    (await collabService.acceptCandidate(1, suggestion.id, first.id)).id,
    accepted.id,
  );
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
  assert.deepEqual(
    (await collabService.getState(1)).contributions.map(({ id }) => id),
    [accepted.id],
  );
});

test("explicit cleanup preserves a pending empty-range edit that turns a long link into an image", async (t) => {
  const f = await setup(t);
  const name = "1770000000000-0000001.gif";
  const assets = path.join(f.storage, "assets");
  const image = path.join(assets, name);
  const pixels = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  await fs.mkdir(assets);
  await fs.writeFile(image, pixels);
  await fs.writeFile(path.join(assets, "custom.gif"), pixels);
  const label = "Long figure description ".repeat(10).trim();
  const before = doc + `\n[${label}](assets/${name})\n`;
  await fs.writeFile(f.file, before);
  const from = before.indexOf("[");
  const pending = await markdownApi.suggest(1, {
    expectedRevision: await reviewRevision(before),
    from,
    to: from,
    quote: "",
    source,
    candidates: [{ replacement: "!", reason: "Render the figure inline" }],
  });
  assert.equal(pending.kind, "suggestion");
  if (pending.kind !== "suggestion") return;

  const cleanup = (value: string, previous: string) =>
    persistMarkdownContent(f.item as unknown as Zotero.Item, value, {
      cleanupImages: true,
      revision: { content: previous },
    });
  await cleanup(before, before);
  assert.deepEqual(await fs.readFile(image), pixels);
  const changed = before + "\nUnrelated paragraph.\n";
  await cleanup(changed, before);
  assert.equal(await fs.readFile(f.file, "utf8"), changed);
  assert.deepEqual(await fs.readFile(image), pixels);

  await fs.writeFile(f.file, before);
  const suggestion = pending.suggestion;
  await collabService.acceptCandidate(
    1,
    suggestion.id,
    suggestion.candidates[0].id,
  );
  assert.equal(
    await fs.readFile(f.file, "utf8"),
    before.slice(0, from) + "!" + before.slice(from),
  );
  assert.deepEqual(await fs.readFile(image), pixels);
});

test("AI attribution preserves initial draft identity without copying text or inventing a legacy range", async (t) => {
  const f = await setup(t);
  const staging = path.dirname(f.file);
  const original = "# Initial 🐁\r\nOne line.\r\n";
  const normalized = "# Initial 🐁\nOne line.\n";
  await initializeAutoDraft(staging, original, source);
  const file = path.join(staging, "review", "markdown-collaboration.json");
  const output = path.join(staging, "initial-disclosure.json");
  await collabService.exportAttribution(1, output);
  const data = JSON.parse(await fs.readFile(output, "utf8"));
  assert.deepEqual(data.origin, {
    source: { ...source, at: new Date(source.at).toISOString() },
    revision: await reviewRevision(original),
    range: { from: 0, to: normalized.length },
  });
  assert.deepEqual(data.contributions, []);
  const legacy = JSON.parse(await fs.readFile(file, "utf8"));
  delete legacy.originLocation;
  await fs.writeFile(file, JSON.stringify(legacy));
  await collabService.exportAttribution(1, output + ".legacy");
  assert.deepEqual(
    JSON.parse(await fs.readFile(output + ".legacy", "utf8")).origin,
    { source: data.origin.source },
  );
});

test("AI attribution exports only applied contribution text, including explicit reverted state", async (t) => {
  const f = await setup(t);
  const feedbackID = (await f.question()).messages[0].id;
  const instruction = {
    expectedRevision: f.revision,
    from: f.from,
    to: f.to,
    quote: "twelve mice",
    source,
    feedbackIds: [feedbackID],
  };
  const applied = await collabService.submitEdit(1, {
    ...instruction,
    candidates: [
      { replacement: "thirteen mice", reason: "Recount the records" },
    ],
  });
  assert.equal(applied.kind, "suggestion");
  const suggestion = applied.suggestion;
  const contribution = await collabService.acceptCandidate(
    1,
    suggestion.id,
    suggestion.candidates[0].id,
  );
  const current = await fs.readFile(f.file, "utf8");
  await collabService.submitEdit(1, {
    ...instruction,
    expectedRevision: await reviewRevision(current),
    to: f.from + "thirteen mice".length,
    quote: "thirteen mice",
    candidates: [
      {
        replacement: "private pending proposal",
        reason: "Pending author decision",
      },
    ],
  });
  await collabService.revertContribution(1, contribution.id);
  const output = path.join(path.dirname(f.file), "disclosure.json");
  await collabService.exportAttribution(1, output);
  const data = JSON.parse(await fs.readFile(output, "utf8"));
  assert.deepEqual(data.contributions, [
    {
      id: contribution.id,
      source: { ...source, at: new Date(source.at).toISOString() },
      kind: "accepted",
      text: "thirteen mice",
      heading: "Methods",
      range: { from: f.from, to: f.from + "thirteen mice".length },
      beforeRevision: contribution.beforeRevision,
      afterRevision: contribution.afterRevision,
      feedbackIds: [feedbackID],
      reverted: true,
    },
  ]);
  assert.equal(await fs.readFile(f.file, "utf8"), doc);
});
