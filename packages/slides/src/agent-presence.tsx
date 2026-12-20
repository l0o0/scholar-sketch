import {
  IconFollow,
  IconPause,
  IconPlay,
  IconQuestion,
} from "../../whiteboard/src/chrome";
import type { AgentActivityStatus } from "../../../src/modules/agent-edit-activity";
import type { SlidesMessages } from "./locale";

export type SlidePresence = Pick<
  AgentActivityStatus,
  | "state"
  | "agent"
  | "sessionId"
  | "kind"
  | "title"
  | "progress"
  | "message"
  | "target"
>;

export function SlideAgentPresence({
  status,
  pageNumber,
  msg,
  following,
  toggleFollow,
  previewAction,
  viewQuestion,
  dismiss,
}: {
  status: SlidePresence;
  pageNumber: number;
  msg: SlidesMessages;
  following: boolean;
  toggleFollow?: () => void;
  previewAction?: { paused: boolean; run: () => void };
  viewQuestion: () => void;
  dismiss: () => void;
}) {
  const { state, agent, title, message, kind, progress } = status;
  const previewLabel = previewAction?.paused
    ? msg.resumePreview
    : msg.pausePreview;
  const followLabel = following ? msg.stopFollowing : msg.followAgent;
  const stateLabel =
    state === "working"
      ? msg.agentWorking
      : state === "done"
        ? msg.agentDone
        : state === "error"
          ? msg.agentError
          : kind === "question"
            ? msg.agentQuestion
            : kind === "permission"
              ? msg.agentPermission
              : kind === "auth"
                ? msg.agentAuth
                : msg.agentBlocked;
  const label =
    state === "working" && !title && pageNumber > 0
      ? msg.agentEditingPage
          .replace("{page}", String(pageNumber))
          .replace("{agent}", () => agent)
      : [
          agent,
          state === "working" ? title || stateLabel : stateLabel,
          state === "working" ? undefined : title,
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <div className="ss-agent-activity" data-state={state}>
      <span aria-hidden="true" className="ss-agent-symbol">
        {state === "done"
          ? "✓"
          : state === "error" || state === "blocked"
            ? "!"
            : ""}
      </span>
      <span role="status" title={[label, message].filter(Boolean).join(" · ")}>
        {label}
        {message && <> · {message}</>}
        {progress !== undefined && <> · {progress}%</>}
      </span>
      {progress !== undefined && (
        <progress value={progress} max={100} aria-label={label} />
      )}
      {state === "working" && (
        <>
          {previewAction && (
            <button
              title={previewLabel}
              aria-label={previewLabel}
              onClick={previewAction.run}
            >
              {previewAction.paused ? <IconPlay /> : <IconPause />}
              <span>{previewLabel}</span>
            </button>
          )}
          {toggleFollow && (
            <button
              title={followLabel}
              aria-label={followLabel}
              aria-pressed={following}
              onClick={toggleFollow}
            >
              <IconFollow />
              <span>{followLabel}</span>
            </button>
          )}
        </>
      )}
      {state === "blocked" && kind === "question" && (
        <button
          title={msg.viewQuestion}
          aria-label={msg.viewQuestion}
          onClick={viewQuestion}
        >
          <IconQuestion />
          <span>{msg.viewQuestion}</span>
        </button>
      )}
      {(state === "error" || state === "done") && (
        <button
          aria-label={msg.dismissStatus}
          title={msg.dismissStatus}
          onClick={dismiss}
        >
          ×
        </button>
      )}
    </div>
  );
}
