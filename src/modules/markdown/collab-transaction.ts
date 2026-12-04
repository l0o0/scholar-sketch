import { diff } from "@codemirror/merge";
import { requireEditable } from "../research-package/repository";
import { FileConflictError } from "../file-safety";
import type { MarkdownEditorHandle, EditorRangeReservation } from "./editor";
import type { EditorDocChange } from "./editor-protocol";
import { liveEditorSessions } from "./live-editors";
import { persistMarkdownContentNow } from "./persist";
import { reviewRevision } from "./review-model";
import type { SaveCoordinator } from "./save-coordinator";

interface RangeAnchor {
  from: number;
  to: number;
  quote: string;
}

export interface RangeEditContext {
  before: string;
  after: string;
  path: string;
  from: number;
  to: number;
  revision: string;
}

interface RangeEditOperation {
  expectedRevision: string;
  undoSourceID?: string;
  beforeCommit?: (context: RangeEditContext) => Promise<void>;
  validateCommit?: (context: RangeEditContext) => Promise<boolean>;
  assertAtCommit?: () => void;
  rollbackUncommitted?: () => Promise<void>;
  afterCommit?: (context: RangeEditContext) => Promise<void>;
}

type ConflictReason = "revision" | "overlap" | "busy";

export type RangeEditResult =
  | { kind: "committed"; revision: string }
  | { kind: "conflict"; reason: ConflictReason };

interface RangeEditSurface {
  sourceID: string;
  editor: MarkdownEditorHandle;
  save: SaveCoordinator;
  diskBase(): string | undefined;
  adopt(disk: string, dirty: boolean): void;
}

const surfacesByItem = new Map<number, Set<RangeEditSurface>>();

export function registerRangeEditSurface(
  itemID: number,
  surface: RangeEditSurface,
): () => void {
  const surfaces = surfacesByItem.get(itemID) ?? new Set();
  surfacesByItem.set(itemID, surfaces);
  surfaces.add(surface);
  return () => {
    surfaces.delete(surface);
    if (!surfaces.size) surfacesByItem.delete(itemID);
  };
}

const normalize = (value: string) => value.replace(/\r\n?/g, "\n");
const conflict = (reason: ConflictReason): RangeEditResult => ({
  kind: "conflict",
  reason,
});

class RangeEditBusyError extends Error {}

function paragraphBounds(doc: string, anchor: RangeAnchor) {
  let start = 0;
  for (const separator of doc.matchAll(/\n[ \t]*\n/g)) {
    const end = separator.index + separator[0].length;
    if (end <= anchor.from) start = end;
    else if (separator.index >= anchor.to)
      return { start, end: separator.index };
  }
  return { start, end: doc.length };
}

/** Map an edit only when the entire source paragraph is unchanged. */
function mapUnchangedRange(
  base: string,
  value: string,
  anchor: RangeAnchor,
  insert: string,
): EditorDocChange | null {
  if (
    !Number.isSafeInteger(anchor.from) ||
    !Number.isSafeInteger(anchor.to) ||
    anchor.from < 0 ||
    anchor.to < anchor.from ||
    anchor.to > base.length ||
    base.slice(anchor.from, anchor.to) !== anchor.quote
  )
    return null;
  const paragraph = paragraphBounds(base, anchor);
  const originalParagraph = base.slice(paragraph.start, paragraph.end);
  if (
    value !== base &&
    originalParagraph &&
    base.indexOf(originalParagraph) !== base.lastIndexOf(originalParagraph)
  )
    return null;
  let offset = 0;
  for (const change of diff(base, value, { scanLimit: 1000, timeout: 25 })) {
    if (change.toA <= paragraph.start && change.fromA < paragraph.start) {
      offset = change.toB - change.toA;
    } else if (
      change.fromA < paragraph.end ||
      (change.fromA === paragraph.end && change.fromA === change.toA)
    ) {
      return null;
    } else break;
  }
  const from = anchor.from + offset;
  const to = anchor.to + offset;
  return value.slice(paragraph.start + offset, paragraph.end + offset) ===
    originalParagraph && value.slice(from, to) === anchor.quote
    ? { from, to, insert }
    : null;
}

function replace(source: string, { from, to, insert }: EditorDocChange) {
  return source.slice(0, from) + insert + source.slice(to);
}

