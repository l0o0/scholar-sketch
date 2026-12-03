import {
  assertRaster,
  base64AssetSize,
  digest,
  removeOwnedPaths,
  StagedAssetInput,
  type AssetWriteInput,
} from "../artifacts/repository";
import {
  array,
  ASSET_TYPES,
  ArtifactError,
  assetMimeType,
  id,
  invalid,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  MAX_PACKAGE_BYTES,
  parseAssetFilename,
  record,
  type ArtifactErrorCode,
  type AssetMimeType,
} from "../artifacts/schema";
import type { McpToolName } from "./tools";

const messages = {
  FILE_NOT_FOUND: "Workspace file was not found",
  FILE_NOT_READABLE:
    "Cannot read this local file. Check permissions or use inline base64.",
  FILE_OUTSIDE_WORKSPACE: "File is outside the authorized workspace",
  FILE_TYPE_NOT_ALLOWED:
    "Workspace file type is not supported for this operation",
  LIMIT_EXCEEDED: "Workspace assets exceed the size limit",
  WRITE_CONFLICT: "Workspace file changed during import",
} as const satisfies Partial<Record<ArtifactErrorCode, string>>;
type ReadError = keyof typeof messages;

function failure(code: ReadError): ArtifactError {
  return new ArtifactError(code, messages[code], code === "WRITE_CONFLICT");
}

function contains(root: string, path: string) {
  return (
    path === root || path.startsWith(root.endsWith("/") ? root : root + "/")
  );
}

function safePath(path: string, roots: readonly string[], data: string) {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\0") ||
    path.split("/").some((part) => part.startsWith(".")) ||
    !roots.some((root) => contains(root, path)) ||
    contains(
      data.normalize("NFC").toLowerCase(),
      path.normalize("NFC").toLowerCase(),
    )
  )
    throw failure("FILE_OUTSIDE_WORKSPACE");
}

function actualPath(path: string) {
  const file = Zotero.File.pathToFile(path);
  file.normalize();
  return file.path;
}

function foldSpelling(path: string) {
  // Include multi-character case mappings such as ß / ẞ / SS.
  return path.normalize("NFD").toLowerCase().toUpperCase().normalize("NFC");
}

function approvedPath(
  path: string,
  roots: readonly string[],
  aliases: Readonly<Record<string, string>>,
) {
  if (roots.some((root) => contains(root, path))) return path;
  const parts = path.split("/");
  const folded = Zotero.isMac ? foldSpelling(path) : undefined;
  // Spelling only selects candidates; the filesystem identifies the directory.
  const candidates = [...Object.keys(aliases), ...roots]
    .filter(
      (name) =>
        contains(name, path) ||
        (folded !== undefined && contains(foldSpelling(name), folded)),
    )
    .map((name) => ({
      name,
      depth: name.replace(/\/+$/, "").split("/").length,
    }))
    .sort((left, right) => right.depth - left.depth);
  for (const { name, depth } of candidates) {
    const prefix = parts.slice(0, depth).join("/");
    const root = aliases[name] ?? name;
    try {
      if (
        actualPath(prefix) !== root ||
        (prefix !== name && actualPath(name) !== root)
      )
        continue;
    } catch {
      // The selected folder may be offline, or this spelling may not exist.
      continue;
    }
    // Keep using the original bound root if the visible alias changes now.
    return (
      root.replace(/\/$/, "") +
      "/" +
      path.slice(prefix.length).replace(/^\/+/, "")
    );
  }
  throw failure("FILE_OUTSIDE_WORKSPACE");
}

function verifyExtension(path: string, type: AssetMimeType) {
  const ext = PathUtils.filename(path)
    .split(".")
    .slice(1)
    .at(-1)
    ?.toLowerCase();
  if (
    ext !== ASSET_TYPES[type].extension &&
    !(type === "image/jpeg" && ext === "jpeg")
  )
    throw failure("FILE_TYPE_NOT_ALLOWED");
}

function verifyContent(bytes: Uint8Array, mimeType: AssetMimeType) {
  try {
    assertRaster(bytes, mimeType);
  } catch (error) {
    if (error instanceof ArtifactError && error.code === "INVALID_ARGUMENT")
      throw failure("FILE_TYPE_NOT_ALLOWED");
    throw error;
  }
  if (
    mimeType === "application/pdf" &&
    !new TextDecoder().decode(bytes.subarray(0, 5)).startsWith("%PDF-")
  )
    throw failure("FILE_TYPE_NOT_ALLOWED");
  if (
    mimeType === "application/zip" &&
    !(
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      ((bytes[2] === 3 && bytes[3] === 4) ||
        (bytes[2] === 5 && bytes[3] === 6) ||
        (bytes[2] === 7 && bytes[3] === 8))
    )
  )
    throw failure("FILE_TYPE_NOT_ALLOWED");
}

export function supportsWorkspaceFileImport(): boolean {
  return typeof ChromeWorker === "function" && (Zotero.isMac || Zotero.isLinux);
}

