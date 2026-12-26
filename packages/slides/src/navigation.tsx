import React, {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import { Page } from "./stage";
import { pageTitle } from "./editor-state";
import { slidesWebMessages } from "./locale";
import { IconCopy, IconMore, IconTrash } from "../../whiteboard/src/chrome";
import { MenuItem, MenuPanel, type MenuAnchor } from "./menu";
import { SlideIcon } from "./slide-icons";

export type PageAction =
  "new" | "copy" | "split" | "section" | "delete" | "earlier" | "later";
export function groupsFor(slides: Slide[]) {
  const groups: { title: string; pages: Slide[] }[] = [];
  const hasSections = slides.some(
    (slide, i) => i > 0 && slide.layout === "section",
  );
  slides.forEach((slide, i) => {
    if (
      !groups.length ||
      (hasSections && (i === 1 || slide.layout === "section"))
    )
      groups.push({
        title: i && slide.layout === "section" ? pageTitle(slide, "") : "",
        pages: [],
      });
    groups.at(-1)!.pages.push(slide);
  });
  return groups;
}
export const Thumbnail = memo(function Thumbnail({
  deck,
  slide,
}: {
  deck: SlideDeck;
  slide: Slide;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    const watch = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting);
      },
      { rootMargin: "100px" },
    );
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return (
    <ThumbnailFrame frameRef={ref}>
      {visible && <Page deck={deck} slide={slide} thumbnail delay={160} />}
    </ThumbnailFrame>
  );
});

export function ThumbnailFrame({
  children,
  frameRef,
}: {
  children: React.ReactNode;
  frameRef?: React.RefObject<HTMLSpanElement | null>;
}) {
  const local = useRef<HTMLSpanElement>(null);
  const ref = frameRef ?? local;
  const [width, setWidth] = useState(128);
  useLayoutEffect(() => {
    const resize = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    resize.observe(ref.current!);
    return () => resize.disconnect();
  }, [ref]);
  return (
    <span className="ss-thumb-frame" ref={ref} aria-hidden="true">
      <span
        className="ss-thumb-page"
        inert
        style={{ transform: `scale(${width / 1280})` }}
      >
        {children}
      </span>
    </span>
  );
}

function ThumbnailRail({
  dock,
  locale,
  addButton,
  grid,
  children,
}: {
  dock: "bottom" | "left";
  locale: string;
  addButton: React.ReactNode;
  grid: boolean;
  children: React.ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const vertical = dock === "left";
  const [edges, setEdges] = useState({
    overflow: false,
    start: true,
    end: true,
  });
  useLayoutEffect(() => {
    if (grid) return;
    const viewport = rail.current!;
    const bounds = frame.current!;
    function update() {
      const extent = vertical ? viewport.scrollHeight : viewport.scrollWidth;
      const size = vertical ? viewport.clientHeight : viewport.clientWidth;
      const position = vertical ? viewport.scrollTop : viewport.scrollLeft;
      // Measure against the full frame so the arrows cannot cause their own overflow.
      const overflow =
        extent > (vertical ? bounds.clientHeight : bounds.clientWidth) + 1;
      const start = position <= 1;
      const end = extent - size - position <= 1;
      setEdges((old) =>
        old.overflow === overflow && old.start === start && old.end === end
          ? old
          : { overflow, start, end },
      );
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bounds);
    observer.observe(viewport);
    observer.observe(list.current!);
    viewport.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", update);
    };
  }, [vertical, grid]);
  function scroll(previous: boolean) {
    if (previous ? edges.start : edges.end) return;
    const viewport = rail.current!;
    const distance =
      (previous ? -1 : 1) *
      (vertical ? viewport.clientHeight : viewport.clientWidth) *
      0.85;
    viewport.scrollBy({
      [vertical ? "top" : "left"]: distance,
      behavior: "auto",
    });
  }
  function scrollButton(previous: boolean) {
    if (grid || !edges.overflow) return null;
    const label = previous
      ? slidesWebMessages(locale).previousThumbnails
      : slidesWebMessages(locale).nextThumbnails;
    return (
      <button
        type="button"
        className="ss-rail-arrow zmd-editor-tool"
        title={label}
        aria-label={label}
        aria-controls={id}
        aria-disabled={previous ? edges.start : edges.end}
        onClick={() => scroll(previous)}
        onKeyDown={(event) => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          const backward = vertical ? "ArrowUp" : "ArrowLeft";
          const forward = vertical ? "ArrowDown" : "ArrowRight";
          if (event.key !== backward && event.key !== forward) return;
          event.preventDefault();
          scroll(event.key === backward);
        }}
      >
        <SlideIcon name={previous ? "previous" : "next"} />
      </button>
    );
  }
  return (
    <>
      <div className="ss-rail-window" ref={frame}>
        {scrollButton(true)}
        <div className={grid ? undefined : "ss-rail"} ref={rail} id={id}>
          <div className={grid ? undefined : "ss-rail-list"} ref={list}>
            {children}
          </div>
        </div>
        {scrollButton(false)}
      </div>
      {addButton}
    </>
  );
}

