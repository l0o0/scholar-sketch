import { createPortal } from "react-dom";
import {
  IconFollow,
  IconPause,
  IconPlay,
  IconQuestion,
} from "../whiteboard/icons";
import { noteTypeLabel, useWhiteboardLabels } from "./labels";
import {
  canvasNodeSurfaceDefaults,
  getNoteTitle,
  getNoteType,
} from "../model/academic";
import { CardShell } from "../nodes/CardShell";
import { AgentPointerIcon } from "./AgentPointer";
import { nodeTextStyle } from "../whiteboard/document";
import { connectionEndpoint } from "../whiteboard/export";
import type { CanvasFlowNode } from "../nodes/types";
import { isEditableTarget } from "../whiteboard/keyboard";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ViewportPortal,
  getBezierPath,
  Position,
  getViewportForBounds,
  useReactFlow,
  useStoreApi,
  useStore,
  type Viewport,
  type Rect,
} from "@xyflow/react";
import type { CanvasAgentPresence } from "../model/agent-view";
import type { CanvasAgentPreview } from "../model/agent-operations";
import "./agent-presence.css";

type Boxes = CanvasAgentPreview["nodes"];

function BoardPointer({
  pointer,
  box,
  target,
}: {
  pointer: CanvasAgentPresence["pointer"];
  box?: Boxes[number];
  target?: string;
}) {
  const zoom = useStore((state) => state.transform[2]);
  const node = useStore((state) =>
    target ? state.nodeLookup.get(target) : undefined,
  );
  const position = box ?? node?.internals.positionAbsolute;
  const width = box?.width ?? node?.measured.width ?? node?.width;
  if (!position || !width || node?.hidden) return null;
  // The tip follows the card corner in board units. Keep the icon in screen pixels.
  return (
    <div
      className="zmd-board-agent-pointer"
      aria-hidden="true"
      style={{
        left: position.x + width,
        top: position.y,
        transform: `scale(${1 / zoom}) translate(-6px, 2px)`,
      }}
    >
      <AgentPointerIcon pointer={pointer} />
    </div>
  );
}

function DraftLinks({ boxes }: { boxes: Boxes }) {
  const arrow = useId();
  if (!boxes.some((box) => box.outgoing?.length)) return null;
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const paths = [];
  for (const source of boxes) {
    if (!source.outgoing) continue;
    const from = connectionEndpoint(
      { ...source, position: source },
      undefined,
      Position.Right,
    );
    for (const id of source.outgoing) {
      const target = byId.get(id);
      if (!target) continue;
      const to = connectionEndpoint(
        { ...target, position: target },
        undefined,
        Position.Left,
      );
      // The default React Flow handles extend 4px outside the card.
      const [path] = getBezierPath({
        sourceX: from.x + 4,
        sourceY: from.y,
        sourcePosition: from.position,
        targetX: to.x - 4,
        targetY: to.y,
        targetPosition: to.position,
      });
      paths.push(path);
    }
  }
  return (
    <svg className="zmd-agent-links" aria-hidden="true" width="1" height="1">
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M0 0L10 5L0 10Z" fill="currentColor" />
        </marker>
      </defs>
      {paths.map((d, i) => (
        <path key={i} d={d} markerEnd={`url(#${arrow})`} />
      ))}
    </svg>
  );
}

