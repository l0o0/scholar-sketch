import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";

test(
  "the packaged stdio bridge supports stateless requests without client identity and legacy initialization",
  { timeout: 12_000 },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sketch-mcp-stdio-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const token = "k".repeat(64);
    const requests: unknown[] = [];
    const server = createServer(async (req, res) => {
      assert.equal(req.url, "/scholar-sketch/mcp");
      assert.equal(req.headers.authorization, "Bearer " + token);
      const parts = [];
      for await (const part of req) parts.push(part);
      requests.push(JSON.parse(Buffer.concat(parts).toString()));
      res.end(JSON.stringify({ result: { tools: [], resources: [] } }));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    t.after(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    assert(address && typeof address !== "string");
    const config = path.join(dir, "client.json");
    await fs.writeFile(
      config,
      JSON.stringify({
        token,
        endpoint: `http://127.0.0.1:${address.port}/scholar-sketch/mcp`,
      }),
      { mode: 0o600 },
    );
    const script = fileURLToPath(
      new URL("../addon/content/mcp/scholar-sketch-mcp.mjs", import.meta.url),
    );
    const child = spawn(process.execPath, [script, "--config", config], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    t.after(() => {
      child.kill();
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    let next = 0;
    async function rpc(method: string, params: unknown) {
      const id = ++next;
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
      const line = await lines.next();
      assert(!line.done);
      const reply = JSON.parse(line.value);
      assert.equal(reply.id, id);
      return reply;
    }
    const meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const discover = await rpc("server/discover", { _meta: meta });
    assert.equal(discover.result.resultType, "complete");
    assert.equal(
      discover.result._meta["io.modelcontextprotocol/serverInfo"].name,
      "scholar-sketch",
    );
    const missing = await rpc("resources/list", {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
    });
    assert.equal(missing.error.code, -32602);
    assert.deepEqual(
      (await rpc("resources/list", { _meta: meta })).result.resources,
      [],
    );
    assert.equal(
      (
        await rpc("initialize", {
          protocolVersion: "2025-11-25",
          clientInfo: { name: "legacy", version: "1" },
          capabilities: {},
        })
      ).result.protocolVersion,
      "2025-11-25",
    );
    assert.deepEqual((await rpc("tools/list", {})).result, { tools: [] });
    assert.equal(requests.length, 4);
    const invalid = await rpc("tools/call", {
      name: "research_capabilities",
      arguments: null,
    });
    assert.equal(invalid.error.code, -32602);
    const id = ++next;
    child.stdin.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "research_capabilities" },
      }) + "\n",
    );
    const final = await lines.next();
    assert(!final.done);
    const reply = JSON.parse(final.value);
    assert.equal(reply.id, id);
    assert.ok(reply.result);
    assert.deepEqual(requests.at(-1), {
      operation: "tool",
      name: "research_capabilities",
      arguments: {},
    });
    assert.equal((await lines.next()).done, true);
  },
);
