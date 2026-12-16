import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { setupSlides, sampleSource } from "./helpers/slides-fixture.ts";
import { applyCanvasOperations } from "../packages/whiteboard/src/model/agent-operations.ts";
import {
  parseStoredCanvas,
  serializeCanvasDocument,
} from "../packages/whiteboard/src/model/canvas-file.ts";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { readFileVersions } from "../src/modules/file-safety.ts";
import { getAttachmentSyncStatus } from "../src/modules/attachment-sync.ts";
import { clearAgentEdits } from "../src/modules/agent-edit-activity.ts";
import { runCanvasAgentTool } from "../src/modules/mcp/canvas-edits.ts";
import type { WhiteboardHandle } from "../src/modules/whiteboard/editor.ts";
import { canvasFileHash } from "../src/modules/whiteboard/file-io.ts";
import { persistCanvasAttachment } from "../src/modules/whiteboard/persist.ts";
import { WhiteboardSaveCoordinator } from "../src/modules/whiteboard/save-coordinator.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";

async function openBoard(t: TestContext) {
  const f = await setupSlides(t);
  const board = new Zotero.Item("attachment");
  board.attachmentFilename = "Live.canvas";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const path = await board.getFilePathAsync();
  assert.ok(path);
  await fs.mkdir(Zotero.Attachments.getStorageDirectory(board).path, {
    recursive: true,
  });
  const initial = emptyCanvasDocument(),
    before = serializeCanvasDocument(initial);
  await fs.writeFile(path, before);
  const fileRevision = { content: before };
  let live = initial,
    prepared: typeof initial | undefined,
    applyCount = 0,
    lostConfirm = 0;
  let beforeReply: (() => void) | undefined;
  const states: string[] = [];
  const coordinator = new WhiteboardSaveCoordinator({
    onStateChange: (state) => states.push(state),
    initialDocument: initial,
    getSnapshot: () => ({ rev: coordinator.currentRev, document: live }),
    write: async ({ document }) => {
      await persistCanvasAttachment(board, document, {
        revision: fileRevision,
      });
    },
  });
  const editor: Pick<
    WhiteboardHandle,
    "epoch" | "requestCardCommand" | "setSaveState"
  > = {
    epoch: 1,
    setSaveState: (state) => {
      states.push(state);
    },
    async requestCardCommand(_generation, input) {
      if (input.command === "agentBatch") {
        prepared = applyCanvasOperations(live, input.operations).document;
        beforeReply?.();
        return {
          status: "placed",
          nodeIds: ["claim"],
          transaction: { rev: input.expectedRev + 1, document: prepared },
        };
      }
      assert.equal(input.command, "finishAgentBatch");
      if (input.command !== "finishAgentBatch")
        throw Error("unexpected command");
      if (input.commit) {
        if (prepared) {
          live = prepared;
          prepared = undefined;
          applyCount++;
        }
        if (lostConfirm-- > 0) throw Error("lost editor acknowledgement");
      } else prepared = undefined;
      return { status: "placed", nodeIds: ["claim"] };
    },
  };
  const session: WhiteboardSession = {
    tabID: "canvas-agent-fixture",
    canvasId: "board",
    itemID: board.id,
    title: "Live",
    win: {} as Window,
    path,
    fileRevision,
    saveCoordinator: coordinator,
    editor: editor as WhiteboardHandle,
    sourceGeneration: 1,
  };
  whiteboardRegistry.register(session);
  t.after(() => {
    clearAgentEdits("board-test");
    whiteboardRegistry.unregister(session.tabID);
  });
  const expectedRevision = await canvasFileHash(before);
  const operations = [
    { op: "addNote", id: "claim", content: "Agent", x: 50, y: 10 },
  ];
  const edit = (batch: unknown = operations) =>
    runCanvasAgentTool(
      "canvas_edit",
      board,
      { expectedRevision, operations: batch },
      sampleSource,
      () => {},
      "board-test",
    );
  const human = () => {
    live = applyCanvasOperations(initial, [
      { op: "addNote", id: "human", content: "User content", x: 5, y: 0 },
    ]).document;
    coordinator.markChanged(coordinator.currentRev + 1);
  };
  return {
    board,
    session,
    editor,
    coordinator,
    edit,
    path,
    before,
    states,
    f,
    human,
    live: () => live,
    count: () => applyCount,
    prepare: (cb?: () => void) => {
      beforeReply = cb;
    },
    loseConfirm: (n = 1) => {
      lostConfirm = n;
    },
  };
}

