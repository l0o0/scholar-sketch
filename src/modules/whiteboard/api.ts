import {
  canvasPlacementPath,
  finishCanvasPlacement,
  readCanvasPlacement,
  reserveCanvasPlacement,
} from "./artifact-placement-state";
import {
  applyCanvasArtifactPlacement,
  findCanvasPlacementPositions,
  artifactExcerptAnchor,
  canvasArtifactIdentity,
  canvasContextNodes,
  MAX_ARTIFACTS_PER_PLACEMENT,
  MAX_ARTIFACT_EXCERPT_CHARS,
  readCanvasArtifact,
  readCanvasArtifactExcerpt,
  readCanvasArtifactPin,
  readCanvasQuestion,
  type CanvasArtifactExcerptAnchor,
  type CanvasArtifactPlacementItem,
  type CanvasArtifactPreview,
  type CanvasPlacementResult,
} from "../../../packages/whiteboard/src/model/artifact";
import {
  isNoteType,
  type CanvasNode,
  type NoteType,
} from "../../../packages/whiteboard/src/model/academic";
import type { CanvasPoint } from "../../../packages/whiteboard/src/model/core";
import { digestJSON, itemRef, readArtifactItem } from "../artifacts/repository";
import {
  ArtifactError,
  parseRef,
  type ArtifactRef,
  type ArtifactSummary,
} from "../artifacts/schema";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import { withArtifactPinGuards } from "./artifact-revision-pins";
import type { WhiteboardSession } from "./session-registry";
/** Public in-process JSON Canvas API: Zotero.ScholarSketch.api.canvas. */
import {
  canvasFileToDocument,
  canvasDocumentToFile,
  parseStoredCanvas,
  type CanvasFile,
} from "../../../packages/whiteboard/src/model/canvas-file";
import {
  createAcademicNode,
  createBasicNode,
  emptyCanvasDocument,
  type CanvasDocument,
} from "./snapshot";
import { createWhiteboardAttachment } from "./create";
import { isWhiteboardAttachment } from "./detect";
import { readCanvasFile } from "./file-io";
import { persistCanvasAttachment } from "./persist";
import { liveCanvasSession, whiteboardRegistry } from "./session-registry";
import { createZoteroSourceGateway } from "./source-gateway";

export type CanvasApiErrorCode =
  | "INVALID_ARGUMENT"
  | "ITEM_NOT_FOUND"
  | "NOT_CANVAS"
  | "UNSUPPORTED_ATTACHMENT"
  | "CANVAS_OPEN"
  | "WRITE_CONFLICT"
  | "READ_ONLY"
  | "CANVAS_CHANGED"
  | "FRAME_NOT_FOUND"
  | "FRAME_FULL"
  | "SELECTION_CHANGED"
  | "IDEMPOTENCY_CONFLICT"
  | "ARTIFACT_UNAVAILABLE"
  | "ARTIFACT_SCOPE"
  | "SAVE_FAILED"
  | "OPERATION_FAILED";
export class CanvasApiError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly code: CanvasApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CanvasApiError";
    this.retryable =
      code === "WRITE_CONFLICT" ||
      code === "CANVAS_CHANGED" ||
      code === "SAVE_FAILED";
  }
}
function invalid(message: string): never {
  throw new CanvasApiError("INVALID_ARGUMENT", message);
}
function positiveID(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0)
    invalid("Expected a positive integer ID");
}
function itemByID(id: number): Zotero.Item {
  positiveID(id);
  const item = Zotero.Items.get(id);
  if (!item || item.deleted)
    throw new CanvasApiError("ITEM_NOT_FOUND", `Item ${id} is unavailable`);
  return item;
}
function canvasItem(id: number) {
  const item = itemByID(id);
  if (!isWhiteboardAttachment(item))
    throw new CanvasApiError("NOT_CANVAS", "Expected a .canvas attachment");
  return item;
}
function requireClosed(id: number) {
  if (whiteboardRegistry.findByItem(id))
    throw new CanvasApiError(
      "CANVAS_OPEN",
      "Close the canvas before an external write",
    );
}
function requireEditable(libraryID: number) {
  const library = Zotero.Libraries.get(libraryID);
  if (!library || !library.editable || !library.filesEditable)
    throw new CanvasApiError(
      "READ_ONLY",
      "Library does not allow attachment writes",
    );
}
function decode(value: unknown) {
  const parsed = canvasFileToDocument(
    typeof value === "string" ? JSON.parse(value) : value,
  );
  // The UI can recover malformed documents. API writes must not silently drop content.
  if (parsed.issues.length) invalid(JSON.stringify(parsed.issues));
  return parsed.document;
}
function info(item: Zotero.Item) {
  return {
    itemID: item.id,
    key: item.key,
    libraryID: item.libraryID,
    title: String(item.getField("title")),
    filename: item.attachmentFilename,
    parentItemID: item.parentItemID || null,
    open: !!whiteboardRegistry.findByItem(item.id),
  };
}
async function apiCall<T>(
  operation: () => T | Promise<T>,
  options: { sanitize?: boolean } = {},
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof CanvasApiError) throw error;
    const code = (error as { code?: string })?.code;
    const conflict =
      code === "WRITE_CONFLICT" || code === "ATTACHMENT_SYNC_CONFLICT";
    if (options.sanitize && typeof ztoolkit !== "undefined")
      ztoolkit.log("Canvas artifact operation failed", error);
    throw new CanvasApiError(
      conflict ? "WRITE_CONFLICT" : "OPERATION_FAILED",
      options.sanitize
        ? conflict
          ? "The Canvas changed. Read its latest revision before retrying"
          : "The Canvas operation failed"
        : error instanceof Error
          ? error.message
          : String(error),
    );
  }
}
function validated(value: unknown) {
  try {
    return decode(value);
  } catch (error) {
    invalid(error instanceof Error ? error.message : String(error));
  }
}

