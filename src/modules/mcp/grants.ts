import { itemForRef } from "../research-package/repository";
import { pluginDataDirectory } from "../data-directory";
import { mcpTargetForItem } from "./target-access";
import { parseArtifactTarget, targetURI } from "../research-package/target";
import type { McpGrant, McpScope } from "./contract";

const MAX_GRANTS = 32;
const MAX_TARGETS = 128;
const MAX_REGISTRY_BYTES = 512 * 1024;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SCOPES = new Set<McpScope>(["read", "review", "write"]);

export interface McpGrantRecord extends McpGrant {
  digest: string;
  accountID: number | null;
}

export interface McpGrantRegistry {
  grants: McpGrantRecord[];
}

export type McpGrantInput = Pick<
  McpGrant,
  "name" | "scopes" | "targets" | "workspaceRoots"
>;

function registryRoot() {
  return PathUtils.join(pluginDataDirectory(), "mcp");
}

async function registryDirectory(root: string) {
  return PathUtils.join(root, await grantDigest(PathUtils.profileDir));
}

export async function mcpProfileDirectory(create: boolean) {
  const root = registryRoot();
  async function open(path: string) {
    if (create)
      await IOUtils.makeDirectory(path, {
        permissions: 0o700,
        ignoreExisting: true,
      });
    else if (!(await IOUtils.exists(path))) return false;
    checkPrivatePath(path, "directory");
    return true;
  }
  if (!(await open(root))) return undefined;
  const directory = await registryDirectory(root);
  return (await open(directory)) ? directory : undefined;
}

export function currentMcpAccount(): number | null {
  return Zotero.Users.getCurrentUserID() || null;
}

export function storageError(): Error {
  return new Error(
    "The local MCP grant registry could not be accessed securely",
  );
}

function invalidGrant(): Error {
  return new Error("The local MCP grant is invalid");
}

export class McpWorkspaceRootsChanged extends Error {
  constructor() {
    super("The approved MCP workspace folders have changed");
  }
}

function parseWorkspaceRoots(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 32) throw invalidGrant();
  const roots = new Set<string>();
  for (const path of value) {
    if (
      typeof path !== "string" ||
      path.includes("\0") ||
      !PathUtils.isAbsolute(path) ||
      (Zotero.isWin && /^(?:\\\\|\/\/)/.test(path)) ||
      PathUtils.split(path).some((part) => part.startsWith("."))
    )
      throw invalidGrant();
    roots.add(path);
  }
  return [...roots];
}

export async function validateMcpWorkspaceRoots(
  value: string[],
  retained?: Pick<McpGrant, "workspaceRoots" | "workspaceAliases">,
) {
  const roots = parseWorkspaceRoots(value);
  const aliases: Record<string, string> = {};
  if (!roots.length) return { workspaceRoots: [], workspaceAliases: aliases };
  const data = Zotero.File.pathToFile(Zotero.DataDirectory.dir);
  data.normalize();
  const approved = new Set<string>();
  for (const root of roots) {
    const bound = retained?.workspaceAliases?.[root];
    if (bound || retained?.workspaceRoots?.includes(root)) {
      // Keep the original binding while editing other folders, even when a disk is offline.
      if (bound) aliases[root] = bound;
      approved.add(bound ?? root);
      continue;
    }
    const file = Zotero.File.pathToFile(root);
    file.normalize();
    if (data.equals(file) || data.contains(file) || !file.isDirectory())
      throw invalidGrant();
    parseWorkspaceRoots([file.path]);
    await IOUtils.getChildren(file.path);
    approved.add(file.path);
    if (root !== file.path) aliases[root] = file.path;
  }
  return { workspaceRoots: [...approved], workspaceAliases: aliases };
}

/** Show the spelling selected by the user while the grant keeps its canonical root. */
export function mcpWorkspaceSelections(
  grant: Pick<McpGrant, "workspaceRoots" | "workspaceAliases">,
): string[] {
  const aliases = grant.workspaceAliases ?? {};
  const byAlias = new Set(Object.values(aliases));
  return [
    ...Object.keys(aliases),
    ...(grant.workspaceRoots ?? []).filter((path) => !byAlias.has(path)),
  ];
}