test("open agent edit persists before applying, and a lost confirmation cannot add a second undo step", async (t) => {
  const b = await openBoard(t);
  b.f.beforeWrite(async (path) => {
    if (path === b.path) assert.equal(b.live().nodes.length, 0);
  });
  b.loseConfirm();
  const result = await b.edit();
  assert.equal(b.count(), 1);
  assert.equal(b.coordinator.dirty, false);
  const disk = await fs.readFile(b.path, "utf8");
  assert.equal(result.revision, await canvasFileHash(disk));
  assert.deepEqual(parseStoredCanvas(disk).document.nodes, b.live().nodes);
});

test("an agent batch invalidated while checkpointing never enters conflict history", async (t) => {
  const b = await openBoard(t);
  b.f.beforeWrite(async (filename) => {
    if (filename.endsWith("-saved.json")) b.human();
  });
  await assert.rejects(b.edit(), { code: "WRITE_CONFLICT", retryable: true });
  assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  assert.equal(b.count(), 0);
  const history = await readFileVersions(b.board);
  assert.ok(history.every((version) => version.content === b.before));
  await b.coordinator.flush();
  assert.deepEqual(
    parseStoredCanvas(await fs.readFile(b.path, "utf8")).document.nodes.map(
      (n) => n.id,
    ),
    ["human"],
  );
});

test("a download conflict rejects a canvas batch and upload registration failure returns the saved revision", async (t) => {
  const b = await openBoard(t);
  b.board.attachmentSyncState = 5;
  await assert.rejects(b.edit(), { code: "WRITE_CONFLICT", retryable: true });
  assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  assert.equal(b.count(), 0);
  b.board.attachmentSyncState = 2;
  t.mock.method(b.board, "saveTx", async () => {
    throw Error("registration offline");
  });
  const saved = await b.edit();
  assert.ok("syncPending" in saved && saved.syncPending);
  const actual = await fs.readFile(b.path, "utf8");
  assert.equal(saved.revision, await canvasFileHash(actual));
  assert.deepEqual(parseStoredCanvas(actual).document.nodes, b.live().nodes);
  assert.equal(getAttachmentSyncStatus(b.board), "pending");
});

test("failed agent replacement cannot leak via a later human autosave", async (t) => {
  const b = await openBoard(t);
  b.f.beforeWrite(async (path) => {
    if (path === b.path) throw Error("read-only disk");
  });
  await assert.rejects(b.edit(), /read-only disk/);
  const recovery = (await readFileVersions(b.board)).find(
    (v) => v.kind === "conflict",
  );
  assert.ok(recovery);
  assert.deepEqual(
    parseStoredCanvas(recovery.content).document.nodes.map((n) => n.id),
    ["claim"],
  );
  assert.equal(b.count(), 0);
  assert.equal(b.coordinator.dirty, false);
  await b.coordinator.flush();
  assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  b.f.beforeWrite();
  b.human();
  await b.coordinator.flush();
  const disk = await fs.readFile(b.path, "utf8");
  assert.deepEqual(
    JSON.parse(disk).nodes.map((n: { id: string }) => n.id),
    ["human"],
  );
});