/** The caller holds the attachment write lock for the complete operation. */
export async function withDocumentRangeEdit(
  item: Zotero.Item,
  anchor: RangeAnchor,
  replacement: string,
  operation: RangeEditOperation,
): Promise<RangeEditResult> {
  const path = await item.getFilePathAsync();
  if (!path) return conflict("revision");
  const disk = String(await Zotero.File.getContentsAsync(path));
  const before = normalize(disk);
  if (
    (await reviewRevision(before)) !== operation.expectedRevision ||
    !Number.isSafeInteger(anchor.from) ||
    !Number.isSafeInteger(anchor.to) ||
    anchor.from < 0 ||
    anchor.to < anchor.from ||
    anchor.to > before.length ||
    before.slice(anchor.from, anchor.to) !== anchor.quote
  )
    return conflict("revision");

  const insert = normalize(replacement);
  const after = replace(before, { ...anchor, insert });
  const revision = await reviewRevision(after);
  const context = {
    before,
    after,
    path,
    from: anchor.from,
    to: anchor.to,
    revision,
  };
  const surfaces = [...(surfacesByItem.get(item.id) ?? [])];
  function checkMembership() {
    const current = surfacesByItem.get(item.id);
    const attached = liveEditorSessions(item);
    if (
      (current?.size ?? 0) !== surfaces.length ||
      attached.length !== surfaces.length ||
      surfaces.some(
        (surface) =>
          !current?.has(surface) ||
          !attached.some(({ editor }) => editor === surface.editor),
      )
    )
      throw new RangeEditBusyError("Markdown editor membership changed");
  }

  const saveReservations: Array<() => void> = [];
  const editors: Array<{
    surface: RangeEditSurface;
    reservation: EditorRangeReservation;
  }> = [];
  let committed = false;
  let writeAttempted = false;
  try {
    checkMembership();
    for (const surface of surfaces) {
      const release = surface.save.reserveRangeEdit();
      if (!release) return conflict("busy");
      saveReservations.push(release);
    }

    // A failed transport must not release the already acquired reservations
    // before the other requests settle and register their release handles.
    const reserved = await Promise.allSettled(
      surfaces.map(async (surface) => {
        const reservation = await surface.editor.reserveRangeEdit();
        if (reservation) editors.push({ surface, reservation });
      }),
    );
    if (reserved.some((result) => result.status === "rejected"))
      return conflict("busy");
    if (editors.length !== surfaces.length) return conflict("busy");
    const edits: Array<{
      surface: RangeEditSurface;
      reservation: EditorRangeReservation;
      change: EditorDocChange;
    }> = [];
    for (const entry of editors) {
      const base = entry.surface.diskBase();
      if (base === undefined) return conflict("busy");
      const live = entry.reservation.value;
      if (normalize(base) !== before) {
        // A clean peer can still show the previous saved revision. Replacing
        // that passive snapshot must not turn its old text into a user draft.
        if (
          entry.surface.save.dirty ||
          live !== normalize(base) ||
          entry.surface.sourceID === operation.undoSourceID
        )
          return conflict("busy");
        edits.push({
          ...entry,
          change: { from: 0, to: live.length, insert: after },
        });
        continue;
      }
      const change = mapUnchangedRange(before, live, anchor, insert);
      if (!change) return conflict("overlap");
      edits.push({ ...entry, change });
    }

    async function beforeReplace() {
      checkMembership();
      await operation.beforeCommit?.(context);
      if (
        operation.validateCommit &&
        !(await operation.validateCommit(context))
      )
        throw new RangeEditBusyError("Markdown collaboration data changed");
    }

    function validateReplacement() {
      checkMembership();
      requireEditable(item.libraryID);
      operation.assertAtCommit?.();
    }

    let persistenceFailure: unknown;
    try {
      if (disk === after) {
        await beforeReplace();
        if (String(await Zotero.File.getContentsAsync(path)) !== disk)
          return conflict("revision");
        validateReplacement();
      }
      await persistMarkdownContentNow(item, after, {
        path,
        revision: { content: disk },
        beforeReplace: disk === after ? undefined : beforeReplace,
        validateReplacement: () => {
          validateReplacement();
          // Once replacement starts, recovery must inspect the file outcome.
          writeAttempted = true;
        },
        onReplaced: () => {
          committed = true;
        },
        syncFile: true,
        syncTitle: true,
      });
    } catch (error) {
      if (!committed) throw error;
      persistenceFailure = error;
    }

    const refreshed = await Promise.allSettled(
      edits.map(async ({ surface, reservation, change }) => {
        const next = replace(reservation.value, change);
        if (
          (next === reservation.value ||
            (await reservation.commit(
              change,
              surface.sourceID === operation.undoSourceID,
            ))) &&
          surfacesByItem.get(item.id)?.has(surface)
        ) {
          surface.adopt(after, next !== after);
          return true;
        }
        return false;
      }),
    );
    for (const [index, result] of refreshed.entries()) {
      if (result.status === "rejected" || !result.value)
        ztoolkit.log(
          "Markdown range was saved but an editor could not adopt it",
          {
            itemID: item.id,
            sourceID: edits[index].surface.sourceID,
          },
        );
    }
    await operation.afterCommit?.(context);
    if (persistenceFailure) throw persistenceFailure;
    return { kind: "committed", revision };
  } catch (error) {
    if (!committed && error instanceof RangeEditBusyError)
      return conflict("busy");
    if (!committed && error instanceof FileConflictError)
      return conflict("revision");
    throw error;
  } finally {
    try {
      if (!committed && !writeAttempted)
        await operation.rollbackUncommitted?.();
    } finally {
      for (const { reservation } of editors) reservation.release();
      for (const release of saveReservations) release();
    }
  }
}
