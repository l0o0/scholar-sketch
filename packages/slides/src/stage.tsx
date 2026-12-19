import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  renderWebSlide,
  slideOverflows,
  updateSlideFooter,
} from "../../../src/modules/slides/page-render";
import type {
  Slide,
  SlideBlock,
  SlideDeck,
} from "../../../src/modules/slides/schema";
import type { ManuscriptCitation } from "../../../src/modules/markdown/paper/citations";
import { slidesWebMessages } from "./locale";

export type PageOptions = {
  locale: string;
  styleCss: string;
  citations: Map<string, ManuscriptCitation>;
  thumbnailCache: Map<Slide, HTMLElement>;
  imageUrl: (asset: string) => Promise<string>;
  renderDiagram?: (source: string) => Promise<string>;
  openLink: (href: string) => void;
};
export const PageContext = createContext<PageOptions>(null!);
export function Page({
  deck,
  slide,
  thumbnail = false,
  delay = 0,
  onReady,
}: {
  deck: SlideDeck;
  slide: Slide;
  thumbnail?: boolean;
  delay?: number;
  onReady?: (page: HTMLElement) => void;
}) {
  const opts = useContext(PageContext);
  const mount = useRef<HTMLDivElement>(null);
  const currentDeck = useRef(deck);
  currentDeck.current = deck;
  const index = deck.slides.indexOf(slide);
  const notify = useRef(onReady);
  notify.current = onReady;
  useEffect(() => {
    let active = true;
    const msg = slidesWebMessages(opts.locale);
    let painted: HTMLElement | undefined;
    const display = (page: HTMLElement) => {
      if (!active || !mount.current) return;
      updateSlideFooter(page, currentDeck.current);
      delete mount.current.dataset.renderFailed;
      mount.current.replaceChildren(page);
      painted = page;
      notify.current?.(page);
    };
    const paint = () => {
      const source = currentDeck.current;
      void renderWebSlide(document, source, slide, {
        imageUrl: opts.imageUrl,
        renderDiagram: opts.renderDiagram,
        diagramError: msg.diagramFailed,
        citations: opts.citations,
        styleCss: opts.styleCss,
        missingImage: msg.missingImage,
        missingCitation: msg.missingCitation,
        browserLinks: false,
        openLink: thumbnail ? undefined : opts.openLink,
        openCitation: thumbnail ? undefined : opts.openLink,
      }).then(display, () => {
        if (!active || !mount.current) return;
        mount.current.dataset.renderFailed = "";
        mount.current.textContent = msg.renderFailed;
      });
    };
    const cache = opts.thumbnailCache;
    const previous = thumbnail ? cache.get(slide) : undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    if (previous && !previous.isConnected) {
      cache.delete(slide);
      display(previous);
    } else if (delay) timeout = setTimeout(paint, delay);
    else paint();
    return () => {
      active = false;
      clearTimeout(timeout);
      // Keep recent read-only previews for reverse scrolling within this rendering context.
      if (thumbnail && painted) {
        cache.delete(slide);
        cache.set(slide, painted);
        if (cache.size > 8) cache.delete(cache.keys().next().value!);
      }
    };
  }, [slide, opts, delay, thumbnail]);
  useLayoutEffect(() => {
    const page = mount.current?.firstElementChild as HTMLElement | null;
    if (page?.dataset.slideId === slide.id)
      updateSlideFooter(page, currentDeck.current);
  }, [slide.id, index, deck.title, deck.slides.length]);
  return <div ref={mount} className="ss-page-mount" />;
}

// The edit field sits outside the rendered page. Use the slide's painted
// surface, including a themed table cell or a text box with its own fill.
export function slideTextColors(anchor: Element) {
  const win = anchor.ownerDocument.defaultView!;
  const style = win.getComputedStyle(anchor)!;
  let backgroundColor = style.backgroundColor;
  for (
    let parent = anchor.parentElement;
    parent &&
    (backgroundColor === "transparent" ||
      backgroundColor === "rgba(0, 0, 0, 0)");
    parent = parent.parentElement
  ) {
    backgroundColor = win.getComputedStyle(parent)!.backgroundColor;
  }
  return { color: style.color, backgroundColor };
}

