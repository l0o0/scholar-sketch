import { pluginDataDirectory } from "../data-directory";
import { validMcpGrantId } from "./grants";

const adapterName = "scholar-sketch-mcp.mjs";
const sourceURI = `chrome://bamboo/content/mcp/${adapterName}`;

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

async function openDirectory(create: boolean) {
  const directory = clientDirectory();
  if (create)
    await IOUtils.makeDirectory(directory, {
      permissions: 0o700,
      ignoreExisting: true,
    });
  if (!(await IOUtils.exists(directory))) return undefined;
  privatePath(directory, 0o700);
  if ((await IOUtils.stat(directory)).type !== "directory")
    throw new Error("Invalid MCP client directory");
  return directory;
}

async function publishPrivateFile(
  path: string,
  content: string,
  replace = false,
) {
  const temporary = await IOUtils.createUniqueFile(
    PathUtils.parent(path)!,
    ".mcp-client",
    0o600,
  );
  try {
    privatePath(temporary, 0o600);
    await IOUtils.writeUTF8(temporary, content, {
      mode: "overwrite",
      flush: true,
    });
    await IOUtils.move(temporary, path, { noOverwrite: !replace });
  } finally {
    await IOUtils.remove(temporary, { ignoreAbsent: true });
  }
}

export async function installMcpClientAdapter() {
  const directory = (await openDirectory(true))!;
  const adapter = PathUtils.join(directory, adapterName);
  const source = await Zotero.File.getContentsFromURLAsync(sourceURI);
  if (typeof source !== "string" || !source.trim())
    throw new Error("Packaged MCP client adapter is unavailable");
  if (await IOUtils.exists(adapter)) {
    privatePath(adapter, 0o600);
    if ((await IOUtils.readUTF8(adapter)) === source) return;
  }
  await publishPrivateFile(adapter, source, true);
}

export async function publishMcpClientConfig(
  id: string,
  config: { endpoint: string; token: string },
) {
  const directory = (await openDirectory(true))!;
  await publishPrivateFile(
    configPath(directory, id),
    JSON.stringify(config) + "\n",
  );
}

export async function removeMcpClientConfig(id: string) {
  const directory = await openDirectory(false);
  if (!directory) return;
  await IOUtils.remove(configPath(directory, id), { ignoreAbsent: true });
}

export async function mcpClientFiles(id: string) {
  const directory = await openDirectory(false);
  if (!directory) return undefined;
  const adapter = PathUtils.join(directory, adapterName);
  const configuration = configPath(directory, id);
  for (const path of [adapter, configuration]) {
    if (
      !(await IOUtils.exists(path)) ||
      (await IOUtils.stat(path)).type !== "regular"
    )
      return undefined;
    privatePath(path, 0o600);
  }
  return { adapter, configuration };
}
