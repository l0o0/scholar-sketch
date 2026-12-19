import { getString } from "../../utils/locale";
import { writeExclusive } from "../research-package/repository";

/** What a file looked like when it was chosen: enough to see it change. */
type Fingerprint = { size: number; modified: number } | null;

async function fingerprint(path: string): Promise<Fingerprint> {
  if (!(await IOUtils.exists(path))) return null;
  const info = await IOUtils.stat(path);
  if (info.type !== "regular")
    throw new Error(getString("slides-view-export-exists"));
  return { size: info.size ?? -1, modified: info.lastModified ?? -1 };
}

const same = (a: Fingerprint, b: Fingerprint) =>
  a === b || (!!a && !!b && a.size === b.size && a.modified === b.modified);

export interface ExportTarget {
  path: string;
  baseline: Fingerprint;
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
  const baseline = await fingerprint(path);
  if (baseline && !named)
    throw new Error(getString("slides-view-export-exists"));
  return { path, baseline };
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
    if (!same(await fingerprint(target.path), target.baseline))
      throw conflict();
    assertCurrent();
    await IOUtils.write(target.path, bytes, { tmpPath: temp, flush: true });
  } finally {
    await IOUtils.remove(temp, { ignoreAbsent: true });
  }
}
