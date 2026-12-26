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
import {
  clearAgentEdits,
  currentAgentEdit,
} from "../src/modules/agent-edit-activity.ts";
import { runCanvasAgentTool } from "../src/modules/mcp/canvas-edits.ts";
import type { WhiteboardHandle } from "../src/modules/whiteboard/editor.ts";
import { canvasFileHash } from "../src/modules/whiteboard/file-io.ts";
import { persistCanvasAttachment } from "../src/modules/whiteboard/persist.ts";
import { WhiteboardSaveCoordinator } from "../src/modules/whiteboard/save-coordinator.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";

async function openBoard(t: TestContext, initial = emptyCanvasDocument()) {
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
  const before = serializeCanvasDocument(initial);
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

test("an open board previews the same evidence columns it saves beside the linked question", async (t) => {
  const initial = emptyCanvasDocument();
  initial.nodes.push(
    {
      id: "ask",
      kind: "note",
      noteType: "question",
      content: "How much cooler?",
      position: { x: 70, y: 175 },
      width: 240,
      height: 144,
    },
    {
      id: "far",
      kind: "rect",
      data: { title: "Unrelated project" },
      position: { x: 8000, y: 1000 },
      width: 300,
      height: 100,
    },
  );
  const b = await openBoard(t, initial);
  const operations = [
    {
      op: "addNote",
      id: "answer",
      noteType: "claim",
      content: "Cooler at noon",
    },
    { op: "addNote", id: "first", noteType: "evidence", content: "Park: 2°C" },
    {
      op: "addNote",
      id: "second",
      noteType: "evidence",
      content: "School: no difference",
      width: 320,
      height: 190,
    },
    { op: "addConnection", id: "a", source: "ask", target: "first" },
    {
      op: "addConnection",
      id: "b",
      source: "ask",
      target: "second",
      relation: "related",
    },
    {
      op: "addConnection",
      id: "c",
      source: "first",
      target: "answer",
      relation: "supports",
      label: "At the park",
    },
    {
      op: "addConnection",
      id: "d",
      source: "second",
      target: "answer",
      relation: "contradicts",
    },
  ];
  await runCanvasAgentTool(
    "canvas_preview",
    b.board,
    {
      expectedRevision: await canvasFileHash(b.before),
      sequence: 1,
      operations,
    },
    sampleSource,
    () => {},
    "board-test",
  );
  const preview = currentAgentEdit(b.board.id);
  assert.ok(preview?.kind === "canvas");
  const source = preview.nodes.find((n) => n.id === "ask");
  assert.deepEqual(source?.outgoing, ["first", "second"]);
  assert.equal(source?.endpointOnly, true);
  assert.equal(
    preview.nodes.find((n) => n.id === "first")?.endpointOnly,
    undefined,
  );
  assert.equal(await fs.readFile(b.path, "utf8"), b.before);
  assert.equal(b.live().nodes.length, 2);
  await b.edit(operations);
  const saved = parseStoredCanvas(await fs.readFile(b.path, "utf8")).document;
  assert.deepEqual(saved.nodes, b.live().nodes);
  assert.deepEqual(saved.connections, b.live().connections);
  assert.deepEqual(
    saved.connections.map((edge) =>
      edge.kind === "academic" ? edge.relation : edge.kind,
    ),
    ["basic", "related", "supports", "contradicts"],
  );
  assert.equal(saved.connections[2].label, "At the park");
  assert.deepEqual(saved.nodes.slice(0, 2), initial.nodes);
  for (const { id, position, width, height } of saved.nodes.slice(2)) {
    const box = preview.nodes.find((n) => n.id === id);
    assert.ok(box);
    assert.deepEqual(
      [box.x, box.y, box.width, box.height],
      [position.x, position.y, width, height],
    );
  }
  const [ask, far, answer, first, second] = saved.nodes;
  assert.ok(ask.position.x + ask.width < first.position.x);
  assert.equal(first.position.x, second.position.x);
  assert.ok(first.position.y + first.height < second.position.y);
  assert.deepEqual([second.width, second.height], [320, 190]);
  assert.ok(second.position.x + second.width < answer.position.x);
  assert.ok(answer.position.x < far.position.x);
  assert.equal(
    ask.position.y + ask.height / 2,
    answer.position.y + answer.height / 2,
  );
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
  const auto = { op: "addNote", id: "auto", content: "Evidence" };
  const notes = Array.from({ length: 64 }, (_, i) => ({
    op: "addNote",
    id: "node-" + i,
    content: "A",
    x: i * 20,
    y: 30,
  }));
  for (const ops of [
    [],
    [{ ...auto, x: 10 }],
    [{ ...auto, y: 10 }],
    [
      { op: "addFrame", id: "f", title: "Group", x: 10, y: 20 },
      { ...auto, frameId: "f" },
    ],
    [auto, { op: "moveNodes", nodeIds: ["auto"], dx: 1, dy: 1 }],
    [
      auto,
      notes[0],
      {
        op: "addConnection",
        id: "edge",
        source: "auto",
        target: "node-0",
        relation: "proves",
      },
    ],
    [{ ...notes[0], x: 1e7 }, auto],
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
