import assert from "node:assert/strict";
import { constants, lstatSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  installMcpClientAdapter,
  mcpClientFiles,
  publishMcpClientConfig,
  removeMcpClientConfig,
} from "../src/modules/mcp/client-files";

test("MCP client files are private, isolated per grant and safely replaced or removed", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "scholar-sketch-mcp-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mode = (path: string) => lstat(path).then(({ mode }) => mode & 0o777);
  const paths = new Map<string, PropertyDescriptor | undefined>();
  const globals = {
    Zotero: {
      isWin: process.platform === "win32",
      DataDirectory: { dir: root },
      File: {
        pathToFile: (path: string) => ({
          permissions: lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0,
          isSymlink: () =>
            lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ??
            false,
        }),
        getContentsFromURLAsync: async () => source,
      },
    },
    PathUtils: { join, parent: dirname },
    IOUtils: {
      exists: async (path: string) =>
        !!(await lstat(path).catch(() => undefined)),
      makeDirectory: (path: string, options: { permissions: number }) =>
        mkdir(path, { mode: options.permissions, recursive: true }),
      stat: async (path: string) => ({
        type: (await lstat(path)).isDirectory() ? "directory" : "regular",
      }),
      createUniqueFile: async (
        directory: string,
        prefix: string,
        permissions: number,
      ) => {
        const path = join(directory, prefix + "-" + ++sequence);
        await (await open(path, "wx", permissions)).close();
        return path;
      },
      readUTF8: (path: string) => readFile(path, "utf8"),
      writeUTF8: (path: string, content: string) => writeFile(path, content),
      remove: (path: string) => rm(path, { force: true }),
      move: async (
        from: string,
        to: string,
        options: { noOverwrite: boolean },
      ) => {
        if (options.noOverwrite) {
          await copyFile(from, to, constants.COPYFILE_EXCL);
          await rm(from);
        } else await rename(from, to);
      },
    },
  };
  let source = "export const build = 1;";
  let sequence = 0;
  for (const [key, value] of Object.entries(globals)) {
    paths.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => {
    for (const [key, descriptor] of paths) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  const first = "13333333-4444-4555-8666-777777777777";
  const second = "23333333-4444-4555-8666-777777777777";
  const authorized = {
    endpoint: "http://127.0.0.1:4455/mcp",
    token: "test-only",
  };
  assert.equal(await mcpClientFiles(first), undefined);
  await installMcpClientAdapter();
  await publishMcpClientConfig(first, authorized);
  await publishMcpClientConfig(second, { ...authorized, token: "test-second" });
  const firstFiles = (await mcpClientFiles(first))!;
  const secondFiles = (await mcpClientFiles(second))!;
  assert.equal(firstFiles.adapter, secondFiles.adapter);
  assert.notEqual(firstFiles.configuration, secondFiles.configuration);
  assert.deepEqual(
    JSON.parse(await readFile(firstFiles.configuration, "utf8")),
    authorized,
  );
  if (process.platform !== "win32") {
    assert.equal(await mode(dirname(firstFiles.configuration)), 0o700);
    assert.equal(await mode(firstFiles.configuration), 0o600);
  }

  await assert.rejects(
    publishMcpClientConfig(first, { ...authorized, token: "replacement" }),
  );
  assert.deepEqual(
    JSON.parse(await readFile(firstFiles.configuration, "utf8")),
    authorized,
  );
  source = "export const build = 2;";
  await installMcpClientAdapter();
  assert.equal(await readFile(firstFiles.adapter, "utf8"), source);
  await removeMcpClientConfig(first);
  assert.equal(await mcpClientFiles(first), undefined);
  assert.deepEqual(await mcpClientFiles(second), secondFiles);
  assert.equal((await readdir(dirname(firstFiles.configuration))).length, 2);
});
