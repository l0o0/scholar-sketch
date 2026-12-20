import { getString } from "../../utils/locale";
import { writeExclusive } from "../research-package/repository";

type Fingerprint = { size: number; modified: number; digest: string };

async function fingerprint(path: string): Promise<Fingerprint | null> {
  if (!(await IOUtils.exists(path))) return null;
  const info = await IOUtils.stat(path);
  if (info.type !== "regular")
    throw new Error(getString("slides-view-export-exists"));
  // Sync tools can preserve the size and timestamp of a replaced file.
  // Let Gecko hash it without loading a second deck into JS memory.
  return {
    size: info.size ?? -1,
    modified: info.lastModified ?? -1,
    digest: await IOUtils.computeHexDigest(path, "sha256"),
  };
}

export interface ExportTarget {
  path: string;
  baseline: Fingerprint | null;
}

/**
 * The file an export writes. The file picker confirmed overwriting only
 * the path it returned; when the extension has to be added, a file that
 * already has the longer name was never confirmed and is refused.
 */
export async function exportTarget(
  picked: string,
  extension: RegExp,
  suffix: string,
): Promise<ExportTarget> {
  const named = extension.test(picked);
  const path = named ? picked : picked + suffix;
  if (!named && (await IOUtils.exists(path)))
    throw new Error(getString("slides-view-export-exists"));
  return { path, baseline: named ? await fingerprint(path) : null };
}

/**
 * Writes the export unless the target changed since it was chosen: a new
 * file is created exclusively, an existing one is replaced only while it
 * is still the file the user agreed to overwrite.
 */
export async function writeExportTarget(
  target: ExportTarget,
  bytes: Uint8Array,
  assertCurrent: () => void,
) {
  const conflict = () => new Error(getString("slides-view-export-conflict"));
  if (!target.baseline) {
    try {
      // Exports are built in fresh, unshared buffers.
      const owned = bytes as Uint8Array<ArrayBuffer>;
      await writeExclusive(target.path, owned, async () => assertCurrent());
    } catch (error) {
      if (await IOUtils.exists(target.path).catch(() => false))
        throw conflict();
      throw error;
    }
    return;
  }
  const parent = PathUtils.parent(target.path);
  if (!parent) throw conflict();
  const temp = await IOUtils.createUniqueFile(parent, ".slides-export");
  try {
    const current = await fingerprint(target.path);
    if (
      !current ||
      current.size !== target.baseline.size ||
      current.modified !== target.baseline.modified ||
      current.digest !== target.baseline.digest
    )
      throw conflict();
    assertCurrent();
    await IOUtils.write(target.path, bytes, { tmpPath: temp, flush: true });
  } finally {
    await IOUtils.remove(temp, { ignoreAbsent: true });
  }
}
