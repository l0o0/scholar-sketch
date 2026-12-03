import { pluginDataDirectory } from "../data-directory";
import {
  digestMatches,
  grantDigest,
  mcpProfileDirectory,
  parseMcpBearer,
  storageError,
  validMcpGrantId,
  type McpGrantRecord,
} from "./grants";

function clientDirectory() {
  return PathUtils.join(pluginDataDirectory(), "mcp-client");
}

function configPath(directory: string, id: string) {
  if (!validMcpGrantId(id))
    throw new Error("Invalid MCP connection identifier");
  return PathUtils.join(directory, `connection-${id}.json`);
}

function privatePath(path: string, permissions: number) {
  const file = Zotero.File.pathToFile(path);
  if (
    file.isSymlink() ||
    (!Zotero.isWin && (file.permissions & 0o777) !== permissions)
  )
    throw new Error("MCP client path is not private");
}

async function openLegacyDirectory() {
  const directory = clientDirectory();
  if (!(await IOUtils.exists(directory))) return undefined;
  privatePath(directory, 0o700);
  if ((await IOUtils.stat(directory)).type !== "directory")
    throw new Error("Invalid MCP client directory");
  return directory;
}

async function publishPrivateFile(
  directory: string,
  path: string,
  content: string,
  replace = false,
) {
  const temporary = await IOUtils.createUniqueFile(
    directory,
    ".mcp-client",
    0o600,
  );
  try {
    privatePath(temporary, 0o600);
    await IOUtils.write(temporary, new TextEncoder().encode(content), {
      flush: true,
    });
    await IOUtils.move(temporary, path, { noOverwrite: !replace });
  } finally {
    await IOUtils.remove(temporary, { ignoreAbsent: true });
  }
}

function tokenPath(directory: string, grant: McpGrantRecord) {
  return PathUtils.join(directory, `http-${grant.id}-${grant.digest}.token`);
}

async function matchesGrant(
  token: unknown,
  grant: McpGrantRecord,
): Promise<boolean> {
  if (typeof token !== "string") return false;
  const bearer = parseMcpBearer(`Bearer ${token}`);
  return (
    !!bearer &&
    bearer.id === grant.id &&
    digestMatches(await grantDigest(bearer.secret), grant.digest)
  );
}

async function readPrivateText(path: string) {
  if (!(await IOUtils.exists(path))) return undefined;
  privatePath(path, 0o600);
  if (!Zotero.File.pathToFile(path).isFile())
    throw new Error("Invalid MCP credential file");
  const bytes = await IOUtils.read(path, { maxBytes: 4097 });
  if (bytes.length > 4096) throw new Error("Invalid MCP credential file");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

async function oldCredential(grant: McpGrantRecord) {
  const directory = await openLegacyDirectory();
  if (!directory) return undefined;
  const path = configPath(directory, grant.id);
  const content = await readPrivateText(path);
  if (!content) return undefined;
  let config: unknown;
  try {
    config = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (
    !config ||
    typeof config !== "object" ||
    !("token" in config) ||
    typeof config.token !== "string" ||
    !(await matchesGrant(config.token, grant))
  )
    return undefined;
  return { path, token: config.token };
}

export async function readMcpHttpToken(
  grant: McpGrantRecord,
): Promise<string | undefined> {
  const directory = await mcpProfileDirectory(false);
  if (directory) {
    const token = await readPrivateText(tokenPath(directory, grant));
    if (token && (await matchesGrant(token, grant))) return token;
  }
  return (await oldCredential(grant))?.token;
}

/** Stage the new private copy before committing a new grant digest. */
export async function persistMcpHttpToken(
  grant: McpGrantRecord,
  token: string,
) {
  if (!(await matchesGrant(token, grant)))
    throw new Error("Credential does not match the MCP grant");
  try {
    const directory = (await mcpProfileDirectory(true))!;
    const path = tokenPath(directory, grant);
    const cached = await readPrivateText(path);
    if (cached !== token)
      await publishPrivateFile(directory, path, token, cached !== undefined);
  } catch {
    throw storageError();
  }
}

export async function removeMcpHttpToken(grant: McpGrantRecord) {
  const directory = await mcpProfileDirectory(false);
  if (directory)
    await IOUtils.remove(tokenPath(directory, grant), { ignoreAbsent: true });
}

/** Only the configuration authenticated by this profile's grant belongs to it. */
export async function cleanupMigratedMcpConfig(grant: McpGrantRecord) {
  if (!grant.httpActivated) return;
  const old = await oldCredential(grant);
  if (!old) return;
  await persistMcpHttpToken(grant, old.token);
  await IOUtils.remove(old.path, { ignoreAbsent: true });
}

export async function removeOwnedMcpClientConfig(grant: McpGrantRecord) {
  const old = await oldCredential(grant);
  if (old) await IOUtils.remove(old.path, { ignoreAbsent: true });
}