export interface CanvasArtifactInput {
  target: ArtifactRef | number;
  revisionId?: string;
  extract?: {
    noteType: NoteType;
    anchor: CanvasArtifactExcerptAnchor;
    quote: string;
    title?: string;
  };
}

export interface CanvasArtifactOptions {
  idempotencyKey: string;
  expectedRevision?: string;
  /** Digest of the saved Canvas for clients that do not receive the raw file. */
  expectedRevisionHash?: string;
  frameId?: string;
  nearNodeIds?: string[];
  answerTo?: string;
  position?: CanvasPoint;
}

interface PlacementOrigin {
  session: WhiteboardSession;
  generation: number;
}

function assertEditableCanvasItem(item: Zotero.Item) {
  if (!item.isEditable())
    throw new CanvasApiError("READ_ONLY", "The Canvas attachment is read-only");
}

function validNodeId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

async function stableArtifactTarget(target: CanvasArtifactInput["target"]) {
  try {
    return typeof target === "number"
      ? itemRef(await readArtifactItem(target))
      : parseRef(target);
  } catch {
    throw new CanvasApiError(
      "ARTIFACT_UNAVAILABLE",
      "The artifact attachment is unavailable",
    );
  }
}

export function canvasAllowsArtifactWrites(item: Zotero.Item) {
  return item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
}

export function canvasAllowsArtifactRef(libraryID: number, ref: ArtifactRef) {
  return (
    libraryID === Zotero.Libraries.userLibraryID ||
    (ref.library.type === "group" &&
      Zotero.Groups.get(ref.library.groupID)?.libraryID === libraryID)
  );
}

export function pinsByTarget(document: CanvasDocument, libraryID: number) {
  const targets = new Map<
    string,
    { ref: ArtifactRef; revisions: Set<string> }
  >();
  for (const node of document.nodes) {
    const pin = readCanvasArtifactPin(node);
    if (!pin || !canvasAllowsArtifactRef(libraryID, pin.ref)) continue;
    const id = canvasArtifactIdentity(pin.ref);
    let target = targets.get(id);
    if (!target) {
      target = { ref: pin.ref, revisions: new Set() };
      targets.set(id, target);
    }
    target.revisions.add(pin.revisionId);
  }
  return targets;
}

function introducedPins(
  document: CanvasDocument,
  libraryID: number,
  previous?: string,
) {
  const targets = pinsByTarget(document, libraryID);
  if (!targets.size || previous === undefined) return [...targets.values()];
  let saved: CanvasDocument;
  try {
    saved = parseStoredCanvas(previous).document;
  } catch {
    // A caller may use an exact revision to replace a malformed Canvas file.
    return [...targets.values()];
  }
  for (const [id, target] of pinsByTarget(saved, libraryID)) {
    const current = targets.get(id);
    if (!current) continue;
    for (const revision of target.revisions) current.revisions.delete(revision);
    if (!current.revisions.size) targets.delete(id);
  }
  return [...targets.values()];
}

export async function assertPinsNotReclaimed(
  targets: readonly { ref: ArtifactRef; revisions: ReadonlySet<string> }[],
) {
  if (!targets.length) return;
  const { artifactService } = await import("../artifacts/service");
  for (const { ref, revisions } of targets) {
    const reclaimed = await artifactService
      .listReclaimed(ref)
      .catch((error: unknown) => {
        if (
          error instanceof ArtifactError &&
          (error.code === "ITEM_NOT_FOUND" ||
            error.code === "UNSUPPORTED_ATTACHMENT" ||
            error.code === "INCOMPLETE_PACKAGE" ||
            error.code === "LIMIT_EXCEEDED")
        )
          return [];
        throw error;
      });
    if (reclaimed.some(({ revisionId }) => revisions.has(revisionId)))
      throw new CanvasApiError(
        "ARTIFACT_UNAVAILABLE",
        "Restore the reclaimed revision from the artifact's local history, then retry saving the Canvas",
      );
    for (const revisionId of revisions) {
      try {
        if (await artifactService.hasRevision(ref, revisionId)) continue;
      } catch (error) {
        if (
          error instanceof ArtifactError &&
          (error.code === "ITEM_NOT_FOUND" ||
            error.code === "INCOMPLETE_PACKAGE")
        )
          // Imported portable canvases can carry references that have yet to sync.
          continue;
        throw error;
      }
      throw new CanvasApiError(
        "ARTIFACT_UNAVAILABLE",
        "The pinned artifact revision is unavailable",
      );
    }
  }
}

