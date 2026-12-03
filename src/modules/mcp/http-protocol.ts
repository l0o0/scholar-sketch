import { version } from "../../../package.json";
import { MCP_HTTP_VERSION, MCP_MAX_REQUEST_BYTES } from "./contract";
import { registeredTool } from "./tools";

const metaPrefix = "io.modelcontextprotocol/";
const serverInfo = { name: "scholar-sketch", version };
const cachePolicy = { ttlMs: 0, cacheScope: "private" };

type JsonObject = Record<string, unknown>;
type RequestID = string | number | null;
type Operation =
  | { operation: "catalog" }
  | { operation: "resource"; uri: string }
  | { operation: "tool"; name: string; arguments: JsonObject };

export type McpHttpDispatch = (operation: Operation) => Promise<unknown>;
export type McpHttpAuthorize = (
  authorization: string | undefined,
  run: (dispatch: McpHttpDispatch) => Promise<McpHttpReply>,
) => Promise<McpHttpReply>;

export interface McpHttpReply {
  status: number;
  body: JsonObject;
}

export interface McpHttpRequest {
  method: string;
  headers: Record<string, string | undefined>;
  data: unknown;
  searchParams: URLSearchParams;
}

/** Only public failure reasons supplied by the grant/dispatch boundary may cross HTTP. */
export class McpHttpDomainError extends Error {
  constructor(
    readonly reason: string,
    readonly retryable = false,
  ) {
    super(reason);
  }
}

export class McpHttpAccessError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    readonly retryable = false,
  ) {
    super(reason);
  }
}

function object(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function error(
  id: RequestID,
  status: number,
  code: number,
  message: string,
  data?: JsonObject,
): McpHttpReply {
  return {
    status,
    body: {
      jsonrpc: "2.0",
      id,
      error: { code, message, ...(data && { data }) },
    },
  };
}

function complete(id: RequestID, result: JsonObject): McpHttpReply {
  return {
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: {
        ...result,
        resultType: "complete",
        _meta: { [metaPrefix + "serverInfo"]: serverInfo },
      },
    },
  };
}

function matchesName(header: string, name: string): boolean {
  if (!header.startsWith("=?base64?") || !header.endsWith("?=")) {
    return (
      /^[\x20-\x7e\t]+$/.test(header) &&
      header.trim() === header &&
      header === name
    );
  }
  try {
    const bytes = Uint8Array.from(atob(header.slice(9, -2)), (c) =>
      c.charCodeAt(0),
    );
    return (
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      ) === name
    );
  } catch {
    return false;
  }
}

