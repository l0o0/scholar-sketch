import {
  assertRaster,
  digest,
  randomID,
  type PreparedAsset,
} from "./repository";
import { artifactOperation, artifactService } from "./service";
import {
  ArtifactError,
  ASSET_TYPES,
  MAX_ASSETS,
  MAX_ASSET_BYTES,
  MAX_JSON_BYTES,
  MAX_PACKAGE_BYTES,
  array,
  assetMimeType,
  hashId,
  id,
  invalid,
  parseAssetFilename,
  parseKind,
  parseSource,
  record,
  text,
  unique,
  type ArtifactIdentifier,
  type ArtifactAsset,
} from "./schema";

type PackageOptions = { libraryID?: number; parentItemID?: number };

/** Package references are two portable path components. User-facing asset names are metadata. */
function packageAssetPath(value: unknown): [string, string] {
  if (typeof value !== "string") invalid("package asset path");
  const parts = value.split("/");
  if (
    parts.length !== 2 ||
    !["assets", "files"].includes(parts[0]) ||
    !parseAssetFilename(parts[1])
  )
    invalid("package asset path");
  return [parts[0], parts[1]];
}

async function fileInfo(path: string, type: "directory" | "regular") {
  if (!(await IOUtils.exists(path)))
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Package file is unavailable",
      true,
    );
  if (Zotero.File.pathToFile(path).isSymlink())
    invalid("symbolic link in package");
  const info = await IOUtils.stat(path);
  if (info.type !== type) invalid("package file type");
  return info;
}

async function readBounded(path: string, limit: number) {
  const before = await fileInfo(path, "regular");
  if (before.size === undefined || before.size > limit)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Package file exceeds size limit",
    );
  const bytes = await IOUtils.read(path, { maxBytes: limit + 1 });
  const after = await fileInfo(path, "regular");
  if (
    bytes.length !== before.size ||
    bytes.length !== after.size ||
    before.lastModified !== after.lastModified
  )
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Package changed during import",
      true,
    );
  return new Uint8Array(bytes);
}

async function loadArtifactPackage(
  manifestPath: string,
  options: PackageOptions,
) {
  const root = PathUtils.parent(manifestPath);
  if (!root) invalid("package directory");
  await fileInfo(root, "directory");
  const bytes = await readBounded(manifestPath, MAX_JSON_BYTES);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    invalid("package manifest JSON");
  }
  const manifest = record(
    value,
    ["schemaVersion", "title", "kind", "content", "source", "assets"],
    "package manifest",
  );
  if (manifest.schemaVersion !== 1) invalid("package schema version");
  const title = text(manifest.title, "title", 300);
  const kind = parseKind(manifest.kind);
  const source = parseSource(manifest.source);
  const assets: PreparedAsset[] = [];
  let remaining = MAX_PACKAGE_BYTES;
  for (const raw of array(manifest.assets ?? [], "assets", MAX_ASSETS)) {
    const entry = record(
      raw,
      ["id", "mimeType", "path", "filename", "sha256"],
      "package asset",
    );
    const descriptor = {
      id: id(entry.id, "asset ID"),
      mimeType: assetMimeType(entry.mimeType),
      filename: parseAssetFilename(entry.filename),
    };
    const [folder, name] = packageAssetPath(entry.path);
    await fileInfo(PathUtils.join(root, folder), "directory");
    const data = await readBounded(
      PathUtils.join(root, folder, name),
      Math.min(remaining, MAX_ASSET_BYTES),
    );
    if (!data.length) invalid("asset bytes");
    assertRaster(data, descriptor.mimeType);
    const hash = await digest(data);
    if (
      entry.sha256 !== undefined &&
      hash !== hashId(entry.sha256, "package asset checksum")
    )
      throw new ArtifactError(
        "INCOMPLETE_PACKAGE",
        "Package asset checksum mismatch",
      );
    remaining -= data.length;
    assets.push({
      descriptor: {
        id: descriptor.id,
        mimeType: descriptor.mimeType,
        size: data.length,
        filename: descriptor.filename,
        hash,
      },
      bytes: data,
    });
  }
  // Import always creates a new identity; package authors cannot choose a library or an existing attachment.
  return artifactService.createFromPackage(
    {
      ...options,
      title,
      kind,
      content: manifest.content,
      source,
    },
    unique(assets, (asset) => asset.descriptor.id, "duplicate asset ID"),
  );
}

export function importArtifactPackage(
  manifestPath: string,
  options: PackageOptions = {},
) {
  return artifactOperation(() => loadArtifactPackage(manifestPath, options));
}

/** Publish a complete directory in one rename. A second export never replaces the first. */
export async function exportArtifactPackage(
  ref: ArtifactIdentifier,
  parentDirectory: string,
  revisionId?: string,
) {
  const { title, key, revision, readAsset } =
    await artifactService.readPackageRevision(ref, revisionId);
  const leaf = `artifact-${key}-${randomID()}`;
  const staging = await IOUtils.createUniqueDirectory(
    parentDirectory,
    ".artifact-export",
    0o700,
  );
  let published = false;
  try {
    const assets: Array<
      Pick<ArtifactAsset, "id" | "mimeType" | "filename"> & {
        path: string;
        sha256: string;
      }
    > = [];
    for (const asset of revision.assets) {
      const { bytes } = await readAsset(asset);
      const sha256 = asset.hash;
      const type = ASSET_TYPES[asset.mimeType];
      const folder = type.preview === "image" ? "assets" : "files";
      const name = `${sha256}.${type.extension}`;
      await IOUtils.makeDirectory(PathUtils.join(staging, folder), {
        ignoreExisting: true,
      });
      const path = PathUtils.join(staging, folder, name);
      if (!(await IOUtils.exists(path)))
        await IOUtils.write(path, bytes, { mode: "create", flush: true });
      assets.push({
        id: asset.id,
        mimeType: asset.mimeType,
        filename: asset.filename,
        path: `${folder}/${name}`,
        sha256,
      });
    }
    const manifest = JSON.stringify(
      {
        schemaVersion: 1,
        title,
        kind: revision.kind,
        source: revision.source,
        content: revision.content,
        assets,
      },
      null,
      2,
    );
    if (new TextEncoder().encode(manifest).byteLength > MAX_JSON_BYTES)
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Package manifest exceeds size limit",
      );
    await IOUtils.writeUTF8(
      PathUtils.join(staging, "artifact.json"),
      manifest,
      { mode: "create", flush: true },
    );
    const destination = PathUtils.join(parentDirectory, leaf);
    await IOUtils.move(staging, destination, { noOverwrite: true });
    published = true;
    return destination;
  } finally {
    if (!published)
      await IOUtils.remove(staging, {
        recursive: true,
        ignoreAbsent: true,
      });
  }
}
