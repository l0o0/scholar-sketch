import React, { useCallback, useEffect, useRef, useState } from "react";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import {
  IconEraser,
  IconPause,
  IconPen,
  IconPlay,
} from "../../whiteboard/src/chrome";
import { SlideIcon } from "./slide-icons";
import { Stage } from "./stage";
import { Thumbnail } from "./navigation";
import { slidesWebMessages } from "./locale";
import {
  slideBuildCss,
  slideStepCount,
} from "../../../src/modules/slides/page-render";
import { moveBuild } from "./build-steps";
const noStrokes: number[][] = [];
export type ShowMode = "presenter" | "show";
function Ink({
  active,
  strokes,
  change,
}: {
  active: boolean;
  strokes: number[][];
  change: (s: number[][]) => void;
}) {
  const [live, setLive] = useState<string | null>(null);
  const activeStroke = useRef<{ pointerId: number; points: number[] } | null>(
    null,
  );
  useEffect(() => {
    activeStroke.current = null;
    setLive(null);
  }, [strokes, active]);
  function point(e: React.PointerEvent<SVGSVGElement>) {
    const bounds = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - bounds.left) * 1280) / bounds.width,
      ((e.clientY - bounds.top) * 720) / bounds.height,
    ];
  }
  function path(points: number[]) {
    let d = "";
    for (let i = 0; i < points.length; i += 2)
      d +=
        (i === 0 ? "M" : "L") +
        points[i].toFixed(1) +
        " " +
        points[i + 1].toFixed(1);
    return d;
  }
  return (
    <svg
      viewBox="0 0 1280 720"
      aria-hidden="true"
      className="ss-ink"
      style={{ pointerEvents: active ? "auto" : "none" }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || activeStroke.current) return;
        activeStroke.current = { pointerId: e.pointerId, points: point(e) };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (activeStroke.current?.pointerId === e.pointerId) {
          activeStroke.current.points.push(...point(e));
          setLive(path(activeStroke.current.points));
        }
      }}
      onPointerUp={(e) => {
        if (activeStroke.current?.pointerId === e.pointerId) {
          change([...strokes, [...activeStroke.current.points, ...point(e)]]);
          activeStroke.current = null;
          setLive(null);
        }
      }}
      onLostPointerCapture={(e) => {
        if (activeStroke.current?.pointerId !== e.pointerId) return;
        activeStroke.current = null;
        setLive(null);
      }}
    >
      <g
        fill="none"
        stroke="#ed6249"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {strokes.map((s, i) => (
          <path key={i} d={path(s)} />
        ))}
        {live && <path d={live} />}
      </g>
    </svg>
  );
}
export function Presenter({
  mode,
  deck,
  slide,
  locale,
  next,
  select,
  exit,
  overview,
}: {
  mode: ShowMode;
  deck: SlideDeck;
  slide: Slide;
  locale: string;
  next: (delta: number) => void;
  select: (index: number) => void;
  exit: () => void;
  overview: () => void;
}) {
  const [pen, setPen] = useState(false),
    [idle, setIdle] = useState(false),
    [strokes, setStrokes] = useState<Record<string, number[][]>>({});
  const [elapsed, setElapsed] = useState(0),
    [start, setStart] = useState<number | null>(null),
    [now, setNow] = useState(Date.now());
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    root = useRef<HTMLDivElement>(null),
    wakingTouch = useRef(false),
    i = deck.slides.indexOf(slide);
  const msg = slidesWebMessages(locale);
  // Build progress belongs to one slide. Any other way of reaching a slide
  // (Home/End, grid, thumbnails) starts it from its first step.
  const [build, setBuild] = useState<{ id: string; shown: number }>({
    id: slide.id,
    shown: 0,
  });
  const total = slideStepCount(slide);
  const shown = build.id === slide.id ? Math.min(build.shown, total) : 0;
  const latest = useRef({ shown, i });
  latest.current = { shown, i };
  const advance = useCallback(
    (delta: 1 | -1) => {
      const now = latest.current;
      const target = moveBuild(
        deck.slides,
        { index: now.i, shown: now.shown },
        delta,
      );
      if (!target) return;
      setBuild({ id: deck.slides[target.index].id, shown: target.shown });
      if (target.index !== now.i) next(delta);
    },
    [deck.slides, next],
  );
  const wake = () => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => {
    wake();
    root.current?.focus();
    return () => clearTimeout(idleTimer.current);
  }, []);
  useEffect(() => {
    if (start === null) return;
    const int = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(int);
  }, [start]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      switch (e.key) {
        case "ArrowLeft":
        case "ArrowUp":
        case "PageUp":
          advance(-1);
          break;
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
          advance(1);
          break;
        case " ":
          if ((e.target as HTMLElement)?.closest("button")) return;
          advance(1);
          break;
        case "Home":
          select(0);
          break;
        case "End":
          select(deck.slides.length - 1);
          break;
        case "g":
        case "G":
        case "o":
        case "O":
          overview();
          break;
        case "Escape":
          exit();
          break;
        default:
          return;
      }
      e.preventDefault();
      wake();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [advance, select, exit, overview, deck.slides.length]);
  const seconds = Math.floor(
    (elapsed + (start === null ? 0 : Math.max(0, now - start))) / 1000,
  );
  return (
    <div
      ref={root}
      className={`ss-present ss-${mode} ${idle ? "ss-idle" : ""}`}
      tabIndex={-1}
      onPointerMove={wake}
      onPointerDown={(event) => {
        // Touch has no hover. The first tap restores the hidden controls.
        wakingTouch.current =
          mode === "show" &&
          idle &&
          event.pointerType === "touch" &&
          !(event.target as Element).closest(".ss-show-controls");
        wake();
      }}
      onClickCapture={(event) => {
        // The synthetic click may hit a newly revealed control under the
        // finger. Consume it before the button can act, even on Exit.
        if (!wakingTouch.current || event.detail === 0) return;
        wakingTouch.current = false;
        event.stopPropagation();
        event.preventDefault();
        root.current?.focus({ preventScroll: true });
      }}
      onClick={(event) => {
        const target = event.target as Element;
        if (
          mode !== "show" ||
          pen ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !target.closest(".ss-paper") ||
          target.closest("a, button, [data-slide-control], .ss-ink") ||
          target.ownerDocument.getSelection()?.isCollapsed === false
        )
          return;
        advance(1);
      }}
    >
      <style>{slideBuildCss(".ss-present > .ss-stage", shown, total)}</style>
      <Stage deck={deck} slide={slide}>
        <Ink
          key={slide.id}
          active={pen}
          strokes={strokes[slide.id] ?? noStrokes}
          change={(s) => setStrokes((all) => ({ ...all, [slide.id]: s }))}
        />
      </Stage>
      {mode === "presenter" && (
        <aside key={slide.id}>
          {deck.slides[i + 1] && (
            <section>
              <h2>{msg.next}</h2>
              <Thumbnail deck={deck} slide={deck.slides[i + 1]} />
            </section>
          )}
          <section>
            <h2>{msg.notes}</h2>
            <p>{slide.notes || "—"}</p>
          </section>
        </aside>
      )}
      <div
        className="ss-show-controls"
        onClick={(event) => {
          // Space should advance after a pointer click, but still activate
          // a control reached through Tab or an assistive device.
          if (event.detail > 0) root.current?.focus({ preventScroll: true });
        }}
      >
        {mode === "presenter" && (
          <>
            <time>
              {String(Math.floor(seconds / 60)).padStart(2, "0")}:
              {String(seconds % 60).padStart(2, "0")}
            </time>
            <button
              title={start === null ? msg.start : msg.pause}
              aria-label={start === null ? msg.start : msg.pause}
              onClick={() => {
                const n = Date.now();
                setNow(n);
                if (start === null) setStart(n);
                else {
                  setElapsed((v) => v + n - start);
                  setStart(null);
                }
              }}
            >
              {start === null ? <IconPlay /> : <IconPause />}
            </button>
            <button
              title={msg.reset}
              aria-label={msg.reset}
              onClick={() => {
                setStart(null);
                setElapsed(0);
              }}
            >
              <SlideIcon name="reset" />
            </button>
            <span aria-hidden="true" className="ss-show-divider" />
          </>
        )}
        <button
          disabled={!i && !shown}
          title={msg.previous}
          aria-label={msg.previous}
          onClick={() => advance(-1)}
        >
          <SlideIcon name="previous" />
        </button>
        <span>
          {i + 1} / {deck.slides.length}
          {total > 0 && (
            <small className="ss-build-progress">
              {" "}
              · {shown}/{total}
            </small>
          )}
        </span>
        <button
          disabled={i === deck.slides.length - 1 && shown >= total}
          title={msg.next}
          aria-label={msg.next}
          onClick={() => advance(1)}
        >
          <SlideIcon name="next" />
        </button>
        <span aria-hidden="true" className="ss-show-divider" />
        <button
          title={msg.pen}
          aria-label={msg.pen}
          aria-pressed={pen}
          onClick={() => setPen((v) => !v)}
        >
          <IconPen />
        </button>
        <button
          title={msg.clearInk}
          aria-label={msg.clearInk}
          disabled={!strokes[slide.id]?.length}
          onClick={() => setStrokes((all) => ({ ...all, [slide.id]: [] }))}
        >
          <IconEraser />
        </button>
        <span aria-hidden="true" className="ss-show-divider" />
        <button title={msg.exit} aria-label={msg.exit} onClick={exit}>
          <SlideIcon name="close" />
        </button>
      </div>
    </div>
  );
}
