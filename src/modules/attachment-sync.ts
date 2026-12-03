import { config } from "../../package.json";
import { getString } from "../utils/locale";

// Zotero accepts names in the setter but returns these numeric states.
const TO_UPLOAD = 0;
const TO_DOWNLOAD = 1;
const IN_SYNC = 2;
const FORCE_UPLOAD = 3;
const FORCE_DOWNLOAD = 4;
const IN_CONFLICT = 5;

export const SYNC_DELAY_SECONDS = 60;
// Zotero's delayed upload can expire while the item remains queued (offline or cancelled).
const requestedUploads = new WeakMap<Zotero.Item, number>();
// Cache failed preference writes in the current session. The local pref
// carries successful records across host restarts and recreated items.
const unregisteredChanges = new WeakMap<
  Zotero.Item,
  { key: string | undefined; packageChanged: boolean }
>();

function uploadRetryKey(item: Zotero.Item) {
  const users = Zotero.Users;
  const userID = users?.getCurrentUserID?.();
  const local = userID ? undefined : users?.getLocalUserKey?.();
  if ((!userID && !local) || !item.key) return;
  const account = userID ? `user-${userID}` : `local-${local}`;
  return `${config.prefsPrefix}.attachmentUploadRetry.${account}.${item.libraryID}.${item.key}`;
}

function pendingRegistration(item: Zotero.Item, key = uploadRetryKey(item)) {
  const pending = unregisteredChanges.get(item);
  if (pending && pending.key === key) return pending;
  const value = key === undefined ? undefined : Zotero.Prefs.get(key, true);
  if (typeof value === "boolean") return { key, packageChanged: value };
}

function hasScheduledUpload(item: Zotero.Item) {
  return (requestedUploads.get(item) ?? 0) > Date.now();
}
function rememberUpload(item: Zotero.Item) {
  requestedUploads.set(item, Date.now() + SYNC_DELAY_SECONDS * 1000);
}

const writers = new Map<string, Promise<unknown>>();

function isStored(item: Zotero.Item): boolean {
  return (
    item.isStoredFileAttachment?.() ??
    (typeof item.attachmentLinkMode === "number" &&
      item.attachmentLinkMode === Zotero.Attachments?.LINK_MODE_IMPORTED_FILE)
  );
}

function syncState(item: Zotero.Item): number | undefined {
  const state = item.attachmentSyncState as number | string;
  if (typeof state === "number") return state;
  // Also support lightweight host adapters that retain the setter's name.
  return {
    to_upload: TO_UPLOAD,
    to_download: TO_DOWNLOAD,
    in_sync: IN_SYNC,
    force_upload: FORCE_UPLOAD,
    force_download: FORCE_DOWNLOAD,
    in_conflict: IN_CONFLICT,
  }[state];
}

export type AttachmentSyncStatus = "pending" | "synced";

export function getAttachmentSyncStatus(
  item: Zotero.Item | false | undefined,
): AttachmentSyncStatus | undefined {
  if (!item || !isStored(item)) return;
  const state = syncState(item);
  if (
    pendingRegistration(item) ||
    state === TO_UPLOAD ||
    state === FORCE_UPLOAD
  )
    return "pending";
  if (state === IN_SYNC && item.attachmentSyncedModificationTime)
    return "synced";
}

function scheduleSync(seconds: number): boolean {
  const runner = Zotero.Sync?.Runner;
  if (!runner?.enabled || !Zotero.Prefs.get("sync.autoSync")) return false;
  // A new native timer replaces the previous one. Leave its library scope open
  // so an expedited upload cannot exclude work from another library.
  runner.setSyncTimeout(seconds, false);
  return true;
}

