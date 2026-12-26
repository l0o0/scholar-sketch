import { clearAgentEdits } from "../agent-edit-activity";
import { MAX_ASSETS } from "../research-package/schema";
import { grantCoversItem } from "./target-access";
import type { ArtifactTarget } from "../research-package/target";
import { dispatchMcp, mcpCatalog } from "./dispatch";
import { registerMcpHttpEndpoint, MCP_HTTP_PATH } from "./http-endpoint";
import {
  McpHttpAccessError,
  McpHttpDomainError,
  type McpHttpAuthorize,
} from "./http-protocol";
import {
  removeOwnedMcpClientConfig,
  readMcpHttpToken,
  persistMcpHttpToken,
  cleanupMigratedMcpConfig,
  removeMcpHttpToken,
} from "./client-files";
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
  rotateMcpGrantCredential,
  validateMcpWorkspaceRoots,
  McpWorkspaceRootsChanged,
  type McpGrantInput,
  type McpGrantRecord,
  type McpGrantRegistry,
} from "./grants";

const LOOPBACK = "127.0.0.1";
const MAX_REQUESTS = 8;

let registry: McpGrantRegistry | undefined;
let ready = false;
let httpEndpoint: ReturnType<typeof registerMcpHttpEndpoint> | undefined;
let management: Promise<unknown> = Promise.resolve();
const pending = new Map<
  Promise<unknown>,
  { grantID: string; importsWorkspaceFile: boolean; cancel?: () => void }
>();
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

function assertManagementReady() {
  if (!ready) throw new Error("The local MCP service is unavailable");
}

export function startLocalMcp(): Promise<void> {
  ready = true;
  return serializeManagement(async () => {
    if (!ready) return;
    const state = await loadRegistry();
    if (!ready) return;
    if (Number.parseInt(Zotero.version) >= 10 && !httpEndpoint)
      httpEndpoint = registerMcpHttpEndpoint(authorizeHttp);
    setFeedbackConsumerLookup(getFeedbackConsumerIds);
    for (const grant of state.grants) {
      if (grant.httpActivated)
        await cleanupMigratedMcpConfig(grant).catch(logCleanupError);
    }
  });
}

function cancelLocalTasks(grantID?: string) {
  for (const admission of pending.values())
    if (grantID === undefined || admission.grantID === grantID)
      admission.cancel?.();
}

export function stopLocalMcp(): Promise<void> {
  ready = false;
  cancelLocalTasks();
  return serializeManagement(async () => {
    try {
      httpEndpoint?.unregister();
      httpEndpoint = undefined;
    } finally {
      await Promise.allSettled(pending.keys());
      clearAgentEdits();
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

/** The task picker only sees documents from this account, never client secrets. */
export async function localTaskCatalogs() {
  const account = currentMcpAccount();
  const grants = await serializeManagement(async () => {
    assertManagementReady();
    return (await loadRegistry()).grants.filter((g) => g.accountID === account);
  });
  const results = await Promise.all(
    grants.map(async (grant) => ({
      id: grant.id,
      name: grant.name,
      writable: grant.scopes.includes("write"),
      resources: (await mcpCatalog(publicGrant(grant))).resources,
    })),
  );
  if (
    !ready ||
    account !== currentMcpAccount() ||
    grants.some((g) => !registry?.grants.includes(g))
  )
    throw new Error("Grant changed");
  return results;
}

/** Private host entry. Like HTTP requests, tasks pin the exact grant through
 * commit and must drain before revocation. They never activate an HTTP client. */
export async function withLocalTaskGrant<T>(
  id: string,
  controller: AbortController,
  run: (
    grant: ReturnType<typeof publicGrant>,
    assertActive: () => void,
  ) => Promise<T>,
) {
  const grant = await serializeManagement(async () => {
    assertManagementReady();
    return managedGrant(await loadRegistry(), id);
  });
  function assertActive() {
    controller.signal.throwIfAborted();
    if (
      !ready ||
      revoking.has(id) ||
      !registry?.grants.includes(grant) ||
      currentMcpAccount() !== grant.accountID
    )
      throw new Error("SCOPE_DENIED");
  }
  assertActive();
  const task = Promise.resolve().then(() =>
    run(publicGrant(grant), assertActive),
  );
  pending.set(task, {
    grantID: id,
    importsWorkspaceFile: false,
    cancel: () => controller.abort(),
  });
  try {
    return await task;
  } finally {
    pending.delete(task);
  }
}

export function grantLocalMcp(input: McpGrantInput) {
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const { grant, token } = await createMcpGrant(input);
    assertManagementReady();
    const url = getLocalMcpHttpUrl();
    if (!url) throw new Error("Local MCP HTTP service is unavailable");
    try {
      await persistMcpHttpToken(grant, token);
      const next = { grants: [...state.grants, grant] };
      await writeMcpGrantRegistry(next);
      registry = next;
      setFeedbackConsumerLookup(getFeedbackConsumerIds);
    } catch (error) {
      await removeMcpHttpToken(grant);
      throw error;
    }
    return {
      grant: publicGrant(grant),
      clientConfig: { endpoint: url, token },
    };
  });
}

export function getLocalMcpHttpUrl() {
  const port = ready && httpEndpoint?.getPort();
  return port ? `http://${LOOPBACK}:${port}${MCP_HTTP_PATH}` : undefined;
}

function managedGrant(state: McpGrantRegistry, id: string) {
  const grant = state.grants.find(
    (entry) => entry.id === id && entry.accountID === currentMcpAccount(),
  );
  if (!grant)
    throw new Error("Local MCP grant is unavailable for this account");
  return grant;
}

export function getLocalMcpHttpConfig(id: string) {
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const token = await readMcpHttpToken(managedGrant(state, id));
    managedGrant(state, id);
    const url = getLocalMcpHttpUrl();
    if (!url) throw new Error("Local MCP HTTP service is unavailable");
    return token ? { url, token } : undefined;
  });
}

