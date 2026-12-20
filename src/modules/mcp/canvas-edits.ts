import {
  applyCanvasOperations,
  CANVAS_DRAFT_LIMIT,
  CanvasOperationError,
  isCanvasOperations,
  type CanvasAgentOperation,
} from "../../../packages/whiteboard/src/model/agent-operations";
import {
  beginAgentEditCommit,
  captureAgentEditConflict,
  withdrawAgentEdit,
  withAgentPreviewRead,
} from "../agent-edit-activity";
import { randomID, requireEditable } from "../research-package/repository";
import {
  ArtifactError,
  hashId,
  invalid,
  positiveID,
  type ArtifactSource,
} from "../research-package/schema";
import { canvasFileHash, readCanvasFile } from "../whiteboard/file-io";
import { persistCanvasAttachment } from "../whiteboard/persist";
import {
  liveCanvasSession,
  whiteboardRegistry,
  type WhiteboardSession,
} from "../whiteboard/session-registry";
import { getNoteType } from "../../../packages/whiteboard/src/model/academic";
import { previewStep } from "./status";

// Read only a short prefix, even for incomplete Markdown streamed by a client.
// A link label can be shown without parsing its (possibly unfinished) destination.
function draftExcerpt(content: string): string {
  const excerpt = content
    .slice(0, CANVAS_DRAFT_LIMIT)
    .replace(/!?\[([^\]]*)\]\([^]*$/, "$1")
    .replace(/(?:<img\b|\bdata:[\w.+-]+\/|\b(?:https?|zotero):\/\/)[^]*$/i, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|`)(.+?)\1/g, "$2")
    .trim();
  return content.length <= CANVAS_DRAFT_LIMIT
    ? excerpt
    : excerpt.slice(0, CANVAS_DRAFT_LIMIT - 1).replace(/[\uD800-\uDBFF]$/, "") +
        "…";
}

function conflict(revision: string) {
  return new ArtifactError(
    "WRITE_CONFLICT",
    "The canvas changed or is being edited. Read the saved revision after editing ends.",
    true,
    revision,
  );
}

type CanvasBatch = ReturnType<typeof applyCanvasOperations>;

async function replaceCanvas(
  item: Zotero.Item,
  base: { content: string },
  document: CanvasBatch["document"],
  check: () => void,
) {
  let replaced = false;
  try {
    await persistCanvasAttachment(item, document, {
      revision: base,
      migrateAssets: false,
      waitForSync: false,
      assertAtCommit: check,
      async writeUTF8(path, content, options) {
        const written = await IOUtils.writeUTF8(path, content, options);
        replaced = true;
        return written;
      },
    });
    return {};
  } catch (error) {
    // File replacement precedes upload registration. The bytes already on disk are authoritative.
    if (replaced) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      return { syncPending: true };
    }
    const code = (error as { code?: string })?.code;
    if (
      code === "ATTACHMENT_SYNC_CONFLICT" ||
      code === "ATTACHMENT_SYNC_BUSY" ||
      code === "WRITE_CONFLICT"
    )
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "Canvas saving is blocked by an attachment change. Reconcile the saved revision before retrying.",
        true,
      );
    throw error;
  }
}

async function commitOpenBatch(
  item: Zotero.Item,
  session: WhiteboardSession,
  base: { content: string },
  operations: CanvasAgentOperation[],
  expectedRevision: string,
  checkAccess: () => void,
) {
  const editor = session.editor,
    coordinator = session.saveCoordinator;
  if (!editor || !coordinator) throw conflict(expectedRevision);
  return coordinator.transact(async () => {
    const generation = session.sourceGeneration,
      epoch = editor.epoch,
      original = base.content;
    const expectedRev = coordinator.savedRev;
    const batchId = randomID(),
      expiresAt = Date.now() + 30_000;
    const check = () => {
      checkAccess();
      if (
        !liveCanvasSession(session) ||
        !generation ||
        session.sourceGeneration !== generation ||
        editor.epoch !== epoch ||
        session.fileRevision?.content !== original ||
        coordinator.dirty ||
        Date.now() >= expiresAt
      )
        throw conflict(expectedRevision);
    };
    check();
    if (!generation) throw conflict(expectedRevision);
    const finish = (commit: boolean) =>
      editor.requestCardCommand(generation, {
        command: "finishAgentBatch",
        batchId,
        commit,
      });
    let applied = false;
    try {
      const prepare = await editor
        .requestCardCommand(generation, {
          command: "agentBatch",
          batchId,
          operations,
          expectedRev,
          expiresAt,
        })
        .catch(() => {
          throw conflict(expectedRevision);
        });
      if (prepare.status === "failed" && prepare.code === "READ_ONLY")
        throw new ArtifactError("READ_ONLY", "The canvas editor is read-only.");
      if (
        prepare.status !== "placed" ||
        prepare.transaction?.rev !== expectedRev + 1
      )
        throw conflict(expectedRevision);
      check();
      const result = await replaceCanvas(
        item,
        base,
        prepare.transaction.document,
        check,
      );

      // A lost acknowledgement may follow a successful application. Completion is
      // idempotent for this batch ID and only the original iframe may acknowledge it.
      for (
        let attempt = 0;
        attempt < 2 && !applied && editor.epoch === epoch;
        attempt++
      ) {
        const reply = await finish(true).catch(() => undefined);
        applied = reply?.status === "placed";
        if (reply?.status === "failed") break;
      }
      if (
        applied &&
        session.sourceGeneration === generation &&
        editor.epoch === epoch &&
        session.fileRevision?.content === original
      ) {
        session.fileRevision.content = base.content;
        coordinator.confirmAgentSnapshot(prepare.transaction);
        return result;
      }
      // Keep the old editor base: saving a stale open view must conflict with the
      // newly saved file, including when rollover/close races this acknowledgement.
      if (session.fileRevision?.content === original)
        coordinator.markViewUnconfirmed();
      return { ...result, viewNeedsReopen: true };
    } finally {
      if (!applied && editor.epoch === epoch) {
        // The host may have missed the preparation reply. An abort changes no document
        // data and the iframe also releases its reservation at its deadline.
        void finish(false).catch(() => undefined);
      }
    }
  });
}

export async function runCanvasAgentTool(
  name: "canvas_edit" | "canvas_preview",
  item: Zotero.Item,
  input: Record<string, unknown>,
  source: ArtifactSource,
  assertTarget: () => void,
  owner: string,
) {
  const expectedRevision = hashId(input.expectedRevision, "canvas revision");
  const meta = {
    expectedRevision,
    agent: source.agent,
    sessionId: source.sessionId,
    ...previewStep(input),
  };
  const checkAccess = () => {
    assertTarget();
    requireEditable(item.libraryID);
    if (!item.isEditable())
      throw new ArtifactError("READ_ONLY", "The canvas is read-only.");
  };
  checkAccess();
  const read = async (ops: CanvasAgentOperation[]) => {
    const path = await item.getFilePathAsync();
    if (!path)
      throw new ArtifactError(
        "INVALID_STATE",
        "The canvas file is unavailable.",
      );
    const saved = await readCanvasFile(path);
    const revision = await canvasFileHash(saved.source);
    if (revision !== expectedRevision) throw conflict(revision);
    if (saved.issues.length)
      invalid("canvas containing unsupported or malformed records");
    try {
      return { result: applyCanvasOperations(saved.document, ops), saved };
    } catch (error) {
      if (error instanceof CanvasOperationError) invalid(error.message);
      throw error;
    }
  };
  const operations = input.operations;
  if (name === "canvas_preview") {
    const sequence = positiveID(input.sequence, "canvas preview sequence");
    if (operations === null) {
      withdrawAgentEdit(item.id, { ...meta, sequence }, owner);
    } else {
      if (!isCanvasOperations(operations)) invalid("canvas operations");
      await withAgentPreviewRead(item.id, owner, async (publish) => {
        const { result, saved } = await read(operations);
        const session = whiteboardRegistry.findByItem(item.id);
        if (
          session &&
          (!liveCanvasSession(session) ||
            session.fileRevision?.content !== saved.source ||
            session.saveCoordinator?.dirty)
        )
          throw conflict(expectedRevision);
        checkAccess();
        // Only proposed text belongs in the overlay. Moving or connecting
        // existing notes must not copy their contents into transient status.
        const edited = new Set(
          operations.flatMap((op) =>
            op.op === "addNote" || op.op === "updateNote" ? [op.id] : [],
          ),
        );
        if (edited.size) {
          const boxes = new Map(
            result.preview.nodes.map((box) => [box.id, box]),
          );
          for (const node of result.document.nodes) {
            if (node.kind !== "note" || !edited.has(node.id)) continue;
            boxes.get(node.id)!.draft = {
              type: getNoteType(node),
              text: draftExcerpt(node.content),
            };
          }
        }
        publish({ ...meta, sequence, ...result.preview });
      });
    }
    return { revision: expectedRevision, sequence };
  }
  if (!isCanvasOperations(operations)) invalid("canvas operations");
  const onConflict = captureAgentEditConflict(
    item.id,
    meta,
    owner,
    checkAccess,
  );
  return whiteboardRegistry.withItemLock(item.id, async () => {
    checkAccess();
    const { result, saved } = await read(operations).catch((error) => {
      onConflict(error);
      throw error;
    });
    checkAccess();
    const finish = beginAgentEditCommit(item.id, meta, owner, expectedRevision);
    let revision: string | undefined;
    try {
      const session = whiteboardRegistry.findByItem(item.id);
      const base = { content: saved.source };
      const outcome = session
        ? await commitOpenBatch(
            item,
            session,
            base,
            operations,
            expectedRevision,
            checkAccess,
          )
        : await replaceCanvas(item, base, result.document, checkAccess);
      revision = await canvasFileHash(base.content);
      return {
        revision,
        createdNodeIds: result.createdNodeIds,
        affectedNodeIds: result.affectedNodeIds,
        ...outcome,
      };
    } finally {
      finish(
        revision,
        revision ? { nodeIds: result.affectedNodeIds } : undefined,
      );
    }
  });
}
