import { formatAgentStatus } from "../markdown/agent-presence";
import { getString } from "../../utils/locale";
import {
  agentPointerFor,
  subscribeAgentPointers,
} from "../agent-pointer-settings";
import {
  currentAgentEdit,
  currentAgentStatus,
  subscribeAgentEdit,
  subscribeAgentStatus,
} from "../agent-edit-activity";
import { canvasFileHash } from "./file-io";
import type { WhiteboardSession } from "./session-registry";

export function bindCanvasAgentPresence(session: WhiteboardSession) {
  let disposed = false;
  let base: { content: string; hash?: string } | undefined;
  const render = () => {
    const status = currentAgentStatus(session.itemID);
    if (!status) {
      session.editor?.setAgentPresence(null);
      return;
    }
    const preview = currentAgentEdit(session.itemID);
    const saved = session.fileRevision?.content;
    const drafting = status.state === "working" && preview?.kind === "canvas";
    const expected = drafting
      ? preview.expectedRevision
      : status.state === "working" && status.target
        ? status.expectedRevision
        : undefined;
    if (
      expected !== undefined &&
      saved !== undefined &&
      !session.saveCoordinator?.dirty &&
      base?.content !== saved
    ) {
      const next: { content: string; hash?: string } = { content: saved };
      base = next;
      void canvasFileHash(saved)
        .then((hash) => {
          if (disposed || next !== base) return;
          next.hash = hash;
          render();
        })
        .catch((error) => Zotero.logError(error));
    }
    const anchored =
      !session.saveCoordinator?.dirty &&
      (expected === undefined ||
        (base?.content === saved && base?.hash === expected));
    const target = anchored ? status.target : undefined;
    session.editor?.setAgentPresence({
      sessionId: status.sessionId,
      sequence: status.sequence,
      state: status.state,
      pointer: agentPointerFor(status.agent),
      label: formatAgentStatus(status),
      dirty: Boolean(session.saveCoordinator?.dirty),
      pauseLabel: getString("markdown-agent-pause"),
      resumeLabel: getString("markdown-agent-resume"),
      questionLabel:
        status.kind === "question"
          ? getString("markdown-agent-view-question")
          : undefined,
      followLabel: getString("markdown-agent-follow"),
      stopLabel: getString("markdown-agent-stop-follow"),
      dismissLabel: getString("markdown-agent-dismiss"),
      progress: status.progress,
      target: target?.nodeIds ?? (target?.frameId ? [target.frameId] : []),
      ghosts: drafting && anchored ? preview.nodes : [],
    });
  };
  function changed() {
    if (currentAgentStatus(session.itemID)) render();
  }
  const status = subscribeAgentStatus(session.itemID, render);
  const preview = subscribeAgentEdit(session.itemID, render);
  const pointers = subscribeAgentPointers(changed);
  return {
    changed,
    dispose() {
      disposed = true;
      status();
      preview();
      pointers();
    },
  };
}
