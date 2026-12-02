import { markAttachmentForUpload } from "../attachment-sync";
import { writeProtectedFile } from "../file-safety";
import * as storage from "./repository";
import {
  ArtifactError,
  MAX_ASSET_BYTES,
  MAX_JSON_BYTES,
  MAX_REVISIONS,
  array,
  date,
  hashId,
  invalid,
  parseManifest,
  record,
  unique,
  type ArtifactManifest,
  type ArtifactRef,
  type StoredAsset,
} from "./schema";

export const ARTIFACT_RECOMMENDED_KEEP = 10;
type RetainReason = "current" | "pinned" | "review";
interface ReclaimFile {
  relative: string;
  hash: string;
  bytes: number;
}
interface ReclaimSnapshot {
  item: Zotero.Item;
  ref: ArtifactRef;
  directory: string;
  path: string;
  manifest: ArtifactManifest;
  source: string;
}
export interface ReclaimOptions {
  revisionIds: string[];
}
export interface ConfirmReclaimOptions extends ReclaimOptions {
  planId: string;
}
interface Protection {
  pinned: string[];
  reviewed: string[];
  stamp: string;
}
export interface ReclaimedRevision {
  revisionId: string;
  createdAt: string;
}
interface Backup {
  planId: string;
  requested: string[];
  reclaimedAt: string;
  revisions: ReclaimedRevision[];
  garbage: ReclaimFile[];
  pending: ReclaimFile[];
  retainedRevisionBytes?: number;
  quarantine?: string;
  committed: boolean;
  completed: boolean;
}

export function parseReclaimIDs(value: unknown): string[] {
  const ids = unique(
    array(value, "revisions to reclaim", MAX_REVISIONS).map((value) =>
      hashId(value, "revision ID"),
    ),
    (value) => value,
    "duplicate revision IDs",
  );
  if (!ids.length) invalid("empty revision selection");
  return ids.sort();
}

function conflict(revision: string): never {
  throw new ArtifactError(
    "WRITE_CONFLICT",
    "Artifact, references, or review data changed. Preview storage reclamation again.",
    true,
    revision,
  );
}

function incomplete(message: string): never {
  throw new ArtifactError("INCOMPLETE_PACKAGE", message, true);
}

function localDirectory(item: Zotero.Item) {
  return storage.localPath("reclaimed", String(item.libraryID), item.key);
}

function localPlan(item: Zotero.Item, planId: string) {
  return PathUtils.join(localDirectory(item), planId);
}

function storedFile(root: string, relative: string) {
  return PathUtils.join(root, ...relative.split("/"));
}

function safeFile(value: unknown): ReclaimFile {
  const file = record(value, ["relative", "hash", "bytes"], "reclamation file");
  if (
    typeof file.relative !== "string" ||
    !/^(?:revisions\/[a-f0-9]{64}\.json|(?:assets|files)\/[a-f0-9]{64}\.[a-z0-9]+)$/.test(
      file.relative,
    ) ||
    typeof file.bytes !== "number" ||
    !Number.isSafeInteger(file.bytes) ||
    file.bytes < 1 ||
    file.bytes > MAX_ASSET_BYTES
  )
    invalid("reclamation file");
  return {
    relative: file.relative,
    hash: hashId(file.hash, "reclamation file hash"),
    bytes: file.bytes,
  };
}