function parseWorkspaceAliases(
  value: unknown,
  roots: readonly string[],
): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw invalidGrant();
  const entries = Object.entries(value);
  parseWorkspaceRoots(entries.map(([path]) => path));
  for (const [alias, target] of entries) {
    if (
      typeof target !== "string" ||
      !roots.includes(target) ||
      roots.includes(alias)
    )
      throw invalidGrant();
  }
  return Object.fromEntries(entries);
}

export function validMcpGrantId(id: unknown): id is string {
  return typeof id === "string" && UUID.test(id);
}

function parseGrantInput(value: unknown, stored = false): McpGrantInput {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalidGrant();
  const { name, scopes, targets, workspaceRoots } = value as Record<
    string,
    unknown
  >;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 120 ||
    [...name].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    }) ||
    !Array.isArray(scopes) ||
    !scopes.includes("read") ||
    ![...scopes].every((scope) => SCOPES.has(scope)) ||
    new Set(scopes).size !== scopes.length ||
    !Array.isArray(targets) ||
    (!targets.length && !stored) ||
    targets.length > MAX_TARGETS
  )
    throw invalidGrant();
  // Keep old connections revocable, without replacing a retired target with any new access.
  const activeTargets = stored
    ? targets.filter((target) => target?.kind !== "artifact")
    : targets;
  const parsedTargets = Array.from(activeTargets, parseArtifactTarget);
  if (new Set(parsedTargets.map(targetURI)).size !== parsedTargets.length)
    throw invalidGrant();
  return {
    name: name.trim(),
    scopes: [...scopes],
    targets: parsedTargets,
    workspaceRoots: parseWorkspaceRoots(
      workspaceRoots === undefined ? [] : workspaceRoots,
    ),
  };
}

function cryptoProvider(): Crypto {
  return typeof crypto !== "undefined" ? crypto : Zotero.getMainWindow().crypto;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function grantDigest(secret: string): Promise<string> {
  return hex(
    new Uint8Array(
      await cryptoProvider().subtle.digest(
        "SHA-256",
        new TextEncoder().encode(secret),
      ),
    ),
  );
}

export function digestMatches(actual: string, expected: string): boolean {
  let different = actual.length ^ expected.length;
  for (let i = 0; i < expected.length; i++)
    different |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return different === 0;
}

export function parseMcpBearer(header: string | undefined) {
  if (header?.length !== 108) return undefined;
  const match = header.match(/^Bearer ([a-f0-9-]{36})\.([a-f0-9]{64})$/);
  if (!match || !validMcpGrantId(match[1])) return undefined;
  return { id: match[1], secret: match[2] };
}

export function publicGrant(grant: McpGrantRecord): McpGrant {
  return {
    id: grant.id,
    ...parseGrantInput(grant, true),
    workspaceAliases: { ...grant.workspaceAliases },
    httpActivated: grant.httpActivated === true,
  };
}

export async function createMcpGrant(input: McpGrantInput) {
  const fields = parseGrantInput(input);
  const accountID = currentMcpAccount();
  const workspaces = await validateMcpWorkspaceRoots(
    fields.workspaceRoots ?? [],
  );
  for (const target of fields.targets) {
    const item = await itemForRef(target.ref).catch(() => undefined);
    const actual = item && mcpTargetForItem(item);
    if (!actual || targetURI(target) !== targetURI(actual))
      throw new Error("The local MCP grant target is unavailable");
  }
  if (accountID !== currentMcpAccount())
    throw new Error(
      "The Zotero account changed while approving the local MCP grant",
    );
  const id = cryptoProvider().randomUUID();
  return issueCredential({
    id,
    ...fields,
    ...workspaces,
    accountID,
    httpActivated: false,
  });
}

async function issueCredential(fields: Omit<McpGrantRecord, "digest">) {
  const random = new Uint8Array(32);
  cryptoProvider().getRandomValues(random);
  const secret = hex(random);
  const grant = { ...fields, digest: await grantDigest(secret) };
  return { grant, token: `${grant.id}.${secret}` };
}

export function rotateMcpGrantCredential(grant: McpGrantRecord) {
  return issueCredential(grant);
}

function parseRegistry(content: string): McpGrantRegistry {
  const normalized: unknown = JSON.parse(content);
  if (
    typeof normalized !== "object" ||
    normalized === null ||
    Array.isArray(normalized)
  )
    throw storageError();
  const { version, port, grants } = normalized as Record<string, unknown>;
  if (
    (version !== 1 && version !== 2) ||
    (version === 1 &&
      (typeof port !== "number" ||
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535)) ||
    !Array.isArray(grants) ||
    grants.length > MAX_GRANTS
  )
    throw storageError();
  const records = grants.map((value: unknown): McpGrantRecord => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw storageError();
    const {
      id,
      digest,
      accountID,
      httpActivated,
      workspaceRoots,
      workspaceAliases,
    } = value as Record<string, unknown>;
    if (
      !validMcpGrantId(id) ||
      (version === 2 &&
        (typeof httpActivated !== "boolean" ||
          !Array.isArray(workspaceRoots))) ||
      typeof digest !== "string" ||
      !SHA256.test(digest) ||
      (accountID !== null &&
        (typeof accountID !== "number" ||
          !Number.isSafeInteger(accountID) ||
          accountID <= 0))
    )
      throw storageError();
    const fields = parseGrantInput(
      {
        ...value,
        workspaceRoots: version === 1 ? [] : workspaceRoots,
      },
      true,
    );
    return {
      id,
      digest,
      accountID,
      ...fields,
      workspaceAliases:
        version === 1
          ? {}
          : parseWorkspaceAliases(
              workspaceAliases,
              fields.workspaceRoots ?? [],
            ),
      httpActivated: version === 2 && httpActivated === true,
    };
  });
  if (new Set(records.map(({ id }) => id)).size !== records.length)
    throw storageError();
  return { grants: records };
}

