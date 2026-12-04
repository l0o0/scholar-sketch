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
import { lm, slidesWebMessages } from "./locale";
import {
  IconCopy,
  IconMore,
  IconTrash,
} from "../../whiteboard/src/whiteboard/icons";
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
  const [menu, setMenu] = useState<(MenuAnchor & { id: string }) | null>(null);
  const menuId = useId();
  const menuLabel = lm(
    locale,
    "Slide actions",
    "页面操作",
    "Действия со слайдом",
  );
  useLayoutEffect(() => {
    if (menu && !menu.trigger.isConnected) setMenu(null);
  }, [menu, deck.slides, editable]);
  useEffect(() => {
    nav.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, grid]);
  const ops = [
    { action: "new", label: msg.addSlide, icon: <SlideIcon name="addPage" /> },
    {
      action: "copy",
      label: lm(locale, "Duplicate slide", "复制此页", "Дублировать слайд"),
      icon: <IconCopy />,
    },
    {
      action: "split",
      label: lm(locale, "Split slide", "拆分为两页", "Разделить слайд"),
      icon: <SlideIcon name="split" />,
    },
    {
      action: "section",
      label: lm(locale, "Make section", "设为章节页", "Начать раздел"),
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
                        if (e.key !== "ArrowDown" && e.key !== "ArrowUp")
                          return;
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
      ))}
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
