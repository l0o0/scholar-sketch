import {
  grantCoversItem,
  MCP_MAX_REQUEST_BYTES,
  type McpTarget,
} from "./contract";
import { dispatchMcp } from "./dispatch";
import {
  FeedbackAwaitingAcknowledgment,
  removeGrantReceipts,
  setFeedbackConsumerLookup,
} from "./feedback-receipts";
import {
  createMcpGrant,
  currentMcpAccount,
  digestMatches,
  grantDigest,
  parseMcpBearer,
  publicGrant,
  readMcpGrantRegistry,
  validMcpGrantId,
  writeMcpGrantRegistry,
  type McpGrantInput,
  type McpGrantRecord,
  type McpGrantRegistry,
} from "./grants";

const LOOPBACK = "127.0.0.1";
const ROUTE = "/scholar-sketch/mcp";
const MAX_REQUESTS = 8;

interface HttpRequest {
  method: string;
  httpVersion: string;
  queryString: string;
  bodyInputStream: nsIInputStream;
  getHeader(name: string): string;
  hasHeader(name: string): boolean;
}

interface HttpResponse {
  bodyOutputStream: nsIOutputStream;
  setHeader(name: string, value: string, merge: boolean): void;
  setStatusLine(httpVersion: string, code: number, description: string): void;
  processAsync(): void;
  finish(): void;
}

interface NativeHttpServer {
  identity: { primaryPort: number };
  start(port: number): void;
  stop(callback: () => void): void;
  registerPathHandler(
    path: string,
    handler: (request: HttpRequest, response: HttpResponse) => void,
  ): void;
  registerPrefixHandler(
    prefix: string,
    handler: (request: HttpRequest, response: HttpResponse) => void,
  ): void;
}

let registry: McpGrantRegistry | undefined;
let ready = false;
let server: NativeHttpServer | undefined;
let management: Promise<unknown> = Promise.resolve();
let count = 0;
const pending = new Map<Promise<void>, string>();
const revoking = new Set<string>();

function serializeManagement<T>(operation: () => Promise<T>): Promise<T> {
  const current = management.catch(() => undefined).then(operation);
  management = current.then(
    () => undefined,
    () => undefined,
  );
  return current;
}

async function loadRegistry() {
  registry ??= await readMcpGrantRegistry();
  return registry;
}

function endpoint(port: number) {
  return `http://${LOOPBACK}:${port}${ROUTE}`;
}

function listener(port = -1): number {
  if (server) return server.identity.primaryPort;
  let native: NativeHttpServer | undefined;
  try {
    const { HttpServer } = ChromeUtils.importESModule(
      "chrome://remote/content/server/httpd.sys.mjs",
    ) as { HttpServer: new () => NativeHttpServer };
    native = new HttpServer();
    const current = native;
    const notFound = (request: HttpRequest, response: HttpResponse) =>
      send(request, response, undefined, {
        status: 404,
        code: "NOT_FOUND",
        message: "Local MCP route not found",
      });
    native.registerPathHandler("/", notFound);
    native.registerPathHandler("/trace", notFound);
    native.registerPrefixHandler("/", notFound);
    native.registerPathHandler(ROUTE, (request, response) =>
      handleRequest(current, request, response),
    );
    native.start(port);
    server = native;
    return native.identity.primaryPort;
  } catch {
    throw new Error("The local MCP listener could not start");
  }
}

function closeListener() {
  const active = server;
  server = undefined;
  // Gecko stops accepting connections synchronously. Its completion callback
  // also waits for native clients that have only sent part of an HTTP request.
  active?.stop(() => {});
}

function assertManagementReady() {
  if (!ready) throw new Error("The local MCP service is unavailable");
}

export function startLocalMcp(): Promise<void> {
  ready = true;
  return serializeManagement(async () => {
    if (!ready) return;
    const state = await loadRegistry();
    if (!ready) return;
    if (state.grants.length) listener(state.port);
    setFeedbackConsumerLookup(getFeedbackConsumerIds);
  });
}