function excerptInput(value: unknown, revisionId: string | undefined) {
  if (value === undefined) return;
  if (!revisionId || !/^[a-f0-9]{64}$/.test(revisionId))
    invalid("Extracted notes require an exact artifact revisionId");
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) => !["noteType", "anchor", "quote", "title"].includes(key),
    )
  )
    invalid("Expected an artifact excerpt");
  const { noteType, quote, title, anchor } = value as Record<string, unknown>;
  if (
    !isNoteType(noteType) ||
    !artifactExcerptAnchor(anchor) ||
    typeof quote !== "string" ||
    !quote.trim() ||
    quote.length > MAX_ARTIFACT_EXCERPT_CHARS ||
    (title !== undefined && (typeof title !== "string" || title.length > 512))
  )
    invalid("Invalid artifact excerpt or anchor");
  // Normalize key order for the placement receipt across equivalent retries.
  const normalized =
    anchor.type === "row"
      ? { type: anchor.type, blockId: anchor.blockId, rowId: anchor.rowId }
      : anchor.type === "point"
        ? {
            type: anchor.type,
            blockId: anchor.blockId,
            pointId: anchor.pointId,
          }
        : { type: anchor.type, blockId: anchor.blockId };
  return {
    noteType,
    quote,
    anchor: normalized,
    ...(title?.trim() ? { title: title.trim() } : {}),
  };
}

function placementOptions(options: CanvasArtifactOptions) {
  if (
    !options ||
    !validNodeId(options.idempotencyKey) ||
    options.idempotencyKey.length > 200
  )
    invalid("idempotencyKey is required and must be at most 200 characters");
  if (
    options.expectedRevision !== undefined &&
    typeof options.expectedRevision !== "string"
  )
    invalid("expectedRevision must be a string");
  if (
    options.expectedRevisionHash !== undefined &&
    (options.expectedRevision !== undefined ||
      !/^[a-f0-9]{64}$/.test(options.expectedRevisionHash))
  )
    invalid("Provide exactly one valid Canvas revision");
  if (options.frameId !== undefined && !validNodeId(options.frameId))
    invalid("frameId must be a node ID");
  if (
    options.answerTo !== undefined &&
    (!validNodeId(options.answerTo) || options.nearNodeIds !== undefined)
  )
    invalid(
      "answerTo must be a question node ID and cannot be combined with nearNodeIds",
    );
  if (
    options.nearNodeIds !== undefined &&
    (!Array.isArray(options.nearNodeIds) ||
      !options.nearNodeIds.length ||
      options.nearNodeIds.length > 100 ||
      ![...options.nearNodeIds].every(validNodeId) ||
      new Set(options.nearNodeIds).size !== options.nearNodeIds.length)
  )
    invalid("nearNodeIds must contain 1–100 distinct node IDs");
  if (
    options.position !== undefined &&
    (!options.position ||
      !Number.isFinite(options.position.x) ||
      !Number.isFinite(options.position.y))
  )
    invalid("position must contain finite x and y coordinates");
}

export function previewFromArtifact(
  summary: ArtifactSummary,
): CanvasArtifactPreview {
  return {
    revisionId: summary.currentRevision,
    title: summary.title.slice(0, 512),
    preview: summary.preview.slice(0, 800),
    sourceCount: summary.sourceCount,
    unresolvedCount: summary.unresolvedCount,
  };
}

function assertArtifactPlacement(result: CanvasPlacementResult) {
  if (result.status !== "failed") return result;
  const messages = {
    CANVAS_CHANGED:
      "The canvas session changed. Retry placement on the intended canvas",
    READ_ONLY: "The canvas cannot be edited",
    FRAME_NOT_FOUND: "The target frame is unavailable",
    FRAME_FULL: "The frame has insufficient space for the batch",
    SELECTION_CHANGED: "The selected cards are no longer available",
  } as const;
  throw new CanvasApiError(result.code, messages[result.code]);
}

async function liveArtifactSnapshot(session: WhiteboardSession) {
  const editor = session.editor;
  if (!editor || !liveCanvasSession(session))
    throw new CanvasApiError("CANVAS_CHANGED", "The canvas session changed");
  const shot = await editor.requestSnapshot().catch(() => undefined);
  if (
    !shot?.artifactState ||
    session.editor !== editor ||
    !liveCanvasSession(session)
  )
    throw new CanvasApiError("CANVAS_CHANGED", "The canvas session changed");
  return { ...shot, editor, artifactState: shot.artifactState };
}