test("human revisions, closing, iframe reloads, missing replies and active sync refuse the open batch without blocking later work", async (t) => {
  const b = await openBoard(t);
  const retryable = { code: "WRITE_CONFLICT", retryable: true };
  b.prepare(() => {
    b.session.closePromise = Promise.resolve(true);
  });
  await assert.rejects(b.edit(), retryable);
  delete b.session.closePromise;
  b.prepare(() => {
    Object.assign(b.editor, { epoch: b.editor.epoch + 1 });
  });
  await assert.rejects(b.edit(), retryable);
  b.prepare(() => {
    throw Error("editor timeout");
  });
  await assert.rejects(b.edit(), retryable);
  b.prepare();
  const sync = Object.getOwnPropertyDescriptor(Zotero, "Sync");
  Object.defineProperty(Zotero, "Sync", {
    configurable: true,
    value: { Runner: { syncInProgress: true } },
  });
  try {
    await assert.rejects(b.edit(), retryable);
  } finally {
    if (sync) Object.defineProperty(Zotero, "Sync", sync);
    else Reflect.deleteProperty(Zotero, "Sync");
  }
  await whiteboardRegistry.waitForOperations();
  assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  b.prepare(b.human);
  await assert.rejects(b.edit(), retryable);
  assert.ok(b.coordinator.dirty);
  assert.equal(b.count(), 0);
  await b.coordinator.flush();
  assert.deepEqual(
    JSON.parse(await fs.readFile(b.path, "utf8")).nodes.map(
      (node: { id: string }) => node.id,
    ),
    ["human"],
  );
});

test("a stale editor after a rejected finish keeps its error on explicit save and recovers on reload", async (t) => {
  const b = await openBoard(t);
  const command = b.editor.requestCardCommand.bind(b.editor);
  t.mock.method(b.editor, "requestCardCommand", (generation, input) => {
    if (input.command === "finishAgentBatch" && input.commit)
      return Promise.resolve({ status: "failed", code: "CANVAS_CHANGED" });
    return command(generation, input);
  });
  const saved = await b.edit();
  assert.ok("viewNeedsReopen" in saved && saved.viewNeedsReopen);
  assert.equal(b.count(), 0);
  assert.equal(b.states.at(-1), "error");
  await b.coordinator.request({ force: true });
  assert.equal(b.states.at(-1), "error");
  assert.equal(b.coordinator.dirty, false);
  const actual = await fs.readFile(b.path, "utf8");
  assert.equal(saved.revision, await canvasFileHash(actual));
  assert.deepEqual(
    parseStoredCanvas(actual).document.nodes.map((n) => n.id),
    ["claim"],
  );
  b.coordinator.adoptPersistedSnapshot({
    rev: 0,
    document: parseStoredCanvas(actual).document,
  });
  assert.equal(b.states.at(-1), "saved");
});

test("if a saved editor acknowledgement is irrecoverable, report the actual saved revision and protect newer human content", async (t) => {
  const b = await openBoard(t);
  b.loseConfirm(2);
  const saved = await b.edit();
  assert.ok("viewNeedsReopen" in saved && saved.viewNeedsReopen);
  const actual = await fs.readFile(b.path, "utf8");
  assert.equal(saved.revision, await canvasFileHash(actual));
  assert.equal(b.count(), 1);
  b.human();
  await assert.rejects(b.coordinator.flush(), { code: "WRITE_CONFLICT" });
  assert.equal(await fs.readFile(b.path, "utf8"), actual);
  assert.ok(b.coordinator.dirty);
  assert.deepEqual(
    b.live().nodes.map((node) => node.id),
    ["human"],
  );
});

test("MCP validates the entire canvas batch before modifying the saved file or open editor", async (t) => {
  const b = await openBoard(t);
  const notes = Array.from({ length: 64 }, (_, i) => ({
    op: "addNote",
    id: "node-" + i,
    content: "A",
    x: i * 20,
    y: 30,
  }));
  for (const ops of [
    [],
    [...notes, { ...notes[0], id: "extra" }],
    [notes[0], notes[0]],
    [
      notes[0],
      { op: "addConnection", id: "edge", source: "node-0", target: "node-0" },
    ],
  ]) {
    await assert.rejects(b.edit(ops), { code: "INVALID_ARGUMENT" });
    assert.equal(b.count(), 0);
    assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  }
  await b.edit(notes);
  assert.equal(b.count(), 1);
  assert.equal(JSON.parse(await fs.readFile(b.path, "utf8")).nodes.length, 64);
});
