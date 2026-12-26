import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  piExecutor,
  ompExecutor,
} from "../src/modules/agent-runner/cli-host.ts";
import type { AgentExecution } from "../src/modules/agent-runner/types.ts";

interface Launch {
  command: string;
  arguments: string[];
  workdir: string;
  environment: Record<string, string>;
  stderr: string;
}

async function host(
  t: TestContext,
  call: (options: Launch) => Promise<unknown>,
  agentDir = "configured",
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sketch pi test "));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const controller = new AbortController();
  const home = "/home/test user";
  const installs = ["v9.0.0", "v24.18.0"].map((version) =>
    path.posix.join(home, ".nvm", "versions", "node", version),
  );
  const pi = path.posix.join(installs[1], "bin", "pi");
  const omp = path.posix.join(home, ".local", "bin", "omp");
  const prefs = new Map<string, string>();
  const subprocess = {
    getEnvironment: () => ({
      HOME: home,
      PATH: "/usr/bin",
      PI_CODING_AGENT_DIR: agentDir,
      SKETCH_MCP_TOKEN: "private-token",
      NODE_OPTIONS: "private-node-options",
    }),
    pathSearch: async (cmd: string, { PATH }: { PATH: string }) => {
      const result = PATH.split(":")
        .map((dir) => path.posix.join(dir, cmd))
        .find(
          (candidate) =>
            candidate === pi ||
            candidate === omp ||
            candidate === path.posix.join(home, "Library", "pnpm", "pi"),
        );
      if (!result) throw new Error("not installed");
      return result;
    },
    call,
  };
  for (const [name, value] of Object.entries({
    ChromeUtils: { importESModule: () => ({ Subprocess: subprocess }) },
    Zotero: { isWin: false, Prefs: prefs },
    PathUtils: {
      tempDir: root,
      parent: path.posix.dirname,
      join: path.posix.join,
      filename: path.posix.basename,
      isAbsolute: path.posix.isAbsolute,
    },
    IOUtils: {
      getChildren: async () => installs,
      createUniqueDirectory: (dir: string, prefix: string) =>
        fs.mkdtemp(path.join(dir, prefix)),
      writeUTF8: fs.writeFile,
      remove: fs.rm,
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const run: AgentExecution = {
    signal: controller.signal,
    tools: [],
    prompt: "private-task",
    invoke: async () => assert.fail("unexpected tool"),
    onText() {},
    onReady() {},
  };
  return { run, controller, root, pi, omp, prefs };
}

test("OMP discovers the local CLI and isolates its profile without changing Pi or remembering a failed launch", async (t) => {
  let launched: Launch | undefined;
  let settings = "";
  const { omp, pi, root, run, prefs } = await host(
    t,
    async (options) => {
      launched = options;
      const config =
        options.arguments[options.arguments.indexOf("--config") + 1];
      settings = await fs.readFile(config, "utf8");
      throw new Error("launch failed");
    },
    "",
  );
  assert.equal(await ompExecutor.executable!(), omp);
  await assert.rejects(ompExecutor.execute(run, omp), /CLI_LAUNCH_FAILED/);
  assert.ok(launched);
  const { environment, workdir } = launched;
  assert.equal(environment.HOME, workdir);
  assert.equal(environment.XDG_CONFIG_HOME, workdir);
  assert.equal(environment.PI_CODING_AGENT_DIR, "/home/test user/.omp/agent");
  assert.ok(launched.arguments.includes("--no-tools"));
  assert.ok(launched.arguments.includes("--no-extensions"));
  assert.match(settings, /disabledProviders: \[native\]/);
  assert.match(settings, /enableProjectConfig: false/);
  assert.doesNotMatch(
    JSON.stringify([launched, settings]),
    /private-task|private-token|private-node-options/,
  );
  assert.equal(prefs.size, 0);
  assert.equal(await piExecutor.executable!(), pi);
  assert.deepEqual(await fs.readdir(root), []);
});

test("GUI launch finds nvm Pi ahead of a stale pnpm shim and removes the extension if spawn fails", async (t) => {
  let launched: Launch | undefined;
  let script: string | undefined;
  const { pi, run, root } = await host(t, async (options) => {
    launched = options;
    const [file] = await fs.readdir(options.workdir);
    script = await fs.readFile(path.join(options.workdir, file), "utf8");
    throw new Error("not executable");
  });
  assert.equal(await piExecutor.executable!(), pi);
  await assert.rejects(piExecutor.execute(run, pi), /CLI_LAUNCH_FAILED/);
  assert.ok(launched && script);
  assert.equal(launched.command, pi);
  assert.equal(launched.environment.PATH.split(":")[0], path.posix.dirname(pi));
  assert.equal(launched.environment.PI_CODING_AGENT_DIR, "configured");
  assert.equal(launched.stderr, "pipe");
  assert.doesNotMatch(
    JSON.stringify([launched, script]),
    /private-task|private-token|private-node-options/,
  );
  assert.deepEqual(await fs.readdir(root), []);
});

test(
  "stopping a nonresponsive Pi waits for the child to exit before removing its workspace",
  { timeout: 5000 },
  async (t) => {
    const reading = Promise.withResolvers<void>();
    const eof = Promise.withResolvers<ArrayBuffer>();
    const killed = Promise.withResolvers<void>();
    const exit = Promise.withResolvers<{ exitCode: number }>();
    const { controller, run, root, pi } = await host(t, async () => ({
      stdin: { write: async () => {} },
      stdout: {
        read() {
          reading.resolve();
          return eof.promise;
        },
      },
      stderr: { read: () => eof.promise },
      kill() {
        killed.resolve();
        eof.resolve(new ArrayBuffer(0));
        return exit.promise;
      },
    }));
    const finished = assert.rejects(piExecutor.execute(run, pi), {
      name: "AbortError",
    });
    await reading.promise;
    controller.abort();
    await killed.promise;
    assert.equal((await fs.readdir(root)).length, 1);
    exit.resolve({ exitCode: -9 });
    await finished;
    assert.deepEqual(await fs.readdir(root), []);
  },
);

test("Pi protocol output survives split UTF-8 characters and independent diagnostic output", async (t) => {
  const records = [
    {
      type: "extension_ui_request",
      method: "notify",
      message: "scholar-sketch:active:[]",
    },
    {
      id: "state",
      type: "response",
      success: true,
      data: { model: { id: "fixture" } },
    },
    {
      id: "prompt",
      type: "response",
      success: true,
      data: { disposition: "started" },
    },
    {
      type: "message_end",
      message: {
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: "完成" }],
      },
    },
    { type: "agent_settled" },
  ]
    .map((r) => JSON.stringify(r) + "\n")
    .join("");
  const bytes = new TextEncoder().encode(records);
  const index = bytes.indexOf(new TextEncoder().encode("完")[0]);
  const chunks = [
    bytes.slice(0, index).buffer,
    bytes.slice(index, index + 1).buffer,
    bytes.slice(index + 1).buffer,
  ];
  const errors = [new TextEncoder().encode("warning\n").buffer];
  let exits = 0;
  const { root, run, pi } = await host(t, async () => ({
    stdin: { write: async () => {} },
    stdout: { read: async () => chunks.shift() ?? new ArrayBuffer(0) },
    stderr: { read: async () => errors.shift() ?? new ArrayBuffer(0) },
    kill: async () => {
      exits++;
      return { exitCode: 0 };
    },
  }));
  assert.equal(await piExecutor.execute(run, pi), "完成");
  assert.equal(exits, 1);
  assert.deepEqual(await fs.readdir(root), []);
});