export async function placeCanvasArtifacts(
  itemID: number,
  items: CanvasArtifactInput[],
  options: CanvasArtifactOptions,
  origin?: PlacementOrigin,
  assertAtCommit?: () => void,
) {
  return apiCall(
    async () => {
      const item = canvasItem(itemID);
      const assertCanPlace = () => {
        const target = canvasItem(itemID);
        if (!canvasAllowsArtifactWrites(target))
          throw new CanvasApiError(
            "UNSUPPORTED_ATTACHMENT",
            "Place artifacts on an imported Canvas attachment",
          );
        requireEditable(target.libraryID);
        assertEditableCanvasItem(target);
        assertAtCommit?.();
      };
      assertCanPlace();
      placementOptions(options);
      if (
        !Array.isArray(items) ||
        !items.length ||
        items.length > MAX_ARTIFACTS_PER_PLACEMENT
      )
        invalid("items must contain 1–32 artifact references");
      const requests = await Promise.all(
        Array.from(items, async (input) => {
          if (!input || typeof input !== "object")
            invalid("Expected an artifact reference");
          if (
            input.revisionId !== undefined &&
            (!validNodeId(input.revisionId) || input.revisionId.length > 200)
          )
            invalid("revisionId must be a non-empty string");
          const extract = excerptInput(input.extract, input.revisionId);
          const ref = await stableArtifactTarget(input.target);
          if (!canvasAllowsArtifactRef(item.libraryID, ref))
            throw new CanvasApiError(
              "ARTIFACT_SCOPE",
              "A shared canvas may only reference artifacts from its own group library",
            );
          return {
            ref,
            ...(input.revisionId !== undefined
              ? { revisionId: input.revisionId }
              : {}),
            ...(extract ? { extract } : {}),
          };
        }),
      );
      const { answerTo, expectedRevision, frameId, idempotencyKey, position } =
        options;
      const requestedNear = options.nearNodeIds?.slice();
      const point = position ? { x: position.x, y: position.y } : undefined;
      const fingerprint = await digestJSON([
        requests,
        frameId ?? null,
        requestedNear?.slice().sort() ?? null,
        answerTo ?? null,
        point ? [point.x, point.y] : null,
      ]);
      const receiptPath = await canvasPlacementPath(item, idempotencyKey);

      const pinnedRefs = requests.flatMap(({ ref, revisionId }) =>
        revisionId ? [ref] : [],
      );
      const place = async () => {
        assertCanPlace();
        const initialSession = whiteboardRegistry.findByItem(itemID);
        if (origin && origin.session !== initialSession)
          throw new CanvasApiError(
            "CANVAS_CHANGED",
            "The canvas session changed",
          );
        let receipt = await readCanvasPlacement(receiptPath).catch(() => {
          throw new CanvasApiError(
            "OPERATION_FAILED",
            "The local Canvas placement receipt is unavailable",
          );
        });
        if (receipt && receipt.fingerprint !== fingerprint)
          throw new CanvasApiError(
            "IDEMPOTENCY_CONFLICT",
            "The placement key was already used for a different batch",
          );
        if (receipt?.state === "done")
          return { status: "reused" as const, nodeIds: receipt.nodeIds };
        const live = initialSession
          ? await liveArtifactSnapshot(initialSession)
          : undefined;
        if (origin && live?.artifactState.generation !== origin.generation)
          throw new CanvasApiError(
            "CANVAS_CHANGED",
            "The canvas session changed",
          );
        if (!live) requireClosed(itemID);

        const saved = live ? undefined : await readSavedCanvas(item);
        const document = live?.snapshot ?? saved?.document;
        if (!document)
          throw new CanvasApiError(
            "CANVAS_CHANGED",
            "The canvas session changed",
          );
        if (saved?.issues.length)
          throw new CanvasApiError(
            "INVALID_ARGUMENT",
            "The canvas has malformed records",
          );
        if (receipt && canvasContextNodes(document, receipt.nodeIds).length) {
          if (live && initialSession) {
            await confirmArtifactSave(initialSession);
            await withAttachmentWrite(item, async () => {
              assertCanPlace();
              await markAttachmentForUpload(item);
            });
          } else if (saved) {
            // Writing the nodes and registering their upload can fail independently.
            await withAttachmentWrite(item, async () => {
              if ((await readSavedCanvas(item)).source !== saved.source)
                throw new CanvasApiError(
                  "WRITE_CONFLICT",
                  "The canvas changed before its upload could be registered",
                );
              requireClosed(itemID);
              assertCanPlace();
              await markAttachmentForUpload(item);
            });
          }
          await completeArtifactPlacement(receiptPath, receipt);
          return { status: "reused" as const, nodeIds: receipt.nodeIds };
        }
        const savedHash = options.expectedRevisionHash;
        if (
          savedHash !== undefined
            ? savedHash !==
              (await digestJSON(
                saved?.source ?? (await readSavedCanvas(item)).source,
              ))
            : !live && expectedRevision !== saved?.source
        )
          throw new CanvasApiError(
            "WRITE_CONFLICT",
            "Read the closed canvas and provide its expected revision",
          );

        const question = answerTo
          ? document.nodes
              .map(readCanvasQuestion)
              .find((candidate) => candidate?.id === answerTo)
          : undefined;
        if (answerTo && !question)
          throw new CanvasApiError(
            "SELECTION_CHANGED",
            "The question is no longer available",
          );
        const nearNodeIds = question
          ? [
              ...new Set([
                question.id,
                ...canvasContextNodes(document, question.nodeIds).map(
                  (node) => node.id,
                ),
              ]),
            ]
          : requestedNear;

        const { artifactService, projectRevision, assertArtifactAnchor } =
          await import("../artifacts/service");
        const cards = await Promise.all(
          requests.map(
            async ({
              ref,
              revisionId,
              extract,
            }): Promise<CanvasArtifactPlacementItem> => {
              try {
                const summary = await artifactService.get(ref);
                if (extract && revisionId) {
                  const revision = await artifactService.getRevision(
                    ref,
                    revisionId,
                  );
                  try {
                    assertArtifactAnchor(extract.anchor, revision);
                  } catch {
                    invalid(
                      "The excerpt anchor is unavailable in this artifact revision",
                    );
                  }
                  return {
                    excerpt: {
                      ref: summary.ref,
                      revisionId,
                      anchor: extract.anchor,
                      quote: extract.quote,
                      title: summary.title.slice(0, 512),
                    },
                    noteType: extract.noteType,
                    noteTitle: extract.title ?? summary.title.slice(0, 512),
                  };
                }
                let preview = previewFromArtifact(summary);
                if (revisionId && revisionId !== summary.currentRevision) {
                  const revision = await artifactService.getRevision(
                    ref,
                    revisionId,
                  );
                  const project = projectRevision(revision);
                  preview = {
                    ...preview,
                    revisionId,
                    preview: project.preview.slice(0, 800),
                    sourceCount: project.sourceCount,
                  };
                }
                return {
                  ref: summary.ref,
                  snapshot: { ...preview, ...(answerTo ? { ai: true } : {}) },
                  ...(revisionId ? { pinned: true } : {}),
                };
              } catch (error) {
                if (error instanceof CanvasApiError) throw error;
                throw new CanvasApiError(
                  "ARTIFACT_UNAVAILABLE",
                  "Could not read an artifact or requested revision",
                );
              }
            },
          ),
        );
        assertCanPlace();
        const preflight = findCanvasPlacementPositions(document, cards.length, {
          frameId,
          position: point,
          nearNodeIds,
        });
        if (!Array.isArray(preflight)) assertArtifactPlacement(preflight);
        if (live) {
          if (
            !initialSession ||
            !liveCanvasSession(initialSession) ||
            initialSession.editor !== live.editor
          )
            throw new CanvasApiError(
              "CANVAS_CHANGED",
              "The canvas session changed",
            );
        }
        const reserveNewReceipt = !receipt;
        receipt ??= await reserveCanvasPlacement(
          receiptPath,
          fingerprint,
          cards.length,
        ).catch(() => {
          throw new CanvasApiError(
            "OPERATION_FAILED",
            "The local Canvas placement receipt could not be saved",
          );
        });
        const input = {
          nodeIds: receipt.nodeIds,
          items: cards,
          ...(frameId ? { frameId } : {}),
          ...(point ? { position: point } : {}),
          ...(nearNodeIds ? { nearNodeIds } : {}),
        };
        if (live && initialSession) {
          try {
            assertCanPlace();
            if (
              !liveCanvasSession(initialSession) ||
              initialSession.editor !== live.editor
            )
              throw new CanvasApiError(
                "CANVAS_CHANGED",
                "The canvas session changed",
              );
          } catch (error) {
            if (reserveNewReceipt)
              await IOUtils.remove(receiptPath, { ignoreAbsent: true });
            throw error;
          }
          const reply = await live.editor
            .requestArtifactCommand(live.artifactState.generation, {
              command: "place",
              placement: input,
            })
            .catch(() => {
              throw new CanvasApiError(
                "CANVAS_CHANGED",
                "The canvas session changed. Retry with the same placement key",
              );
            });
          if (reply.status === "failed" && reserveNewReceipt)
            await IOUtils.remove(receiptPath, { ignoreAbsent: true });
          const result = assertArtifactPlacement(reply);
          await confirmArtifactSave(initialSession);
          await completeArtifactPlacement(receiptPath, receipt);
          return result;
        }

        requireClosed(itemID);
        const planned = applyCanvasArtifactPlacement(document, input);
        const result = assertArtifactPlacement(planned.result);
        if (planned.nodes && saved) {
          await persistCanvasAttachment(
            item,
            {
              ...document,
              nodes: [...document.nodes, ...planned.nodes],
            },
            {
              revision: { content: saved.source },
              writeUTF8: (target, content, writeOptions) => {
                requireClosed(itemID);
                assertCanPlace();
                return IOUtils.writeUTF8(target, content, writeOptions);
              },
            },
          );
        }
        await completeArtifactPlacement(receiptPath, receipt);
        return result;
      };
      return withArtifactPinGuards(pinnedRefs, () =>
        whiteboardRegistry.withItemLock(itemID, place),
      );
    },
    { sanitize: true },
  );
}

