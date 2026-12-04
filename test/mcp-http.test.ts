import assert from "node:assert/strict";
import { test } from "node:test";
import { MCP_MAX_REQUEST_BYTES } from "../src/modules/mcp/contract.ts";
import {
  MCP_HTTP_PATH,
  registerMcpHttpEndpoint,
} from "../src/modules/mcp/http-endpoint.ts";
import {
  handleMcpHttp,
  McpHttpAccessError,
  McpHttpDomainError,
  type McpHttpAuthorize,
  type McpHttpDispatch,
  type McpHttpRequest,
} from "../src/modules/mcp/http-protocol.ts";

const port = 23119;
const token = "Bearer test";
const version = "2026-07-28";
const prefix = "io.modelcontextprotocol/";
const uri = "scholar-sketch://markdown/user/A12BCD34";
const tools = [
  {
    name: "research_capabilities",
    description: "Test catalog",
    inputSchema: { type: "object" },
  },
];
const resources = [{ uri, name: "研究" }];

function post(
  method: string,
  params: Record<string, unknown> = {},
): McpHttpRequest {
  const meta = {
    [prefix + "protocolVersion"]: version,
    [prefix + "clientCapabilities"]: {},
  };
  const data = {
    jsonrpc: "2.0",
    id: 1,
    method,
    params: { _meta: meta, ...params },
  };
  return {
    method: "POST",
    data,
    searchParams: new URLSearchParams(),
    headers: {
      host: "127.0.0.1:" + port,
      authorization: token,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "content-length": String(Buffer.byteLength(JSON.stringify(data))),
      "mcp-protocol-version": version,
      "mcp-method": method,
      ...(typeof params.name === "string" && { "mcp-name": params.name }),
      ...(typeof params.uri === "string" && { "mcp-name": params.uri }),
    },
  };
}

const authorize =
  (dispatch: McpHttpDispatch): McpHttpAuthorize =>
  async (header, run) => {
    if (header !== token) throw new McpHttpAccessError(401, "UNAUTHORIZED");
    return run(dispatch);
  };

test("HTTP grants can discover or directly list, read, and call without a session", async () => {
  const calls: unknown[] = [];
  const auth = authorize(async (op) => {
    calls.push(op);
    if (op.operation === "catalog") return { tools, resources };
    if (op.operation === "resource") return { title: "研究结果" };
    return { revision: "abc" };
  });
  const request = (method: string, params?: Record<string, unknown>) =>
    handleMcpHttp(post(method, params), port, auth);
  const first = await request("tools/list");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.result.tools, tools);
  assert.equal(first.body.result.resultType, "complete");
  assert.equal(first.body.result.cacheScope, "private");
  assert.equal(first.body.result.ttlMs, 0);
  const discovery = await request("server/discover");
  assert.deepEqual(discovery.body.result.supportedVersions, [version]);
  assert.deepEqual(discovery.body.result.capabilities, {
    resources: {},
    tools: {},
  });
  assert.equal(
    discovery.body.result._meta[prefix + "serverInfo"].name,
    "scholar-sketch",
  );
  assert.deepEqual(
    (await request("resources/list")).body.result.resources,
    resources,
  );
  const resource = await request("resources/read", { uri });
  assert.equal(resource.status, 200);
  assert.deepEqual(resource.body.result.contents, [
    { uri, mimeType: "application/json", text: '{"title":"研究结果"}' },
  ]);
  const tool = await request("tools/call", { name: "research_capabilities" });
  assert.deepEqual(tool.body.result.content, [
    { type: "text", text: '{"revision":"abc"}' },
  ]);
  assert.deepEqual(calls.at(-1), {
    operation: "tool",
    name: "research_capabilities",
    arguments: {},
  });
});