export function stopLocalMcp(): Promise<void> {
  ready = false;
  return serializeManagement(async () => {
    try {
      closeListener();
    } finally {
      await Promise.allSettled(pending.keys());
      registry = undefined;
      setFeedbackConsumerLookup(() => []);
    }
  });
}

export function listLocalMcpGrants() {
  return serializeManagement(async () => {
    assertManagementReady();
    return (await loadRegistry()).grants.map(publicGrant);
  });
}

export function grantLocalMcp(input: McpGrantInput) {
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const { grant, token } = await createMcpGrant(input);
    assertManagementReady();
    const alreadyListening = !!server;
    const port = listener(state.grants.length ? state.port : undefined);
    try {
      const next = { port, grants: [...state.grants, grant] };
      await writeMcpGrantRegistry(next);
      registry = next;
      setFeedbackConsumerLookup(getFeedbackConsumerIds);
    } catch (error) {
      if (!alreadyListening) closeListener();
      throw error;
    }
    return {
      grant: publicGrant(grant),
      clientConfig: { endpoint: endpoint(port), token },
    };
  });
}

export function revokeLocalMcp(id: string) {
  if (!validMcpGrantId(id))
    return Promise.reject(new Error("Invalid local MCP grant identifier"));
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const grants = state.grants.filter((grant) => grant.id !== id);
    if (grants.length === state.grants.length) return { receiptsRemoved: true };
    revoking.add(id);
    try {
      // Finish requests admitted before the revoke. Requests still hashing a
      // credential must pass the admission check again and cannot start.
      await Promise.allSettled(
        [...pending]
          .filter(([, grantID]) => id === grantID)
          .map(([operation]) => operation),
      );
      const revoked = state.grants.find((grant) => grant.id === id)!;
      const next = { port: state.port, grants };
      await writeMcpGrantRegistry(next);
      registry = next;
      if (!grants.length) closeListener();
      try {
        await removeGrantReceipts(revoked);
        return { receiptsRemoved: true };
      } catch (error) {
        Zotero.logError(
          error instanceof Error ? error : new Error(String(error)),
        );
        return { receiptsRemoved: false };
      }
    } finally {
      revoking.delete(id);
    }
  });
}

export function getFeedbackConsumerIds(target: McpTarget): string[] {
  if (!ready || !server || !registry?.grants.length) return [];
  const { library, key } = target.ref;
  const libraryID =
    library.type === "user"
      ? Zotero.Libraries.userLibraryID
      : Zotero.Groups.get(library.groupID)?.libraryID;
  const item = libraryID
    ? Zotero.Items.getByLibraryAndKey(libraryID, key)
    : undefined;
  if (!item) return [];
  const account = currentMcpAccount();
  return registry.grants
    .filter(
      (grant) =>
        grant.accountID === account &&
        grant.scopes.includes("review") &&
        grantCoversItem(grant, target, item),
    )
    .map(({ id }) => id);
}

export const localMcpManagement = {
  listLocalMcpGrants,
  grantLocalMcp,
  revokeLocalMcp,
};

interface Failure {
  status: number;
  code: string;
  message: string;
  retryable?: boolean;
}

