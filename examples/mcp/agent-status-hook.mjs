// Invoke from a CLI hook with one of the event labels shown in README.md.
import { spawn } from "node:child_process";
import { request } from "node:http";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { Buffer } from "node:buffer";
import { performance } from "node:perf_hooks";

const {
  SKETCH_MCP_URL,
  SKETCH_MCP_TOKEN,
  SKETCH_TARGET_URI,
  SKETCH_AGENT_SESSION,
  SKETCH_AGENT_NAME,
} = process.env;
const states = new Map([
  ["working", { state: "working" }],
  ["permission", { state: "blocked", kind: "permission" }],
  ["done", { state: "done" }],
]);
const state = states.get(process.argv[2]);

if (
  state &&
  SKETCH_MCP_URL &&
  SKETCH_MCP_TOKEN &&
  SKETCH_TARGET_URI &&
  SKETCH_AGENT_SESSION &&
  SKETCH_AGENT_NAME
) {
  if (process.argv[3] !== "--send") {
    // Capture event order before scheduling network delivery. The host rejects delayed events.
    const sequence = Math.floor(
      (performance.timeOrigin + performance.now()) * 1000,
    );
    const worker = spawn(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        process.argv[2],
        "--send",
        String(sequence),
      ],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    worker.on("error", () => {});
    worker.unref();
  } else {
    try {
      const url = new URL(SKETCH_MCP_URL);
      if (
        url.protocol === "http:" &&
        url.hostname === "127.0.0.1" &&
        !url.username &&
        !url.password &&
        url.pathname === "/scholar-sketch/mcp" &&
        !url.search &&
        !url.hash
      ) {
        const version = "2026-07-28";
        const sequence = Number(process.argv[4]);
        const rpc = {
          jsonrpc: "2.0",
          id: sequence,
          method: "tools/call",
          params: {
            name: "research_status",
            _meta: {
              "io.modelcontextprotocol/protocolVersion": version,
              "io.modelcontextprotocol/clientCapabilities": {},
            },
            arguments: {
              ...state,
              uri: SKETCH_TARGET_URI,
              sequence,
              source: {
                agent: SKETCH_AGENT_NAME,
                sessionId: SKETCH_AGENT_SESSION,
                at: new Date().toISOString(),
              },
            },
          },
        };
        const body = JSON.stringify(rpc);
        const req = request(
          url,
          {
            method: "POST",
            agent: false,
            signal: globalThis.AbortSignal.timeout(1500),
            headers: {
              Authorization: "Bearer " + SKETCH_MCP_TOKEN,
              Accept: "application/json, text/event-stream",
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(body),
              "Mcp-Method": rpc.method,
              "Mcp-Name": rpc.params.name,
              "Mcp-Protocol-Version": version,
            },
          },
          (reply) => reply.resume(),
        );
        req.on("error", () => {});
        req.end(body);
      }
    } catch {
      // Reporting is best effort. A configuration error must leave CLI work unaffected.
    }
  }
}