async function readBackup(
  item: Zotero.Item,
  planId: string,
): Promise<Backup | undefined> {
  const entry = await storage.tryReadJSON(
    PathUtils.join(localPlan(item, planId), "reclaim.json"),
  );
  if (!entry) return;
  const data = record(
    entry.value,
    [
      "planId",
      "requested",
      "reclaimedAt",
      "revisions",
      "garbage",
      "pending",
      "retainedRevisionBytes",
      "quarantine",
      "committed",
      "completed",
    ],
    "reclamation backup",
  );
  if (
    data.planId !== planId ||
    typeof data.completed !== "boolean" ||
    typeof data.committed !== "boolean" ||
    (data.quarantine !== undefined &&
      (typeof data.quarantine !== "string" ||
        !/^\.artifact-reclaim-[A-Za-z0-9._-]+$/.test(data.quarantine)))
  )
    invalid("reclamation backup identity");
  const revisions = array(
    data.revisions,
    "reclaimed revisions",
    MAX_REVISIONS,
  ).map((entry) => {
    const item = record(
      entry,
      ["revisionId", "createdAt"],
      "reclaimed revision",
    );
    return {
      revisionId: hashId(item.revisionId, "reclaimed revision ID"),
      createdAt: date(item.createdAt, "revision creation date"),
    };
  });
  const garbage = array(data.garbage, "reclaimed files", 20_000).map(safeFile);
  const pending = array(data.pending, "pending reclaim files", 20_000).map(
    safeFile,
  );
  if (
    pending.some(
      (file) =>
        !garbage.some(
          (original) =>
            original.relative === file.relative &&
            original.hash === file.hash &&
            original.bytes === file.bytes,
        ),
    )
  )
    invalid("pending reclamation files");
  const retainedRevisionBytes = data.retainedRevisionBytes;
  if (
    retainedRevisionBytes !== undefined &&
    (typeof retainedRevisionBytes !== "number" ||
      !Number.isSafeInteger(retainedRevisionBytes) ||
      retainedRevisionBytes < 0 ||
      retainedRevisionBytes >
        garbage.reduce(
          (sum, file) =>
            file.relative.startsWith("revisions/") ? sum + file.bytes : sum,
          0,
        ))
  )
    invalid("retained reclamation revision bytes");
  return {
    planId,
    requested: parseReclaimIDs(data.requested),
    reclaimedAt: date(data.reclaimedAt, "reclamation timestamp"),
    revisions,
    garbage,
    pending,
    retainedRevisionBytes,
    quarantine: data.quarantine,
    committed: data.committed,
    completed: data.completed,
  };
}

async function writeBackup(item: Zotero.Item, backup: Backup) {
  const path = localPlan(item, backup.planId);
  await storage.makeDirectory(path);
  await storage.writeJSON(PathUtils.join(path, "reclaim.json"), backup);
}

async function allStoredRevisions(snapshot: ReclaimSnapshot) {
  const rows = [];
  for (const revisionId of snapshot.manifest.revisions) {
    const { revision, issues } = await storage.readRevision(
      snapshot.directory,
      snapshot.manifest,
      revisionId,
    );
    if (issues.length)
      incomplete("Damaged artifact history cannot be reclaimed");
    rows.push(revision);
  }
  return rows;
}

export async function buildReclaimPlan(
  snapshot: ReclaimSnapshot,
  requested: string[],
  protection: Protection,
  intent = storage.randomID().replaceAll("-", ""),
) {
  const ids = new Set(requested);
  const revisions = await allStoredRevisions(snapshot);
  const pinned = new Set(protection.pinned);
  const reviewed = new Set(protection.reviewed);
  const blocked: { revisionId: string; reasons: RetainReason[] }[] = [];
  const removed: ReclaimedRevision[] = [];
  const savedAssets = new Map<string, StoredAsset>();
  const requiredAssets = new Set<string>();
  for (const revision of revisions) {
    const revisionId = revision.revisionId;
    const reasons: RetainReason[] = [];
    if (ids.delete(revisionId)) {
      if (revisionId === snapshot.manifest.currentRevision)
        reasons.push("current");
      if (pinned.has(revisionId)) reasons.push("pinned");
      if (reviewed.has(revisionId)) reasons.push("review");
      if (reasons.length) blocked.push({ revisionId, reasons });
      else {
        removed.push({ revisionId, createdAt: revision.createdAt });
        for (const asset of revision.assets)
          savedAssets.set(storage.assetRelativePath(asset), asset);
        continue;
      }
    }
    for (const asset of revision.assets)
      requiredAssets.add(storage.assetRelativePath(asset));
  }
  if (ids.size)
    throw new ArtifactError(
      "REVISION_NOT_FOUND",
      "One or more selected revisions are unavailable",
      true,
    );
  const backedUp: ReclaimFile[] = [];
  for (const { revisionId } of removed) {
    const relative = `revisions/${revisionId}.json`;
    const bytes = await storage.readBounded(
      storedFile(snapshot.directory, relative),
      MAX_JSON_BYTES,
    );
    const verified = await storage.readRevision(
      snapshot.directory,
      snapshot.manifest,
      revisionId,
    );
    if (
      verified.issues.length ||
      new TextDecoder("utf-8", { fatal: true }).decode(bytes) !==
        verified.source
    )
      conflict(snapshot.manifest.currentRevision);
    backedUp.push({
      relative,
      bytes: bytes.length,
      hash: await storage.digest(bytes),
    });
  }
  for (const [relative, asset] of savedAssets) {
    await storage.readAsset(snapshot.directory, asset);
    backedUp.push({ relative, bytes: asset.size, hash: asset.hash });
  }
  const garbage = backedUp.filter(
    ({ relative }) => !requiredAssets.has(relative),
  );
  const before = await storage.digest(
    new TextEncoder().encode(snapshot.source),
  );
  const removedIDs = new Set(removed.map((entry) => entry.revisionId));
  const manifest = {
    ...snapshot.manifest,
    revisions: snapshot.manifest.revisions.filter((id) => !removedIDs.has(id)),
  };
  const after = await storage.digest(
    new TextEncoder().encode(storage.serialized(manifest)),
  );
  const commitment = await storage.digestJSON({
    intent,
    ref: snapshot.ref,
    requested,
    before,
    after,
    proof: protection.stamp,
    backedUp,
  });
  // Each preview establishes a fresh intent. A retry carries the same
  // token, while a fresh preview after restoration has a new nonce.
  const planId = intent + commitment.slice(0, 32);
  return {
    backedUp,
    garbage,
    manifest,
    preview: {
      planId,
      currentRevision: snapshot.manifest.currentRevision,
      revisions: removed,
      blocked,
      bytes: garbage.reduce((total, file) => total + file.bytes, 0),
      files: garbage.length,
    },
  };
}