function DeckTitle({
  title,
  label,
  onChange,
  onBlur,
}: {
  title: string;
  label: string;
  onChange: (title: string) => void;
  onBlur: () => void;
}) {
  const [empty, setEmpty] = useState<string | null>(null);
  return (
    <input
      className="ss-deck-title"
      aria-label={label}
      title={label}
      maxLength={300}
      value={empty ?? title}
      onChange={(event) => {
        const value = event.currentTarget.value;
        setEmpty(value.trim() ? null : value);
        if (value.trim()) onChange(value);
      }}
      onBlur={() => {
        setEmpty(null);
        onBlur();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing)
          event.currentTarget.blur();
      }}
    />
  );
}

export function Navigation({
  deck,
  active,
  agentPageId,
  updatedPages,
  followPageId,
  dock,
  grid,
  locale,
  counts,
  editable,
  onSelect,
  onTitleChange,
  onTitleBlur,
  onReorder,
  onAction,
}: {
  deck: SlideDeck;
  active: string;
  agentPageId?: string;
  updatedPages?: ReadonlyMap<string, string[]>;
  followPageId?: string | null;
  dock: "bottom" | "left";
  grid: boolean;
  locale: string;
  counts: Map<string, number>;
  editable: boolean;
  onSelect: (id: string) => void;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  onReorder: (from: string, to: string) => void;
  onAction: (action: PageAction, id: string) => void;
}) {
  const nav = useRef<HTMLElement>(null),
    msg = slidesWebMessages(locale),
    dragging = useRef("");
  const [menu, setMenu] = useState<(MenuAnchor & { id: string }) | null>(null);
  const menuId = useId();
  const menuLabel = msg.slideActions;
  useLayoutEffect(() => {
    if (menu && !menu.trigger.isConnected) setMenu(null);
  }, [menu, deck.slides, editable]);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (
      grid ||
      (focused?.matches(".ss-thumb-pick") && nav.current?.contains(focused))
    ) {
      nav.current
        ?.querySelector<HTMLElement>('[aria-current="page"]')
        ?.focus({ preventScroll: true });
    }
  }, [active, grid]);
  useEffect(() => {
    nav.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
        behavior:
          active === followPageId &&
          !window.matchMedia("(prefers-reduced-motion: reduce)")?.matches
            ? "smooth"
            : "instant",
      });
  }, [active, grid, dock, followPageId]);
  const ops = [
    { action: "new", label: msg.addSlide, icon: <SlideIcon name="addPage" /> },
    {
      action: "copy",
      label: msg.duplicateSlide,
      icon: <IconCopy />,
    },
    {
      action: "split",
      label: msg.splitSlide,
      icon: <SlideIcon name="split" />,
    },
    {
      action: "section",
      label: msg.makeSection,
      icon: <SlideIcon name="section" />,
    },
    {
      action: "earlier",
      label: msg.moveEarlier,
      icon: <SlideIcon name="earlier" />,
    },
    { action: "later", label: msg.moveLater, icon: <SlideIcon name="later" /> },
    { action: "delete", label: msg.removeSlide, icon: <IconTrash /> },
  ] as const;
  const groups = groupsFor(deck.slides).map((group) => (
    <section key={group.pages[0].id} className="ss-pages-group">
      {group.title && <h2>{group.title}</h2>}
      <div className="ss-group-list">
        {group.pages.map((slide) => {
          const index = deck.slides.indexOf(slide),
            title = pageTitle(slide, msg.noTitle),
            n = counts.get(slide.id) || 0;
          return (
            <div
              key={slide.id}
              className="ss-thumb"
              data-agent-updated={updatedPages?.has(slide.id) ? "" : undefined}
              data-agent-page={slide.id === agentPageId ? "" : undefined}
              draggable={editable}
              onDragStart={(e) => {
                dragging.current = slide.id;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("application/x-scholar-slide", slide.id);
              }}
              onDragOver={(e) => {
                if (editable && dragging.current) e.preventDefault();
              }}
              onDrop={(e) => {
                if (editable && dragging.current) {
                  e.preventDefault();
                  onReorder(dragging.current, slide.id);
                }
                dragging.current = "";
              }}
              onDragEnd={() => {
                dragging.current = "";
              }}
              onContextMenu={(e) => {
                if (editable) {
                  e.preventDefault();
                  const trigger =
                    e.currentTarget.querySelector<HTMLButtonElement>(
                      ".ss-thumb-more",
                    )!;
                  setMenu({
                    id: slide.id,
                    trigger,
                    point: { x: e.clientX, y: e.clientY },
                  });
                }
              }}
            >
              <button
                type="button"
                className="ss-thumb-pick"
                aria-label={`${index + 1} · ${title}`}
                aria-current={slide.id === active ? "page" : undefined}
                onClick={() => onSelect(slide.id)}
              >
                <Thumbnail deck={deck} slide={slide} />
                <span className="ss-thumb-caption">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {grid && <strong>{title}</strong>}
                </span>
              </button>
              {n > 0 && (
                <span
                  className="ss-comment-count"
                  title={msg.unresolvedComments}
                >
                  {n}
                </span>
              )}
              {editable && (
                <button
                  type="button"
                  className="ss-thumb-more zmd-editor-tool"
                  title={menuLabel}
                  aria-label={menuLabel}
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === slide.id}
                  aria-controls={menu?.id === slide.id ? menuId : undefined}
                  onClick={(e) =>
                    setMenu(
                      menu?.id === slide.id
                        ? null
                        : { id: slide.id, trigger: e.currentTarget },
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                    e.preventDefault();
                    e.stopPropagation();
                    setMenu({
                      id: slide.id,
                      trigger: e.currentTarget,
                      last: e.key === "ArrowUp",
                    });
                  }}
                >
                  <IconMore />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  ));
  const addButton = editable && (
    <button
      type="button"
      className="ss-rail-add zmd-editor-tool"
      title={msg.addSlide}
      aria-label={msg.addSlide}
      onClick={() => onAction("new", active)}
    >
      <SlideIcon name="plus" />
    </button>
  );
  return (
    <nav
      ref={nav}
      className={grid ? "ss-grid" : "ss-rail-tools"}
      aria-label={msg.pages}
    >
      {grid &&
        (editable ? (
          <DeckTitle
            title={deck.title}
            label={msg.deckTitle}
            onChange={onTitleChange}
            onBlur={onTitleBlur}
          />
        ) : (
          <h1 className="ss-deck-title">{deck.title}</h1>
        ))}
      <ThumbnailRail
        dock={dock}
        locale={locale}
        grid={grid}
        addButton={addButton}
      >
        {groups}
      </ThumbnailRail>
      {editable && menu && (
        <MenuPanel
          anchor={menu}
          className="ss-page-menu"
          id={menuId}
          label={menuLabel}
          onClose={() => setMenu(null)}
        >
          {ops.map(({ action, label, icon }) => (
            <React.Fragment key={action}>
              {(action === "earlier" || action === "delete") && <hr />}
              <MenuItem
                icon={icon}
                disabled={
                  (action === "delete" && deck.slides.length === 1) ||
                  (action === "earlier" && deck.slides[0].id === menu.id) ||
                  (action === "later" && deck.slides.at(-1)?.id === menu.id)
                }
                onClick={() => onAction(action, menu.id)}
              >
                {label}
              </MenuItem>
            </React.Fragment>
          ))}
        </MenuPanel>
      )}
    </nav>
  );
}
