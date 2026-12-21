import {
  AgentPointerIcon,
  IconFollow,
  IconPause,
  IconPlay,
  IconQuestion,
} from "../../whiteboard/src/chrome";
import type { SlideAgentStatus } from "./protocol";
import type { SlidesMessages } from "./locale";

export type SlidePresence = Pick<
  SlideAgentStatus,
  | "state"
  | "agent"
  | "pointer"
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
  visitPage,
  msg,
  following,
  toggleFollow,
  previewAction,
  viewQuestion,
  dismiss,
}: {
  status: SlidePresence;
  pageNumber: number;
  visitPage?: () => void;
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
  const pageLabel = `${msg.single} ${pageNumber}`;
  const editingPage = state === "working" && !title && pageNumber > 0;
  const label = editingPage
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
      {state === "working" && status.pointer && status.pointer !== "none" ? (
        <AgentPointerIcon pointer={status.pointer} className="ss-agent-icon" />
      ) : (
        <span aria-hidden="true" className="ss-agent-symbol">
          {state === "done" ? "✓" : state === "working" ? "" : "!"}
        </span>
      )}
      {pageNumber > 0 &&
        !editingPage &&
        (state === "working" || state === "done") &&
        (visitPage ? (
          <button
            type="button"
            className="ss-agent-target"
            aria-label={pageLabel}
            onClick={visitPage}
          >
            {pageLabel}
          </button>
        ) : (
          <span className="ss-agent-target">{pageLabel}</span>
        ))}
      <span role="status" title={[label, message].filter(Boolean).join(" · ")}>
        {editingPage && visitPage ? (
          <button type="button" className="ss-agent-jump" onClick={visitPage}>
            {label}
          </button>
        ) : (
          label
        )}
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
