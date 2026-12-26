import assert from "node:assert/strict";
import test from "node:test";
import { piExtension, runPiRpc } from "../src/modules/agent-runner/pi.ts";
import { finalMessage, fixture, tools } from "./helpers/agent-rpc.ts";

const state = {
  id: "state",
  type: "response",
  success: true,
  data: { model: { id: "fixture" } },
};
const started = {
  id: "prompt",
  type: "response",
  success: true,
  data: { disposition: "started" },
};
const settled = { type: "agent_settled", aborted: false };
const ready = {
  type: "extension_ui_request",
  method: "notify",
  message: 'scholar-sketch:active:["research_read"]',
};

test("Pi registers the generated tools and completes a private RPC tool round trip", async () => {
  const source = Buffer.from(piExtension(tools)).toString("base64");
  const extension = await import("data:text/javascript;base64," + source);
  let active: string[] = [];
  let start: () => void;
  let notice: string;
  let tool: {
    name: string;
    execute: (...args: unknown[]) => Promise<{ content: { text: string }[] }>;
  };
  extension.default({
    registerTool(t: typeof tool) {
      tool = t;
    },
    on(event: string, callback: (...args: unknown[]) => void) {
      assert.equal(event, "session_start");
      start = () =>
        callback(
          {},
          {
            ui: {
              notify: (message: string) => {
                notice = message;
              },
            },
          },
        );
    },
    setActiveTools(names: string[]) {
      active = names;
    },
    getActiveTools() {
      return active;
    },
  });
  start!();
  assert.deepEqual(active, ["research_read"]);
  const { content } = await tool!.execute("one", {}, undefined, undefined, {
    ui: {
      async input(title: string, placeholder: string) {
        const request = {
          type: "extension_ui_request",
          id: "read",
          method: "input",
          title,
          placeholder,
        };
        const { run, pipe, writes } = fixture([
          { ...ready, message: notice },
          state,
          started,
          request,
          finalMessage,
          settled,
        ]);
        run.invoke = async (name, args) => {
          assert.equal(name, "research_read");
          assert.deepEqual(args, {});
          return { revision: "v1" };
        };
        assert.equal(await runPiRpc(pipe, run), "核对完成");
        assert.equal(writes[1].message, run.prompt);
        assert.equal(writes[2].type, "extension_ui_response");
        assert.equal(writes[2].id, "read");
        return writes[2].value;
      },
    },
  });
  assert.deepEqual(JSON.parse(content[0].text), { revision: "v1" });
});

test("Pi must advertise exactly the requested tools before receiving the prompt", async () => {
  const { run, pipe, writes } = fixture([
    { ...ready, message: 'scholar-sketch:active:["bash","research_read"]' },
    state,
  ]);
  await assert.rejects(runPiRpc(pipe, run), /rpc-bridge/);
  assert.deepEqual(
    writes.map((w) => w.type),
    ["get_state"],
  );
});

test("Pi streams only user-facing text, acknowledges steering and waits for settlement after retries", async () => {
  const { run, pipe, writes } = fixture([
    ready,
    state,
    started,
    { type: "response", id: "steer", success: true },
    { type: "agent_end", willRetry: true },
    { type: "message_start", message: { role: "assistant" } },
    ...[
      ["thinking_delta", "internal"],
      ["text_delta", "核对"],
      ["text_delta", "中"],
    ].map(([type, delta]) => ({
      type: "message_update",
      assistantMessageEvent: { type, delta },
    })),
    finalMessage,
    settled,
  ]);
  let sent: Promise<void>;
  run.onReady = (steer) => {
    assert.ok(steer);
    sent = steer("只看本页");
  };
  const texts: string[] = [];
  run.onText = (t) => texts.push(t);
  assert.equal(await runPiRpc(pipe, run), "核对完成");
  await sent!;
  assert.equal(writes.at(-1)?.message, "只看本页");
  assert.deepEqual(texts, ["核对", "核对中"]);
});

test("an aborted tool cannot forward its result to Pi", async () => {
  const { run, pipe, writes, controller } = fixture([
    ready,
    state,
    started,
    {
      type: "extension_ui_request",
      method: "input",
      id: "read",
      title: "scholar-sketch:tool:research_read",
      placeholder: "{}",
    },
  ]);
  run.invoke = async () => {
    controller.abort();
    return { content: "private" };
  };
  await assert.rejects(runPiRpc(pipe, run), { name: "AbortError" });
  assert.deepEqual(
    writes.map((w) => w.type),
    ["get_state", "prompt", "abort"],
  );
});

test("Pi failures stay failures even after partial output and never expose provider diagnostics", async () => {
  const { run, pipe } = fixture([
    ready,
    state,
    started,
    {
      type: "message_end",
      message: {
        ...finalMessage.message,
        stopReason: "error",
        errorMessage: "private diagnostic",
      },
    },
    settled,
  ]);
  await assert.rejects(runPiRpc(pipe, run), { message: "rpc-model" });
});

test("a tool rejected by Pi before reaching the host must succeed on retry before completion", async () => {
  const failure = {
    type: "tool_execution_end",
    toolName: "research_read",
    isError: true,
  };
  for (const retry of [false, true]) {
    const { pipe, run } = fixture([
      ready,
      state,
      started,
      failure,
      ...(retry ? [{ ...failure, isError: false }] : []),
      finalMessage,
      settled,
    ]);
    if (retry) assert.equal(await runPiRpc(pipe, run), "核对完成");
    else await assert.rejects(runPiRpc(pipe, run), /OPERATION_FAILED/);
  }
});