function checkPrivatePath(path: string, type: "directory" | "file") {
  const file = Zotero.File.pathToFile(path);
  if (
    file.isSymlink() ||
    (type === "directory" ? !file.isDirectory() : !file.isFile()) ||
    (!Zotero.isWin &&
      (file.permissions & 0o777) !== (type === "directory" ? 0o700 : 0o600))
  )
    throw storageError();
}

export async function readMcpGrantRegistry(): Promise<McpGrantRegistry> {
  try {
    const directory = await mcpProfileDirectory(false);
    if (!directory) return { grants: [] };
    const path = PathUtils.join(directory, "grants.json");
    if (!(await IOUtils.exists(path))) return { grants: [] };
    checkPrivatePath(path, "file");
    const bytes = await IOUtils.read(path, {
      maxBytes: MAX_REGISTRY_BYTES + 1,
    });
    if (bytes.byteLength > MAX_REGISTRY_BYTES) throw storageError();
    return parseRegistry(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    throw storageError();
  }
}

export async function writeMcpGrantRegistry(registry: McpGrantRegistry) {
  if (registry.grants.length > MAX_GRANTS)
    throw new Error("The local MCP grant limit has been reached");
  try {
    const directory = (await mcpProfileDirectory(true))!;
    const path = PathUtils.join(directory, "grants.json");
    if (await IOUtils.exists(path)) checkPrivatePath(path, "file");
    const bytes = new TextEncoder().encode(
      JSON.stringify({ version: 2, ...registry }),
    );
    if (bytes.byteLength > MAX_REGISTRY_BYTES) throw storageError();
    const temporary = await IOUtils.createUniqueFile(
      directory,
      ".grants",
      0o600,
    );
    try {
      checkPrivatePath(temporary, "file");
      await IOUtils.write(temporary, bytes, { flush: true });
      await IOUtils.move(temporary, path, { noOverwrite: false });
    } finally {
      await IOUtils.remove(temporary, { ignoreAbsent: true }).catch(
        () => undefined,
      );
    }
  } catch {
    throw storageError();
  }
}
