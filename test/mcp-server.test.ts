import assert from "node:assert/strict";
import { lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ARTIFACT_MIME_TYPE } from "../src/modules/artifacts/repository.ts";
import {
  getFeedbackConsumerIds,
  getLocalMcpHttpConfig,
  getLocalMcpHttpUrl,
  rotateLocalMcpCredential,
  grantLocalMcp,
  listLocalMcpGrants,
  revokeLocalMcp,
  startLocalMcp,
  stopLocalMcp,
} from "../src/modules/mcp/server.ts";
import {
  MCP_HTTP_VERSION,
  targetURI,
  type McpTarget,
} from "../src/modules/mcp/contract.ts";
import { MCP_HTTP_PATH } from "../src/modules/mcp/http-endpoint.ts";
import type { McpHttpRequest } from "../src/modules/mcp/http-protocol.ts";

type Endpoint = new () => {
  init(
    request: McpHttpRequest,
  ): Promise<[number, Record<string, string>, string]>;
};
const target: McpTarget = {
  kind: "artifact",
  ref: { library: { type: "user" }, key: "REPORT01" },
};

test("HTTP grants activate per connection, rotate without losing scope, and drain on revocation and shutdown", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-server-"));
  await fs.mkdir(path.join(root, "scholar-sketch"));
  const bindings = globalThis as Record<string, unknown>;
  const previous = {
    ...Object.fromEntries(
      ["Zotero", "IOUtils", "PathUtils"].map((name) => [name, bindings[name]]),
    ),
  };
  const endpoints: Record<string, Endpoint> = {};
  let port: number | undefined = 49227;
  let account: number | false = 31;
  const logged: Error[] = [];
  let profile = path.join(root, "profile-a");
  let resolveItem = async () => item;
  let sequence = 0;
  const item = {
    id: 1,
    key: target.ref.key,
    libraryID: 1,
    deleted: false,
    attachmentContentType: ARTIFACT_MIME_TYPE,
    attachmentLinkMode: 0,
    isRegularItem: () => false,
    isAttachment: () => true,
    getField: () => "证据表",
  };
  const disk = {
    exists: (target: string) =>
      fs.access(target).then(
        () => true,
        () => false,
      ),
    read: async (target: string, { maxBytes }: { maxBytes?: number } = {}) =>
      new Uint8Array((await fs.readFile(target)).subarray(0, maxBytes)),
    write: (target: string, bytes: Uint8Array) => fs.writeFile(target, bytes),
    move: (source: string, destination: string) =>
      fs.rename(source, destination),
    makeDirectory: async (
      target: string,
      { permissions }: { permissions: number },
    ) => {
      await fs.mkdir(target, { mode: permissions, recursive: true });
    },
    createUniqueFile: async (
      directory: string,
      prefix: string,
      mode: number,
    ) => {
      const temporary = path.join(directory, `${prefix}-${++sequence}`);
      await fs.writeFile(temporary, "", { flag: "wx", mode });
      return temporary;
    },
    remove: (target: string, { ignoreAbsent }: { ignoreAbsent: boolean }) =>
      fs.rm(target, { force: ignoreAbsent }),
  };
  Object.assign(bindings, {
    PathUtils: {
      join: path.join,
      get profileDir() {
        return profile;
      },
    },
    IOUtils: disk,
    Zotero: {
      logError: (error: Error) => logged.push(error),
      version: "10.0.9",
      Server: {
        Endpoints: endpoints,
        get port() {
          if (port === undefined) throw new Error("Server stopped");
          return port;
        },
      },
      isWin: false,
      DataDirectory: { dir: root },
      Users: { getCurrentUserID: () => account },
      Libraries: { userLibraryID: 1 },
      Items: {
        getByLibraryAndKey: (library: number, key: string) =>
          library === 1 && key === item.key ? item : undefined,
        getByLibraryAndKeyAsync: (library: number, key: string) =>
          library === 1 && key === item.key ? resolveItem() : undefined,
      },
      Attachments: { LINK_MODE_IMPORTED_FILE: 0 },
      File: {
        pathToFile(target: string) {
          return {
            isSymlink: () => lstatSync(target).isSymbolicLink(),
            isFile: () => lstatSync(target).isFile(),
            isDirectory: () => lstatSync(target).isDirectory(),
            get permissions() {
              return lstatSync(target).mode & 0o777;
            },
          };
        },
      },
    },
  });
  t.after(async () => {
    await stopLocalMcp();
    Object.assign(bindings, previous);
    await fs.rm(root, { force: true, recursive: true });
  });

  let seq = 0;
  function request(
    ctor: Endpoint,
    token?: string,
    method = "resources/list",
    params: Record<string, unknown> = {},
  ) {
    const name =
      method === "tools/call"
        ? String(params.name)
        : method === "resources/read"
          ? String(params.uri)
          : undefined;
    const data = {
      jsonrpc: "2.0",
      id: ++seq,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MCP_HTTP_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    };
    return new ctor()
      .init({
        method: "POST",
        searchParams: new URLSearchParams(),
        data,
        headers: {
          host: `127.0.0.1:${port}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(JSON.stringify(data))),
          "mcp-method": method,
          "mcp-protocol-version": MCP_HTTP_VERSION,
          ...(name && { "mcp-name": name }),
          ...(token && { authorization: "Bearer " + token }),
        },
      })
      .then(([status, headers, body]) => ({
        status,
        headers,
        body: JSON.parse(body),
      }));
  }
  await startLocalMcp();
  assert.deepEqual(await listLocalMcpGrants(), []);
  const opened = endpoints[MCP_HTTP_PATH];
  assert.ok(opened);
  const input = {
    name: "Research client",
    targets: [target],
    scopes: ["read", "review"] as const,
  };
  await assert.rejects(
    grantLocalMcp({ ...input, scopes: ["review"] }),
    /grant is invalid/,
  );
  await assert.rejects(
    grantLocalMcp({
      ...input,
      scopes: ["read"],
      targets: [{ ...target, ref: { ...target.ref, key: "MISSING1" } }],
    }),
    /grant target is unavailable/,
  );
  await assert.rejects(
    grantLocalMcp({
      ...input,
      scopes: ["read"],
      targets: [{ ...target, kind: "slides" }],
    }),
    /grant target is unavailable/,
  );
  for (const present of [
    { ...item, deleted: true },
    { ...item, attachmentLinkMode: 2 },
    { ...item, parentItem: { deleted: true } },
  ]) {
    resolveItem = async () => present;
    await assert.rejects(
      grantLocalMcp({ ...input, scopes: ["read"] }),
      /grant target is unavailable/,
    );
  }
  resolveItem = async () => item;

  const { grant, clientConfig } = await grantLocalMcp({
    ...input,
    scopes: [...input.scopes],
  });
  let { token } = clientConfig;
  assert.equal(
    clientConfig.endpoint,
    "http://127.0.0.1:49227/scholar-sketch/mcp",
  );
  assert.deepEqual(await listLocalMcpGrants(), [grant]);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  assert.deepEqual(
    getFeedbackConsumerIds({
      ...target,
      ref: { ...target.ref, key: "OTHER001" },
    }),
    [],
  );

  const registryRoot = path.join(root, "scholar-sketch", "mcp");
  const [owner] = await fs.readdir(registryRoot);
  const ownerDir = path.join(registryRoot, owner);
  const registry = path.join(ownerDir, "grants.json");
  for (const dir of [registryRoot, ownerDir])
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(registry)).mode & 0o777, 0o600);
  const persisted = await fs.readFile(registry, "utf8");
  const [id, secret] = token.split(".");
  assert.ok(!persisted.includes(secret));
  assert.equal(JSON.parse(persisted).grants[0].id, id);
  assert.match(JSON.parse(persisted).grants[0].digest, /^[a-f0-9]{64}$/);

  assert.equal((await request(opened)).status, 401);
  assert.equal((await request(opened, `${id}.${"0".repeat(64)}`)).status, 401);
  assert.equal((await request(opened, token, "unknown/method")).status, 404);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  const failedActivation = t.mock.method(disk, "move", async () => {
    throw new Error("registry temporarily unavailable");
  });
  const domainSuccess = await request(opened, token);
  assert.equal(domainSuccess.status, 200);
  assert.equal(domainSuccess.body.result.resources[0].name, "证据表");
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  assert.equal(
    JSON.parse(await fs.readFile(registry, "utf8")).grants[0].httpActivated,
    false,
  );
  assert.equal(logged.length, 1);
  failedActivation.mock.restore();
  const allowed = await request(opened, token);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.result.resources[0].name, "证据表");
  assert.equal(allowed.headers["Cache-Control"], "no-store");
  assert.deepEqual(getFeedbackConsumerIds(target), [grant.id]);
  const rotated = await rotateLocalMcpCredential(grant.id);
  assert.equal(rotated.id, grant.id);
  assert.equal(rotated.httpActivated, true);
  const newConfig = await getLocalMcpHttpConfig(grant.id);
  assert.ok(newConfig);
  assert.notEqual(newConfig.token, token);
  assert.equal((await request(opened, token)).status, 401);
  token = newConfig.token;
  assert.deepEqual(getFeedbackConsumerIds(target), [grant.id]);
  const calls = (ctor: Endpoint, name: string, uri = targetURI(target)) =>
    request(ctor, token, "tools/call", { name, arguments: { uri } });
  const missingScope = await calls(opened, "artifact_revise");
  assert.equal(missingScope.body.result.isError, true);
  assert.equal(
    JSON.parse(missingScope.body.result.content[0].text).reason,
    "SCOPE_DENIED",
  );
  const otherTarget = await calls(
    opened,
    "research_read",
    targetURI({ ...target, ref: { ...target.ref, key: "OTHER001" } }),
  );
  assert.equal(
    JSON.parse(otherTarget.body.result.content[0].text).reason,
    "TARGET_UNAVAILABLE",
  );
  account = 99;
  assert.equal((await request(opened, token)).status, 401);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  await assert.rejects(getLocalMcpHttpConfig(grant.id));
  account = 31;
  port = undefined;
  assert.equal(getLocalMcpHttpUrl(), undefined);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  port = 49227;
  await stopLocalMcp();
  assert.equal(endpoints[MCP_HTTP_PATH], undefined);
  profile = path.join(root, "profile-b");
  await startLocalMcp();
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal((await request(endpoints[MCP_HTTP_PATH], token)).status, 401);
  await stopLocalMcp();
  profile = path.join(root, "profile-a");
  port = 49228;
  await startLocalMcp();
  let restarted = endpoints[MCP_HTTP_PATH];
  assert.notEqual(restarted, opened);
  assert.equal((await request(opened, token)).status, 503);
  assert.equal((await request(restarted, token)).status, 200);
  assert.equal(
    (await getLocalMcpHttpConfig(grant.id))?.url,
    "http://127.0.0.1:49228" + MCP_HTTP_PATH,
  );
  for (const [reason, retryable] of [
    ["CANVAS_CHANGED", true],
    ["SAVE_FAILED", true],
    ["FRAME_NOT_FOUND", false],
    ["FRAME_FULL", false],
    ["SELECTION_CHANGED", false],
    ["ARTIFACT_SCOPE", false],
    ["ARTIFACT_UNAVAILABLE", false],
    ["UNSUPPORTED_ATTACHMENT", false],
  ] as const) {
    resolveItem = async () => {
      throw Object.assign(new Error("/test/native/path"), { code: reason });
    };
    const response = await calls(restarted, "research_read");
    assert.equal(response.status, 200);
    assert.equal(response.body.result.isError, true);
    assert.deepEqual(JSON.parse(response.body.result.content[0].text), {
      reason,
      retryable,
    });
    assert.ok(!JSON.stringify(response.body).includes("/test/native/path"));
  }
  // Both operations stop new admissions while a previously authenticated domain read is waiting.
  for (const action of ["stop", "revoke"]) {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    resolveItem = async () => {
      entered.resolve();
      await resume.promise;
      return item;
    };
    const pending = request(restarted, token);
    await entered.promise;
    let done = false;
    const draining = (
      action === "stop" ? stopLocalMcp() : revokeLocalMcp(grant.id)
    ).then(() => {
      done = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(
      (await request(restarted, token)).status,
      action === "stop" ? 503 : 401,
    );
    assert.equal(done, false);
    resume.resolve();
    assert.equal((await pending).status, 200);
    await draining;
    if (action === "stop") {
      await startLocalMcp();
      restarted = endpoints[MCP_HTTP_PATH];
      assert.deepEqual(getFeedbackConsumerIds(target), [grant.id]);
    }
  }
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal((await request(restarted, token)).status, 401);
  await stopLocalMcp();
  if (process.platform !== "win32") {
    await fs.chmod(registry, 0o644);
    await assert.rejects(startLocalMcp(), /could not be accessed securely/);
    assert.equal(endpoints[MCP_HTTP_PATH], undefined);
    await fs.chmod(registry, 0o600);
  }
  await startLocalMcp();
  resolveItem = async () => item;
  const failedSave = t.mock.method(disk, "move", async () => {
    throw new Error("/test/private/storage");
  });
  await assert.rejects(
    grantLocalMcp({ ...input, scopes: [...input.scopes] }),
    /^Error: The local MCP grant registry could not be accessed securely$/,
  );
  assert.deepEqual(await listLocalMcpGrants(), []);
  failedSave.mock.restore();
  assert.ok((await grantLocalMcp({ ...input, scopes: ["read"] })).grant.id);
});
