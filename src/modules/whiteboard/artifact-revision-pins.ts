import {
  canvasArtifactIdentity,
  hasCanvasArtifactExtension,
  readCanvasArtifact,
} from "../../../packages/whiteboard/src/model/artifact";
import type { ArtifactRef } from "../artifacts/schema";
import { isWhiteboardAttachment } from "./detect";
import { readCanvasFile } from "./file-io";
import { liveCanvasSession, whiteboardRegistry } from "./session-registry";
import type { CanvasDocument } from "./snapshot";

const pinOperations = new Map<string, Promise<unknown>>();

export async function withArtifactPinGuard<T>(
  ref: ArtifactRef,
  operation: () => Promise<T>,
): Promise<T> {
  const key = canvasArtifactIdentity(ref);
  const previous = pinOperations.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  pinOperations.set(key, current);
  try {
    return await current;
  } finally {
    if (pinOperations.get(key) === current) pinOperations.delete(key);
  }
}

export function withArtifactPinGuards<T>(
  refs: ArtifactRef[],
  operation: () => Promise<T>,
): Promise<T> {
  // A batch may overlap other batches. Acquire each unique artifact in the
  // same order so batches cannot wait on each other.
  const unique = new Map(refs.map((ref) => [canvasArtifactIdentity(ref), ref]));
  return [...unique.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .reduceRight(
      (next, [, ref]) =>
        () =>
          withArtifactPinGuard(ref, next),
      operation,
    )();
}

export async function readArtifactPins(ref: ArtifactRef): Promise<{
  complete: boolean;
  revisionIds: string[];
  stamp: string;
}> {
  const key = canvasArtifactIdentity(ref);
  const pins = new Set<string>();
  let complete = true;
  const recordPins = (document: CanvasDocument) => {
    for (const node of document.nodes) {
      const card = readCanvasArtifact(node);
      if (card) {
        if (card.pinned && canvasArtifactIdentity(card.ref) === key)
          pins.add(card.snapshot.revisionId);
      } else if (hasCanvasArtifactExtension(node)) {
        complete = false;
      }
    }
  };

  const libraryIDs = new Set([Zotero.Libraries.userLibraryID]);
  if (ref.library.type === "group") {
    const group = Zotero.Groups.get(ref.library.groupID);
    if (group) libraryIDs.add(group.libraryID);
    else complete = false;
  }
  for (const libraryID of libraryIDs) {
    try {
      const items = await Zotero.Items.getAll(libraryID);
      for (const item of items) {
        if (item.deleted || !isWhiteboardAttachment(item)) continue;
        try {
          const path = await item.getFilePathAsync();
          if (path) {
            const { document, issues } = await readCanvasFile(path);
            if (issues.length) complete = false;
            recordPins(document);
          } else {
            // Zotero may know the attachment before it has the local file.
            complete = false;
          }
        } catch {
          complete = false;
        }
        const session = whiteboardRegistry.findByItem(item.id);
        if (!session) continue;
        try {
          const editor = session.editor;
          if (!editor || !liveCanvasSession(session)) {
            complete = false;
            continue;
          }
          const { snapshot, artifactState } = await editor.requestSnapshot({
            includeHistoryPins: true,
          });
          if (session.editor !== editor || !liveCanvasSession(session)) {
            complete = false;
            continue;
          }
          recordPins(snapshot);
          if (!artifactState?.restorablePins) {
            complete = false;
            continue;
          }
          for (const pin of artifactState.restorablePins) {
            if (canvasArtifactIdentity(pin.ref) === key)
              pins.add(pin.revisionId);
          }
        } catch {
          complete = false;
        }
      }
    } catch {
      complete = false;
    }
  }

  const revisionIds = [...pins].sort();
  return {
    complete,
    revisionIds,
    stamp: JSON.stringify([complete, revisionIds]),
  };
}
