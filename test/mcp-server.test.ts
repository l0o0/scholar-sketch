import assert from "node:assert/strict";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  currentAgentStatus,
  currentAgentEdit,
} from "../src/modules/agent-edit-activity.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { workspaceHost } from "./helpers/mcp-workspace.ts";
import { sampleDeck, sampleSource } from "./helpers/slides-fixture.ts";
import { SLIDES_MIME_TYPE } from "../src/modules/slides/detect.ts";
import {
  getFeedbackConsumerIds,
  getLocalMcpHttpConfig,
  getLocalMcpHttpUrl,
  rotateLocalMcpCredential,
  grantLocalMcp,
  listLocalMcpGrants,
  localTaskCatalogs,
  withLocalTaskGrant,
  setLocalMcpWorkspaceRoots,
  revokeLocalMcp,
  startLocalMcp,
  stopLocalMcp,
} from "../src/modules/mcp/server.ts";
import { MCP_HTTP_VERSION } from "../src/modules/mcp/contract.ts";
import {
  targetURI,
  type ArtifactTarget,
} from "../src/modules/research-package/target.ts";
import { MCP_HTTP_PATH } from "../src/modules/mcp/http-endpoint.ts";
import type { McpHttpRequest } from "../src/modules/mcp/http-protocol.ts";

type Endpoint = new () => {
  init(
    request: McpHttpRequest,
  ): Promise<[number, Record<string, string>, string]>;
};
const target: ArtifactTarget = {
  kind: "slides",
  ref: { library: { type: "user" }, key: "SLIDE001" },
};

function hostFile(target: string) {
  return {
    path: target,
    exists: () => existsSync(target),
    normalize() {
      this.path = realpathSync(target);
    },
    equals(other: { path: string }) {
      return this.path === other.path;
    },
    contains(other: { path: string }) {
      return other.path.startsWith(this.path + path.sep);
    },
    isSymlink: () =>
      lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ?? false,
    isFile: () => lstatSync(target).isFile(),
    isDirectory: () => lstatSync(target).isDirectory(),
    get permissions() {
      return lstatSync(target).mode & 0o777;
    },
  };
}

function httpRequest(
  port: number | undefined,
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
    id: 1,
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
    attachmentContentType: SLIDES_MIME_TYPE,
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
    getChildren: (target: string) => fs.readdir(target),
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
      isAbsolute: path.isAbsolute,
      split: (value: string) => value.split(path.sep),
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
        pathToFile: hostFile,
      },
    },
  });
  t.after(async () => {
    await stopLocalMcp();
    Object.assign(bindings, previous);
    await fs.rm(root, { force: true, recursive: true });
  });

  const request = (
    ctor: Endpoint,
    token?: string,
    method?: string,
    params?: Record<string, unknown>,
  ) => httpRequest(port, ctor, token, method, params);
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
      targets: [{ ...target, kind: "canvas" }],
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
  assert.equal(
    allowed.body.result.resources[0].uri,
    "scholar-sketch://slides/user/SLIDE001",
  );
  assert.equal(allowed.headers["Cache-Control"], "no-store");
  assert.deepEqual(getFeedbackConsumerIds(target), [grant.id]);
  // Folder edits must preserve an already authenticated catalog request.
  const workspace = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "mcp-catalog-workspace-")),
  );
  t.after(() => fs.rm(workspace, { force: true, recursive: true }));
  for (const [before, after] of [
    [[], [workspace]],
    [[workspace], []],
  ]) {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    resolveItem = async () => {
      entered.resolve();
      await resume.promise;
      return item;
    };
    const inFlight = request(opened, token);
    await entered.promise;
    try {
      const updated = await setLocalMcpWorkspaceRoots(grant.id, after, before);
      assert.deepEqual(updated.workspaceRoots, after);
    } finally {
      resume.resolve();
    }
    const response = await inFlight;
    assert.equal(response.status, 200);
    assert.equal(response.body.result.resources[0].name, "证据表");
  }
  resolveItem = async () => item;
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
  const missingScope = await calls(opened, "slides_update");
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

async function slidesHttpHost(t: TestContext) {
  const fixture = await workspaceHost(t);
  const { host } = fixture;
  const port = 49227;
  const endpoints: Record<string, Endpoint> = {};
  Object.assign(Zotero, {
    Server: { Endpoints: endpoints, port },
    version: "10.0.9",
  });
  Object.assign(PathUtils, {
    profileDir: path.join(host.root, "profile"),
    isAbsolute: path.isAbsolute,
    split: (value: string) => value.split(path.sep),
  });
  Object.assign(Zotero.File, { pathToFile: hostFile });
  await fs.mkdir(path.join(host.root, "scholar-sketch"), { recursive: true });
  const deck = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const target = { kind: "slides", ref: deck.ref } as const;
  await startLocalMcp();
  t.after(stopLocalMcp);
  return { ...fixture, port, endpoints, target, deck };
}