test("HTTP validates mirrored metadata, protocol version, and unsupported methods before dispatch", async () => {
  const auth = authorize(async () => assert.fail("Unexpected dispatch"));
  const request = async (rpc: McpHttpRequest) => {
    const { status, body } = await handleMcpHttp(rpc, port, auth);
    return [status, body.error.code, body.error.data];
  };
  const old = post("initialize", { protocolVersion: "2025-11-25" });
  delete old.headers["mcp-protocol-version"];
  assert.deepEqual(await request(old), [400, -32020, { supported: [version] }]);
  const mismatch = post("tools/call", { name: "research_capabilities" });
  mismatch.headers["mcp-name"] = "canvas_questions";
  assert.deepEqual(await request(mismatch), [400, -32020, undefined]);
  const missing = post("ping", { _meta: {} });
  assert.deepEqual(await request(missing), [400, -32602, undefined]);
  const unsupported = post("ping", {
    _meta: {
      [prefix + "protocolVersion"]: "2025-11-25",
      [prefix + "clientCapabilities"]: {},
    },
  });
  unsupported.headers["mcp-protocol-version"] = "2025-11-25";
  assert.deepEqual(await request(unsupported), [
    400,
    -32022,
    { supported: [version], requested: "2025-11-25" },
  ]);
  assert.deepEqual(await request(post("subscriptions/listen")), [
    404,
    -32601,
    undefined,
  ]);
  const encoded = post("tools/call", { name: "不存在" });
  encoded.headers["mcp-name"] =
    "=?base64?" + Buffer.from("不存在").toString("base64") + "?=";
  assert.deepEqual(await request(encoded), [400, -32602, undefined]);
});

test("HTTP distinguishes transport rejection, resource errors and tool execution failures", async () => {
  const auth = authorize(async (op) => {
    if (op.operation === "resource")
      throw new McpHttpDomainError("TARGET_UNAVAILABLE");
    throw new McpHttpDomainError("WRITE_CONFLICT", true);
  });
  const call = post("tools/call", { name: "slides_update" });
  const { status, body } = await handleMcpHttp(call, port, auth);
  assert.equal(status, 200);
  assert.equal(body.result.resultType, "complete");
  assert.equal(body.result.isError, true);
  assert.deepEqual(JSON.parse(body.result.content[0].text), {
    reason: "WRITE_CONFLICT",
    retryable: true,
  });
  const missing = await handleMcpHttp(
    post("resources/read", { uri }),
    port,
    auth,
  );
  assert.equal(missing.body.error.code, -32602);
  delete call.headers.authorization;
  assert.equal((await handleMcpHttp(call, port, auth)).status, 401);
  for (const [change, expected] of [
    [{ host: "localhost:1234" }, 403],
    [{ origin: "null" }, 403],
    [{ "content-length": String(MCP_MAX_REQUEST_BYTES + 1) }, 413],
  ] as const) {
    const bad = { ...call, headers: { ...call.headers, ...change } };
    assert.equal((await handleMcpHttp(bad, port, auth)).status, expected);
  }
  for (const method of ["GET", "DELETE"])
    assert.equal(
      (await handleMcpHttp({ ...call, method }, port, auth)).status,
      405,
    );
});

test("Zotero endpoint ownership and live port determine availability on stop and reload", async (t) => {
  const host = {
    Endpoints: {},
    get port() {
      if (!online) throw Error("Server not initialized");
      return port;
    },
  };
  let online = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { Server: host },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  const register = () =>
    registerMcpHttpEndpoint(authorize(async () => ({ resources, tools })));
  const first = register();
  assert.equal(first.getPort(), undefined);
  online = true;
  assert.equal(first.getPort(), port);
  const Endpoint = host.Endpoints[MCP_HTTP_PATH];
  const [status, responseHeaders, body] = await new Endpoint().init(
    post("resources/list"),
  );
  assert.equal(status, 200);
  assert.equal(responseHeaders["Cache-Control"], "no-store");
  assert.deepEqual(JSON.parse(body).result.resources, resources);
  assert.throws(register, /already registered/);
  first.unregister();
  const second = register();
  first.unregister();
  assert.equal(first.getPort(), undefined);
  assert.equal(second.getPort(), port);
  assert.equal((await new Endpoint().init(post("ping")))[0], 503);
  second.unregister();
  assert.equal(host.Endpoints[MCP_HTTP_PATH], undefined);
});
