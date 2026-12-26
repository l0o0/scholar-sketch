import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import test, { type TestContext } from "node:test";
import { runArtifactTask } from "../src/modules/agent-runner/artifacts.ts";
import type {
  AgentExecution,
  AgentRequest,
} from "../src/modules/agent-runner/types.ts";
import {
  currentAgentEdit,
  currentAgentStatus,
} from "../src/modules/agent-edit-activity.ts";
import type { McpGrant } from "../src/modules/mcp/contract.ts";
import { targetURI } from "../src/modules/research-package/target.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

const heading = { id: "heading", type: "heading", text: "New methods" };
const change = {
  patch: { slideId: "s-one", blockId: "heading", value: heading },
};

async function task(t: TestContext) {
  const host = await setupSlides(t);
  const deck = await slidesApi.create({ deck: sampleDeck });
  const target = { kind: "slides", ref: deck.ref } as const;
  const grant: McpGrant = {
    id: "client",
    name: "Research",
    scopes: ["read", "write"],
    targets: [target],
  };
  const request: AgentRequest = {
    executorName: "Pi",
    path: "/pi",
    prompt: "Update the heading",
    write: true,
    target: {
      uri: targetURI(target),
      title: sampleDeck.title,
      grantId: grant.id,
      grantName: grant.name,
      writable: true,
    },
  };
  const controller = new AbortController();
  const run = (execute: (execution: AgentExecution) => Promise<string>) =>
    runArtifactTask(
      request,
      { controller, onText() {}, onReady() {}, onTool() {}, onCommit() {} },
      grant,
      () => {},
      { agent: "Pi", sessionId: "task-1" },
      execute,
    );
  return { host, deck, request, grant, run, controller };
}

test("a document task cannot elevate a read grant, access another target, or write in read-only mode", async (t) => {
  const { deck, request, grant, run } = await task(t);
  const other = await slidesApi.create({
    deck: { ...sampleDeck, title: "Other" },
  });
  const unexpected = async () =>
    assert.fail("Started a process outside its grant");
  grant.scopes = ["read"];
  await assert.rejects(run(unexpected), { message: "SCOPE_DENIED" });
  request.write = false;
  const uri = request.target.uri;
  request.target.uri = targetURI({ kind: "slides", ref: other.ref });
  await assert.rejects(run(unexpected), { message: "TARGET_UNAVAILABLE" });
  request.target.uri = uri;
  grant.scopes.push("write");
  await run(async ({ tools, invoke }) => {
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ["research_read"],
    );
    await invoke("research_read", {});
    await assert.rejects(invoke("slides_update", change), {
      message: "SCOPE_DENIED",
    });
    return "Summary";
  });
  assert.equal((await slidesApi.read(deck.ref)).revision, deck.revision);
});

test("the task binds one document and its author, previews in memory and reads back its own commit", async (t) => {
  const { deck, run, grant } = await task(t);
  const other = await slidesApi.create({
    deck: { ...sampleDeck, title: "Other" },
  });
  const second = { kind: "slides", ref: other.ref } as const;
  grant.targets.push(second);
  const result = await run(async ({ invoke }) => {
    await assert.rejects(invoke("research_read", { uri: targetURI(second) }), {
      message: "INVALID_ARGUMENT",
    });
    await invoke("research_read", {});
    await assert.rejects(
      invoke("slides_update", { ...change, source: sampleSource }),
      { message: "INVALID_ARGUMENT" },
    );
    await invoke("slides_preview", change);
    const preview = currentAgentEdit(deck.itemID);
    assert.ok(preview?.kind === "slides");
    assert.deepEqual(preview.patch.value, heading);
    assert.equal((await slidesApi.read(deck.ref)).revision, deck.revision);
    await invoke("slides_update", change);
    return ((await invoke("research_read", {})) as { revision: string })
      .revision;
  });
  const saved = await slidesApi.read(deck.ref);
  assert.equal(result, saved.revision);
  assert.deepEqual(saved.deck.slides[0].blocks[0], heading);
  assert.equal(saved.deck.slides[0].notes, sampleDeck.slides[0].notes);
  assert.equal(saved.source.agent, "Pi");
  assert.equal(saved.source.sessionId, "task-1");
  assert.equal((await slidesApi.read(other.ref)).revision, other.revision);
  assert.equal(currentAgentStatus(deck.itemID), null);
});