async function persistGrantChange(
  state: McpGrantRegistry,
  old: McpGrantRecord,
  updated: McpGrantRecord,
) {
  const next = {
    ...state,
    grants: state.grants.map((g) => (g === old ? updated : g)),
  };
  await writeMcpGrantRegistry(next);
  return next;
}

export function setLocalMcpWorkspaceRoots(
  id: string,
  roots: string[],
  expectedRoots: readonly string[],
  expectedAliases: Readonly<Record<string, string>> = {},
) {
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const old = managedGrant(state, id);
    const retained = old.workspaceRoots ?? [];
    const aliases = old.workspaceAliases ?? {};
    if (
      retained.length !== expectedRoots.length ||
      retained.some((root) => !expectedRoots.includes(root)) ||
      Object.keys(aliases).length !== Object.keys(expectedAliases).length ||
      Object.entries(aliases).some(([from, to]) => expectedAliases[from] !== to)
    )
      throw new McpWorkspaceRootsChanged();
    const workspaces = await validateMcpWorkspaceRoots(roots, old);
    assertManagementReady();
    managedGrant(state, id);
    await persistGrantChange(state, old, { ...old, ...workspaces });
    // Directory edits keep the credential live. New dispatches snapshot the new
    // roots immediately; the settings operation drains imports admitted before a removal.
    Object.assign(old, workspaces);
    const removed =
      retained.some((root) => !workspaces.workspaceRoots.includes(root)) ||
      Object.entries(aliases).some(
        ([from, to]) => workspaces.workspaceAliases[from] !== to,
      );
    const imports = removed
      ? [...pending]
          .filter(
            ([, entry]) => entry.grantID === id && entry.importsWorkspaceFile,
          )
          .map(([operation]) => operation)
      : [];
    return { grant: publicGrant(old), imports };
  }).then(async ({ grant, imports }) => {
    await Promise.allSettled(imports);
    return grant;
  });
}

export function rotateLocalMcpCredential(id: string) {
  return serializeManagement(async () => {
    assertManagementReady();
    const state = await loadRegistry();
    const old = managedGrant(state, id);
    const { grant, token } = await rotateMcpGrantCredential(old);
    await persistMcpHttpToken(grant, token);
    try {
      assertManagementReady();
      managedGrant(state, id);
      registry = await persistGrantChange(state, old, grant);
    } catch (error) {
      await removeMcpHttpToken(grant);
      throw error;
    }
    cancelLocalTasks(id);
    clearAgentEdits(id);
    await cleanupCredentialFiles(old);
    return publicGrant(grant);
  });
}

function logCleanupError(error: unknown) {
  Zotero.logError(error instanceof Error ? error : new Error(String(error)));
}