async function route(
  rpc: JsonObject,
  id: Exclude<RequestID, null>,
  method: string,
  headers: McpHttpRequest["headers"],
  dispatch: McpHttpDispatch,
): Promise<McpHttpReply> {
  const mismatch = () =>
    error(
      id,
      400,
      -32020,
      "Required MCP headers are missing or do not match the request",
      method === "initialize" ? { supported: [MCP_HTTP_VERSION] } : undefined,
    );
  const invalid = () => error(id, 400, -32602, "Invalid request parameters");
  const version = headers["mcp-protocol-version"];
  if (
    !version ||
    !/^[!-~]+$/.test(version) ||
    !/^[!-~]+$/.test(method) ||
    method !== headers["mcp-method"]
  )
    return mismatch();
  if (!object(rpc.params) || !object(rpc.params._meta)) return invalid();
  const params = rpc.params;
  const meta = rpc.params._meta;
  if (typeof meta[metaPrefix + "protocolVersion"] !== "string")
    return invalid();
  if (version !== meta[metaPrefix + "protocolVersion"]) return mismatch();
  if (
    method === "tools/call" ||
    method === "resources/read" ||
    method === "prompts/get"
  ) {
    const name = method === "resources/read" ? params.uri : params.name;
    const header = headers["mcp-name"];
    if (!header) return mismatch();
    if (typeof name !== "string") return invalid();
    if (!matchesName(header, name)) return mismatch();
  }
  if (version !== MCP_HTTP_VERSION) {
    return error(id, 400, -32022, "Unsupported protocol version", {
      supported: [MCP_HTTP_VERSION],
      requested: version,
    });
  }
  const info = meta[metaPrefix + "clientInfo"];
  if (
    !object(meta[metaPrefix + "clientCapabilities"]) ||
    (info !== undefined &&
      (!object(info) ||
        typeof info.name !== "string" ||
        typeof info.version !== "string"))
  )
    return invalid();

  switch (method) {
    case "server/discover":
      return complete(id, {
        ...cachePolicy,
        supportedVersions: [MCP_HTTP_VERSION],
        capabilities: { tools: {}, resources: {} },
      });
    case "ping":
      return complete(id, {});
    case "tools/list":
    case "resources/list": {
      if (params.cursor !== undefined) return invalid();
      const catalog = await dispatch({ operation: "catalog" });
      const key = method === "tools/list" ? "tools" : "resources";
      if (!object(catalog) || !Array.isArray(catalog[key]))
        throw new Error("Invalid local catalog");
      return complete(id, { ...cachePolicy, [key]: catalog[key] });
    }
    case "resources/read": {
      const uri = params.uri as string;
      try {
        const result = await dispatch({ operation: "resource", uri });
        return complete(id, {
          ...cachePolicy,
          contents: [
            { uri, mimeType: "application/json", text: JSON.stringify(result) },
          ],
        });
      } catch (problem) {
        if (
          problem instanceof McpHttpDomainError &&
          ["TARGET_UNAVAILABLE", "ITEM_NOT_FOUND", "INVALID_ARGUMENT"].includes(
            problem.reason,
          )
        ) {
          return error(id, 400, -32602, "Resource not found", {
            reason: problem.reason,
            retryable: problem.retryable,
          });
        }
        throw problem;
      }
    }
    case "tools/call": {
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!object(args)) return invalid();
      const name = registeredTool(params.name);
      if (!name) return error(id, 400, -32602, "Unknown tool");
      try {
        const result = await dispatch({
          operation: "tool",
          name,
          arguments: args,
        });
        return complete(id, {
          content: [{ type: "text", text: JSON.stringify(result) }],
        });
      } catch (problem) {
        if (!(problem instanceof McpHttpDomainError)) throw problem;
        return complete(id, {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                reason: problem.reason,
                retryable: problem.retryable,
              }),
            },
          ],
        });
      }
    }
    default:
      return error(id, 404, -32601, "Method not found");
  }
}

export async function handleMcpHttp(
  request: McpHttpRequest,
  port: number | undefined,
  authorize: McpHttpAuthorize,
): Promise<McpHttpReply> {
  const { headers, data } = request;
  if (port === undefined)
    return error(null, 503, -32001, "Local service unavailable");
  if (
    (headers.host !== "127.0.0.1:" + port &&
      headers.host !== "localhost:" + port) ||
    headers.origin !== undefined ||
    request.searchParams.toString()
  ) {
    return error(null, 403, -32001, "Forbidden local request");
  }
  if (request.method !== "POST")
    return error(null, 405, -32600, "POST is required");
  const id =
    object(data) &&
    (typeof data.id === "string" ||
      (typeof data.id === "number" && Number.isSafeInteger(data.id)))
      ? data.id
      : null;
  const length = headers["content-length"];
  if (
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
      headers["content-type"] ?? "",
    ) ||
    headers["transfer-encoding"] !== undefined ||
    headers["content-encoding"] !== undefined ||
    !length ||
    !/^[1-9]\d*$/.test(length)
  )
    return error(id, 400, -32600, "Invalid JSON request");
  if (Number(length) > MCP_MAX_REQUEST_BYTES)
    return error(id, 413, -32600, "Request body too large");
  try {
    return await authorize(headers.authorization, async (dispatch) => {
      const accepts = (headers.accept ?? "")
        .toLowerCase()
        .split(",")
        .map((range) => range.split(";")[0].trim());
      if (
        !accepts.includes("application/json") ||
        !accepts.includes("text/event-stream")
      )
        return error(
          id,
          406,
          -32600,
          "Accept must include application/json and text/event-stream",
        );
      if (
        !object(data) ||
        data.jsonrpc !== "2.0" ||
        typeof data.method !== "string" ||
        id === null
      ) {
        return error(id, 400, -32600, "Expected a JSON-RPC request");
      }
      return route(data, id, data.method, headers, dispatch);
    });
  } catch (problem) {
    if (
      problem instanceof McpHttpAccessError ||
      problem instanceof McpHttpDomainError
    ) {
      return error(
        id,
        problem instanceof McpHttpAccessError ? problem.status : 200,
        -32001,
        "Local service declined the request",
        { reason: problem.reason, retryable: problem.retryable },
      );
    }
    return error(id, 500, -32603, "Local service unavailable");
  }
}
