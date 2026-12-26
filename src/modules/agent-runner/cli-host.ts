import { piArguments, piExtension, runPiRpc } from "./pi";
import type { AgentExecution, AgentExecutor } from "./types";
import { getPref, setPref } from "../../utils/prefs";
import { getString } from "../../utils/locale";
import { ompArguments, ompSettings, runOmpRpc } from "./omp";
import type { RpcPipe } from "./rpc";

type Environment = Record<string, string>;
interface Cli {
  name: string;
  command: string;
  preference: "piExecutable" | "ompExecutable";
  prepare(
    workdir: string,
    env: Environment,
    run: AgentExecution,
  ): Promise<string[]>;
  rpc(pipe: RpcPipe, run: AgentExecution): Promise<string>;
}

const pi: Cli = {
  name: "Pi",
  command: "pi",
  preference: "piExecutable",
  rpc: runPiRpc,
  async prepare(workdir, _env, run) {
    const extension = PathUtils.join(workdir, "sketch.mjs");
    await IOUtils.writeUTF8(extension, piExtension(run.tools));
    return piArguments(extension);
  },
};
const omp: Cli = {
  name: "OMP",
  command: "omp",
  preference: "ompExecutable",
  rpc: runOmpRpc,
  async prepare(workdir, env) {
    // Keep OMP's configured account and model without discovering other
    // clients' plugins, rules or MCP profiles through the user's home.
    const home = Zotero.isWin ? env.USERPROFILE : env.HOME;
    if (!env.PI_CODING_AGENT_DIR) {
      if (!home) throw new Error("CLI_LAUNCH_FAILED");
      env.PI_CODING_AGENT_DIR = PathUtils.join(home, ".omp", "agent");
    }
    for (const key of [
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "XDG_CONFIG_HOME",
      "XDG_CACHE_HOME",
      "XDG_DATA_HOME",
      "XDG_STATE_HOME",
    ])
      env[key] = workdir;
    const config = PathUtils.join(workdir, "sketch.yml");
    await IOUtils.writeUTF8(config, ompSettings);
    return ompArguments(config);
  },
};

function cliExecutor(cli: Cli): AgentExecutor {
  const { name, command, preference } = cli;
  return {
    name,
    async executable() {
      return getPref(preference) || findExecutable(command);
    },
    async execute(run, path) {
      if (!path) throw new Error("CLI_LAUNCH_FAILED");
      return executeCli(cli, path, {
        ...run,
        onReady(steer) {
          setPref(preference, path);
          setPref("agentTaskExecutor", name);
          run.onReady(steer);
        },
      });
    },
    describeError(code) {
      const args = { agent: name };
      switch (code) {
        case "CLI_LAUNCH_FAILED":
          return getString("agent-run-launch-error", { args });
        case "rpc-bridge":
        case "rpc-protocol":
          return getString("agent-run-bridge-error", { args });
        case "rpc-model":
          return getString("agent-run-model-error", { args });
        default:
          return undefined;
      }
    },
  };
}

export const piExecutor = cliExecutor(pi);
export const ompExecutor = cliExecutor(omp);

interface InputPipe {
  read(): Promise<ArrayBuffer>;
}
interface Child {
  stdin: { write(value: string): Promise<unknown> };
  stdout: InputPipe;
  stderr: InputPipe;
  kill(): Promise<{ exitCode: number }>;
}
interface SubprocessAPI {
  getEnvironment(): Environment;
  pathSearch(command: string, env: Environment): Promise<string>;
  call(options: {
    command: string;
    arguments: string[];
    environment: Environment;
    workdir: string;
    stderr: "pipe";
  }): Promise<Child>;
}

function subprocess() {
  const { Subprocess } = ChromeUtils.importESModule(
    "resource://gre/modules/Subprocess.sys.mjs",
  ) as { Subprocess: SubprocessAPI };
  return Subprocess;
}