async function cleanupCredentialFiles(grant: McpGrantRecord) {
  // The registry already rejects this credential. Finish both independent cleanup steps.
  const results = await Promise.allSettled([
    removeMcpHttpToken(grant),
    removeOwnedMcpClientConfig(grant),
  ]);
  for (const result of results)
    if (result.status === "rejected") logCleanupError(result.reason);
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
    cancelLocalTasks(id);
    try {
      // Finish requests admitted before the revoke. Requests still hashing a
      // credential must pass the admission check again and cannot start.
      await Promise.allSettled(
        [...pending]
          .filter(([, entry]) => id === entry.grantID)
          .map(([operation]) => operation),
      );
      const revoked = state.grants.find((grant) => grant.id === id)!;
      const next = { grants };
      await writeMcpGrantRegistry(next);
      registry = next;
      clearAgentEdits(id);
      await cleanupCredentialFiles(revoked);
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

export function getFeedbackConsumerIds(target: ArtifactTarget): string[] {
  if (!getLocalMcpHttpUrl() || !registry?.grants.length) return [];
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
        grant.httpActivated &&
        grant.scopes.includes("review") &&
        grantCoversItem(grant, target, item),
    )
    .map(({ id }) => id);
}

export const localMcpManagement = {
  listLocalMcpGrants,
  grantLocalMcp,
  revokeLocalMcp,
  getLocalMcpHttpUrl,
  getLocalMcpHttpConfig,
  rotateLocalMcpCredential,
  setLocalMcpWorkspaceRoots,
};

const publicErrorCodes = new Set([
  "FILE_NOT_FOUND",
  "FILE_OUTSIDE_WORKSPACE",
  "FILE_TYPE_NOT_ALLOWED",
  "FILE_NOT_READABLE",
  "INVALID_ARGUMENT",
  "FORBIDDEN",
  "NOT_CANVAS",
  "UNSUPPORTED_ATTACHMENT",
  "CANVAS_OPEN",
  "CANVAS_CHANGED",
  "SAVE_FAILED",
  "FRAME_NOT_FOUND",
  "FRAME_FULL",
  "SELECTION_CHANGED",
  "SCOPE_DENIED",
  "TARGET_UNAVAILABLE",
  "ITEM_NOT_FOUND",
  "REVISION_NOT_FOUND",
  "ASSET_NOT_FOUND",
  "FEEDBACK_NOT_FOUND",
  "READ_ONLY",
  "WRITE_CONFLICT",
  "REVISION_CONFLICT",
  "DESTINATION_EXISTS",
  "INVALID_STATE",
  "INCOMPLETE_PACKAGE",
  "LIMIT_EXCEEDED",
]);
const retryableErrors = new Set([
  "CANVAS_CHANGED",
  "SAVE_FAILED",
  "WRITE_CONFLICT",
  "REVISION_CONFLICT",
  "INCOMPLETE_PACKAGE",
]);
function publicDomainError(error: unknown) {
  const code =
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    publicErrorCodes.has(error.code)
      ? error.code
      : "OPERATION_FAILED";
  return new McpHttpDomainError(
    code,
    retryableErrors.has(code) ||
      error instanceof FeedbackAwaitingAcknowledgment,
  );
}

const authorizeHttp: McpHttpAuthorize = async (headerValue, run) => {
  const bearer = parseMcpBearer(headerValue),
    endpointOwner = httpEndpoint;
  const unauthorized = () => new McpHttpAccessError(401, "UNAUTHORIZED");
  if (!bearer || !ready || !endpointOwner?.getPort()) throw unauthorized();
  if (pending.size >= MAX_REQUESTS)
    throw new McpHttpAccessError(429, "BUSY", true);
  const grant = registry?.grants.find((item) => item.id === bearer.id);
  if (!grant) throw unauthorized();
  const assertActive = () => {
    if (
      grant.accountID !== currentMcpAccount() ||
      !registry?.grants.includes(grant)
    )
      throw unauthorized();
  };
  const admission = { grantID: grant.id, importsWorkspaceFile: false };
  const operation = (async () => {
    assertActive();
    if (!digestMatches(await grantDigest(bearer.secret), grant.digest))
      throw unauthorized();
    assertActive();
    if (
      !ready ||
      endpointOwner !== httpEndpoint ||
      !endpointOwner.getPort() ||
      revoking.has(grant.id)
    )
      throw unauthorized();
    return run(async (request) => {
      const assets = request.operation === "tool" && request.arguments.assets;
      admission.importsWorkspaceFile =
        Array.isArray(assets) &&
        assets.length <= MAX_ASSETS &&
        assets.some((asset) => asset && typeof asset.path === "string");
      try {
        return await dispatchMcp(publicGrant(grant), request, assertActive);
      } catch (error) {
        if (error instanceof McpHttpAccessError) throw error;
        throw publicDomainError(error);
      }
    });
  })();
  pending.set(operation, admission);
  let reply;
  try {
    reply = await operation;
  } finally {
    pending.delete(operation);
  }
  // Serialize activation after domain work drains, so revoke never waits on
  // a request which is itself waiting for the grant-management queue.
  if (reply.status === 200 && "result" in reply.body && !grant.httpActivated) {
    await serializeManagement(async () => {
      if (
        !ready ||
        endpointOwner !== httpEndpoint ||
        !registry?.grants.includes(grant) ||
        grant.accountID !== currentMcpAccount() ||
        grant.httpActivated
      )
        return;
      await persistGrantChange(registry, grant, {
        ...grant,
        httpActivated: true,
      });
      // Keep the same authorization object for concurrent, already admitted requests.
      grant.httpActivated = true;
      await cleanupMigratedMcpConfig(grant);
    }).catch(logCleanupError);
    // The domain result may already be committed. An activation write can be
    // retried by the next request, and legacy-file cleanup by the next startup.
  }
  return reply;
};
