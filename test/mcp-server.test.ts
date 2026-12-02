import assert from "node:assert/strict";
import { lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ARTIFACT_MIME_TYPE } from "../src/modules/artifacts/repository.ts";
import {
  getFeedbackConsumerIds,
  grantLocalMcp,
  listLocalMcpGrants,
  revokeLocalMcp,
  startLocalMcp,
  stopLocalMcp,
} from "../src/modules/mcp/server.ts";
import {
  MCP_MAX_REQUEST_BYTES,
  type McpTarget,
} from "../src/modules/mcp/contract.ts";

interface ProbeRequest {
  method: string;
  httpVersion: string;
  queryString: string;
  bodyInputStream: Buffer;
  getHeader(name: string): string;
  hasHeader(name: string): boolean;
}
interface ProbeReply {
  bodyOutputStream: { write(data: number[]): void };
  setHeader(name: string, value: string): void;
  setStatusLine(version: string, code: number): void;
  processAsync(): void;
  finish(): void;
}

class ProbeServer {
  static instances: ProbeServer[] = [];
  static occupied = -2;
  readonly identity = { primaryPort: -1 };
  closed = false;
  readonly handlers = new Map<
    string,
    (request: ProbeRequest, reply: ProbeReply) => void
  >();
  fallback?: (request: ProbeRequest, reply: ProbeReply) => void;