async function completeArtifactPlacement(
  path: string,
  receipt: Parameters<typeof finishCanvasPlacement>[1],
) {
  await finishCanvasPlacement(path, receipt).catch(() => {
    throw new CanvasApiError(
      "SAVE_FAILED",
      "The Canvas was saved but the local placement receipt is pending. Retry with the same placement key",
    );
  });
}

async function confirmArtifactSave(session: WhiteboardSession) {
  const coordinator = session.saveCoordinator;
  if (!coordinator)
    throw new CanvasApiError("CANVAS_CHANGED", "The canvas session changed");
  await coordinator.request({ force: true }).catch(() => {
    throw new CanvasApiError(
      "SAVE_FAILED",
      "Placement is pending save. Retry with the same placement key",
    );
  });
}

async function readSavedCanvas(item: Zotero.Item) {
  const path = await item.getFilePathAsync();
  if (!path)
    throw new CanvasApiError("OPERATION_FAILED", "Canvas file is unavailable");
  return readCanvasFile(path);
}

type MayReadArtifact = (ref: ArtifactRef) => Promise<boolean>;

function canvasContextReader(libraryID: number, mayRead?: MayReadArtifact) {
  const previews = new Map<
    string,
    Promise<CanvasArtifactPreview | undefined>
  >();

  return async (node: CanvasNode) => {
    const artifact = readCanvasArtifact(node);
    if (artifact) {
      if (
        !canvasAllowsArtifactRef(libraryID, artifact.ref) ||
        (mayRead && !(await mayRead(artifact.ref)))
      )
        return { id: node.id, kind: "artifact", previewStatus: "unavailable" };
      let latest: CanvasArtifactPreview | undefined;
      if (!artifact.pinned) {
        const key = canvasArtifactIdentity(artifact.ref);
        let pending = previews.get(key);
        if (!pending) {
          pending = import("../artifacts/service")
            .then(({ artifactService }) => artifactService.get(artifact.ref))
            .then(previewFromArtifact, () => undefined);
          previews.set(key, pending);
        }
        latest = await pending;
      }
      const preview = latest ?? artifact.snapshot;
      return {
        id: node.id,
        kind: "artifact",
        title: preview.title,
        text: preview.preview,
        target: artifact.ref,
        revisionId: preview.revisionId,
        previewStatus: artifact.pinned
          ? "pinned"
          : latest
            ? "current"
            : "snapshot",
      };
    }
    if (node.kind === "note") {
      const excerpt = readCanvasArtifactExcerpt(node);
      return {
        id: node.id,
        kind: node.kind,
        text: node.content,
        noteType: node.noteType,
        source: node.source,
        artifactExcerpt:
          excerpt &&
          canvasAllowsArtifactRef(libraryID, excerpt.ref) &&
          (!mayRead || (await mayRead(excerpt.ref)))
            ? excerpt
            : undefined,
      };
    }
    if (node.kind === "literature")
      return {
        id: node.id,
        kind: node.kind,
        title: node.snapshot.title,
        literature: node.snapshot,
        source: node.source,
      };
    if (node.kind === "quote")
      return {
        id: node.id,
        kind: node.kind,
        text: node.snapshot.text,
        comment: node.snapshot.comment,
        source: node.source,
      };
    if (node.kind === "frame")
      return { id: node.id, kind: node.kind, title: node.title };
    return { id: node.id, kind: node.kind, title: node.data.title };
  };
}