async function readWorkspaceFile(
  path: string,
  roots: readonly string[],
  mimeType: AssetMimeType,
  limit: number,
  aliases: Readonly<Record<string, string>>,
): Promise<ArrayBuffer> {
  if (!roots.length) throw failure("FILE_OUTSIDE_WORKSPACE");
  if (!supportsWorkspaceFileImport()) throw failure("FILE_NOT_READABLE");
  const data = actualPath(Zotero.DataDirectory.dir);
  path = approvedPath(path, roots, aliases);
  safePath(path, roots, data);
  verifyExtension(path, mimeType);
  let canonical: string;
  try {
    if (!(await IOUtils.exists(path))) throw failure("FILE_NOT_FOUND");
    canonical = actualPath(path);
  } catch (error) {
    throw error instanceof ArtifactError ? error : failure("FILE_NOT_READABLE");
  }
  safePath(canonical, roots, data);
  verifyExtension(canonical, mimeType);
  // Use only the running Firefox installation's own native library.
  const executable = Services.dirsvc.get("XREExeF", Ci.nsIFile);
  const dir = executable.parent.path;
  const nsprPath = PathUtils.join(
    dir,
    Zotero.isMac ? "libnss3.dylib" : "libnss3.so",
  );
  let worker: ChromeWorker;
  try {
    worker = new ChromeWorker(
      `chrome://${addon.data.config.addonRef}/content/mcp/workspace-file-worker.js`,
    );
  } catch {
    throw failure("FILE_NOT_READABLE");
  }
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      worker.onerror = () => reject(failure("FILE_NOT_READABLE"));
      worker.onmessage = (event: Event) => {
        const { data } = event as MessageEvent<{
          bytes?: ArrayBuffer;
          error?: ReadError;
        }>;
        if (data.bytes) resolve(data.bytes);
        else reject(failure(data.error ?? "FILE_NOT_READABLE"));
      };
      worker.postMessage({
        path: canonical,
        nsprPath,
        mac: Zotero.isMac,
        limit,
      });
    });
  } finally {
    worker.terminate();
  }
}

/** The callback owns no temporary files. The MCP request keeps them through commit. */
export async function withWorkspaceAssets<T>(
  value: unknown,
  roots: readonly string[],
  tool: McpToolName,
  assertTarget: () => void,
  consume: (files?: AssetWriteInput[]) => Promise<T>,
  aliases: Readonly<Record<string, string>> = {},
): Promise<T> {
  if (value === undefined) return consume();
  const inputs = array(value, "assets", MAX_ASSETS);
  const files: AssetWriteInput[] = [];
  let staging: string | undefined;
  let remaining = MAX_PACKAGE_BYTES;
  try {
    for (const entry of inputs) {
      const asset = record(
        entry,
        ["id", "filename", "mimeType", "base64", "path"],
        "asset",
      );
      if ((asset.base64 === undefined) === (asset.path === undefined))
        invalid("asset source");
      if (
        asset.path !== undefined &&
        typeof asset.mimeType === "string" &&
        !Object.hasOwn(ASSET_TYPES, asset.mimeType)
      )
        throw failure("FILE_TYPE_NOT_ALLOWED");
      const meta = {
        id: id(asset.id, "asset ID"),
        mimeType: assetMimeType(asset.mimeType),
        filename: parseAssetFilename(asset.filename),
      };
      if (asset.path === undefined) {
        if (typeof asset.base64 !== "string") invalid("asset bytes");
        const size = base64AssetSize(asset.base64);
        if (size > Math.min(remaining, MAX_ASSET_BYTES))
          throw failure("LIMIT_EXCEEDED");
        remaining -= size;
        files.push({ ...meta, base64: asset.base64 });
        continue;
      }
      if (typeof asset.path !== "string" || !asset.path) invalid("asset path");
      if (
        (tool === "slides_create" ||
          tool === "slides_update" ||
          tool === "markdown_edit") &&
        ASSET_TYPES[meta.mimeType].preview !== "image"
      )
        throw failure("FILE_TYPE_NOT_ALLOWED");
      assertTarget();
      const limit = Math.min(remaining, MAX_ASSET_BYTES);
      const bytes = new Uint8Array(
        await readWorkspaceFile(
          asset.path,
          roots,
          meta.mimeType,
          limit,
          aliases,
        ),
      );
      if (!bytes.length) invalid("asset bytes");
      if (bytes.length > limit) throw failure("LIMIT_EXCEEDED");
      verifyContent(bytes, meta.mimeType);
      remaining -= bytes.length;
      const descriptor = {
        ...meta,
        size: bytes.length,
        hash: await digest(bytes),
      };
      staging ??= await IOUtils.createUniqueDirectory(
        PathUtils.tempDir,
        "scholar-sketch-import",
        0o700,
      );
      const destination = PathUtils.join(staging, String(files.length));
      await IOUtils.write(destination, bytes);
      files.push(new StagedAssetInput(descriptor, destination));
    }
    assertTarget();
    return await consume(files);
  } finally {
    if (staging) await removeOwnedPaths([staging], true);
  }
}
