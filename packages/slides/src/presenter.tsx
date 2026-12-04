import React, { useEffect, useRef, useState } from "react";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import { Stage } from "./stage";
import { Thumbnail } from "./navigation";
import { lm, slidesWebMessages } from "./locale";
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
    [notes, setNotes] = useState(false),
    [idle, setIdle] = useState(false),
    [strokes, setStrokes] = useState<Record<string, number[][]>>({});
  const [elapsed, setElapsed] = useState(0),
    [start, setStart] = useState<number | null>(null),
    [now, setNow] = useState(Date.now());
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    ),
    root = useRef<HTMLDivElement>(null),
    i = deck.slides.indexOf(slide);
  const msg = slidesWebMessages(locale),
    t = (en: string, zh: string, ru: string) => lm(locale, en, zh, ru);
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
          next(-1);
          break;
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
          next(1);
          break;
        case " ":
          if ((e.target as HTMLElement)?.closest("button")) return;
          next(1);
          break;
        case "Home":
          select(0);
          break;
        case "End":
          select(deck.slides.length - 1);
          break;
        case "n":
        case "N":
          setNotes((v) => !v);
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
  }, [next, select, exit, overview, deck.slides.length]);
  const seconds = Math.floor(
    (elapsed + (start === null ? 0 : Math.max(0, now - start))) / 1000,
  );
  return (
    <div
      ref={root}
      className={`ss-present ss-${mode} ${idle ? "ss-idle" : ""}`}
      tabIndex={-1}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <Stage deck={deck} slide={slide}>
        <Ink
          key={slide.id}
          active={pen}
          strokes={strokes[slide.id] ?? noStrokes}
          change={(s) => setStrokes((all) => ({ ...all, [slide.id]: s }))}
        />
      </Stage>
      {mode === "presenter" && (
        <aside>
          <h2>{msg.next}</h2>
          {deck.slides[i + 1] && (
            <Thumbnail deck={deck} slide={deck.slides[i + 1]} />
          )}
          <h2>{msg.notes}</h2>
          <p>{slide.notes || "—"}</p>
        </aside>
      )}
      {mode === "show" && notes && (
        <div className="ss-show-notes">{slide.notes || "—"}</div>
      )}
      <div className="ss-show-controls">
        {mode === "presenter" && (
          <>
            <time>
              {String(Math.floor(seconds / 60)).padStart(2, "0")}:
              {String(seconds % 60).padStart(2, "0")}
            </time>
            <button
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
              {start === null
                ? t("Start", "开始", "Старт")
                : t("Pause", "暂停", "Пауза")}
            </button>
            <button
              onClick={() => {
                setStart(null);
                setElapsed(0);
              }}
            >
              {t("Reset", "重置", "Сброс")}
            </button>
          </>
        )}
        <button
          disabled={!i}
          aria-label={msg.previous}
          onClick={() => next(-1)}
        >
          ‹
        </button>
        <span>
          {i + 1} / {deck.slides.length}
        </span>
        <button
          disabled={i === deck.slides.length - 1}
          aria-label={msg.next}
          onClick={() => next(1)}
        >
          ›
        </button>
        <button aria-pressed={pen} onClick={() => setPen((v) => !v)}>
          {t("Pen", "画笔", "Перо")}
        </button>
        <button
          disabled={!strokes[slide.id]?.length}
          onClick={() => setStrokes((all) => ({ ...all, [slide.id]: [] }))}
        >
          {t("Clear ink", "清空笔迹", "Очистить")}
        </button>
        {mode === "show" && (
          <button aria-pressed={notes} onClick={() => setNotes((v) => !v)}>
            {msg.notes}
          </button>
        )}
        <button onClick={exit}>{msg.exit}</button>
      </div>
    </div>
  );
}