  constructor() {
    ProbeServer.instances.push(this);
  }
  start(port: number) {
    if (port === ProbeServer.occupied) throw new Error("Port is occupied");
    this.identity.primaryPort =
      port < 0 ? (ProbeServer.occupied === 49227 ? 49228 : 49227) : port;
  }
  stop(stopped: () => void) {
    this.closed = true;
    stopped();
  }
  registerPathHandler(
    path: string,
    handler: NonNullable<ProbeServer["fallback"]>,
  ) {
    this.handlers.set(path, handler);
  }
  registerPrefixHandler(
    prefix: string,
    handler: NonNullable<ProbeServer["fallback"]>,
  ) {
    assert.equal(prefix, "/");
    this.fallback = handler;
  }
  request(
    body: string,
    input: {
      token?: string;
      method?: string;
      query?: string;
      path?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    const data = Buffer.from(body);
    const headers = new Map<string, string>([
      ["host", `127.0.0.1:${this.identity.primaryPort}`],
      ["content-type", "application/json"],
      ["content-length", String(data.length)],
      ...Object.entries(input.headers ?? {}),
    ]);
    if (input.token) headers.set("authorization", `Bearer ${input.token}`);
    return new Promise<{
      status: number;
      body: any;
      headers: Record<string, string>;
    }>((resolve) => {
      let asynchronous = false;
      let status = 0;
      const bytes: Buffer[] = [];
      const responseHeaders: Record<string, string> = {};
      const finish = () =>
        resolve({
          status,
          headers: responseHeaders,
          body: JSON.parse(Buffer.concat(bytes).toString("utf8")),
        });
      const handler =
        this.handlers.get(input.path ?? "/scholar-sketch/mcp") ??
        this.fallback!;
      handler(
        {
          method: input.method ?? "POST",
          httpVersion: "1.1",
          queryString: input.query ?? "",
          bodyInputStream: data,
          getHeader: (name) => headers.get(name.toLowerCase())!,
          hasHeader: (name) => headers.has(name.toLowerCase()),
        },
        {
          bodyOutputStream: {
            write: (chunk) => bytes.push(Buffer.from(chunk)),
          },
          setHeader: (name, value) => {
            responseHeaders[name] = value;
          },
          setStatusLine: (_version, code) => {
            status = code;
          },
          processAsync: () => {
            asynchronous = true;
          },
          finish,
        },
      );
      if (!asynchronous) finish();
    });
  }
}

const target: McpTarget = {
  kind: "artifact",
  ref: { library: { type: "user" }, key: "REPORT01" },
};

test("the local listener authenticates an authorized loopback request, persists a hash, and drains before revoking", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mcp-server-"));
  await fs.mkdir(path.join(root, "scholar-sketch"));
  const bindings = globalThis as Record<string, unknown>;
  const previous = {
    ...Object.fromEntries(
      ["Zotero", "IOUtils", "PathUtils", "ChromeUtils", "Components"].map(
        (name) => [name, bindings[name]],
      ),
    ),
  };
  let account: number | false = 31;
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
    ChromeUtils: {
      importESModule(uri: string) {
        assert.equal(uri, "chrome://remote/content/server/httpd.sys.mjs");
        return { HttpServer: ProbeServer };
      },
    },
    Components: {
      Constructor(_contract: string, name: string) {
        if (name === "nsIBinaryInputStream")
          return class {
            constructor(private readonly body: Buffer) {}
            available() {
              return this.body.length;
            }
            readArrayBuffer(size: number, output: ArrayBuffer) {
              new Uint8Array(output).set(this.body.subarray(0, size));
              return size;
            }
          };
        return class {
          constructor(
            private readonly stream: ProbeReply["bodyOutputStream"],
          ) {}
          writeByteArray(chunk: number[]) {
            this.stream.write(chunk);
          }
        };
      },
    },
  });
  t.after(async () => {
    await stopLocalMcp();
    Object.assign(bindings, previous);
    await fs.rm(root, { force: true, recursive: true });
  });

  const catalog = JSON.stringify({ operation: "catalog" });
  await startLocalMcp();
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal(ProbeServer.instances.length, 0);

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
  assert.equal(ProbeServer.instances.length, 0);

  const { grant, clientConfig } = await grantLocalMcp({
    ...input,
    scopes: [...input.scopes],
  });
  const { token } = clientConfig;
  const opened = ProbeServer.instances[0];
  assert.equal(
    clientConfig.endpoint,
    "http://127.0.0.1:49227/scholar-sketch/mcp",
  );
  assert.deepEqual(await listLocalMcpGrants(), [grant]);
  assert.deepEqual(getFeedbackConsumerIds(target), [grant.id]);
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

  assert.equal((await opened.request(catalog)).status, 401);
  assert.equal(
    (await opened.request(catalog, { token: `${id}.${"0".repeat(64)}` }))
      .status,
    401,
  );
  assert.equal(
    (await opened.request(catalog, { token, method: "GET" })).status,
    405,
  );
  assert.equal(
    (await opened.request(catalog, { token, query: "anything" })).status,
    403,
  );
  assert.equal(
    (
      await opened.request(catalog, {
        token,
        headers: { host: "localhost:49227" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await opened.request(catalog, {
        token,
        headers: { origin: "http://127.0.0.1:49227" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await opened.request(catalog, {
        token,
        headers: { "transfer-encoding": "chunked" },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await opened.request(catalog, {
        token,
        headers: { "content-length": String(MCP_MAX_REQUEST_BYTES + 1) },
      })
    ).status,
    413,
  );
  assert.equal((await opened.request("bad", { token })).status, 400);
  for (const path of ["/", "/trace", "/not-an-api"]) {
    const unrelated = await opened.request(catalog, { token, path });
    assert.equal(unrelated.status, 404);
    assert.equal(unrelated.body.error.code, "NOT_FOUND");
  }
  const allowed = await opened.request(catalog, { token });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.result.resources[0].name, "证据表");
  assert.equal(allowed.headers["Cache-Control"], "no-store");
  assert.equal(allowed.headers["Access-Control-Allow-Origin"], undefined);

  account = 99;
  assert.equal((await opened.request(catalog, { token })).status, 401);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  account = 31;
  await stopLocalMcp();
  assert.equal(opened.closed, true);

  profile = path.join(root, "profile-b");
  await startLocalMcp();
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal(ProbeServer.instances.length, 1);
  await stopLocalMcp();

  profile = path.join(root, "profile-a");
  await startLocalMcp();
  const restarted = ProbeServer.instances[1];
  assert.equal(restarted.identity.primaryPort, 49227);
  assert.equal((await restarted.request(catalog, { token })).status, 200);

  resolveItem = async () => {
    throw Object.assign(new Error("/test/native/path"), {
      code: "TARGET_UNAVAILABLE",
    });
  };
  const failure = await restarted.request(catalog, { token });
  assert.equal(failure.status, 404);
  assert.equal(failure.body.error.code, "TARGET_UNAVAILABLE");
  assert.ok(!JSON.stringify(failure.body).includes("/test/native/path"));

  for (const [code, status, retryable] of [
    ["CANVAS_CHANGED", 409, true],
    ["SAVE_FAILED", 409, true],
    ["FRAME_NOT_FOUND", 404, false],
    ["FRAME_FULL", 409, false],
    ["SELECTION_CHANGED", 409, false],
    ["ARTIFACT_SCOPE", 403, false],
    ["ARTIFACT_UNAVAILABLE", 404, false],
    ["UNSUPPORTED_ATTACHMENT", 400, false],
  ] as const) {
    resolveItem = async () => {
      throw Object.assign(new Error("Local details"), { code });
    };
    const response = await restarted.request(catalog, { token });
    assert.equal(response.status, status);
    assert.equal(response.body.error.code, code);
    assert.equal(!!response.body.error.retryable, retryable);
  }
  let entered!: () => void;
  let resume!: () => void;
  const resolving = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const continuation = new Promise<void>((resolve) => {
    resume = resolve;
  });
  resolveItem = async () => {
    entered();
    await continuation;
    return item;
  };
  const pending = restarted.request(catalog, { token });
  await resolving;
  let revoked = false;
  const revoke = revokeLocalMcp(grant.id).then(() => {
    revoked = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal((await restarted.request(catalog, { token })).status, 401);
  assert.equal(revoked, false);
  resume();
  assert.equal((await pending).status, 200);
  await revoke;
  assert.equal(restarted.closed, true);
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal((await restarted.request(catalog, { token })).status, 401);
  await stopLocalMcp();
  await fs.chmod(registry, 0o644);
  await assert.rejects(startLocalMcp(), /could not be accessed securely/);
  assert.equal(ProbeServer.instances.length, 2);
  await fs.chmod(registry, 0o600);

  await startLocalMcp();
  resolveItem = async () => item;
  const failedSave = t.mock.method(disk, "move", async () => {
    throw new Error("/test/private/storage");
  });
  await assert.rejects(
    grantLocalMcp({ ...input, scopes: [...input.scopes] }),
    /^Error: The local MCP grant registry could not be accessed securely$/,
  );
  const rolledBack = ProbeServer.instances[2];
  assert.equal(rolledBack.identity.primaryPort, 49227);
  assert.equal(rolledBack.closed, true);
  assert.deepEqual(await listLocalMcpGrants(), []);
  failedSave.mock.restore();
  const first = await grantLocalMcp({ ...input, scopes: [...input.scopes] });
  await stopLocalMcp();
  ProbeServer.occupied = 49227;
  t.after(() => {
    ProbeServer.occupied = -2;
  });
  await assert.rejects(startLocalMcp(), /listener could not start/);
  assert.deepEqual(getFeedbackConsumerIds(target), []);
  assert.deepEqual(await listLocalMcpGrants(), [first.grant]);
  await revokeLocalMcp(first.grant.id);
  const replacement = await grantLocalMcp({
    ...input,
    scopes: [...input.scopes],
  });
  assert.equal(
    replacement.clientConfig.endpoint,
    "http://127.0.0.1:49228/scholar-sketch/mcp",
  );
  assert.deepEqual(getFeedbackConsumerIds(target), [replacement.grant.id]);
});