// Finder launches do not source shell profiles. Look for nvm installations
// without executing any shell or running the discovered CLI.
async function searchPath(env: Environment) {
  if (Zotero.isWin) return env.PATH || env.Path || "";
  const dirs = (env.PATH || "").split(":").filter((p) => p.startsWith("/"));
  dirs.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin");
  if (env.HOME) {
    const nvm = env.NVM_DIR || PathUtils.join(env.HOME, ".nvm");
    const versions = await IOUtils.getChildren(
      PathUtils.join(nvm, "versions", "node"),
      { ignoreAbsent: true },
    ).catch(() => []); // An inaccessible optional installation must not hide an explicit path.
    for (const folder of versions.sort((a, b) =>
      b.localeCompare(a, "en", { numeric: true }),
    )) {
      if (/^v\d+\.\d+\.\d+$/.test(PathUtils.filename(folder)))
        dirs.push(PathUtils.join(folder, "bin"));
    }
    dirs.push(
      PathUtils.join(env.HOME, ".local", "bin"),
      PathUtils.join(env.HOME, "Library", "pnpm"),
      PathUtils.join(env.HOME, ".bun", "bin"),
    );
  }
  return [...new Set(dirs)].join(":");
}

async function findExecutable(command: string): Promise<string> {
  const api = subprocess();
  const env = api.getEnvironment();
  const PATH = await searchPath(env);
  return api
    .pathSearch(Zotero.isWin ? command + ".exe" : command, { ...env, PATH })
    .catch(() => "");
}

async function environment(api: SubprocessAPI, path: string, workdir: string) {
  const env = api.getEnvironment();
  // Use the CLI's configured account. Never forward arbitrary parent credentials,
  // MCP tokens or NODE_OPTIONS to a child process.
  const vars: Environment = {
    TMPDIR: workdir,
    TMP: workdir,
    TEMP: workdir,
    PWD: workdir,
  };
  for (const key of [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "SystemRoot",
    "LANG",
    "LC_ALL",
    "PI_CODING_AGENT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
  ]) {
    if (env[key]) vars[key] = env[key];
  }
  // npm's #!/usr/bin/env node should use the interpreter alongside the CLI.
  vars.PATH = [PathUtils.parent(path), await searchPath(env)].join(
    Zotero.isWin ? ";" : ":",
  );
  return vars;
}

async function communicate(child: Child, run: AgentExecution, rpc: Cli["rpc"]) {
  const { signal } = run;
  const decoder = new TextDecoder();
  let stopped: Promise<unknown> | undefined;
  // Gecko kill() waits for exit and escalates to a forced kill after SIGTERM.
  const stop = () => (stopped ??= child.kill());
  let deadline: ReturnType<typeof setTimeout>;
  let timedOut = false;
  const cancel = () => {
    clearTimeout(deadline);
    deadline = setTimeout(stop, 200); // Give RPC abort a chance to complete.
  };
  deadline = setTimeout(() => {
    timedOut = true;
    void stop();
  }, 30_000);
  signal.addEventListener("abort", cancel, { once: true });
  const diagnostics = (async () => {
    try {
      while ((await child.stderr.read()).byteLength) {
        // Never mix diagnostics with protocol records or log provider data.
      }
    } catch {
      // A failed diagnostic pipe cannot be drained, so stop its writer.
      await stop();
    }
  })();
  try {
    signal.throwIfAborted();
    return await rpc(
      {
        async read() {
          for (;;) {
            const bytes = await child.stdout.read();
            if (!bytes.byteLength) return decoder.decode();
            const chunk = decoder.decode(bytes, { stream: true });
            if (chunk) return chunk; // A partial UTF-8 code point is not EOF.
          }
        },
        async write(value) {
          await child.stdin.write(value);
        },
      },
      {
        ...run,
        onReady(steer) {
          clearTimeout(deadline);
          run.onReady(steer);
        },
      },
    );
  } catch (error) {
    signal.throwIfAborted();
    if (timedOut) throw new Error("CLI_LAUNCH_FAILED", { cause: error });
    throw error;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancel);
    await Promise.all([stop(), diagnostics]);
  }
}

async function executeCli(
  cli: Cli,
  path: string,
  run: AgentExecution,
): Promise<string> {
  run.signal.throwIfAborted();
  if (!path || path.includes("\0") || !PathUtils.isAbsolute(path))
    throw new Error("CLI_LAUNCH_FAILED");
  const api = subprocess();
  const workdir = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "scholar-sketch-" + cli.command + "-",
    0o700,
  );
  try {
    const env = await environment(api, path, workdir);
    const args = await cli.prepare(workdir, env, run);
    run.signal.throwIfAborted();
    const child = await api
      .call({
        command: path,
        arguments: args,
        environment: env,
        workdir,
        stderr: "pipe",
      })
      .catch(() => {
        throw new Error("CLI_LAUNCH_FAILED");
      });
    return await communicate(child, run, cli.rpc);
  } finally {
    await IOUtils.remove(workdir, { recursive: true, ignoreAbsent: true });
  }
}
