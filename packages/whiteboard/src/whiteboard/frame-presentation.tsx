import { useEffect, useRef, useState } from "react";
import { useReactFlow, type Viewport } from "@xyflow/react";
import type { CanvasNode } from "../model";
import { compareReadingOrder } from "./export-markdown";

export interface PresentationFrame {
  id: string;
  title: string;
  bounds: { x: number; y: number; width: number; height: number };
}

/** Frames in reading order (top to bottom, then left to right). */
export function presentationFrames(
  nodes: readonly CanvasNode[],
): PresentationFrame[] {
  return nodes
    .filter((node) => node.kind === "frame")
    .sort(compareReadingOrder)
    .map((frame) => ({
      id: frame.id,
      title: frame.kind === "frame" ? frame.title.trim() : "",
      bounds: {
        x: frame.position.x,
        y: frame.position.y,
        width: frame.width,
        height: frame.height,
      },
    }));
}

export interface FramePresentationLabels {
  previous: string;
  next: string;
  exit: string;
  untitled: string;
}

const FIT = { padding: 0.04, duration: 300 } as const;

/**
 * Steps through frames like slides. A cover over the canvas keeps the board
 * from being edited; clicks advance (left third goes back). Leaving restores
 * the viewport the presentation started from.
 */
const EDITING_KEYS = new Set(["Delete", "Backspace"]);

export function FramePresentation({
  frames,
  labels,
  exit,
}: {
  frames: PresentationFrame[];
  labels: FramePresentationLabels;
  exit: () => void;
}) {
  const flow = useReactFlow();
  const [index, setIndex] = useState(0);
  const start = useRef<Viewport | null>(null);
  const cover = useRef<HTMLDivElement>(null);
  const frame = frames[Math.min(index, frames.length - 1)];
  useEffect(() => {
    start.current = flow.getViewport();
    cover.current?.focus();
    return () => {
      if (start.current)
        void flow.setViewport(start.current, { duration: FIT.duration });
    };
    // The viewport is captured once for the whole presentation.
  }, []);
  useEffect(() => {
    if (frame) void flow.fitBounds(frame.bounds, FIT);
  }, [flow, frame]);
  const move = (delta: number) =>
    setIndex((value) =>
      Math.max(0, Math.min(frames.length - 1, value + delta)),
    );
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // Board shortcuts never see a key while presenting: Delete, undo and
      // the like would change the board behind the presentation.
      event.stopPropagation();
      if (event.altKey || event.ctrlKey || event.metaKey) {
        // Block the browser's own editing commands (paste, cut, undo);
        // other shortcuts, such as closing the window, still work.
        if (/^[xvzy]$/i.test(event.key)) event.preventDefault();
        return;
      }
      if (EDITING_KEYS.has(event.key)) event.preventDefault();
      const actions: Record<string, () => void> = {
        ArrowRight: () => move(1),
        ArrowDown: () => move(1),
        PageDown: () => move(1),
        " ": () => move(1),
        ArrowLeft: () => move(-1),
        ArrowUp: () => move(-1),
        PageUp: () => move(-1),
        Home: () => setIndex(0),
        End: () => setIndex(frames.length - 1),
        Escape: exit,
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    // Paste, cut and drops would add or remove cards; swallow them too.
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const blocked = ["paste", "cut", "drop", "dragover"] as const;
    // Capture so board shortcuts (Delete, arrows nudging) never see the keys.
    window.addEventListener("keydown", keydown, true);
    for (const type of blocked) window.addEventListener(type, block, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      for (const type of blocked) window.removeEventListener(type, block, true);
    };
  }, [exit, frames.length]);
  if (!frame) return null;
  return (
    <div
      ref={cover}
      className="zmd-board-presentation nodrag nopan nowheel"
      tabIndex={-1}
      role="region"
      aria-roledescription="presentation"
      aria-label={frame.title || labels.untitled}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        move(event.clientX - box.left < box.width / 3 ? -1 : 1);
      }}
    >
      <div
        className="zmd-board-presentation-bar"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label={labels.previous}
          disabled={index === 0}
          onClick={() => move(-1)}
        >
          ‹
        </button>
        <span aria-live="polite">
          {index + 1} / {frames.length} · {frame.title || labels.untitled}
        </span>
        <button
          type="button"
          aria-label={labels.next}
          disabled={index === frames.length - 1}
          onClick={() => move(1)}
        >
          ›
        </button>
        <button type="button" onClick={exit}>
          {labels.exit}
        </button>
      </div>
    </div>
  );
}
