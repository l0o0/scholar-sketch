// Invoke from a CLI hook with one of the event labels shown in README.md.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { Buffer } from "node:buffer";

const env = process.env;
const states = new Map([
  ["working", { state: "working" }],
  ["permission", { state: "blocked", kind: "permission" }],
  ["done", { state: "done" }],
]);

// Allocate before spawning the sender, so delayed delivery cannot reorder events.
// A single local counter suffices for every session and stores no document data.
async function nextSequence() {
  const { DatabaseSync } = await import("node:sqlite");
  const folder = join(
    env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
    "scholar-sketch",
  );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, "hook-sequence.sqlite"));
  try {
    db.exec(
      "PRAGMA busy_timeout = 500; CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL)",
    );
    return db
      .prepare(
        "INSERT INTO counter VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET seq = seq + 1 RETURNING seq",
      )
      .get().seq;
  } finally {
    db.close();
  }
}

function send(url, state, sequence) {
  const version = "2026-07-28";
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
        advisory: true,
        uri: env.SKETCH_TARGET_URI,
        sequence,
        source: {
          agent: env.SKETCH_AGENT_NAME,
          sessionId: env.SKETCH_AGENT_SESSION,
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
        Authorization: "Bearer " + env.SKETCH_MCP_TOKEN,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "Mcp-Method": rpc.method,
        "Mcp-Name": rpc.params.name,
        "Mcp-Protocol-Version": version,
      },
    },
    (reply) => {
      reply.on("error", () => {});
      reply.resume();
    },
  );
  req.on("error", () => {});
  req.end(body);
}

async function run() {
  const state = states.get(process.argv[2]);
  if (
    !state ||
    !env.SKETCH_MCP_URL ||
    !env.SKETCH_MCP_TOKEN ||
    !env.SKETCH_TARGET_URI ||
    !env.SKETCH_AGENT_SESSION ||
    !env.SKETCH_AGENT_NAME
  )
    return;
  const url = new URL(env.SKETCH_MCP_URL);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/scholar-sketch/mcp" ||
    url.search ||
    url.hash
  )
    return;
  if (process.argv[3] === "--send") {
    send(url, state, Number(process.argv[4]));
    return;
  }
  const sequence = await nextSequence();
  const worker = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      process.argv[2],
      "--send",
      String(sequence),
    ],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  worker.on("error", () => {});
  worker.unref();
}

// Lifecycle hints are best effort and must never interrupt the CLI.
await run().catch(() => {});
