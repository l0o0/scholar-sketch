import {
  applyCanvasOperations,
  CanvasOperationError,
  isCanvasOperations,
  type CanvasAgentOperation,
} from "../../../packages/whiteboard/src/model/agent-operations";
import {
  beginAgentEditCommit,
  withdrawAgentEdit,
  withAgentPreviewRead,
} from "../agent-edit-activity";
import { requireEditable } from "../research-package/repository";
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
} from "../whiteboard/session-registry";
import { previewStep } from "./status";

function conflict(revision: string) {
  return new ArtifactError(
    "WRITE_CONFLICT",
    "The canvas changed or is being edited. Read the saved revision after editing ends.",
    true,
    revision,
  );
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
        publish({ ...meta, sequence, ...result.preview });
      });
    }
    return { revision: expectedRevision, sequence };
  }
  if (!isCanvasOperations(operations)) invalid("canvas operations");
  return whiteboardRegistry.withItemLock(item.id, async () => {
    checkAccess();
    const finish = beginAgentEditCommit(item.id, meta, owner);
    let revision: string | undefined;
    let affected: string[] | undefined;
    try {
      const { result, saved } = await read(operations);
      affected = result.affectedNodeIds;
      const session = whiteboardRegistry.findByItem(item.id);
      const base = { content: saved.source };
      checkAccess();
      if (session) {
        const editor = session.editor,
          coordinator = session.saveCoordinator;
        if (!editor || !coordinator) throw conflict(expectedRevision);
        await coordinator.transact(async () => {
          const generation = session.sourceGeneration;
          if (
            !liveCanvasSession(session) ||
            !generation ||
            session.fileRevision?.content !== saved.source ||
            coordinator.dirty
          )
            throw conflict(expectedRevision);
          checkAccess();
          const reply = await editor.requestCardCommand(generation, {
            command: "agentBatch",
            operations,
            expectedRev: coordinator.savedRev,
            expiresAt: Date.now() + 8000,
          });
          if (reply.status === "failed" && reply.code === "READ_ONLY")
            throw new ArtifactError(
              "READ_ONLY",
              "The canvas editor is read-only.",
            );
          if (reply.status !== "placed" || !reply.transaction)
            throw conflict(expectedRevision);
          return reply.transaction;
        });
        if (!session.fileRevision) throw conflict(expectedRevision);
        base.content = session.fileRevision.content;
      } else {
        await persistCanvasAttachment(item, result.document, {
          revision: base,
          migrateAssets: false,
          writeUTF8(path, content, options) {
            checkAccess();
            return IOUtils.writeUTF8(path, content, options);
          },
        });
      }
      revision = await canvasFileHash(base.content);
      return {
        revision,
        createdNodeIds: result.createdNodeIds,
        affectedNodeIds: result.affectedNodeIds,
      };
    } finally {
      finish(
        revision,
        revision && affected ? { nodeIds: affected } : undefined,
      );
    }
  });
}
