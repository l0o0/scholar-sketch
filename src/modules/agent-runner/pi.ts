import type { AgentExecution, AgentTool } from "./types";
import { object, parse, runRpc, taskSystemPrompt, type RpcPipe } from "./rpc";

export function piArguments(extensionPath: string): string[] {
  return [
    "--mode",
    "rpc",
    "--no-session",
    "--offline",
    "--no-approve",
    // --no-tools also disables explicitly registered extension tools.
    "--no-builtin-tools",
    "--no-mcp",
    "--no-extensions",
    "--no-skills",
    "--no-prompt-templates",
    "--no-themes",
    "--no-context-files",
    "--system-prompt",
    taskSystemPrompt,
    "--extension",
    extensionPath,
  ];
}

const readyPrefix = "scholar-sketch:active:";
const toolPrefix = "scholar-sketch:tool:";

/** Only public tool schemas go into this file. Arguments and results travel over RPC. */
export function piExtension(tools: readonly AgentTool[]): string {
  const catalog = tools.map(({ name, description, inputSchema }) => ({
    name,
    label: name,
    description,
    parameters: inputSchema,
  }));
  return `export default function (pi) {
  const tools = ${JSON.stringify(catalog)};
  for (const tool of tools) {
    pi.registerTool({
      ...tool,
      async execute(id, args, signal, update, ctx) {
        const reply = await ctx.ui.input("${toolPrefix}" + tool.name, JSON.stringify(args), { signal });
        if (reply === undefined) throw new Error("Stopped");
        const result = JSON.parse(reply);
        if (result.error) throw new Error(result.error);
        return { content: [{ type: "text", text: JSON.stringify(result.value) }] };
      }
    });
  }
  pi.on("session_start", (_, ctx) => {
    pi.setActiveTools(tools.map(tool => tool.name));
    ctx.ui.notify("${readyPrefix}" + JSON.stringify(pi.getActiveTools().sort()), "info");
  });
}
`;
}

export function runPiRpc(pipe: RpcPipe, run: AgentExecution) {
  const ready =
    readyPrefix + JSON.stringify(run.tools.map((tool) => tool.name).sort());
  return runRpc(pipe, run, {
    async initialize(read, send) {
      // Pi emits session_start notifications before answering get_state.
      await send({ id: "state", type: "get_state" });
      let registered = false;
      for (;;) {
        const event = await read();
        if (event.type === "extension_ui_request") {
          if (event.method !== "notify") throw new Error("rpc-bridge");
          if (event.message === ready) registered = true;
        }
        if (event.type === "response" && event.id === "state") {
          if (!registered || event.success !== true || !object(event.data))
            throw new Error("rpc-bridge");
          return event.data.model;
        }
      }
    },
    acceptsPrompt: (data) => data?.disposition === "started",
    toolCall(event) {
      if (event.type !== "extension_ui_request" || event.method === "notify")
        return;
      if (
        event.method !== "input" ||
        typeof event.id !== "string" ||
        typeof event.title !== "string" ||
        !event.title.startsWith(toolPrefix) ||
        typeof event.placeholder !== "string"
      )
        throw new Error("rpc-bridge");
      return {
        name: event.title.slice(toolPrefix.length),
        args: parse(event.placeholder),
        reply: (result) => ({
          type: "extension_ui_response",
          id: event.id,
          value: JSON.stringify(result),
        }),
      };
    },
    // agent_end can still be followed by retries or a queued steering message.
    finished: (event) => event.type === "agent_settled",
  });
}
