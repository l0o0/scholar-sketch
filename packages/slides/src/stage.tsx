import {
  tableFields,
  slideHeading,
} from "../../../src/modules/slides/block-text";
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
import { AgentPointerIcon } from "../../whiteboard/src/chrome";
import { slidesWebMessages } from "./locale";
import type { SlideAgentPreview } from "./protocol";
import type { AgentPointer } from "../../../src/agent-pointer";

export type PageOptions = {
  supportsLibraryLinks?: boolean;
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
        openCitation:
          !thumbnail && opts.supportsLibraryLinks ? opts.openLink : undefined,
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
  locate(row: HTMLElement): HTMLElement | null | undefined;
}
function sourceField(
  block: SlideBlock,
  target: Element,
  row: HTMLElement,
): Omit<EditField, "block"> {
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
        const column = cell.cellIndex;
        const field = tableFields(line)[column];
        if (field) {
          const from = pos + field.start,
            to = pos + field.end;
          return {
            prefix: source.slice(0, from),
            text: source.slice(from, to),
            suffix: source.slice(to),
            locate: (block) =>
              block.querySelectorAll("table")[tableIndex]?.rows[cellRow]?.cells[
                column
              ],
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
          locate: (block) => block.querySelectorAll("li")[itemIndex],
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
        locate: (block) => block.querySelectorAll("p")[ix / 2],
      };
    }
  }
  return {
    prefix: "",
    text: source,
    suffix: "",
    locate:
      block.type === "image"
        ? (block) => block.querySelector("figcaption") ?? block
        : (block) => block.querySelector<HTMLElement>(":scope > :first-child"),
  };
}
export function Stage({
  deck,
  slide,
  interactive,
  agentHighlight,
  agentPointer,
  agentUpdated,
  onField,
  onReview,
  children,
  onOverflow,
}: {
  deck: SlideDeck;
  slide: Slide;
  interactive?: boolean;
  agentHighlight?: Pick<SlideAgentPreview, "agent" | "sessionId" | "blockId">;
  agentPointer?: AgentPointer;
  agentUpdated?: string[];
  onField?: (field: EditField) => void;
  onReview?: (pin: { x: number; y: number }, blockId?: string) => void;
  children?: ReactNode;
  onOverflow?: (value: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLDivElement>(null),
    pointer = useRef<HTMLSpanElement>(null),
    painted = useRef<Slide | null>(null);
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
  const scope =
    agentHighlight &&
    JSON.stringify([slide.id, agentHighlight.agent, agentHighlight.sessionId]);
  const lastTarget = useRef<{ scope: string; block: string } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    pointer.current?.removeAttribute("data-glide");
  }, [scale]);
  // Stay outside the rendered/exportable page. Point into the block from
  // its outer edge so the icon won't sit between two columns of text.
  function placePointer(page: HTMLElement) {
    const node = pointer.current;
    if (!node || painted.current !== slide) return;
    const target = agentHighlight?.blockId
      ? page.querySelector("[data-agent-highlight]")
      : page;
    const base = page.getBoundingClientRect();
    const box = target?.getBoundingClientRect();
    node.hidden =
      !box ||
      !base.width ||
      !base.height ||
      box.top >= base.bottom ||
      box.left >= base.right;
    if (!box || node.hidden) {
      node.removeAttribute("data-glide");
      return;
    }
    const left = box.left - base.left < base.right - box.right;
    const x = ((left ? box.left : box.right) - base.left) / base.width;
    const y = (box.top - base.top) / base.height;
    node.style.left = `clamp(16px, ${x * 100}%, calc(100% - 16px))`;
    node.style.top = `clamp(0px, ${y * 100}%, calc(100% - 18px))`;
    node.classList.toggle("is-left", left);
  }
  function markAgentBlocks(page: HTMLElement) {
    const row = (id: string) =>
      page.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`);
    const block = agentHighlight?.blockId;
    const target = block ? row(block) : undefined;
    const previous = lastTarget.current;
    const changed = previous?.scope !== scope || previous?.block !== block;
    // Streaming replaces the page DOM. Pulse once per target, not once per chunk.
    for (const el of page.querySelectorAll("[data-agent-highlight]"))
      if (el !== target) el.removeAttribute("data-agent-highlight");
    if (target && (changed || !target.hasAttribute("data-agent-highlight")))
      target.dataset.agentHighlight = changed ? "enter" : "";
    if (changed && pointer.current) {
      pointer.current.toggleAttribute(
        "data-glide",
        Boolean(
          target &&
          previous &&
          previous.scope === scope &&
          !pointer.current.hidden,
        ),
      );
    }
    lastTarget.current =
      scope && block && target ? { scope, block } : undefined;
    for (const el of page.querySelectorAll("[data-agent-updated]"))
      el.removeAttribute("data-agent-updated");
    for (const id of agentUpdated ?? [])
      row(id)?.setAttribute("data-agent-updated", "");
  }
  useLayoutEffect(() => {
    if (!scope) lastTarget.current = undefined;
    const page = paper.current?.querySelector<HTMLElement>(".zmd-slides-page");
    if (page && painted.current === slide) {
      markAgentBlocks(page);
      placePointer(page);
    } else {
      painted.current = null;
      // Keep the cursor with the still-visible page until its replacement is ready.
      if (pointer.current && !pointer.current.style.left)
        pointer.current.hidden = true;
    }
  }, [agentHighlight, agentPointer, agentUpdated, slide, scale, scope]);
  const measure = (page: HTMLElement) => {
    const alive = () => page.isConnected && paper.current?.contains(page);
    if (!alive()) return;
    painted.current = slide;
    markAgentBlocks(page);
    const refresh = () => {
      if (!alive()) return;
      placePointer(page);
      onOverflow?.(slideOverflows(page));
    };
    refresh();
    for (const img of page.querySelectorAll("img"))
      if (!img.complete) img.addEventListener("load", refresh, { once: true });
    void document.fonts?.ready.then(refresh);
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
            const field = sourceField(block, target, row);
            if (block.type === "heading")
              field.text = slideHeading(slide, block.text);
            onField({ ...field, block });
          }}
        >
          <Page deck={deck} slide={slide} onReady={measure} />
          {children}
        </div>
        {agentHighlight && agentPointer && agentPointer !== "none" && (
          <span
            key={scope}
            ref={pointer}
            className="ss-agent-pointer"
            aria-hidden="true"
            onTransitionEnd={({ currentTarget }) => {
              // A new target can change one axis while the other is finishing.
              if (!currentTarget.getAnimations().length)
                currentTarget.removeAttribute("data-glide");
            }}
          >
            <AgentPointerIcon pointer={agentPointer} />
          </span>
        )}
      </div>
    </div>
  );
}
// Page replaces its rendered DOM on each edit. Keep the focused textarea
// alive and reattach only its geometry to the corresponding rendered field.
function followField(node: HTMLTextAreaElement, field: EditField) {
  const paper = node.closest(".ss-paper")!;
  const mount = paper.querySelector(".ss-page-mount")!;
  let anchor: HTMLElement | null | undefined;
  const measure = () => {
    if (!anchor) return;
    const base = paper.getBoundingClientRect();
    const scale = base.width / 1280;
    if (!scale) return;
    const rect = anchor.getBoundingClientRect();
    const x = (rect.left - base.left) / scale;
    const y = (rect.top - base.top) / scale;
    const style = getComputedStyle(anchor);
    const line =
      parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 24;
    // Some heading fonts extend beyond the line box. Avoid scrolling the
    // first line out of view when the caret moves to the next line.
    const height = Math.max(rect.height / scale, line, anchor.scrollHeight);
    Object.assign(node.style, {
      left: x + "px",
      top: y + "px",
      width: Math.min(1280 - x, Math.ceil(rect.width / scale)) + "px",
      height: Math.min(720 - y, Math.ceil(height)) + "px",
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      textDecoration: style.textDecoration,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      textAlign: style.textAlign,
      textWrapStyle: style.textWrapStyle,
      overflowWrap: style.overflowWrap,
      padding: style.padding,
      ...slideTextColors(anchor),
    });
  };
  const resize = new ResizeObserver(measure);
  const bind = () => {
    resize.disconnect();
    const row = mount.querySelector<HTMLElement>(
      `[data-block-id="${CSS.escape(field.block.id)}"]`,
    );
    anchor = row && field.locate(row);
    if (!anchor) return;
    anchor.style.visibility = "hidden";
    if (!anchor.hasChildNodes()) anchor.style.minHeight = "1lh";
    measure();
    resize.observe(anchor);
  };
  bind();
  const observer = new MutationObserver(bind);
  observer.observe(mount, { childList: true });
  mount.addEventListener("load", measure, true);
  return () => {
    observer.disconnect();
    resize.disconnect();
    mount.removeEventListener("load", measure, true);
    if (anchor) {
      anchor.style.removeProperty("visibility");
      if (!anchor.hasChildNodes()) anchor.style.removeProperty("min-height");
    }
  };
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
    const stop = followField(node, field);
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
    return stop;
  }, [field]);
  return (
    <textarea
      data-slide-control
      className="ss-inline-input"
      ref={ref}
      value={value}
      aria-label={slidesWebMessages(locale).editContent}
      onChange={(e) => onChange(e.target.value)}
      onBlur={close}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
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