async function checkedBytes(root: string, entry: ReclaimFile) {
  await storage.checkDirectory(
    PathUtils.parent(storedFile(root, entry.relative))!,
  );
  const bytes = await storage.readBounded(
    storedFile(root, entry.relative),
    entry.bytes,
  );
  if (
    bytes.length !== entry.bytes ||
    (await storage.digest(bytes)) !== entry.hash
  )
    incomplete("Artifact reclamation file no longer matches its hash");
  return bytes;
}

async function storeBackupFile(
  root: string,
  relative: string,
  bytes: Uint8Array<ArrayBuffer>,
  hash: string,
) {
  const destination = storedFile(root, relative);
  await storage.makeDirectory(PathUtils.parent(destination)!);
  if (!(await IOUtils.exists(destination)))
    await storage.writeExclusive(destination, bytes);
  await checkedBytes(root, { relative, bytes: bytes.length, hash });
}

function result(
  backup: Backup,
  syncPending?: true,
): {
  reclaimedRevisionIds: string[];
  bytes: number;
  pendingFiles: number;
  syncPending?: true;
} {
  return {
    reclaimedRevisionIds: backup.revisions.map(({ revisionId }) => revisionId),
    bytes:
      backup.garbage.reduce((sum, file) => sum + file.bytes, 0) -
      backup.pending.reduce((sum, file) => sum + file.bytes, 0) -
      (backup.retainedRevisionBytes ?? 0),
    pendingFiles: backup.pending.length,
    ...(syncPending && { syncPending }),
  };
}

