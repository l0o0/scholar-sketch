import { itemForRef } from "../artifacts/repository";
import { pluginDataDirectory } from "../data-directory";
import {
  mcpTargetForItem,
  parseMcpTarget,
  targetURI,
  type McpGrant,
  type McpScope,
} from "./contract";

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
  port?: number;
  grants: McpGrantRecord[];
}

export type McpGrantInput = Pick<McpGrant, "name" | "scopes" | "targets">;

function registryRoot() {
  return PathUtils.join(pluginDataDirectory(), "mcp");
}

async function registryDirectory(root: string) {
  return PathUtils.join(root, await grantDigest(PathUtils.profileDir));
}

export function currentMcpAccount(): number | null {
  return Zotero.Users.getCurrentUserID() || null;
}

function storageError(): Error {
  return new Error(
    "The local MCP grant registry could not be accessed securely",
  );
}

function invalidGrant(): Error {
  return new Error("The local MCP grant is invalid");
}

export function validMcpGrantId(id: unknown): id is string {
  return typeof id === "string" && UUID.test(id);
}

function parseGrantInput(value: unknown): McpGrantInput {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalidGrant();
  const { name, scopes, targets } = value as Record<string, unknown>;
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
    !targets.length ||
    targets.length > MAX_TARGETS
  )
    throw invalidGrant();
  const parsedTargets = Array.from(targets, parseMcpTarget);
  if (new Set(parsedTargets.map(targetURI)).size !== parsedTargets.length)
    throw invalidGrant();
  return { name: name.trim(), scopes: [...scopes], targets: parsedTargets };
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
  return { id: grant.id, ...parseGrantInput(grant) };
}

export async function createMcpGrant(input: McpGrantInput) {
  const fields = parseGrantInput(input);
  const accountID = currentMcpAccount();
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
  const provider = cryptoProvider();
  const id = provider.randomUUID();
  const random = new Uint8Array(32);
  provider.getRandomValues(random);
  const secret = hex(random);
  const grant = { id, ...fields, accountID, digest: await grantDigest(secret) };
  return { grant, token: `${id}.${secret}` };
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
    version !== 1 ||
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !Array.isArray(grants) ||
    grants.length > MAX_GRANTS
  )
    throw storageError();
  const records = grants.map((value: unknown): McpGrantRecord => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw storageError();
    const { id, digest, accountID } = value as Record<string, unknown>;
    if (
      !validMcpGrantId(id) ||
      typeof digest !== "string" ||
      !SHA256.test(digest) ||
      (accountID !== null &&
        (typeof accountID !== "number" ||
          !Number.isSafeInteger(accountID) ||
          accountID <= 0))
    )
      throw storageError();
    return { id, digest, accountID, ...parseGrantInput(value) };
  });
  if (new Set(records.map(({ id }) => id)).size !== records.length)
    throw storageError();
  return { port, grants: records };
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
    const root = registryRoot();
    if (!(await IOUtils.exists(root))) return { grants: [] };
    checkPrivatePath(root, "directory");
    const directory = await registryDirectory(root);
    if (!(await IOUtils.exists(directory))) return { grants: [] };
    checkPrivatePath(directory, "directory");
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
    const root = registryRoot();
    await IOUtils.makeDirectory(root, {
      permissions: 0o700,
      ignoreExisting: true,
    });
    checkPrivatePath(root, "directory");
    const directory = await registryDirectory(root);
    await IOUtils.makeDirectory(directory, {
      permissions: 0o700,
      ignoreExisting: true,
    });
    checkPrivatePath(directory, "directory");
    const path = PathUtils.join(directory, "grants.json");
    if (await IOUtils.exists(path)) checkPrivatePath(path, "file");
    const bytes = new TextEncoder().encode(
      JSON.stringify({ version: 1, ...registry }),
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