export interface EditField {
  block: SlideBlock;
  prefix: string;
  suffix: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: string;
  colors: ReturnType<typeof slideTextColors>;
}
function tableFields(line: string) {
  const cells: Array<{ start: number; end: number }> = [];
  let start = 0,
    escaped = false;
  for (let i = 0; i <= line.length; i++) {
    if (i === line.length || (line[i] === "|" && !escaped)) {
      if (i !== 0 && (i !== line.length || start !== line.length)) {
        const raw = line.slice(start, i),
          left = raw.search(/\S/u),
          right = raw.trimEnd().length;
        cells.push({
          start: start + Math.max(left, 0),
          end: start + Math.max(right, left, 0),
        });
      }
      start = i + 1;
    }
    escaped = line[i] === "\\" ? !escaped : false;
  }
  return cells;
}
function sourceField(block: SlideBlock, target: Element, row: HTMLElement) {
  const source = block.type === "image" ? (block.caption ?? "") : block.text;
  const cell = target.closest<HTMLTableCellElement>("th,td");
  const item = target.closest<HTMLLIElement>("li");
  const paragraph = target.closest<HTMLParagraphElement>("p");
  const lines = source.split("\n");
  let pos = 0,
    ordinal = 0;
  const cellRow = cell?.closest<HTMLTableRowElement>("tr")?.rowIndex ?? -1;
  const table = cell?.closest<HTMLTableElement>("table");
  const tableIndex = table
    ? [...row.querySelectorAll("table")].indexOf(table)
    : -1;
  const itemIndex = item ? [...row.querySelectorAll("li")].indexOf(item) : -1;
  let tablesSeen = -1,
    inTable = false,
    tableRow = -1,
    inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/u.test(line)) inFence = !inFence;
    if (!inFence) {
      if (
        !inTable &&
        line.includes("|") &&
        /^\s*\|?\s*:?-{3,}/u.test(lines[i + 1] ?? "")
      ) {
        inTable = true;
        tablesSeen++;
        tableRow = 0;
      } else if (inTable && (!line.trim() || !line.includes("|"))) {
        inTable = false;
      } else if (inTable && !/^\s*\|?\s*:?-{3,}/u.test(line)) {
        tableRow++;
      }
      if (
        cell &&
        inTable &&
        tablesSeen === tableIndex &&
        cellRow === tableRow
      ) {
        const field = tableFields(line)[cell.cellIndex];
        if (field) {
          const from = pos + field.start,
            to = pos + field.end;
          return {
            prefix: source.slice(0, from),
            text: source.slice(from, to),
            suffix: source.slice(to),
            anchor: cell,
          };
        }
      }
      const list = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u.exec(line);
      if (list && item && ordinal++ === itemIndex) {
        const from = pos + list[0].length,
          to = pos + line.length;
        return {
          prefix: source.slice(0, from),
          text: source.slice(from, to),
          suffix: source.slice(to),
          anchor: item,
        };
      }
    }
    pos += line.length + 1;
  }
  if (
    block.type === "text" &&
    paragraph &&
    row.querySelectorAll("p").length > 1
  ) {
    const paragraphs = [...row.querySelectorAll("p")],
      parts = source.split(/(\n\s*\n)/);
    if (paragraphs.length === (parts.length + 1) / 2) {
      const ix = paragraphs.indexOf(paragraph) * 2;
      return {
        prefix: parts.slice(0, ix).join(""),
        text: parts[ix],
        suffix: parts.slice(ix + 1).join(""),
        anchor: paragraph,
      };
    }
  }
  return {
    prefix: "",
    text: source,
    suffix: "",
    anchor:
      block.type === "image"
        ? (row.querySelector("figcaption") ?? row)
        : (row.firstElementChild ?? row),
  };
}
export function Stage({
  deck,
  slide,
  interactive,
  agentHighlight,
  agentUpdated,
  onField,
  onReview,
  children,
  onOverflow,
}: {
  deck: SlideDeck;
  slide: Slide;
  interactive?: boolean;
  agentHighlight?: { blockId?: string };
  agentUpdated?: string[];
  onField?: (field: EditField) => void;
  onReview?: (pin: { x: number; y: number }, blockId?: string) => void;
  children?: ReactNode;
  onOverflow?: (value: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const node = ref.current!;
    const resize = () => setSize({ w: node.clientWidth, h: node.clientHeight });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(size.w / 1280, size.h / 720);
  function markAgentBlocks(page: HTMLElement) {
    for (const [attr, ids] of [
      [
        "data-agent-highlight",
        agentHighlight?.blockId ? [agentHighlight.blockId] : [],
      ],
      ["data-agent-updated", agentUpdated ?? []],
    ] as const) {
      for (const row of page.querySelectorAll(`[${attr}]`))
        row.removeAttribute(attr);
      for (const id of ids)
        page
          .querySelector(`[data-block-id="${CSS.escape(id)}"]`)
          ?.setAttribute(attr, "");
    }
  }
  useLayoutEffect(() => {
    if (paper.current) markAgentBlocks(paper.current);
  }, [agentHighlight, agentUpdated]);
  const measure = (page: HTMLElement) => {
    const alive = () => page.isConnected && paper.current?.contains(page);
    if (!alive()) return;
    markAgentBlocks(page);
    onOverflow?.(slideOverflows(page));
    const late = () => {
      if (alive()) onOverflow?.(slideOverflows(page));
    };
    for (const img of page.querySelectorAll("img"))
      if (!img.complete) img.addEventListener("load", late, { once: true });
    void document.fonts?.ready.then(late);
  };
  return (
    <div
      className="ss-stage"
      ref={ref}
      data-agent-updated={agentUpdated ? "" : undefined}
      data-agent-page={
        agentHighlight && !agentHighlight.blockId ? "" : undefined
      }
    >
      <div
        className="ss-paper-space"
        style={{ width: 1280 * scale, height: 720 * scale }}
      >
        <div
          className="ss-paper"
          tabIndex={-1}
          ref={paper}
          style={{ transform: `scale(${scale})` }}
          onClick={(event) => {
            const target = event.target as HTMLElement;
            if (
              !scale ||
              target.closest(
                'button,input,textarea,[contenteditable="true"],[data-slide-control]',
              )
            )
              return;
            const row = target.closest<HTMLElement>("[data-block-id]");
            const base = paper.current!.getBoundingClientRect();
            if (onReview) {
              event.preventDefault();
              onReview(
                {
                  x: Math.max(
                    0,
                    Math.min(
                      1280,
                      Math.round((event.clientX - base.left) / scale),
                    ),
                  ),
                  y: Math.max(
                    0,
                    Math.min(
                      720,
                      Math.round((event.clientY - base.top) / scale),
                    ),
                  ),
                },
                row?.dataset.blockId,
              );
              return;
            }
            if (
              !interactive ||
              !onField ||
              !row ||
              target.closest("a,[data-overlay-id]") ||
              (target.tagName === "IMG" && !row.querySelector("figcaption"))
            )
              return;
            const block = slide.blocks.find(
              (b) => b.id === row.dataset.blockId,
            );
            if (!block) return;
            const field = sourceField(block, target, row),
              rect = field.anchor.getBoundingClientRect();
            const textStyle = getComputedStyle(field.anchor);
            onField({
              ...field,
              block,
              colors: slideTextColors(field.anchor),
              x: (rect.left - base.left) / scale,
              y: (rect.top - base.top) / scale,
              width: Math.max(80, rect.width / scale),
              height: Math.max(36, rect.height / scale),
              fontSize: parseFloat(textStyle.fontSize) || 24,
              fontFamily: textStyle.fontFamily,
              fontWeight: textStyle.fontWeight,
            });
          }}
        >
          <Page deck={deck} slide={slide} onReady={measure} />
          {children}
        </div>
      </div>
    </div>
  );
}
export function InlineInput({
  field,
  value,
  onChange,
  close,
  locale,
}: {
  field: EditField;
  value: string;
  onChange: (value: string) => void;
  close: () => void;
  locale: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }, [field]);
  return (
    <textarea
      data-slide-control
      className="ss-inline-input"
      ref={ref}
      value={value}
      aria-label={slidesWebMessages(locale).editContent}
      style={{
        left: field.x,
        top: field.y,
        width: Math.min(field.width, 1280 - field.x),
        height: Math.min(
          720 - field.y,
          Math.max(field.height, field.fontSize * 1.7),
        ),
        fontSize: field.fontSize,
        fontFamily: field.fontFamily,
        fontWeight: field.fontWeight,
        ...field.colors,
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={close}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" ||
          (e.key === "Enter" && (e.ctrlKey || e.metaKey))
        ) {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget
            .closest<HTMLElement>(".ss-paper")
            ?.focus({ preventScroll: true });
          close();
        }
      }}
    />
  );
}