async function finalizeReclaim(snapshot: ReclaimSnapshot, backup: Backup) {
  if (backup.completed) return result(backup);
  const latest = await storage.readManifest(snapshot.path);
  const retained = new Set(latest.manifest.revisions);
  if (!backup.committed) {
    if (backup.revisions.some(({ revisionId }) => retained.has(revisionId)))
      conflict(latest.manifest.currentRevision);
    backup.committed = true;
    await writeBackup(snapshot.item, backup);
  }
  const retainedFiles = new Set<string>();
  for (const revision of await allStoredRevisions({ ...snapshot, ...latest })) {
    retainedFiles.add(`revisions/${revision.revisionId}.json`);
    for (const asset of revision.assets)
      retainedFiles.add(storage.assetRelativePath(asset));
  }
  let quarantine =
    backup.quarantine && PathUtils.join(snapshot.directory, backup.quarantine);
  if (!quarantine || !(await IOUtils.exists(quarantine))) {
    quarantine = await IOUtils.createUniqueDirectory(
      snapshot.directory,
      ".artifact-reclaim-",
    );
    backup.quarantine = PathUtils.filename(quarantine);
    await writeBackup(snapshot.item, backup);
  }
  await storage.checkDirectory(quarantine);
  const removed: ReclaimFile[] = [];
  const retainedShared: ReclaimFile[] = [];
  for (const file of backup.pending) {
    if (retainedFiles.has(file.relative)) {
      retainedShared.push(file);
      continue;
    }
    const source = storedFile(snapshot.directory, file.relative);
    try {
      storage.requireEditable(snapshot.item.libraryID);
      if ((await IOUtils.readUTF8(snapshot.path)) !== latest.source)
        conflict(latest.manifest.currentRevision);
      if (await IOUtils.exists(source)) {
        await checkedBytes(snapshot.directory, file);
        // The on-disk destination vanishes when the package has been swapped.
        await IOUtils.move(
          source,
          PathUtils.join(quarantine, file.relative.replace("/", "-")),
          { noOverwrite: true },
        );
      }
      removed.push(file);
    } catch (error) {
      ztoolkit.log("Artifact file remains pending reclamation", error);
    }
  }
  try {
    await IOUtils.remove(quarantine, { recursive: true, ignoreAbsent: true });
    const completed = new Set(
      [...removed, ...retainedShared].map(({ relative }) => relative),
    );
    backup.pending = backup.pending.filter(
      ({ relative }) => !completed.has(relative),
    );
    // Keep recovery checksums for restored revisions that never left storage.
    const retainedPaths = new Set<string>();
    for (const { relative, bytes } of retainedShared) {
      if (relative.startsWith("revisions/"))
        backup.retainedRevisionBytes =
          (backup.retainedRevisionBytes ?? 0) + bytes;
      else retainedPaths.add(relative);
    }
    backup.garbage = backup.garbage.filter(
      ({ relative }) => !retainedPaths.has(relative),
    );
    backup.quarantine = undefined;
  } catch (error) {
    ztoolkit.log("Artifact quarantine remains pending", error);
  }
  await writeBackup(snapshot.item, backup);
  try {
    await markAttachmentForUpload(snapshot.item, { packageChanged: true });
  } catch (error) {
    ztoolkit.log("Artifact cleanup upload registration remains pending", error);
    return result(backup, true);
  }
  if (backup.pending.length === 0) {
    backup.completed = true;
    await writeBackup(snapshot.item, backup);
  }
  return result(backup);
}

export async function commitArtifactReclaim(
  snapshot: ReclaimSnapshot,
  requested: string[],
  planId: string,
  readProtection: () => Promise<Protection>,
) {
  const observed = await readBackup(snapshot.item, planId);
  if (observed) {
    if (
      storage.serialized(observed.requested) !== storage.serialized(requested)
    )
      conflict(snapshot.manifest.currentRevision);
    const attached = new Set(snapshot.manifest.revisions);
    if (
      observed.committed ||
      observed.revisions.every(({ revisionId }) => !attached.has(revisionId))
    )
      return finalizeReclaim(snapshot, observed);
  }
  const proof = await readProtection();
  const plan = await buildReclaimPlan(
    snapshot,
    requested,
    proof,
    planId.slice(0, 32),
  );
  if (planId !== plan.preview.planId || !plan.preview.revisions.length)
    conflict(snapshot.manifest.currentRevision);
  storage.requireEditable(snapshot.item.libraryID);
  const backup: Backup = {
    planId,
    requested,
    reclaimedAt: new Date().toISOString(),
    revisions: plan.preview.revisions,
    garbage: plan.garbage,
    pending: plan.garbage,
    committed: false,
    completed: false,
  };
  storage.serialized(backup);
  const root = localPlan(snapshot.item, planId);
  let staging: string | undefined;
  let publicationAttempted = false;
  try {
    for (const file of plan.backedUp) {
      const bytes = await checkedBytes(snapshot.directory, file);
      await storeBackupFile(root, file.relative, bytes, file.hash);
    }
    await writeBackup(snapshot.item, backup);
    staging = await IOUtils.createUniqueDirectory(
      snapshot.directory,
      ".artifact-reclaim-main",
    );
    const pendingMain = PathUtils.join(staging, "artifact.json");
    const next = storage.serialized(plan.manifest);
    await IOUtils.writeUTF8(pendingMain, next, { flush: true });
    await writeProtectedFile(
      snapshot.path,
      next,
      { content: snapshot.source },
      snapshot.item,
      () => {
        storage.requireEditable(snapshot.item.libraryID);
        publicationAttempted = true;
        return IOUtils.move(pendingMain, snapshot.path, { noOverwrite: false });
      },
      undefined,
      async () => {
        storage.requireEditable(snapshot.item.libraryID);
        if (
          !(await IOUtils.exists(pendingMain)) ||
          (await readProtection()).stamp !== proof.stamp
        )
          conflict(snapshot.manifest.currentRevision);
        try {
          for (const file of plan.backedUp)
            await checkedBytes(snapshot.directory, file);
        } catch {
          conflict(snapshot.manifest.currentRevision);
        }
      },
    );
  } catch (error) {
    // Keep the backup if publication succeeded but a later operation failed.
    try {
      if (
        !publicationAttempted ||
        (await storage.readManifest(snapshot.path)).source === snapshot.source
      )
        await storage.removeOwnedPaths([root], true);
    } catch (cleanupError) {
      ztoolkit.log(
        "Could not check the artifact before releasing its backup",
        cleanupError,
      );
    }
    throw error;
  } finally {
    if (staging) await storage.removeOwnedPaths([staging], true);
  }
  return finalizeReclaim(snapshot, backup);
}