const AUTH: Failure = {
  status: 401,
  code: "UNAUTHORIZED",
  message: "Local MCP authorization failed",
};
const INVALID: Failure = {
  status: 400,
  code: "INVALID_ARGUMENT",
  message: "Invalid local MCP request",
};
const FAILED: Failure = {
  status: 500,
  code: "OPERATION_FAILED",
  message: "The research operation failed",
};
const FORBIDDEN: Failure = {
  status: 403,
  code: "FORBIDDEN",
  message: "The request is outside the authorized grant",
};
const BUSY: Failure = {
  status: 429,
  code: "BUSY",
  message: "The local MCP server is busy",
  retryable: true,
};
const scopedErrors = new Map<string, Omit<Failure, "code">>([
  [
    "INVALID_ARGUMENT",
    { status: 400, message: "Invalid research operation arguments" },
  ],
  ["FORBIDDEN", FORBIDDEN],
  ["NOT_CANVAS", { status: 400, message: "Expected a canvas attachment" }],
  [
    "UNSUPPORTED_ATTACHMENT",
    { status: 400, message: "The attachment type is unsupported" },
  ],
  ["CANVAS_OPEN", { status: 409, message: "The canvas is open in an editor" }],
  [
    "CANVAS_CHANGED",
    { status: 409, message: "The target canvas changed", retryable: true },
  ],
  [
    "SAVE_FAILED",
    { status: 409, message: "The canvas could not be saved", retryable: true },
  ],
  [
    "FRAME_NOT_FOUND",
    { status: 404, message: "The target frame is unavailable" },
  ],
  ["FRAME_FULL", { status: 409, message: "The target frame has no space" }],
  ["SELECTION_CHANGED", { status: 409, message: "The selected cards changed" }],
  [
    "ARTIFACT_SCOPE",
    { status: 403, message: "The source belongs to another library" },
  ],
  [
    "ARTIFACT_UNAVAILABLE",
    { status: 404, message: "The source is unavailable" },
  ],
  ["SCOPE_DENIED", FORBIDDEN],
  [
    "TARGET_UNAVAILABLE",
    { status: 404, message: "The authorized target is unavailable" },
  ],
  [
    "ITEM_NOT_FOUND",
    { status: 404, message: "The authorized target is unavailable" },
  ],
  [
    "REVISION_NOT_FOUND",
    { status: 404, message: "The requested revision is unavailable" },
  ],
  [
    "ASSET_NOT_FOUND",
    { status: 404, message: "The requested resource is unavailable" },
  ],
  [
    "FEEDBACK_NOT_FOUND",
    { status: 404, message: "The requested feedback is unavailable" },
  ],
  [
    "READ_ONLY",
    { status: 403, message: "The authorized library is read-only" },
  ],
  [
    "WRITE_CONFLICT",
    {
      status: 409,
      message: "The research document has changed",
      retryable: true,
    },
  ],
  [
    "REVISION_CONFLICT",
    {
      status: 409,
      message: "The requested research revision has changed",
      retryable: true,
    },
  ],
  [
    "IDEMPOTENCY_CONFLICT",
    { status: 409, message: "The operation conflicts with an earlier request" },
  ],
  [
    "DESTINATION_EXISTS",
    { status: 409, message: "The destination already exists" },
  ],
  [
    "INVALID_STATE",
    {
      status: 409,
      message: "The research document is not in the required state",
    },
  ],
  [
    "INCOMPLETE_PACKAGE",
    {
      status: 409,
      message: "The research package is incomplete",
      retryable: true,
    },
  ],
  [
    "LIMIT_EXCEEDED",
    { status: 413, message: "The research operation exceeds a size limit" },
  ],
]);

function scopedError(error: unknown): Failure {
  if (error === AUTH) return AUTH;
  if (error instanceof FeedbackAwaitingAcknowledgment)
    return {
      status: 409,
      code: "INVALID_STATE",
      message:
        "Authorized review clients still need to acknowledge this feedback",
      retryable: true,
    };
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    const entry = scopedErrors.get(error.code);
    if (entry) return { ...entry, code: error.code };
  }
  return FAILED;
}

function header(request: HttpRequest, name: string) {
  return request.hasHeader(name) ? request.getHeader(name) : undefined;
}

function send(
  request: HttpRequest,
  response: HttpResponse,
  result: unknown,
  failure?: Failure,
) {
  const payload = failure
    ? {
        error: {
          code: failure.code,
          message: failure.message,
          ...(failure.retryable ? { retryable: true } : {}),
        },
      }
    : { result: result ?? null };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  response.setStatusLine(
    request.httpVersion,
    failure?.status ?? 200,
    failure ? "Request rejected" : "OK",
  );
  response.setHeader("Content-Type", "application/json; charset=utf-8", false);
  response.setHeader("Cache-Control", "no-store", false);
  response.setHeader("X-Content-Type-Options", "nosniff", false);
  const BinaryOutputStream = Components.Constructor(
    "@mozilla.org/binaryoutputstream;1",
    "nsIBinaryOutputStream",
    "setOutputStream",
  );
  const output = new BinaryOutputStream(response.bodyOutputStream);
  for (let start = 0; start < bytes.length; start += 32_768) {
    output.writeByteArray(Array.from(bytes.subarray(start, start + 32_768)));
  }
}

