import assert from "node:assert/strict";
import { constants, lstatSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  cleanupMigratedMcpConfig,
  persistMcpHttpToken,
  readMcpHttpToken,
  removeMcpHttpToken,
} from "../src/modules/mcp/client-files";
import {
  grantDigest,
  mcpProfileDirectory,
  readMcpGrantRegistry,
  rotateMcpGrantCredential,
  writeMcpGrantRegistry,
} from "../src/modules/mcp/grants";

test("v1 credentials migrate per profile and v2 preserves grant identity across rotation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "scholar-sketch-mcp-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mode = (path: string) => lstat(path).then(({ mode }) => mode & 0o777);
  const paths = new Map<string, PropertyDescriptor | undefined>();
  let profileDir = join(root, "profile-a");
  const globals = {
    Zotero: {
      isWin: process.platform === "win32",
      DataDirectory: { dir: root },
      File: {
        pathToFile: (path: string) => ({
          isFile: () => lstatSync(path).isFile(),
          isDirectory: () => lstatSync(path).isDirectory(),
          permissions: lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0,
          isSymlink: () =>
            lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ??
            false,
        }),
      },
    },
    PathUtils: {
      join,
      parent: dirname,
      get profileDir() {
        return profileDir;
      },
    },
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
      read: async (path: string, { maxBytes }: { maxBytes: number }) =>
        (await readFile(path)).subarray(0, maxBytes),
      write: (path: string, content: Uint8Array) => writeFile(path, content),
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
  // Both profiles share the v1 directory and its adapter.
  const shared = join(root, "scholar-sketch", "mcp-client");
  await mkdir(shared, { recursive: true, mode: 0o700 });
  const firstConfig = join(shared, `connection-${first}.json`);
  const secondConfig = join(shared, `connection-${second}.json`);
  const adapter = join(shared, "scholar-sketch-mcp.mjs");
  await writeFile(adapter, "// shared v1 adapter", { mode: 0o600 });
  const secondSecret = "b".repeat(64);
  const secondToken = `${second}.${secondSecret}`;
  const secondContent = JSON.stringify({
    endpoint: "http://127.0.0.1:44001/mcp",
    token: secondToken,
  });
  await writeFile(secondConfig, secondContent, { mode: 0o600 });
  const secret = "a".repeat(64);
  const token = `${first}.${secret}`;
  const target = {
    kind: "markdown",
    ref: { library: { type: "user" }, key: "MANUS001" },
  } as const;
  const old = {
    id: first,
    name: "Reviewer",
    scopes: ["read", "review"],
    targets: [target],
    accountID: 31,
    digest: await grantDigest(secret),
  };
  profileDir = join(root, "profile-b");
  await writeFile(
    join((await mcpProfileDirectory(true))!, "grants.json"),
    JSON.stringify({
      version: 1,
      port: 44001,
      grants: [{ ...old, id: second, digest: await grantDigest(secondSecret) }],
    }),
    { mode: 0o600 },
  );
  profileDir = join(root, "profile-a");
  const directory = (await mcpProfileDirectory(true))!;
  await writeFile(
    join(directory, "grants.json"),
    JSON.stringify({
      version: 1,
      port: 42312,
      grants: [
        { ...old, targets: [target, { kind: "artifact", ref: target.ref }] },
        {
          ...old,
          id: second,
          targets: [{ kind: "artifact", ref: target.ref }],
        },
      ],
    }),
    { mode: 0o600 },
  );
  await writeFile(
    firstConfig,
    JSON.stringify({ endpoint: "http://127.0.0.1:42312/mcp", token }),
    { mode: 0o600 },
  );
  const registry = await readMcpGrantRegistry();
  const [legacy, retiredOnly] = registry.grants;
  assert.deepEqual(legacy.targets, [target]);
  assert.deepEqual(retiredOnly.targets, []);
  assert.deepEqual(legacy.workspaceRoots, []);
  assert.equal(legacy.httpActivated, false);
  assert.equal(await readMcpHttpToken(legacy), token);
  const active = { ...legacy, httpActivated: true };
  await writeMcpGrantRegistry({ ...registry, grants: [active] });
  assert.equal(
    JSON.parse(await readFile(join(directory, "grants.json"), "utf8")).version,
    2,
  );
  await cleanupMigratedMcpConfig(active);
  await assert.rejects(lstat(firstConfig), { code: "ENOENT" });
  assert.equal(await readFile(secondConfig, "utf8"), secondContent);
  assert.equal(await readFile(adapter, "utf8"), "// shared v1 adapter");
  assert.equal(
    await readMcpHttpToken((await readMcpGrantRegistry()).grants[0]),
    token,
  );
  const rotated = await rotateMcpGrantCredential(active);
  assert.notEqual(rotated.token, token);
  assert.deepEqual(rotated.grant, { ...active, digest: rotated.grant.digest });
  await persistMcpHttpToken(rotated.grant, rotated.token);
  // Preparing a rotation leaves the committed credential exportable until the registry switches.
  assert.equal(await readMcpHttpToken(active), token);
  await writeMcpGrantRegistry({ ...registry, grants: [rotated.grant] });
  await removeMcpHttpToken(active);
  assert.equal(
    await readMcpHttpToken((await readMcpGrantRegistry()).grants[0]),
    rotated.token,
  );
  if (process.platform !== "win32")
    assert.equal(
      await mode(
        join(directory, `http-${first}-${rotated.grant.digest}.token`),
      ),
      0o600,
    );
  profileDir = join(root, "profile-b");
  const [legacyB] = (await readMcpGrantRegistry()).grants;
  assert.equal(legacyB.id, second);
  assert.equal(legacyB.httpActivated, false);
  assert.equal(await readMcpHttpToken(legacyB), secondToken);
  assert.equal(await readMcpHttpToken(rotated.grant), undefined);
  // Recover a missing plaintext credential without deleting the grant.
  await rm(secondConfig);
  assert.equal(await readMcpHttpToken(legacyB), undefined);
  const replacementB = await rotateMcpGrantCredential(legacyB);
  await persistMcpHttpToken(replacementB.grant, replacementB.token);
  await writeMcpGrantRegistry({ grants: [replacementB.grant] });
  const [reloadedB] = (await readMcpGrantRegistry()).grants;
  assert.deepEqual(reloadedB, {
    ...legacyB,
    digest: replacementB.grant.digest,
  });
  assert.equal(await readMcpHttpToken(reloadedB), replacementB.token);
  const foreign = JSON.stringify({ token: `${first}.${"b".repeat(64)}` });
  await writeFile(firstConfig, foreign, { mode: 0o600 });
  await cleanupMigratedMcpConfig(active);
  assert.equal(
    await readFile(firstConfig, "utf8"),
    foreign,
    "Unknown ownership preserves the old configuration",
  );
});