async function readAvailableBackups(snapshot: ReclaimSnapshot) {
  const root = localDirectory(snapshot.item);
  if (!(await IOUtils.exists(root))) return [];
  await storage.checkDirectory(root);
  const active = new Set(snapshot.manifest.revisions);
  const backups: Backup[] = [];
  for (const folder of await IOUtils.getChildren(root)) {
    const planId = PathUtils.filename(folder);
    if (!/^[a-f0-9]{64}$/.test(planId)) continue;
    try {
      await storage.checkDirectory(folder);
      const backup = await readBackup(snapshot.item, planId);
      if (
        backup &&
        (backup.committed ||
          backup.revisions.every(({ revisionId }) => !active.has(revisionId)))
      )
        backups.push(backup);
    } catch (error) {
      ztoolkit.log(
        "Ignoring unreadable artifact reclamation backup",
        planId,
        error,
      );
    }
  }
  return backups;
}

export async function listPendingArtifactReclaims(snapshot: ReclaimSnapshot) {
  return (await readAvailableBackups(snapshot))
    .filter((backup) => !backup.completed)
    .map((backup) => ({
      planId: backup.planId,
      revisionIds: backup.requested,
    }));
}

async function availableBackups(snapshot: ReclaimSnapshot) {
  const active = new Set(snapshot.manifest.revisions);
  const found = new Map<
    string,
    ReclaimedRevision & { planId: string; reclaimedAt: string }
  >();
  for (const backup of await readAvailableBackups(snapshot)) {
    for (const entry of backup.revisions) {
      const existing = found.get(entry.revisionId);
      if (
        !active.has(entry.revisionId) &&
        (!existing || existing.reclaimedAt < backup.reclaimedAt)
      )
        found.set(entry.revisionId, {
          ...entry,
          planId: backup.planId,
          reclaimedAt: backup.reclaimedAt,
        });
    }
  }
  return [...found.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export async function listArtifactBackups(snapshot: ReclaimSnapshot) {
  return (await availableBackups(snapshot)).map(
    ({ planId: _planId, ...entry }) => entry,
  );
}

export async function restoreArtifactBackup(
  snapshot: ReclaimSnapshot,
  revisionId: string,
) {
  if (snapshot.manifest.revisions.includes(revisionId))
    return snapshot.manifest;
  const selected = (await availableBackups(snapshot)).find(
    (entry) => entry.revisionId === revisionId,
  );
  if (!selected)
    throw new ArtifactError(
      "REVISION_NOT_FOUND",
      "No local backup contains this revision",
    );
  if (snapshot.manifest.revisions.length >= MAX_REVISIONS)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Artifact revision history is full",
    );
  const root = localPlan(snapshot.item, selected.planId);
  // Record publication before restoring a member of a partially finalized plan.
  const backup = await readBackup(snapshot.item, selected.planId);
  if (backup && !backup.committed) {
    backup.committed = true;
    await writeBackup(snapshot.item, backup);
  }
  const archivedFile = backup?.garbage.find(
    (file) => file.relative === `revisions/${revisionId}.json`,
  );
  if (!archivedFile)
    incomplete("Artifact restore is missing its archived revision checksum");
  const original = await checkedBytes(root, archivedFile).catch(() =>
    incomplete(
      "The archived artifact no longer matches its original revision bytes",
    ),
  );
  const archivedManifest = {
    ...snapshot.manifest,
    currentRevision: revisionId,
    revisions: [revisionId],
  };
  const { revision, issues } = await storage.readRevision(
    root,
    archivedManifest,
  );
  if (issues.length) incomplete("Reclaimed revision backup is damaged");
  const prepared: storage.PreparedAsset[] = [];
  for (const descriptor of revision.assets)
    prepared.push(await storage.readAsset(root, descriptor));
  const owners = await allStoredRevisions(snapshot);
  const restored = [
    ...owners.filter(
      (row) => row.revisionId !== snapshot.manifest.currentRevision,
    ),
    revision,
  ];
  restored.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      a.revisionId.localeCompare(b.revisionId),
  );
  const manifest = parseManifest({
    ...snapshot.manifest,
    revisions: [
      ...restored.map((row) => row.revisionId),
      snapshot.manifest.currentRevision,
    ],
  });
  storage.requireEditable(snapshot.item.libraryID);
  const staging = await IOUtils.createUniqueDirectory(
    snapshot.directory,
    ".artifact-restore",
  );
  const pendingMain = PathUtils.join(staging, "artifact.json");
  const revisionsDirectory = PathUtils.join(snapshot.directory, "revisions");
  const created: string[] = [];
  let originalRevisions: Set<string> | undefined;
  try {
    const content = storage.serialized(manifest);
    await IOUtils.writeUTF8(pendingMain, content, { flush: true });
    await writeProtectedFile(
      snapshot.path,
      content,
      { content: snapshot.source },
      snapshot.item,
      () => {
        storage.requireEditable(snapshot.item.libraryID);
        return IOUtils.move(pendingMain, snapshot.path, { noOverwrite: false });
      },
      undefined,
      async () => {
        storage.requireEditable(snapshot.item.libraryID);
        if (!(await IOUtils.exists(pendingMain)))
          conflict(snapshot.manifest.currentRevision);
        originalRevisions = new Set(
          await IOUtils.getChildren(revisionsDirectory),
        );
        storage.requireEditable(snapshot.item.libraryID);
        await storage.writeRevisionPackage(
          snapshot.directory,
          revision,
          prepared,
          created,
          original,
        );
        const installed = await storage.readBounded(
          storage.revisionPath(snapshot.directory, revisionId),
          MAX_JSON_BYTES,
        );
        if (
          (await storage.digest(original)) !== (await storage.digest(installed))
        )
          incomplete(
            "Restored artifact does not match original revision bytes",
          );
        for (const descriptor of revision.assets)
          await storage.readAsset(snapshot.directory, descriptor);
      },
    );
  } catch (error) {
    const previous = originalRevisions;
    if (created.length && previous) {
      try {
        if (await IOUtils.exists(pendingMain)) {
          const independent = (
            await IOUtils.getChildren(revisionsDirectory)
          ).filter((file) => !created.includes(file));
          if (
            independent.length === previous.size &&
            independent.every((file) => previous.has(file)) &&
            (await IOUtils.readUTF8(snapshot.path)) === snapshot.source
          ) {
            for (const [index, file] of created.reverse().entries()) {
              if (!(await IOUtils.exists(file))) continue;
              // The destination is private to the original package. It also
              // disappears if a download replaces the package during rollback.
              await IOUtils.move(
                file,
                PathUtils.join(staging, `rollback-${index}`),
                { noOverwrite: true },
              );
            }
          }
        }
      } catch (cleanupError) {
        ztoolkit.log(
          "Could not roll back unpublished artifact restore",
          cleanupError,
        );
      }
    }
    throw error;
  } finally {
    await storage.removeOwnedPaths([staging], true);
  }
  try {
    await markAttachmentForUpload(snapshot.item, { packageChanged: true });
  } catch (error) {
    ztoolkit.log(
      "Restored artifact upload registration remains pending",
      error,
    );
  }
  return manifest;
}
