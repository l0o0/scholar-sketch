import assert from "node:assert/strict";
import type { RpcPipe } from "../../src/modules/agent-runner/rpc.ts";
import type { AgentExecution } from "../../src/modules/agent-runner/types.ts";

export const tools = [
  {
    name: "research_read",
    description: "Read this document",
    inputSchema: { type: "object", properties: {} },
  },
];

export const finalMessage = {
  type: "message_end",
  message: {
    role: "assistant",
    stopReason: "stop",
    content: [{ type: "text", text: "核对完成" }],
  },
};

export function fixture(events: unknown[]) {
  const frames = events.map((evt) => JSON.stringify(evt) + "\r\n").join("");
  const writes: Record<string, unknown>[] = [];
  const chunks = [frames.slice(0, 13), frames.slice(13)];
  const pipe: RpcPipe = {
    read: async () => chunks.shift() ?? "",
    write: async (value) => {
      assert.equal(value.at(-1), "\n");
      writes.push(JSON.parse(value));
    },
  };
  const controller = new AbortController();
  const run: AgentExecution = {
    prompt: "私有任务",
    tools,
    signal: controller.signal,
    invoke: async () => assert.fail("unexpected tool"),
    onReady: () => {},
    onText: () => {},
  };
  return { run, pipe, writes, controller };
}