function readBody(request: HttpRequest, size: number) {
  const BinaryInputStream = Components.Constructor(
    "@mozilla.org/binaryinputstream;1",
    "nsIBinaryInputStream",
    "setInputStream",
  );
  const input = new BinaryInputStream(request.bodyInputStream);
  if (input.available() !== size) throw INVALID;
  const bytes = new Uint8Array(size);
  if (input.readArrayBuffer(size, bytes.buffer) !== size) throw INVALID;
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  ) as unknown;
}

async function authorizedOperation(
  native: NativeHttpServer,
  request: HttpRequest,
  response: HttpResponse,
  bearer: NonNullable<ReturnType<typeof parseMcpBearer>>,
  size: number,
) {
  const active = (grant: McpGrantRecord | undefined): grant is McpGrantRecord =>
    !!grant &&
    ready &&
    server === native &&
    grant.accountID === currentMcpAccount() &&
    !!registry?.grants.includes(grant);
  const grant = registry?.grants.find((record) => record.id === bearer.id);
  if (
    !active(grant) ||
    revoking.has(grant.id) ||
    !digestMatches(await grantDigest(bearer.secret), grant.digest) ||
    !active(grant) ||
    revoking.has(grant.id)
  ) {
    send(request, response, undefined, AUTH);
    return;
  }
  let input: unknown;
  try {
    input = readBody(request, size);
  } catch {
    send(request, response, undefined, INVALID);
    return;
  }
  const operation = (async () => {
    let result: unknown;
    try {
      result = await dispatchMcp(publicGrant(grant), input, () => {
        if (!active(grant)) throw AUTH;
      });
      if (!active(grant)) throw AUTH;
    } catch (error) {
      send(request, response, undefined, scopedError(error));
      return;
    }
    send(request, response, result);
  })();
  pending.set(operation, grant.id);
  try {
    await operation;
  } finally {
    pending.delete(operation);
  }
}

function handleRequest(
  native: NativeHttpServer,
  request: HttpRequest,
  response: HttpResponse,
) {
  const deny = (failure: Failure) =>
    send(request, response, undefined, failure);
  if (
    header(request, "Host") !== `${LOOPBACK}:${native.identity.primaryPort}` ||
    request.hasHeader("Origin") ||
    request.queryString
  )
    return deny(FORBIDDEN);
  if (request.method !== "POST")
    return deny({
      status: 405,
      code: "METHOD_NOT_ALLOWED",
      message: "POST is required",
    });
  if (!ready || native !== server) return deny(AUTH);
  if (
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
      header(request, "Content-Type") ?? "",
    ) ||
    request.hasHeader("Transfer-Encoding") ||
    request.hasHeader("Content-Encoding")
  )
    return deny(INVALID);
  const length = header(request, "Content-Length") ?? "";
  if (!/^[1-9][0-9]{0,8}$/.test(length)) return deny(INVALID);
  const size = Number(length);
  if (size > MCP_MAX_REQUEST_BYTES)
    return deny({
      status: 413,
      code: "LIMIT_EXCEEDED",
      message: "The request exceeds the local MCP size limit",
    });
  const bearer = parseMcpBearer(header(request, "Authorization"));
  if (!bearer) return deny(AUTH);
  if (count >= MAX_REQUESTS) return deny(BUSY);
  response.processAsync();
  count++;
  void authorizedOperation(native, request, response, bearer, size)
    .catch(() => {
      try {
        deny(FAILED);
      } catch {
        /* The connection may already be closed. */
      }
    })
    .finally(() => {
      count--;
      try {
        response.finish();
      } catch {
        /* The connection may already be closed. */
      }
    });
}