test("a concurrent manual save wins even when an executor reports success after the conflict", async (t) => {
  const { deck, run } = await task(t);
  await assert.rejects(
    run(async ({ invoke }) => {
      await invoke("research_read", {});
      await slidesApi.update(deck.ref, {
        expectedRevision: deck.revision,
        source: sampleSource,
        deck: { ...sampleDeck, title: "Author's edit" },
      });
      await assert.rejects(invoke("slides_update", change), {
        message: "WRITE_CONFLICT",
      });
      return "Claimed success";
    }),
    { message: "WRITE_CONFLICT" },
  );
  assert.deepEqual((await slidesApi.read(deck.ref)).deck, {
    ...sampleDeck,
    title: "Author's edit",
  });
});

test("cancellation removes the task preview and prevents the pending save", async (t) => {
  const { deck, run, controller } = await task(t);
  await assert.rejects(
    run(async ({ invoke }) => {
      await invoke("research_read", {});
      await invoke("slides_preview", change);
      assert.ok(currentAgentEdit(deck.itemID));
      controller.abort();
      await invoke("slides_update", change);
      return "Claimed success";
    }),
    { name: "AbortError" },
  );
  assert.equal(currentAgentEdit(deck.itemID), null);
  assert.equal(currentAgentStatus(deck.itemID), null);
  assert.equal((await slidesApi.read(deck.ref)).revision, deck.revision);
});

test("a provider cannot report success without reading or after the library becomes read-only", async (t) => {
  const { host, deck, run } = await task(t);
  await assert.rejects(
    run(async () => "Already done"),
    { message: "NO_DOCUMENT_READ" },
  );
  await assert.rejects(
    run(async ({ invoke }) => {
      await invoke("research_read", {});
      host.library.filesEditable = false;
      await assert.rejects(invoke("slides_update", change), {
        message: "READ_ONLY",
      });
      return "Saved";
    }),
    { message: "READ_ONLY" },
  );
  assert.equal((await slidesApi.read(deck.ref)).revision, deck.revision);
});

test("a card excerpt or an unread card on a later page cannot replace the full whiteboard note", async (t) => {
  const { host, grant, request, run } = await task(t);
  Object.assign(Zotero.Items, { get: (id: number) => host.items.get(id) });
  const item = new Zotero.Item("attachment");
  item.attachmentFilename = "Notes.canvas";
  item.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await item.save();
  });
  const board = emptyCanvasDocument();
  board.nodes = Array.from({ length: 65 }, (_, i) => ({
    id: "note-" + i,
    kind: "note" as const,
    noteType: "note" as const,
    content: (i === 0 ? "x".repeat(24000) : "Note") + " tail",
    position: { x: i * 240, y: 0 },
    width: 220,
    height: 120,
  }));
  await fs.mkdir(Zotero.Attachments.getStorageDirectory(item).path, {
    recursive: true,
  });
  const file = (await item.getFilePathAsync())!;
  const original = serializeCanvasDocument(board);
  await fs.writeFile(file, original);
  const target = {
    kind: "canvas",
    ref: { library: { type: "user" }, key: item.key },
  } as const;
  grant.targets = [target];
  request.target.uri = targetURI(target);
  await assert.rejects(
    run(async ({ invoke }) => {
      await invoke("research_read", {});
      for (const id of ["note-0", "note-64"]) {
        await assert.rejects(
          invoke("canvas_edit", {
            operations: [{ op: "updateNote", id, content: "Bad" }],
          }),
          { message: "INCOMPLETE_NOTE" },
        );
      }
      return "Saved";
    }),
    { message: "OPERATION_FAILED" },
  );
  assert.equal(await fs.readFile(file, "utf8"), original);
});