export interface AgentCamera {
  active: boolean;
  settled?: Viewport;
}
export function isAgentCameraMove(
  camera: AgentCamera,
  event: unknown,
  viewport: Viewport,
) {
  const settled = camera.settled;
  if (
    !event &&
    (camera.active ||
      (settled &&
        settled.x === viewport.x &&
        settled.y === viewport.y &&
        settled.zoom === viewport.zoom))
  ) {
    camera.settled = undefined;
    return true;
  }
  return false;
}
export function AgentPresenceOverlay({
  presence,
  landing,
  notices,
  focusQuestion,
  camera,
  protectedInput,
  revision,
}: {
  presence: CanvasAgentPresence | null;
  landing: Boxes;
  notices: HTMLElement | null;
  focusQuestion: (id: string) => void;
  camera: RefObject<AgentCamera>;
  protectedInput: boolean;
  revision: number;
}) {
  const flow = useReactFlow<CanvasFlowNode>();
  const labels = useWhiteboardLabels();
  const [pausedSession, setPausedSession] = useState<string | null>(null);
  const manuallyPaused = Boolean(
    presence && pausedSession === presence.sessionId,
  );
  const [typing, setTyping] = useState(false);
  const guarded = protectedInput || typing;
  const question = presence?.questionLabel
    ? presence.target.find((id) => {
        const node = flow.getNode(id)?.data.model;
        return node?.kind === "note" && getNoteType(node) === "question";
      })
    : undefined;
  const [followSession, setFollowSession] = useState<string | null>(null);
  const following = !!presence && followSession === presence.sessionId;
  const store = useStoreApi();
  const viewportHeight = useStore((state) => (following ? state.height : 0));
  const viewportWidth = useStore((state) => (following ? state.width : 0));
  const followLabel = following ? presence?.stopLabel : presence?.followLabel;
  const previewLabel = manuallyPaused
    ? presence?.resumeLabel
    : presence?.pauseLabel;
  const [hidden, setHidden] = useState("");
  const [flash, setFlash] = useState<Boxes>([]);
  const ref = useRef<HTMLDivElement>(null);
  const terminal = presence?.state === "done" || presence?.state === "error";
  const key = presence
    ? JSON.stringify([presence.sessionId, presence.sequence, presence.state])
    : "";
  const last = useRef({ key, revision });
  useEffect(() => {
    if (
      terminal &&
      last.current.key === key &&
      revision !== last.current.revision
    )
      setHidden(key);
    last.current = { key, revision };
  }, [key, terminal, revision]);
  useEffect(() => {
    setFlash(landing);
    if (!landing.length) return;
    const timer = window.setTimeout(() => setFlash([]), 1300);
    return () => window.clearTimeout(timer);
  }, [landing]);
  useEffect(() => {
    if (!presence) {
      setPausedSession(null);
      return;
    }
    const host = notices?.closest(".zmd-board-host");
    const focus = (event: Event) => setTyping(isEditableTarget(event.target));
    const blur = (event: Event) =>
      setTyping(isEditableTarget((event as FocusEvent).relatedTarget));
    setTyping(isEditableTarget(notices?.ownerDocument.activeElement ?? null));
    host?.addEventListener("focusin", focus);
    host?.addEventListener("focusout", blur);
    return () => {
      host?.removeEventListener("focusin", focus);
      host?.removeEventListener("focusout", blur);
    };
  }, [notices, presence?.sessionId]);
  useEffect(() => {
    if (
      guarded ||
      !presence ||
      presence.state === "error" ||
      presence.state === "blocked" ||
      followSession !== presence.sessionId
    )
      setFollowSession(null);
    if (presence?.state === "working") setHidden("");
  }, [guarded, presence?.state, presence?.sessionId, followSession]);
  useEffect(() => {
    if (!following) return;
    const board = notices?.closest(".zmd-board-host");
    const doc = board?.ownerDocument;
    const stop = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      if (camera.current.active) void flow.setViewport(flow.getViewport());
      setFollowSession(null);
    };
    board?.addEventListener("pointerdown", stop, true);
    board?.addEventListener("wheel", stop, true);
    doc?.addEventListener("keydown", stop, true);
    return () => {
      board?.removeEventListener("pointerdown", stop, true);
      board?.removeEventListener("wheel", stop, true);
      doc?.removeEventListener("keydown", stop, true);
    };
  }, [camera, following, flow, notices]);
  const ghosts = presence?.ghosts;
  const destination =
    presence?.state === "done" && landing.length ? landing : ghosts;
  const ids = presence?.target;
  const pointer =
    presence?.state === "working" && presence.pointer !== "none"
      ? presence.pointer
      : undefined;
  // One active card per batch, even when the user hides the pointer.
  let activeBox: Boxes[number] | undefined;
  if (presence?.state === "working" && ghosts) {
    for (const box of ghosts) {
      if (box.endpointOnly) continue;
      if (!box.draft) {
        if (activeBox?.draft) continue;
        // Removing a connection keeps both endpoints in view but edits neither.
        const current = flow.getNode(box.id)?.position;
        if (current?.x === box.x && current.y === box.y) continue;
      }
      activeBox = box;
    }
  }
  const activeRegion = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Reopening the preview or finishing a manual edit must not replay a move.
    const region = activeRegion.current;
    if (!region) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!reduced || reduced.matches) return;
    const clear = () => region.classList.remove("is-agent-target");
    region.classList.add("is-agent-target");
    reduced.addEventListener("change", clear, { once: true });
    return () => {
      reduced.removeEventListener("change", clear);
      clear();
    };
  }, [activeBox?.id, presence?.sessionId]);
  const pointerTarget = !ghosts?.length ? ids?.at(-1) : undefined;
  // Unchanged status text/progress must not restart an in-flight camera movement.
  const signature = JSON.stringify(
    destination?.length
      ? destination.map(({ id, x, y, width, height }) => [
          id,
          x,
          y,
          width,
          height,
        ])
      : ids,
  );
  const trackTarget =
    following &&
    !guarded &&
    !manuallyPaused &&
    (presence?.state === "working" || presence?.state === "done");
  // The toolbar writes its measured bottom to the board style. Wrapping moves
  // the notice stack without changing its dimensions.
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    const board = notices?.closest(".zmd-board-host");
    if (!trackTarget || !board || !notices) return;
    const measure = () =>
      setInset(
        ref.current
          ? Math.ceil(
              ref.current.getBoundingClientRect().bottom -
                board.getBoundingClientRect().top,
            ) + 12
          : 0,
      );
    measure();
    const offset = new window.MutationObserver(measure);
    offset.observe(board, { attributes: true, attributeFilter: ["style"] });
    const size = new ResizeObserver(measure);
    size.observe(notices);
    return () => {
      offset.disconnect();
      size.disconnect();
    };
  }, [notices, trackTarget]);
  useEffect(() => {
    if (!trackTarget || !viewportWidth || !viewportHeight || !inset) return;
    const boxes: Rect[] = destination?.length
      ? destination
      : (ids ?? []).flatMap((id) => {
          const node = flow.getNode(id);
          return node
            ? [
                {
                  ...node.position,
                  width: node.width ?? node.measured?.width ?? 1,
                  height: node.height ?? node.measured?.height ?? 1,
                },
              ]
            : [];
        });
    if (!boxes.length) return;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const box of boxes) {
      left = Math.min(left, box.x);
      top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.width);
      bottom = Math.max(bottom, box.y + box.height);
    }
    let active = true;
    camera.current.active = true;
    const reduced = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    const { minZoom, maxZoom } = store.getState();
    const viewport = getViewportForBounds(
      { x: left, y: top, width: right - left, height: bottom - top },
      viewportWidth,
      viewportHeight,
      minZoom,
      maxZoom,
      { x: 0.22, bottom: 0.22, top: `${inset}px` },
    );
    void flow
      .setViewport(viewport, { duration: reduced ? 0 : 300 })
      .finally(() => {
        if (active) {
          camera.current.active = false;
          // React Flow queues onMoveEnd after the transition promise resolves.
          camera.current.settled = flow.getViewport();
        }
      });
    return () => {
      active = false;
      if (camera.current.active) void flow.setViewport(flow.getViewport());
      if (camera.current.active) camera.current.settled = flow.getViewport();
      camera.current.active = false;
    };
  }, [
    camera,
    flow,
    trackTarget,
    signature,
    inset,
    store,
    viewportHeight,
    viewportWidth,
  ]);
  function regions(boxes: Boxes | undefined, ghost: boolean) {
    return boxes?.map((box) => {
      if (box.endpointOnly) return null;
      const draft = ghost && box.draft;
      const model = flow.getNode(box.id)?.data.model;
      const note = model?.kind === "note" ? model : undefined;
      const type = draft ? draft.type : note && getNoteType(note);
      return (
        <div
          key={box.id}
          ref={ghost && box === activeBox ? activeRegion : undefined}
          aria-hidden="true"
          data-agent-node={box.id}
          className={
            draft
              ? "zmd-agent-ghost has-draft"
              : ghost
                ? "zmd-agent-ghost"
                : "zmd-agent-landing"
          }
          style={{
            borderRadius:
              type &&
              (note?.style?.radius ??
                canvasNodeSurfaceDefaults("note", type).radius),
            left: box.x,
            top: box.y,
            width: box.width,
            height: box.height,
          }}
        >
          {draft && (
            <CardShell
              preview
              kind="note"
              noteType={draft.type}
              kindLabel={noteTypeLabel(labels, draft.type)}
              badge={note && getNoteTitle(note)}
              nodeStyle={note?.style}
              actions={
                (!pointer || box !== activeBox) && (
                  <span className="zmd-agent-draft-marker">✦</span>
                )
              }
            >
              <div
                dir="auto"
                className="zmd-board-card-content zmd-board-card-markdown"
                style={nodeTextStyle(note?.style ?? {})}
              >
                {draft.text
                  .split(/\r?\n(?:[ \t]*\r?\n)+/)
                  .map((text, index) => (
                    <p key={index}>{text}</p>
                  ))}
              </div>
            </CardShell>
          )}
          {!draft && (!pointer || box !== activeBox) && (
            <span>{ghost ? "✦" : "✓"}</span>
          )}
        </div>
      );
    });
  }
  return (
    <>
      <ViewportPortal>
        {pointer &&
          !guarded &&
          !manuallyPaused &&
          (activeBox || pointerTarget) && (
            <BoardPointer
              key={presence?.sessionId}
              pointer={pointer}
              box={activeBox}
              target={pointerTarget}
            />
          )}
        {!guarded && !manuallyPaused && ghosts?.length ? (
          <>
            <DraftLinks boxes={ghosts} />
            {regions(ghosts, true)}
          </>
        ) : null}
        {!guarded &&
          !manuallyPaused &&
          !ghosts?.length &&
          hidden !== key &&
          presence?.state !== "error" &&
          regions(flash, false)}
      </ViewportPortal>
      {presence &&
        hidden !== key &&
        notices &&
        createPortal(
          <div
            ref={ref}
            className="zmd-board-agent nodrag nopan nowheel"
            data-state={presence.state}
          >
            {pointer ? (
              <AgentPointerIcon
                pointer={pointer}
                className="zmd-board-agent-avatar"
              />
            ) : (
              <span aria-hidden="true" className="zmd-board-agent-icon">
                {
                  { working: "", done: "✓", blocked: "!", error: "!" }[
                    presence.state
                  ]
                }
              </span>
            )}
            <span role="status" title={presence.label}>
              {presence.label}
            </span>
            {presence.progress !== undefined && (
              <progress
                max={100}
                value={presence.progress}
                aria-label={presence.label}
              />
            )}
            {presence.state === "working" && (
              <button
                type="button"
                aria-label={followLabel}
                title={followLabel}
                aria-pressed={following}
                disabled={guarded}
                onClick={() => {
                  setPausedSession(null);
                  setFollowSession(following ? null : presence.sessionId);
                }}
              >
                <IconFollow />
                <span>{followLabel}</span>
              </button>
            )}
            {presence.state === "working" && !!ghosts?.length && (
              <button
                type="button"
                data-action="preview"
                aria-label={previewLabel}
                title={previewLabel}
                aria-pressed={manuallyPaused}
                disabled={guarded}
                onClick={() => {
                  setFollowSession(null);
                  setPausedSession(manuallyPaused ? null : presence.sessionId);
                }}
              >
                {manuallyPaused ? <IconPlay /> : <IconPause />}
                <span>{previewLabel}</span>
              </button>
            )}
            {question && (
              <button
                type="button"
                data-action="question"
                aria-label={presence.questionLabel}
                title={presence.questionLabel}
                onClick={() => focusQuestion(question)}
              >
                <IconQuestion />
                <span>{presence.questionLabel}</span>
              </button>
            )}
            {terminal && (
              <button
                type="button"
                aria-label={presence.dismissLabel}
                onClick={() => setHidden(key)}
              >
                ×
              </button>
            )}
          </div>,
          notices,
        )}
    </>
  );
}