export async function requestAttachmentSync(
  input: Zotero.Item | false | undefined | (Zotero.Item | false)[],
): Promise<boolean> {
  const items = (Array.isArray(input) ? input : [input]).filter(
    (item): item is Zotero.Item =>
      !!item && getAttachmentSyncStatus(item) === "pending",
  );
  if (
    !items.length ||
    !Zotero.Sync?.Runner?.enabled ||
    !Zotero.Prefs.get("sync.autoSync")
  )
    return false;
  let registered = false;
  for (const item of items) {
    try {
      // The write guard retries the committed change before releasing the queue.
      if (pendingRegistration(item))
        await withAttachmentWrite(item, async () => {});
      registered = true;
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
  return registered && scheduleSync(1);
}

export function observeAttachmentSync(
  item: Zotero.Item,
  refresh: () => void,
): () => void {
  const notifier = Zotero.Notifier;
  if (!notifier?.registerObserver) return () => {};
  const id = notifier.registerObserver(
    {
      notify(event: string, type: string, ids: (number | string)[]) {
        if (
          (type === "sync" && event === "finish") ||
          (type === "item" && ids.includes(item.id))
        )
          refresh();
      },
    },
    ["item", "sync"],
    "scholar-sketch-attachment-status",
  );
  const pref = Zotero.Prefs?.registerObserver?.("sync.autoSync", refresh);
  return () => {
    notifier.unregisterObserver(id);
    if (pref !== undefined) Zotero.Prefs.unregisterObserver(pref);
  };
}

/** The attachment status also offers an expedited native sync while enabled. */
export function bindAttachmentSyncButton(
  button: HTMLButtonElement,
  item: Zotero.Item,
  options: { showSaved?: boolean; onSynced?: () => void } = {},
): () => void {
  button.classList.add("zmd-attachment-sync");
  button.type = "button";
  const request = () => requestAttachmentSync(item);
  function render() {
    const state = getAttachmentSyncStatus(item);
    button.hidden = !state;
    if (!state) return;
    button.textContent = getString(
      state === "pending"
        ? options.showSaved
          ? "attachment-sync-saved-pending"
          : "attachment-sync-pending"
        : "attachment-sync-synced",
    );
    button.disabled =
      state !== "pending" ||
      !Zotero.Prefs.get("sync.autoSync") ||
      !Zotero.Sync?.Runner?.enabled;
    button.title = button.disabled ? "" : getString("attachment-sync-now");
  }
  button.addEventListener("click", request);
  render();
  const stop = observeAttachmentSync(item, () => {
    render();
    if (getAttachmentSyncStatus(item) === "synced") options.onSynced?.();
  });
  if (pendingRegistration(item)) void request();
  return () => {
    stop();
    button.removeEventListener("click", request);
  };
}

// A heading saved alongside an already queued file is covered by its sync.
// Suppressing the extra auto-sync notification keeps repeated heading edits
// from pushing an existing timer further into the future.
export function titleSyncNotifierData(item: Zotero.Item) {
  return {
    autoSyncDelay: SYNC_DELAY_SECONDS,
    skipAutoSync:
      hasScheduledUpload(item) && getAttachmentSyncStatus(item) === "pending",
  };
}

function assertWritableSyncState(item: Zotero.Item): void {
  if (!isStored(item)) return;
  const state = syncState(item);
  if ([TO_DOWNLOAD, FORCE_DOWNLOAD, IN_CONFLICT].includes(state as number)) {
    const error = new Error(getString("attachment-sync-conflict"));
    Object.assign(error, { code: "ATTACHMENT_SYNC_CONFLICT" });
    throw error;
  }
}

/**
 * Keep a stored attachment directory stable during Zotero's sync run.
 * WebDAV reads the main file before ZIP creation and again after upload.
 * Acquire the runner's delay synchronously with the idle check, then release
 * it even on failure. Do not nest this gate: a sync may already be waiting on
 * the outer delay. On-demand downloads still require exact revision checks.
 */
export async function withAttachmentWrite<T>(
  item: Zotero.Item,
  write: () => Promise<T>,
  onWait?: () => Promise<void>,
  options: { waitForSync?: boolean } = {},
): Promise<T> {
  const key = `${item.libraryID}/${item.key ?? item.id}`;
  const previous = writers.get(key) ?? Promise.resolve();
  const operation = previous
    .catch(() => undefined)
    .then(async () => {
      const runner = isStored(item) ? Zotero.Sync?.Runner : undefined;
      let preserved = false;
      while (runner?.syncInProgress) {
        if (options.waitForSync === false) {
          const error = new Error("Attachment write deferred while syncing");
          Object.assign(error, { code: "ATTACHMENT_SYNC_BUSY" });
          throw error;
        }
        if (!preserved && onWait) {
          await onWait();
          preserved = true;
        }
        await Zotero.Promise.delay(100);
      }
      // There must be no await between checking syncInProgress and this call.
      const release = runner?.delayIndefinite?.();
      try {
        assertWritableSyncState(item);
        const retry = pendingRegistration(item);
        if (retry) await markAttachmentForUpload(item, retry);
        return await write();
      } finally {
        release?.();
      }
    });
  writers.set(key, operation);
  try {
    return await operation;
  } finally {
    if (writers.get(key) === operation) writers.delete(key);
  }
}

/** Call within withAttachmentWrite, after changing the file/package. */
export async function markAttachmentForUpload(
  item: Zotero.Item,
  options: { packageChanged?: boolean } = {},
): Promise<void> {
  if (!isStored(item)) return;
  const key = uploadRetryKey(item);
  const previous = pendingRegistration(item, key);
  const packageChanged = !!(previous?.packageChanged || options.packageChanged);
  try {
    await registerUpload(item, { packageChanged });
  } catch (error) {
    unregisteredChanges.set(item, { key, packageChanged });
    if (key !== undefined) {
      try {
        Zotero.Prefs.set(key, packageChanged, true);
        unregisteredChanges.delete(item);
      } catch (prefError) {
        Zotero.logError(
          prefError instanceof Error ? prefError : new Error(String(prefError)),
        );
      }
    }
    throw error;
  }
  if (previous?.key !== undefined) Zotero.Prefs.clear(previous.key, true);
  if (previous) unregisteredChanges.delete(item);
}

async function registerUpload(
  item: Zotero.Item,
  options: { packageChanged?: boolean },
) {
  assertWritableSyncState(item);
  if (options.packageChanged) {
    const path = await item.getFilePathAsync();
    if (!path) throw new Error("Attachment has no file path");
    const { lastModified } = await IOUtils.stat(path);
    if (!Number.isFinite(lastModified)) {
      throw new Error("Attachment modification time is unavailable");
    }
    // A rename or sidecar deletion leaves the main file hash unchanged.
    // Advance beyond Zotero's one-second mtime tolerance so WebDAV actually
    // uploads a new ZIP. Never rewrite the last-synced baseline to do this.
    const syncedMtime = item.attachmentSyncedModificationTime || 0;
    let mtime = Math.max(Date.now(), lastModified! + 2000, syncedMtime + 2000);
    // Zotero also treats an exact one-hour difference in floored seconds as
    // unchanged. Avoid that tolerance for both possible comparison baselines.
    while (
      [lastModified!, syncedMtime].some(
        (previous) =>
          Math.abs(Math.floor(mtime / 1000) - Math.floor(previous / 1000)) ===
          3600,
      )
    ) {
      mtime += 2000;
    }
    await IOUtils.setModificationTime(path, mtime);
  }
  const state = syncState(item);
  if (state === TO_UPLOAD || state === FORCE_UPLOAD) {
    if (!hasScheduledUpload(item) && scheduleSync(SYNC_DELAY_SECONDS))
      rememberUpload(item);
    return;
  }
  const previousState = item.attachmentSyncState;
  item.attachmentSyncState = "to_upload";
  try {
    await item.saveTx({
      skipSelect: true,
      notifierData: { autoSyncDelay: SYNC_DELAY_SECONDS },
    });
    if (Zotero.Sync?.Runner?.enabled && Zotero.Prefs.get("sync.autoSync"))
      rememberUpload(item);
  } catch (error) {
    // A failed persistence must not make the next attempt skip the item save.
    if (syncState(item) === TO_UPLOAD) item.attachmentSyncState = previousState;
    throw error;
  }
}
