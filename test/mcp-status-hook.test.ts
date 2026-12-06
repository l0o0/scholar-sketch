import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { handleMcpHttp } from "../src/modules/mcp/http-protocol.ts";

test(
  "the external permission hook exits before the reply and sends only the configured status",
  { timeout: 6000 },
  async (t) => {
    const stateDir = await mkdtemp(join(tmpdir(), "sketch-hook-"));
    t.after(() => rm(stateDir, { recursive: true, force: true }));
    let received = Promise.withResolvers<void>();
    let exited: Promise<unknown>;
    const sequences: number[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.equal(req.url, "/scholar-sketch/mcp");
        const result = await handleMcpHttp(
          {
            method: req.method!,
            headers: Object.fromEntries(
              new Headers(req.headers as Record<string, string>).entries(),
            ),
            data: JSON.parse(Buffer.concat(chunks).toString()),
            searchParams: new URLSearchParams(),
          },
          port,
          async (auth, run) => {
            assert.equal(auth, "Bearer hook-example");
            return run(async (operation) => {
              assert.equal(operation.operation, "tool");
              assert.ok(operation.operation === "tool");
              assert.equal(operation.name, "research_status");
              assert.deepEqual(Object.keys(operation.arguments).sort(), [
                "advisory",
                "kind",
                "sequence",
                "source",
                "state",
                "uri",
              ]);
              assert.equal(operation.arguments.advisory, true);
              sequences.push(Number(operation.arguments.sequence));
              assert.equal(operation.arguments.kind, "permission");
              assert.equal(operation.arguments.state, "blocked");
              assert.equal(operation.arguments.uri, uri);
              return {};
            });
          },
        );
        assert.equal(result.status, 200);
        // Keep the request open until the CLI hook has finished.
        await exited;
        res.end(JSON.stringify(result.body));
        received.resolve();
      } catch (error) {
        res.end();
        received.reject(error);
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;
    const uri = "scholar-sketch://markdown/user/TEST1234";
    for (let i = 0; i < 2; i++) {
      received = Promise.withResolvers<void>();
      const child = spawn(
        process.execPath,
        [
          fileURLToPath(
            new URL("../examples/mcp/agent-status-hook.mjs", import.meta.url),
          ),
          "permission",
        ],
        {
          env: {
            ...process.env,
            XDG_STATE_HOME: stateDir,
            SKETCH_MCP_URL: `http://127.0.0.1:${port}/scholar-sketch/mcp`,
            SKETCH_MCP_TOKEN: "hook-example",
            SKETCH_AGENT_SESSION: "test",
            SKETCH_AGENT_NAME: "Codex",
            SKETCH_TARGET_URI: uri,
          },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      child.stdin.end(
        JSON.stringify({
          transcript_path: "not-sent",
          tool_input: "private input",
        }),
      );
      const exitEvent = once(child, "exit");
      exited = exitEvent;
      assert.equal((await exitEvent)[0], 0);
      await received.promise;
    }
    assert.deepEqual(sequences, [1, 2]);
  },
);
