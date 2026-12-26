import assert from "node:assert/strict";
import test from "node:test";
import { runOmpRpc } from "../src/modules/agent-runner/omp.ts";
import { finalMessage, fixture } from "./helpers/agent-rpc.ts";

const ready = {
  type: "ready",
  protocolVersion: 1,
  supportedProtocolVersions: [1, 2],
};
const installed = {
  type: "response",
  id: "tools",
  command: "set_host_tools",
  success: true,
  data: { toolNames: ["research_read"] },
};
const state = {
  type: "response",
  id: "state",
  command: "get_state",
  success: true,
  data: { model: { id: "fixture" }, dumpTools: [{ name: "research_read" }] },
};
const started = {
  type: "response",
  id: "prompt",
  command: "prompt",
  success: true,
};
const running = [ready, installed, state, started];
const read = {
  type: "host_tool_call",
  id: "host-1",
  toolCallId: "model-1",
  toolName: "research_read",
  arguments: {},
};
const end = { type: "agent_end", willContinue: false };

test("OMP checks its active tools before disclosing the prompt and correlates replies by host call ID", async () => {
  const { run, pipe, writes } = fixture([
    ...running,
    { ...read, arguments: { canvasOffset: 3 } },
    finalMessage,
    end,
  ]);
  const parameters = {
    type: "object",
    properties: { canvasOffset: { type: "integer" } },
  };
  run.tools = [{ ...run.tools[0], inputSchema: parameters }];
  run.invoke = async (name, args) => {
    assert.equal(name, "research_read");
    assert.deepEqual(args, { canvasOffset: 3 });
    return { revision: "v1" };
  };
  assert.equal(await runOmpRpc(pipe, run), "核对完成");
  assert.deepEqual(writes, [
    {
      type: "set_host_tools",
      id: "tools",
      tools: [
        {
          name: "research_read",
          description: "Read this document",
          parameters,
        },
      ],
    },
    { type: "get_state", id: "state" },
    { type: "prompt", id: "prompt", message: run.prompt },
    {
      type: "host_tool_result",
      id: "host-1",
      isError: false,
      result: {
        content: [{ type: "text", text: '{"revision":"v1"}' }],
        details: {},
      },
    },
  ]);
});

test("OMP receives a failed host result without the host's private diagnostic", async () => {
  const { pipe, run, writes } = fixture([
    ...running,
    read,
    { type: "tool_execution_end", toolName: read.toolName, isError: true },
    finalMessage,
    end,
  ]);
  run.invoke = async () => {
    throw new Error("private path");
  };
  await assert.rejects(runOmpRpc(pipe, run), /OPERATION_FAILED/);
  assert.deepEqual(writes.at(-1), {
    type: "host_tool_result",
    id: read.id,
    isError: true,
    result: {
      content: [{ type: "text", text: "OPERATION_FAILED" }],
      details: {},
    },
  });
});

test("OMP with rejected, missing or extra tools never receives the private prompt", async () => {
  for (const handshake of [
    [{ ...installed, success: false, error: "invalid tool" }],
    [{ ...installed, data: { toolNames: [] } }, state],
    [
      installed,
      {
        ...state,
        data: {
          ...state.data,
          dumpTools: [...state.data.dumpTools, { name: "bash" }],
        },
      },
    ],
  ]) {
    const { pipe, run, writes } = fixture([
      ready,
      ...handshake,
      started,
      finalMessage,
      end,
    ]);
    await assert.rejects(runOmpRpc(pipe, run), /rpc-bridge/);
    assert.ok(!writes.some((frame) => frame.type === "prompt"));
  }
});

test("OMP cannot invoke an unregistered tool or call a registered tool before prompt approval", async (t) => {
  for (const events of [
    [ready, installed, read, state, started],
    [...running, { ...read, toolName: "bash" }],
  ]) {
    const { pipe, run } = fixture([...events, finalMessage, end]);
    const invoke = t.mock.fn(async () => ({}));
    run.invoke = invoke;
    await assert.rejects(runOmpRpc(pipe, run), /rpc-bridge/);
    assert.equal(invoke.mock.callCount(), 0);
  }
});

test("a local OMP command is not a model response, including delayed prompt_result", async () => {
  for (const replies of [
    [{ ...started, data: { agentInvoked: false } }],
    [started, { type: "prompt_result", id: "prompt", agentInvoked: false }],
  ]) {
    const { pipe, run } = fixture([
      ready,
      installed,
      state,
      ...replies,
      finalMessage,
      end,
    ]);
    await assert.rejects(runOmpRpc(pipe, run), /rpc-model/);
  }
});

test("OMP waits past an intermediate agent_end for the answer to a steering instruction", async () => {
  const { pipe, run, writes } = fixture([
    ...running,
    { type: "response", command: "steer", id: "steer", success: true },
    {
      ...finalMessage,
      message: {
        ...finalMessage.message,
        content: [{ type: "text", text: "初步结果" }],
      },
    },
    { type: "agent_end", willContinue: true },
    { type: "message_start", message: { role: "assistant" } },
    finalMessage,
    end,
  ]);
  let accepted: Promise<void>;
  run.onReady = (steer) => {
    assert.ok(steer);
    accepted = steer("只核对第二页");
  };
  assert.equal(await runOmpRpc(pipe, run), "核对完成");
  await accepted!;
  assert.deepEqual(writes.at(-1), {
    type: "steer",
    id: "steer",
    message: "只核对第二页",
  });
});

test("aborting an OMP task sends abort and rejects an unacknowledged steering request", async () => {
  const { pipe, run, writes, controller } = fixture([
    ...running,
    finalMessage,
    end,
  ]);
  let rejected: Promise<void>;
  run.onReady = (steer) => {
    assert.ok(steer);
    rejected = assert.rejects(steer("再核实一次"), /rpc-steer/);
    controller.abort();
  };
  await assert.rejects(runOmpRpc(pipe, run), { name: "AbortError" });
  await rejected!;
  assert.deepEqual(writes.at(-1), { type: "abort" });
});

test("OMP v1 refuses a tool result exceeding its frame limit in UTF-8 bytes", async () => {
  const { pipe, run, writes } = fixture([...running, read, finalMessage, end]);
  run.invoke = async () => ({ text: "字".repeat(360_000) });
  await assert.rejects(runOmpRpc(pipe, run), /LIMIT_EXCEEDED/);
  assert.ok(!writes.some((frame) => frame.type === "host_tool_result"));
});
