import type { AgentExecution } from "./types";
import { object, runRpc, taskSystemPrompt, type RpcPipe } from "./rpc";

// --no-tools alone still discovers user-defined tools and launches MCP servers.
// Override settings only for this process. Stop at one final agent_end.
export const ompSettings = `disabledProviders: [native]
mcp: {enableProjectConfig: false}
memory: {backend: "off"}
memories: {enabled: false}
autolearn: {enabled: false, autoContinue: false}
advisor: {enabled: false}
retry: {enabled: false, modelFallback: false}
compaction: {enabled: false}
startup: {checkUpdate: false}
marketplace: {autoUpdate: "off"}
`;

export function ompArguments(config: string): string[] {
  return [
    "--mode",
    "rpc",
    "--no-session",
    "--no-tools",
    "--no-extensions",
    "--no-skills",
    "--no-rules",
    "--no-lsp",
    "--no-pty",
    "--no-title",
    "--no-prewalk",
    "--config",
    config,
    "--system-prompt",
    taskSystemPrompt,
  ];
}

export function runOmpRpc(pipe: RpcPipe, run: AgentExecution) {
  const tools = run.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    parameters: inputSchema,
  }));
  const expected = tools.map((tool) => tool.name).sort();
  function verify(names: unknown) {
    if (
      !Array.isArray(names) ||
      names.length !== expected.length ||
      names.sort().some((name, i) => name !== expected[i])
    )
      throw new Error("rpc-bridge");
  }
  return runRpc(pipe, run, {
    maxFrameBytes: 1024 * 1024, // OMP RPC v1
    async initialize(read, send) {
      const ready = await read();
      if (ready.type !== "ready" || ready.protocolVersion !== 1)
        throw new Error("rpc-bridge");
      async function response(id: string) {
        for (;;) {
          const event = await read();
          if (event.type === "host_tool_call") throw new Error("rpc-bridge");
          if (event.type !== "response") continue;
          if (event.id !== id || event.success !== true || !object(event.data))
            throw new Error("rpc-bridge");
          return event.data;
        }
      }
      await send({ type: "set_host_tools", id: "tools", tools });
      verify((await response("tools")).toolNames);
      await send({ type: "get_state", id: "state" });
      const state = await response("state");
      if (!Array.isArray(state.dumpTools)) throw new Error("rpc-bridge");
      verify(
        state.dumpTools.map((tool) => (object(tool) ? tool.name : undefined)),
      );
      return state.model;
    },
    acceptsPrompt: (data) => data?.agentInvoked !== false,
    toolCall(event) {
      if (event.type === "prompt_result" && event.agentInvoked === false)
        throw new Error("rpc-model");
      if (event.type !== "host_tool_call") return;
      if (
        typeof event.id !== "string" ||
        typeof event.toolName !== "string" ||
        !object(event.arguments)
      )
        throw new Error("rpc-bridge");
      return {
        name: event.toolName,
        args: event.arguments,
        reply: (result) => ({
          type: "host_tool_result",
          id: event.id,
          result: {
            content: [
              {
                type: "text",
                text: result.error ?? JSON.stringify(result.value),
              },
            ],
            details: {},
          },
          isError: !!result.error,
        }),
      };
    },
    finished: (event) =>
      event.type === "agent_end" && event.willContinue !== true,
  });
}
