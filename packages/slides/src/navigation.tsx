import React, { memo, useEffect, useRef, useState } from "react";
import type { Slide, SlideDeck } from "../../../src/modules/slides/schema";
import { Page } from "./stage";
import { pageTitle } from "./editor-state";
import { lm, slidesWebMessages } from "./locale";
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
  const [visible, setVisible] = useState(false),
    [width, setWidth] = useState(128);
  useEffect(() => {
    const node = ref.current!;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          watch.disconnect();
        }
      },
      { rootMargin: "100px" },
    );
    watch.observe(node);
    const resize = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    resize.observe(node);
    return () => {
      watch.disconnect();
      resize.disconnect();
    };
  }, []);
  return (
    <span className="ss-thumb-frame" ref={ref} aria-hidden="true">
      <span
        className="ss-thumb-page"
        inert
        style={{ transform: `scale(${width / 1280})` }}
      >
        {visible && <Page deck={deck} slide={slide} thumbnail delay={160} />}
      </span>
    </span>
  );
});
export function Navigation({
  deck,
  active,
  grid,
  locale,
  counts,
  editable,
  onSelect,
  onReorder,
  onAction,
}: {
  deck: SlideDeck;
  active: string;
  grid: boolean;
  locale: string;
  counts: Map<string, number>;
  editable: boolean;
  onSelect: (id: string) => void;
  onReorder: (from: string, to: string) => void;
  onAction: (action: PageAction, id: string) => void;
}) {
  const nav = useRef<HTMLElement>(null),
    msg = slidesWebMessages(locale),
    dragging = useRef("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(
    null,
  );
  useEffect(() => {
    nav.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, grid]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [menu]);
  const ops: Record<PageAction, string> = {
    new: msg.addSlide,
    copy: lm(locale, "Duplicate slide", "复制此页", "Дублировать слайд"),
    split: lm(locale, "Split slide", "拆分为两页", "Разделить слайд"),
    section: lm(locale, "Make section", "设为章节页", "Начать раздел"),
    delete: msg.removeSlide,
    earlier: msg.moveEarlier,
    later: msg.moveLater,
  };
  return (
    <nav
      ref={nav}
      className={grid ? "ss-grid" : "ss-rail"}
      aria-label={msg.pages}
    >
      {groupsFor(deck.slides).map((group) => (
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
                  draggable={editable}
                  onDragStart={(e) => {
                    dragging.current = slide.id;
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData(
                      "application/x-scholar-slide",
                      slide.id,
                    );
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
                      setMenu({ id: slide.id, x: e.clientX, y: e.clientY });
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
                      title={lm(
                        locale,
                        "Unresolved comments",
                        "未解决评论",
                        "Открытые комментарии",
                      )}
                    >
                      {n}
                    </span>
                  )}
                  {editable && (
                    <button
                      className="ss-thumb-more"
                      title={lm(
                        locale,
                        "Slide actions",
                        "页面操作",
                        "Действия со слайдом",
                      )}
                      aria-label={lm(
                        locale,
                        "Slide actions",
                        "页面操作",
                        "Действия со слайдом",
                      )}
                      onClick={(e) => {
                        const b = e.currentTarget.getBoundingClientRect();
                        setMenu({ id: slide.id, x: b.left, y: b.top });
                      }}
                    >
                      ⋯
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {editable && menu && (
        <div
          role="menu"
          className="ss-page-menu"
          style={{
            left: Math.min(menu.x, window.innerWidth - 200),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - 260)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {(Object.keys(ops) as PageAction[]).map((op) => (
            <button
              key={op}
              role="menuitem"
              disabled={
                (op === "delete" && deck.slides.length === 1) ||
                (op === "earlier" && deck.slides[0].id === menu.id) ||
                (op === "later" && deck.slides.at(-1)?.id === menu.id)
              }
              onClick={() => {
                onAction(op, menu.id);
                setMenu(null);
              }}
            >
              {ops[op]}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