test("rotating, revoking and stopping a live HTTP grant clear its published draft and status", async (t) => {
  const { port, endpoints, target, deck } = await slidesHttpHost(t);
  for (const action of ["rotate", "revoke", "stop"]) {
    const { clientConfig, grant } = await grantLocalMcp({
      name: "Presence",
      targets: [target],
      scopes: ["read", "write"],
    });
    const result = await httpRequest(
      port,
      endpoints[MCP_HTTP_PATH],
      clientConfig.token,
      "tools/call",
      {
        name: "slides_preview",
        arguments: {
          uri: targetURI(target),
          source: sampleSource,
          expectedRevision: deck.revision,
          sequence: 1,
          patch: {
            slideId: "s-one",
            blockId: "heading",
            value: { id: "heading", type: "heading", text: "Current draft" },
          },
        },
      },
    );
    assert.ok(!result.body.result.isError, JSON.stringify(result.body.result));
    assert.equal(currentAgentStatus(deck.itemID)?.state, "working");
    assert.equal(currentAgentEdit(deck.itemID)?.kind, "slides");
    if (action === "rotate") await rotateLocalMcpCredential(grant.id);
    else if (action === "revoke") await revokeLocalMcp(grant.id);
    else await stopLocalMcp();
    assert.equal(currentAgentStatus(deck.itemID), null);
    assert.equal(currentAgentEdit(deck.itemID), null);
    if (action === "rotate") await revokeLocalMcp(grant.id);
  }
});

test(
  "an admitted workspace import drains on directory removal and shutdown, with committed bytes and no staging left",
  {
    skip: process.platform === "win32" && "Windows uses inline MCP assets",
  },
  async (t) => {
    const {
      host,
      workspace,
      staging,
      figure,
      png,
      port,
      endpoints,
      target,
      deck,
    } = await slidesHttpHost(t);
    const { clientConfig, grant } = await grantLocalMcp({
      name: "Import client",
      targets: [target],
      scopes: ["read", "write"],
      workspaceRoots: [workspace],
    });
    const opened = endpoints[MCP_HTTP_PATH];
    const call = (name: string, args: Record<string, unknown>) =>
      httpRequest(port, opened, clientConfig.token, "tools/call", {
        name,
        arguments: { uri: targetURI(target), ...args },
      });
    let revision = deck.revision;
    for (const action of ["remove", "stop"]) {
      const entered = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      host.beforeWrite(async (filename) => {
        if (path.dirname(path.dirname(filename)) === staging) {
          host.beforeWrite();
          entered.resolve();
          await resume.promise;
        }
      });
      const args = {
        expectedRevision: revision,
        source: sampleSource,
        deck: {
          ...sampleDeck,
          slides: [
            {
              id: "slide",
              layout: "content",
              blocks: [
                { id: action, type: "image", asset: "assets/figure.png" },
              ],
            },
          ],
        },
        assets: [{ id: "figure", path: figure, mimeType: "image/png" }],
      };
      const imported = call("slides_update", args);
      await Promise.race([
        entered.promise,
        imported.then((response) => assert.fail(JSON.stringify(response.body))),
      ]);
      let finished = false;
      const drain = (
        action === "remove"
          ? setLocalMcpWorkspaceRoots(grant.id, [], [workspace])
          : stopLocalMcp()
      ).then(() => {
        finished = true;
      });
      try {
        assert.equal((await fs.readdir(staging)).length, 1);
        if (action === "remove") {
          const [updated] = await listLocalMcpGrants();
          assert.deepEqual(updated.workspaceRoots, []);
          const newRequest = await call("slides_update", args);
          assert.equal(
            JSON.parse(newRequest.body.result.content[0].text).reason,
            "FILE_OUTSIDE_WORKSPACE",
          );
        } else {
          assert.equal((await call("slides_update", args)).status, 503);
        }
        assert.equal(finished, false);
      } finally {
        resume.resolve();
        host.beforeWrite();
      }
      const response = await imported;
      assert.equal(response.status, 200);
      assert.ok(
        !response.body.result.isError,
        JSON.stringify(response.body.result),
      );
      revision = JSON.parse(response.body.result.content[0].text).revision;
      await drain;
      assert.deepEqual(await fs.readdir(staging), []);
      const saved = await slidesService.read(deck.ref, revision);
      const block = saved.deck.slides[0].blocks[0];
      assert.ok(block.type === "image");
      assert.equal(block.id, action);
      const asset = await slidesService.getAsset(
        deck.ref,
        block.asset,
        revision,
      );
      assert.deepEqual(Buffer.from(asset.base64, "base64"), png);
      if (action === "remove") {
        await setLocalMcpWorkspaceRoots(grant.id, [workspace], []);
      }
    }
  },
);

test("local tasks never activate a client and only the relevant authorization cancels and drains them", async (t) => {
  const { target } = await slidesHttpHost(t);
  const create = async (name: string) =>
    (await grantLocalMcp({ name, targets: [target], scopes: ["read"] })).grant;
  const a = await create("A"),
    b = await create("B");
  const catalogs = await localTaskCatalogs();
  assert.deepEqual(
    catalogs.map((c) => [c.name, c.writable, c.resources[0].uri]),
    [
      ["A", false, targetURI(target)],
      ["B", false, targetURI(target)],
    ],
  );
  const start = async (id: string) => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>(),
      finish = Promise.withResolvers<void>();
    const task = withLocalTaskGrant(id, controller, async (grant, check) => {
      assert.equal(grant.id, id);
      assert.equal(grant.httpActivated, false);
      check();
      started.resolve();
      await finish.promise;
      assert.throws(check);
    });
    await started.promise;
    return { signal: controller.signal, finish, task };
  };
  const one = await start(a.id),
    two = await start(b.id);
  let drained = false;
  const cancel = new Promise<void>((resolve) =>
    one.signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  const revoking = revokeLocalMcp(a.id).then(() => {
    drained = true;
  });
  await cancel;
  assert.equal(drained, false);
  assert.equal(two.signal.aborted, false);
  one.finish.resolve();
  await Promise.all([one.task, revoking]);
  assert.equal((await listLocalMcpGrants())[0].httpActivated, false);
  await rotateLocalMcpCredential(b.id);
  assert.equal(two.signal.aborted, true);
  two.finish.resolve();
  await two.task;
});