export const canvasApi = {
  version: 1,
  /** No disk writes; normalized file includes Scholar Sketch extensions. */
  validate(value: unknown) {
    return apiCall(() => canvasDocumentToFile(validated(value)));
  },
  list(options: { libraryID?: number; parentItemID?: number } = {}) {
    return apiCall(async () => {
      const libraryID = options.libraryID ?? Zotero.Libraries.userLibraryID;
      positiveID(libraryID);
      if (options.parentItemID !== undefined) positiveID(options.parentItemID);
      return (await Zotero.Items.getAll(libraryID))
        .filter(
          (item) =>
            !item.deleted &&
            isWhiteboardAttachment(item) &&
            (options.parentItemID === undefined ||
              item.parentItemID === options.parentItemID),
        )
        .map(info);
    });
  },
  listTargets(options: { libraryID?: number; parentItemID?: number } = {}) {
    return apiCall(
      async () => {
        const candidates = (await canvasApi.list(options)).filter(
          ({ itemID }) => canvasAllowsArtifactWrites(canvasItem(itemID)),
        );
        return Promise.all(
          candidates.map(async (entry) => {
            try {
              const session = whiteboardRegistry.findByItem(entry.itemID);
              const item = canvasItem(entry.itemID);
              const document = session
                ? (await liveArtifactSnapshot(session)).snapshot
                : (await readSavedCanvas(item)).document;
              return {
                ...entry,
                available: true,
                frames: document.nodes.flatMap((node) =>
                  node.kind === "frame"
                    ? [{ id: node.id, title: node.title }]
                    : [],
                ),
              };
            } catch {
              return { ...entry, available: false, frames: [] };
            }
          }),
        );
      },
      { sanitize: true },
    );
  },
  addArtifacts(
    itemID: number,
    items: CanvasArtifactInput[],
    options: CanvasArtifactOptions,
  ) {
    return placeCanvasArtifacts(itemID, items, options);
  },
  getCardSelection(itemID: number, mayRead?: MayReadArtifact) {
    return apiCall(
      async () => {
        const item = canvasItem(itemID);
        const session = whiteboardRegistry.findByItem(itemID);
        if (!session)
          throw new CanvasApiError(
            "CANVAS_CHANGED",
            "Open the target canvas to read selected cards",
          );
        const { snapshot, artifactState } = await liveArtifactSnapshot(session);
        return {
          itemID,
          cards: await Promise.all(
            canvasContextNodes(snapshot, artifactState.selectedNodeIds).map(
              canvasContextReader(item.libraryID, mayRead),
            ),
          ),
        };
      },
      { sanitize: true },
    );
  },
  listQuestions(itemID: number, mayRead?: MayReadArtifact) {
    return apiCall(
      async () => {
        const item = canvasItem(itemID);
        const session = whiteboardRegistry.findByItem(itemID);
        const document = session
          ? (await liveArtifactSnapshot(session)).snapshot
          : (await readSavedCanvas(item)).document;
        const readContext = canvasContextReader(item.libraryID, mayRead);
        const questions = document.nodes
          .map(readCanvasQuestion)
          .filter((question) => question !== undefined);
        return Promise.all(
          questions.map(async (question) => ({
            ...question,
            cards: await Promise.all(
              canvasContextNodes(document, question.nodeIds).map(readContext),
            ),
          })),
        );
      },
      { sanitize: true },
    );
  },
  async outline(itemID: number) {
    return apiCall(
      async () => {
        const item = canvasItem(itemID);
        const session = whiteboardRegistry.findByItem(itemID);
        const document = session
          ? (await liveArtifactSnapshot(session)).snapshot
          : (await readSavedCanvas(item)).document;
        const { buildCanvasMarkdown } =
          await import("../../../packages/whiteboard/src/whiteboard/export-markdown");
        let markdown = buildCanvasMarkdown(document, {
          organization: "group",
          outlineOnly: true,
        });
        const { parseMarkdownImages } =
          await import("../markdown/images/model");
        // Note bodies can themselves contain images. An outline only carries their captions.
        for (const image of parseMarkdownImages(markdown).reverse()) {
          markdown =
            markdown.slice(0, image.from) +
            image.alt +
            markdown.slice(image.to);
        }
        return {
          itemID,
          libraryID: item.libraryID,
          title: String(item.getField("title")),
          markdown,
        };
      },
      { sanitize: true },
    );
  },
  /** Reads saved disk contents, not an open editor's unsaved state. */
  read(itemID: number) {
    return apiCall(async () => {
      const item = canvasItem(itemID);
      const path = await item.getFilePathAsync();
      if (!path) throw new Error("Canvas file is unavailable");
      const { document, source, issues } = await readCanvasFile(path);
      return {
        ...info(item),
        canvas: canvasDocumentToFile(document),
        revision: source,
        issues,
        dirty:
          whiteboardRegistry.findByItem(itemID)?.saveCoordinator?.dirty ??
          false,
      };
    });
  },
  create(
    options: {
      canvas?: unknown;
      parentItemID?: number;
      libraryID?: number;
      filename?: string;
    } = {},
  ) {
    return apiCall(async () => {
      const parent =
        options.parentItemID === undefined
          ? undefined
          : itemByID(options.parentItemID);
      if (parent && !parent.isRegularItem())
        invalid("parentItemID must identify a regular item");
      const libraryID =
        options.libraryID ??
        parent?.libraryID ??
        Zotero.Libraries.userLibraryID;
      positiveID(libraryID);
      if (parent && parent.libraryID !== libraryID)
        invalid("Parent belongs to another library");
      requireEditable(libraryID);
      const filename = options.filename ?? "Sketch.canvas";
      if (typeof filename !== "string" || !/^[^/\\]+\.canvas$/i.test(filename))
        invalid("filename must be a .canvas basename");
      const document =
        options.canvas === undefined
          ? emptyCanvasDocument()
          : validated(options.canvas);
      const pins = introducedPins(document, libraryID);
      return withArtifactPinGuards(
        pins.map(({ ref }) => ref),
        async () => {
          await assertPinsNotReclaimed(pins);
          const item = await createWhiteboardAttachment(parent, {
            document,
            libraryID,
            collections: [],
            filename,
            select: false,
            reportError: false,
          });
          if (!item) throw new Error("Canvas creation failed");
          return info(item);
        },
      );
    });
  },
  /** Replace a closed canvas using the exact revision returned by read(). */
  update(
    itemID: number,
    canvas: unknown,
    options: { expectedRevision: string },
  ) {
    return apiCall(async () => {
      const document = validated(canvas);
      if (!options || typeof options.expectedRevision !== "string")
        invalid("expectedRevision is required");
      const { expectedRevision } = options;
      const { libraryID } = canvasItem(itemID);
      const pins = introducedPins(document, libraryID, expectedRevision);
      return withArtifactPinGuards(
        pins.map(({ ref }) => ref),
        () =>
          whiteboardRegistry.withItemLock(itemID, async () => {
            const item = canvasItem(itemID);
            requireEditable(item.libraryID);
            assertEditableCanvasItem(item);
            requireClosed(itemID);
            await assertPinsNotReclaimed(pins);
            await persistCanvasAttachment(item, document, {
              revision: { content: expectedRevision },
              mustMigrate: true,
              writeUTF8: (target, content, writeOptions) => {
                requireClosed(itemID);
                assertEditableCanvasItem(canvasItem(itemID));
                return IOUtils.writeUTF8(target, content, writeOptions);
              },
            });
            return info(item);
          }),
      );
    });
  },
  open(itemID: number) {
    return apiCall(async () => {
      const item = canvasItem(itemID);
      const { openWhiteboardAttachment } = await import("./open");
      return { opened: await openWhiteboardAttachment(item) };
    });
  },
  getSelection() {
    return apiCall(() =>
      (Zotero.getActiveZoteroPane()?.getSelectedItems() ?? [])
        .filter((item) => !item.deleted)
        .map((item) => ({
          itemID: item.id,
          key: item.key,
          libraryID: item.libraryID,
          itemType: item.itemType,
          title: String(item.getField("title")),
        })),
    );
  },
  /** Returns a standalone JSON Canvas for merging or passing to create(). */
  fromItems(itemIDs: number[]) {
    return apiCall(() => {
      if (!Array.isArray(itemIDs) || itemIDs.length > 500)
        invalid("itemIDs must be an array of at most 500 IDs");
      const document = emptyCanvasDocument();
      const gateway = createZoteroSourceGateway();
      document.nodes = [...new Set(itemIDs)].map((id, index) => {
        const acquired = gateway.acquireItem(itemByID(id));
        const nodeID = `zotero-${id}`;
        const position = {
          x: (index % 3) * 360,
          y: Math.floor(index / 3) * 280,
        };
        switch (acquired.kind) {
          case "literature":
            return createAcademicNode("literature", position, nodeID, acquired);
          case "quote":
            return createAcademicNode("quote", position, nodeID, acquired);
          case "note":
            return {
              ...createAcademicNode("note", position, nodeID, {
                content: acquired.content,
              }),
              source: acquired.source,
              ...(acquired.sourceSnapshot
                ? { sourceSnapshot: acquired.sourceSnapshot }
                : {}),
            };
          case "attachment":
            return {
              ...createBasicNode("attachment", position, nodeID),
              data: {
                title: acquired.snapshot.title || acquired.snapshot.filename,
                source: acquired.source,
                contentType: acquired.snapshot.contentType,
                availability: acquired.snapshot.availability,
              },
            };
        }
      });
      return canvasDocumentToFile(document);
    });
  },
  /** Resolve persistent keys from source cards/annotation candidates to runtime IDs. */
  resolveItem(reference: {
    library: { type: "user" } | { type: "group"; groupID: number };
    key: string;
  }) {
    return apiCall(() => {
      if (
        !reference ||
        typeof reference.key !== "string" ||
        !reference.key ||
        !reference.library
      )
        invalid("Expected library and key");
      const library = reference.library;
      if (library.type !== "user" && library.type !== "group")
        invalid("Unknown library type");
      if (library.type === "group") positiveID(library.groupID);
      const libraryID =
        library.type === "user"
          ? Zotero.Libraries.userLibraryID
          : Zotero.Groups.get(library.groupID)?.libraryID;
      if (!libraryID)
        throw new CanvasApiError("ITEM_NOT_FOUND", "Library unavailable");
      const item = Zotero.Items.getByLibraryAndKey(libraryID, reference.key);
      if (!item || item.deleted)
        throw new CanvasApiError("ITEM_NOT_FOUND", "Item unavailable");
      return { itemID: item.id, libraryID: item.libraryID, key: item.key };
    });
  },
  listAnnotations(itemID: number) {
    return apiCall(() => {
      const gateway = createZoteroSourceGateway();
      const acquisition = gateway.acquireItem(itemByID(itemID));
      if (
        acquisition.kind !== "literature" &&
        acquisition.kind !== "attachment"
      )
        invalid("Expected a literature item or attachment");
      return gateway.listAnnotations(acquisition.source);
    });
  },
};
export type CanvasApi = typeof canvasApi;
export type { CanvasFile };
