import React, {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Slide, SlideBlock } from "../../../src/modules/slides/schema";
import { slideLayout } from "../../../src/modules/slides/styles";
import type { SlidesInitial, SlidesPort, SlidePin } from "./protocol";
import { lm, slidesWebMessages } from "./locale";
import {
  SlideEditorState,
  replaceSlide,
  sid,
  splitSlide,
} from "./editor-state";
import { InlineInput, PageContext, Stage, type EditField } from "./stage";
import { Navigation, type PageAction } from "./navigation";
import { Presenter, type ShowMode } from "./presenter";
import { FreeEditLayer } from "./free-edit";
import {
  IconArchive,
  IconCheck,
  IconExport,
  IconFile,
  IconImage,
  IconLayout,
  IconMore,
  IconPalette,
  IconPdf,
  IconProperties,
  IconRect,
  IconRedo,
  IconRefresh,
  IconSave,
  IconSelect,
  IconText,
  IconTextFile,
  IconUndo,
} from "../../whiteboard/src/whiteboard/icons";
import { MenuItem, SlideMenu } from "./menu";
import { SlideIcon } from "./slide-icons";
import { editorControlThemeCss } from "../../../src/ui/theme";
import "./editor.css";

const slideControlTheme = editorControlThemeCss(":root");

function Tool({
  ref,
  icon,
  label,
  pressed,
  onClick,
  children,
  disabled,
  className,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  icon: ReactNode;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      className={`zmd-editor-tool ${className ?? ""}`.trimEnd()}
      onClick={onClick}
    >
      {icon}
      {children}
    </button>
  );
}
function Pins({
  pins,
  select,
  compose,
  locale,
}: {
  pins: SlidePin[];
  select: (p: SlidePin) => void;
  compose: (point: { x: number; y: number }, blockId?: string) => void;
  locale: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [positions, setPositions] = useState<
      Record<string, { x: number; y: number }>
    >({});
  useEffect(() => {
    const host = ref.current!.parentElement!,
      content = host.querySelector(".ss-page-mount");
    if (!content) return;
    const measure = () => {
      const base = host.getBoundingClientRect(),
        scale = base.width / 1280;
      if (!scale) return;
      const records: Record<string, { x: number; y: number }> = {};
      for (const p of pins)
        if (!p.pin && p.blockId) {
          const row = content.querySelector<HTMLElement>(
            `[data-block-id="${CSS.escape(p.blockId)}"]`,
          );
          if (row) {
            const r = row.getBoundingClientRect();
            records[p.id] = {
              x: Math.max(12, (r.right - base.left) / scale - 12),
              y: Math.max(12, (r.top - base.top) / scale + 12),
            };
          }
        }
      setPositions(records);
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(content, { childList: true, subtree: true });
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    return () => {
      resize.disconnect();
      observer.disconnect();
    };
  }, [pins]);
  return (
    <div
      ref={ref}
      className="ss-pin-layer"
      data-slide-control
      onClick={(e) => {
        if ((e.target as Element).closest("button")) return;
        const box = e.currentTarget.getBoundingClientRect(),
          point = {
            x: Math.round(((e.clientX - box.left) * 1280) / box.width),
            y: Math.round(((e.clientY - box.top) * 720) / box.height),
          };
        let nearest: string | undefined,
          min = Infinity;
        for (const row of e.currentTarget.parentElement!.querySelectorAll<HTMLElement>(
          "[data-block-id]",
        )) {
          const r = row.getBoundingClientRect(),
            dist = Math.hypot(
              Math.max(r.left - e.clientX, 0, e.clientX - r.right),
              Math.max(r.top - e.clientY, 0, e.clientY - r.bottom),
            );
          if (dist < min) {
            nearest = row.dataset.blockId;
            min = dist;
          }
        }
        compose(point, nearest);
      }}
    >
      {pins.map((p, i) => {
        const point = p.pin ?? positions[p.id] ?? { x: 36 + 38 * i, y: 26 };
        return (
          <button
            key={p.id}
            style={{
              left: Math.min(1258, Math.max(12, point.x)),
              top: Math.min(696, Math.max(12, point.y)),
            }}
            title={lm(
              locale,
              "Open comment",
              "打开评论",
              "Открыть комментарий",
            )}
            onClick={() => select(p)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );
}
export function SlidesApp({
  initial,
  port,
}: {
  initial: SlidesInitial;
  port: SlidesPort;
}) {
  const [editor] = useState(() => new SlideEditorState(port, initial));
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [info, setInfo] = useState(initial),
    [active, setActive] = useState(
      initial.slideId ?? initial.deck.slides[0]?.id,
    );
  const [grid, setGrid] = useState(false),
    [notes, setNotes] = useState(false),
    [adjust, setAdjust] = useState(false),
    [review, setReview] = useState(false);
  const [show, setShow] = useState<ShowMode | null>(null),
    [railExpanded, setRailExpanded] = useState(false),
    [narrow, setNarrow] = useState(false);
  const [dock, setDock] = useState<"bottom" | "left">(
    initial.railDock ?? "bottom",
  );
  const [overflow, setOverflow] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<string | null>(null);
  const [located, setLocated] = useState<{
    slideId: string;
    blockId: string;
  } | null>(null);
  const [field, setField] = useState<EditField | null>(null),
    [fieldValue, setFieldValue] = useState("");
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null),
    [insertHost, setInsertHost] = useState<HTMLDivElement | null>(null);
  const [confirm, setConfirm] = useState<{
    prompt: string;
    label: string;
    run: () => void;
  } | null>(null);
  const confirmDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (confirm && !confirmDialog.current?.open)
      confirmDialog.current?.showModal();
  }, [confirm]);
  const root = useRef<HTMLElement>(null),
    workspace = useRef<HTMLDivElement>(null),
    adjustButton = useRef<HTMLButtonElement>(null),
    showButton = useRef<HTMLDivElement>(null),
    images = useRef(new Map<string, Promise<string>>());
  const activeRef = useRef(active);
  activeRef.current = active;
  const msg = slidesWebMessages(info.locale),
    t = (en: string, zh: string, ru: string) => lm(info.locale, en, zh, ru);
  const deck = editor.deck,
    slide = deck.slides.find((s) => s.id === active) ?? deck.slides[0],
    index = deck.slides.indexOf(slide),
    editable = info.editable;
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of info.pins)
      if (!p.resolved) out.set(p.slideId, (out.get(p.slideId) ?? 0) + 1);
    return out;
  }, [info.pins]);
  const pins = useMemo(
    () => info.pins.filter((p) => p.slideId === slide.id && !p.resolved),
    [info.pins, slide.id],
  );
  const options = useMemo(
    () => ({
      locale: info.locale,
      styleCss: preview ?? info.styleCss,
      citations: new Map(info.citations.map((c) => [c.id, c])),
      imageUrl: (asset: string) => {
        let cached = images.current.get(asset);
        if (!cached) {
          cached = port.request("image", { asset }).catch((e) => {
            images.current.delete(asset);
            throw e;
          });
          images.current.set(asset, cached);
        }
        return cached;
      },
      openLink: (href: string) =>
        void port.request("openLink", { href }).catch(fail),
    }),
    [port, info.locale, info.styleCss, info.citations, preview],
  );
  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
  }
  function run<T>(value: Promise<T>) {
    void value.catch(fail);
  }
  function end() {
    setField(null);
    editor.endGroup();
  }
  function select(id: string, leaveGrid = true) {
    if (!editor.deck.slides.some((s) => s.id === id)) return;
    end();
    setLocated(null);
    activeRef.current = id;
    setActive(id);
    if (leaveGrid) setGrid(false);
    setOverflow(false);
    run(port.request("select", { slideId: id }));
    if (review) run(port.request("review", { open: true, slideId: id }));
  }
  function selectIndex(i: number) {
    const page =
      editor.deck.slides[
        Math.max(0, Math.min(i, editor.deck.slides.length - 1))
      ];
    if (page) select(page.id);
  }
  function next(delta: number) {
    selectIndex(index + delta);
  }
  function saveSlide(nextPage: Slide, key?: string) {
    if (editable && editor.deck.slides.some((s) => s.id === nextPage.id))
      editor.commit(replaceSlide(editor.deck, nextPage), key);
  }
  function closeAdjust() {
    setAdjust(false);
    adjustButton.current?.focus({ preventScroll: true });
  }
  function toggleReview(value: boolean) {
    end();
    if (value) {
      setGrid(false);
      setAdjust(false);
    }
    setReview(value);
    run(port.request("review", { open: value, slideId: slide.id }));
  }
  function startShow(mode: ShowMode) {
    end();
    if (review) toggleReview(false);
    setShow(mode);
    if (mode === "show") {
      void port.request("fullscreen", { open: true }).catch((error) => {
        setShow(null);
        fail(error);
      });
    }
  }
  function exitShow() {
    setShow(null);
    run(port.request("fullscreen", { open: false }));
    requestAnimationFrame(() =>
      showButton.current?.querySelector("button")?.focus(),
    );
  }
  function pageOp(action: PageAction, id: string, confirmed = false) {
    if (!editable) return;
    const current = editor.deck,
      i = current.slides.findIndex((s) => s.id === id);
    if (i < 0) return;
    const slides = [...current.slides],
      s = slides[i];
    let chosen = id;
    switch (action) {
      case "new": {
        const fresh: Slide = {
          id: sid(),
          layout: "content",
          blocks: [{ id: sid(), type: "heading", text: msg.newSlide }],
        };
        slides.splice(i + 1, 0, fresh);
        chosen = fresh.id;
        break;
      }
      case "copy": {
        const copy = { ...s, id: sid() };
        slides.splice(i + 1, 0, copy);
        chosen = copy.id;
        break;
      }
      case "split": {
        const pair = splitSlide(s);
        slides.splice(i, 1, ...pair);
        chosen = pair[1].id;
        break;
      }
      case "section":
        slides[i] = { ...s, layout: "section" };
        break;
      case "delete":
        if (slides.length <= 1) return;
        if (!confirmed) {
          setConfirm({
            prompt: msg.removeSlideQuestion,
            label: msg.removeSlide,
            run: () => pageOp("delete", id, true),
          });
          return;
        }
        slides.splice(i, 1);
        chosen = slides[Math.min(i, slides.length - 1)].id;
        break;
      case "earlier":
      case "later": {
        const j = i + (action === "earlier" ? -1 : 1);
        if (j < 0 || j >= slides.length) return;
        [slides[i], slides[j]] = [slides[j], slides[i]];
        break;
      }
    }
    editor.commit({ ...current, slides });
    select(chosen, !grid);
  }
  function reorder(from: string, to: string) {
    if (!editable || from === to) return;
    const slides = [...editor.deck.slides],
      i = slides.findIndex((s) => s.id === from),
      j = slides.findIndex((s) => s.id === to);
    if (i < 0 || j < 0) return;
    slides.splice(j, 0, slides.splice(i, 1)[0]);
    editor.commit({ ...editor.deck, slides });
  }
  async function insert(kind: "heading" | "text" | "math" | "table" | "image") {
    const pageId = slide.id;
    let block: SlideBlock;
    if (kind === "image") {
      const result = await port.request("insertImage", {});
      if (!result) return;
      images.current.set(result.asset, Promise.resolve(result.url));
      block = {
        id: sid(),
        type: "image",
        asset: result.asset,
        caption: msg.caption,
      };
    } else {
      const table = t(
        "| Measure | Value |\n| --- | ---: |\n| A | 1 |",
        "| 指标 | 数值 |\n| --- | ---: |\n| A | 1 |",
        "| Показатель | Значение |\n| --- | ---: |\n| A | 1 |",
      );
      block = {
        id: sid(),
        type: kind === "heading" ? "heading" : "text",
        text:
          kind === "math"
            ? "$$\nx = y\n$$"
            : kind === "table"
              ? table
              : kind === "heading"
                ? msg.heading
                : t("Text", "正文", "Текст"),
      };
    }
    const target = editor.deck.slides.find((s) => s.id === pageId);
    if (!target || activeRef.current !== pageId) return;
    saveSlide({ ...target, blocks: [...target.blocks, block] });
  }
  function copyDraft() {
    run(port.request("exportDraft", { deck: editor.deck }));
  }
  const hadFullscreen = useRef(false);
  useEffect(() => {
    editor.activate();
    const unsub = editor.subscribe(refresh),
      flush = port.onFlush(editor.flush);
    const off = port.subscribe((e) => {
      if (e.type === "snapshot") {
        if (!editor.reset(e.initial, e.expectedEditRev)) return;
        setInfo(e.initial);
        setDock(e.initial.railDock ?? "bottom");
        end();
        setPreview(null);
        setError("");
        images.current.clear();
        setActive(
          e.initial.slideId ??
            (e.initial.deck.slides.some((s) => s.id === activeRef.current)
              ? activeRef.current
              : e.initial.deck.slides[0].id),
        );
      }
      if (e.type === "reviewClosed") setReview(false);
      if (e.type === "exitShow") {
        setShow(null);
        requestAnimationFrame(() =>
          showButton.current?.querySelector("button")?.focus(),
        );
      }
      if (e.type === "goTo") {
        setLocated(
          e.blockId ? { slideId: e.slideId, blockId: e.blockId } : null,
        );
        end();
        setGrid(false);
        setActive(e.slideId);
      }
      if (e.type === "style") {
        setInfo((v) => ({ ...v, styleCss: e.css, themes: e.themes }));
      }
      if (e.type === "sync") {
        setInfo((v) => ({ ...v, syncStatus: e.status }));
      }
      if (e.type === "citations") {
        setInfo((v) => ({
          ...v,
          citations: [
            ...new Map(
              [...v.citations, ...e.citations].map((c) => [c.id, c]),
            ).values(),
          ],
        }));
      }
      if (e.type === "pins") {
        setInfo((v) => ({ ...v, pins: e.pins }));
      }
      if (e.type === "external") {
        editor.external(e.revision, e.changedPages);
      }
    });
    return () => {
      unsub();
      flush();
      off();
      editor.dispose();
    };
  }, [editor, port]);
  useEffect(() => {
    const fs = () => {
      if (hadFullscreen.current && !document.fullscreenElement) exitShow();
      hadFullscreen.current = !!document.fullscreenElement;
    };
    document.addEventListener("fullscreenchange", fs);
    return () => {
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);
  useEffect(() => {
    const node = workspace.current;
    if (!node) return;
    // Docking changes the stage dimensions, but not the available workspace.
    const o = new ResizeObserver(([e]) =>
      setNarrow(
        e.contentRect.width < (notes ? 820 : 700) || e.contentRect.height < 320,
      ),
    );
    o.observe(node);
    return () => o.disconnect();
  }, [grid, show, notes]);
  useEffect(() => {
    if (!editor.deck.slides.some((s) => s.id === active))
      setActive(editor.deck.slides[0].id);
  }, [deck, active, editor]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (editor.locked || confirm || show || e.defaultPrevented || e.altKey)
        return;
      const target = e.target instanceof Element ? e.target : null;
      const typing = target?.closest(
        "input,textarea,[contenteditable=true],select",
      );
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        run(editor.flush());
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "z" &&
        editable &&
        !typing
      ) {
        e.preventDefault();
        end();
        if (e.shiftKey) editor.redo();
        else editor.undo();
        return;
      }
      if (target && panelHost?.contains(target)) {
        if (e.key === "Escape" && !typing) {
          e.preventDefault();
          closeAdjust();
        }
        return;
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        typing ||
        target?.closest(".ss-rail-arrow") ||
        (target?.closest("button,summary,[role=menuitem]") && e.key === " ")
      )
        return;
      if (e.key === "Escape") {
        if (grid) setGrid(false);
        else if (review) toggleReview(false);
        else setAdjust(false);
        return;
      }
      if (e.key.toLowerCase() === "o" || e.key.toLowerCase() === "g") {
        e.preventDefault();
        end();
        setGrid((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "n") {
        setNotes((v) => !v);
        return;
      }
      if (["ArrowRight", "PageDown", " ", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        next(1);
      } else if (["ArrowLeft", "PageUp", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        next(-1);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        selectIndex(e.key === "Home" ? 0 : deck.slides.length - 1);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useEffect(() => {
    if (!located || grid || show) return;
    const mount = workspace.current?.querySelector(".ss-stage .ss-page-mount");
    if (!mount) return;
    function locate() {
      const row = mount?.querySelector<HTMLElement>(
        `[data-slide-id="${CSS.escape(located!.slideId)}"] [data-block-id="${CSS.escape(located!.blockId)}"]`,
      );
      if (!row) return false;
      row.focus({ preventScroll: true });
      row.dataset.located = "";
      return true;
    }
    if (locate()) return;
    const observer = new MutationObserver(() => {
      if (locate()) observer.disconnect();
    });
    observer.observe(mount, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, [located, grid, show]);
  const status = editable
    ? (
        {
          saved: msg.saved,
          dirty: msg.pending,
          saving: msg.saving,
          failed: msg.saveError,
          external: msg.conflict,
        } as const
      )[editor.status]
    : msg.readOnly;
  const railVisible = !narrow || railExpanded;
  const currentReview =
    (editor.changedPages.includes(slide.id) ||
      info.visualReviewSlideIds?.includes(slide.id)) &&
    (slide.positioning === "free" || !!slide.overlays?.length);
  const otherDock = dock === "bottom" ? "left" : "bottom";
  const targetDock = railVisible ? otherDock : dock;
  const dockLabel = railVisible
    ? targetDock === "left"
      ? t("Dock slides left", "缩略图停靠左侧", "Миниатюры слева")
      : t("Dock slides below", "缩略图停靠底部", "Миниатюры снизу")
    : t("Show thumbnails", "展开缩略图", "Показать миниатюры");
  function switchRail() {
    if (!railVisible) {
      setRailExpanded(true);
      return;
    }
    run(
      port
        .request("setRailDock", { dock: targetDock })
        .then(() => setDock(targetDock)),
    );
  }
  const navigation = (
    <Navigation
      dock={dock}
      deck={deck}
      active={slide.id}
      counts={counts}
      grid={grid}
      locale={info.locale}
      editable={editable}
      onSelect={(id) => select(id)}
      onReorder={reorder}
      onAction={pageOp}
    />
  );
  return (
    <PageContext.Provider value={options}>
      <main
        className="ss-app"
        ref={root}
        data-dock={dock}
        lang={info.locale}
        aria-busy={editor.locked}
        onClickCapture={(e) => {
          if (editor.locked) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <style>{slideControlTheme}</style>
        <style>{slideLayout}</style>
        {show ? (
          <Presenter
            mode={show}
            slide={slide}
            deck={deck}
            locale={info.locale}
            next={next}
            select={selectIndex}
            exit={exitShow}
            overview={() => {
              exitShow();
              setGrid(true);
            }}
          />
        ) : (
          <>
            <header className="ss-toolbar">
              <div className="ss-tool-group ss-view-tools">
                <Tool
                  label={msg.single}
                  icon={<IconRect />}
                  pressed={!grid}
                  onClick={() => setGrid(false)}
                />
                <Tool
                  label={msg.grid}
                  icon={<IconLayout />}
                  pressed={grid}
                  onClick={() => {
                    end();
                    setGrid(true);
                  }}
                />
              </div>
              <div className="ss-tool-group">
                <Tool
                  icon={<IconSelect />}
                  label={t("Select", "选择", "Выбрать")}
                  pressed={!review}
                  onClick={() => {
                    toggleReview(false);
                    setGrid(false);
                  }}
                />
                <Tool
                  icon={<SlideIcon name="comment" />}
                  label={t("Comments", "评论", "Комментарии")}
                  pressed={review}
                  onClick={() => toggleReview(!review)}
                />
                {editable && (
                  <>
                    <SlideMenu
                      icon={<IconText />}
                      label={t("Insert", "插入", "Вставить")}
                    >
                      {(
                        [
                          [
                            "heading",
                            msg.heading,
                            <SlideIcon name="heading" />,
                          ],
                          ["text", t("Text", "正文", "Текст"), <IconText />],
                          [
                            "math",
                            t("Equation", "公式", "Формула"),
                            <SlideIcon name="math" />,
                          ],
                          [
                            "table",
                            t("Table", "表格", "Таблица"),
                            <SlideIcon name="table" />,
                          ],
                          [
                            "image",
                            t("Image", "图片", "Изображение"),
                            <IconImage />,
                          ],
                        ] as const
                      ).map(([kind, label, icon]) => (
                        <MenuItem
                          key={kind}
                          icon={icon}
                          onClick={() => {
                            if (grid) setGrid(false);
                            run(insert(kind));
                          }}
                        >
                          {label}
                        </MenuItem>
                      ))}
                      <hr />
                      <MenuItem
                        icon={<SlideIcon name="addPage" />}
                        onClick={() => pageOp("new", slide.id)}
                      >
                        {msg.addSlide}
                      </MenuItem>
                    </SlideMenu>
                    <div className="ss-free-tools" ref={setInsertHost} />
                    <Tool
                      ref={adjustButton}
                      icon={<IconProperties />}
                      label={t("Adjust", "调整", "Настройка")}
                      pressed={adjust}
                      onClick={() => {
                        if (review) toggleReview(false);
                        setGrid(false);
                        setAdjust((v) => !v);
                      }}
                    />
                  </>
                )}
              </div>
              <div className="ss-pager">
                <Tool
                  icon={<SlideIcon name="previous" />}
                  label={msg.previous}
                  disabled={!index}
                  onClick={() => next(-1)}
                />
                <span>
                  {String(index + 1).padStart(2, "0")} /{" "}
                  {String(deck.slides.length).padStart(2, "0")}
                </span>
                <Tool
                  icon={<SlideIcon name="next" />}
                  label={msg.next}
                  disabled={index === deck.slides.length - 1}
                  onClick={() => next(1)}
                />
              </div>
              <div className="ss-tool-group ss-actions">
                <SlideMenu
                  icon={<IconPalette />}
                  label={t("Theme", "主题", "Тема")}
                >
                  {info.themes.map((theme) => (
                    <MenuItem
                      key={theme.id}
                      icon={<IconPalette />}
                      checked={options.styleCss === theme.css}
                      onClick={() => {
                        setPreview(theme.css);
                        run(port.request("previewTheme", { css: theme.css }));
                      }}
                    >
                      {theme.name}
                    </MenuItem>
                  ))}
                  <hr />
                  <MenuItem
                    icon={<SlideIcon name="close" />}
                    disabled={preview === null}
                    onClick={() => {
                      setPreview(null);
                      run(port.request("previewTheme", { css: null }));
                    }}
                  >
                    {t("End preview", "结束试用", "Завершить просмотр")}
                  </MenuItem>
                  {editable && (
                    <>
                      <MenuItem
                        icon={<IconCheck />}
                        disabled={editor.locked || !preview}
                        onClick={() => {
                          const preset = info.themes.find(
                            (s) => s.css === preview,
                          );
                          if (!preset) return;
                          run(
                            editor.revisionAction(async () => {
                              await port.request("theme", {
                                action: "apply",
                                presetId: preset.id,
                              });
                              setPreview(null);
                            }),
                          );
                        }}
                      >
                        {t(
                          "Apply to deck",
                          "应用到此演示文稿",
                          "Применить к презентации",
                        )}
                      </MenuItem>
                      <MenuItem
                        icon={<IconRefresh />}
                        disabled={editor.locked || !deck.style}
                        onClick={() => {
                          run(
                            editor.revisionAction(async () => {
                              await port.request("theme", { action: "unbind" });
                              setPreview(null);
                            }),
                          );
                        }}
                      >
                        {t(
                          "Use local default",
                          "跟随本机默认",
                          "Использовать локальную тему",
                        )}
                      </MenuItem>
                    </>
                  )}
                  <MenuItem
                    icon={<IconSave />}
                    disabled={!deck.style}
                    onClick={() =>
                      run(port.request("theme", { action: "saveLocal" }))
                    }
                  >
                    {t(
                      "Save as local preset…",
                      "另存为本机预设…",
                      "Сохранить локальную тему…",
                    )}
                  </MenuItem>
                </SlideMenu>
                <SlideMenu
                  icon={<IconExport />}
                  label={t("Export", "导出", "Экспорт")}
                >
                  {(
                    [
                      ["pdf", "PDF…", <IconPdf />],
                      [
                        "png",
                        t(
                          "Export all slides as PNG…",
                          "导出每页 PNG…",
                          "Все слайды в PNG…",
                        ),
                        <IconImage />,
                      ],
                      [
                        "package",
                        t(
                          "Slide package…",
                          "演示文稿包…",
                          "Пакет презентации…",
                        ),
                        <IconArchive />,
                      ],
                      [
                        "attachPdf",
                        t(
                          "Attach PDF to item…",
                          "将 PDF 附加到条目…",
                          "Прикрепить PDF к записи…",
                        ),
                        <IconFile />,
                      ],
                    ] as const
                  )
                    .filter(
                      ([format]) => format !== "attachPdf" || info.canAttachPdf,
                    )
                    .map(([format, label, icon]) => (
                      <MenuItem
                        key={format}
                        icon={icon}
                        onClick={() =>
                          run(
                            editor.flush().then(() =>
                              port.request("export", {
                                format,
                                styleCss: options.styleCss,
                              }),
                            ),
                          )
                        }
                      >
                        {label}
                      </MenuItem>
                    ))}
                </SlideMenu>
                <SlideMenu icon={<IconCheck />} label={status}>
                  <span role="status">{status}</span>
                  {info.syncStatus && (
                    <MenuItem
                      icon={<IconRefresh />}
                      onClick={() =>
                        run(editor.flush().then(() => port.request("sync", {})))
                      }
                    >
                      {info.syncStatus === "pending"
                        ? t(
                            "Sync pending · Sync now",
                            "待同步 · 立即同步",
                            "Ожидает синхронизации · Синхронизировать",
                          )
                        : t(
                            "Synced · Sync now",
                            "已同步 · 立即同步",
                            "Синхронизировано · Синхронизировать",
                          )}
                    </MenuItem>
                  )}
                  {editable && (
                    <>
                      <MenuItem
                        icon={<IconSave />}
                        onClick={() => run(editor.flush())}
                      >
                        {msg.save}
                      </MenuItem>
                      <MenuItem
                        icon={<IconUndo />}
                        disabled={!editor.canUndo}
                        onClick={() => {
                          end();
                          editor.undo();
                        }}
                      >
                        {t("Undo", "撤销", "Отменить")}
                      </MenuItem>
                      <MenuItem
                        icon={<IconRedo />}
                        disabled={!editor.canRedo}
                        onClick={() => {
                          end();
                          editor.redo();
                        }}
                      >
                        {t("Redo", "重做", "Повторить")}
                      </MenuItem>
                    </>
                  )}
                </SlideMenu>
                <SlideMenu
                  icon={<IconMore />}
                  iconOnly
                  label={t("More", "更多", "Ещё")}
                >
                  <MenuItem
                    icon={<IconTextFile />}
                    checked={notes}
                    checkRole="menuitemcheckbox"
                    onClick={() => {
                      setGrid(false);
                      setNotes((v) => !v);
                    }}
                  >
                    {msg.notes}
                  </MenuItem>
                  <MenuItem
                    icon={<SlideIcon name="speaker" />}
                    onClick={() => startShow("presenter")}
                  >
                    {t("Presenter view", "演讲者模式", "Режим докладчика")}
                  </MenuItem>
                  <hr />
                  <MenuItem
                    icon={<SlideIcon name="history" />}
                    onClick={() =>
                      run(
                        editor.revisionAction(() =>
                          port.request("history", {}),
                        ),
                      )
                    }
                  >
                    {t("Revision history", "修订历史", "История версий")}
                  </MenuItem>
                </SlideMenu>
                <div ref={showButton}>
                  <Tool
                    icon={<SlideIcon name="present" />}
                    label={msg.present}
                    className="ss-primary"
                    onClick={() => startShow("show")}
                  >
                    <span className="ss-tool-label">{msg.present}</span>
                  </Tool>
                </div>
              </div>
            </header>
            {(error ||
              editor.status === "external" ||
              editor.status === "failed" ||
              info.issue ||
              info.styleIssue ||
              currentReview) && (
              <div className="ss-alert" role="status">
                <span>
                  {error ||
                    (editor.status === "external" || editor.status === "failed"
                      ? status
                      : info.issue
                        ? t(
                            "This deck has unavailable content.",
                            "此演示文稿有不可用的内容。",
                            "Часть содержимого недоступна.",
                          )
                        : info.styleIssue
                          ? t(
                              "The theme could not be loaded.",
                              "无法加载主题。",
                              "Не удалось загрузить тему.",
                            )
                          : t(
                              "The slide text changed. Check annotations and positions.",
                              "本页正文已由外部更新，请核对标注与位置。",
                              "Текст слайда изменён. Проверьте расположение объектов.",
                            ))}
                </span>
                {(editor.dirty || editor.status === "external") && (
                  <button onClick={copyDraft}>{msg.copy}</button>
                )}
                {editor.status === "failed" && (
                  <button onClick={() => run(editor.flush())}>
                    {msg.save}
                  </button>
                )}
                {editor.status === "external" && (
                  <button
                    onClick={() => {
                      setConfirm({
                        prompt: t(
                          "Replace the displayed version with the latest revision?",
                          "载入最新修订并替换当前显示的版本？",
                          "Заменить отображаемую версию последней редакцией?",
                        ),
                        label: msg.reload,
                        run: () =>
                          run(
                            editor.revisionAction(
                              () => port.request("reload", {}),
                              false,
                            ),
                          ),
                      });
                    }}
                  >
                    {msg.reload}
                  </button>
                )}
                {error && (
                  <button aria-label={msg.close} onClick={() => setError("")}>
                    ×
                  </button>
                )}
              </div>
            )}
            <div
              ref={workspace}
              inert={editor.locked}
              className={`ss-workspace ${grid ? "overview" : ""}`}
            >
              <div className="ss-work" hidden={grid}>
                <div className="ss-stage-row">
                  <div
                    className={`ss-stage-area ${overflow && editable ? "ss-overflow" : ""}`}
                  >
                    <Stage
                      deck={deck}
                      slide={slide}
                      interactive={editable && !review}
                      onOverflow={setOverflow}
                      onField={(f) => {
                        setField(f);
                        setFieldValue(f.text);
                      }}
                    >
                      {editable && !review && !grid && (
                        <FreeEditLayer
                          key={slide.id}
                          locale={info.locale}
                          slide={slide}
                          onChange={saveSlide}
                          panelHost={adjust ? panelHost : null}
                          onClosePanel={closeAdjust}
                          insertHost={insertHost}
                          pickImage={async () => {
                            const r = await port.request("insertImage", {});
                            if (r)
                              images.current.set(
                                r.asset,
                                Promise.resolve(r.url),
                              );
                            return r;
                          }}
                          pickCitation={(kind) =>
                            port.request("pickCitation", { kind })
                          }
                        />
                      )}
                      {field && !review && (
                        <InlineInput
                          field={field}
                          value={fieldValue}
                          close={end}
                          locale={info.locale}
                          onChange={(value) => {
                            setFieldValue(value);
                            const text = field.prefix + value + field.suffix;
                            saveSlide(
                              {
                                ...slide,
                                blocks: slide.blocks.map((b) =>
                                  b.id !== field.block.id
                                    ? b
                                    : b.type === "image"
                                      ? { ...b, caption: text }
                                      : { ...b, text },
                                ),
                              },
                              field.block.id,
                            );
                          }}
                        />
                      )}
                      {review && (
                        <Pins
                          pins={pins}
                          locale={info.locale}
                          select={(p) =>
                            run(
                              port.request("review", {
                                open: true,
                                slideId: slide.id,
                                blockId: p.blockId,
                                pin: p.pin,
                                threadId: p.id,
                              }),
                            )
                          }
                          compose={(pin, blockId) =>
                            run(
                              editor.flush().then(() =>
                                port.request("review", {
                                  open: true,
                                  slideId: slide.id,
                                  blockId,
                                  pin,
                                  compose: editable,
                                }),
                              ),
                            )
                          }
                        />
                      )}
                    </Stage>
                    {overflow && editable && (
                      <button
                        className="ss-overflow-note"
                        onClick={() => pageOp("split", slide.id)}
                      >
                        {t(
                          "Content overflow · Split slide",
                          "内容超限 · 拆页",
                          "Переполнение · Разделить слайд",
                        )}
                      </button>
                    )}
                  </div>
                  {adjust && !review && (
                    <aside className="ss-adjust" ref={setPanelHost} />
                  )}
                </div>
                {notes && (
                  <label className="ss-notes">
                    <span>{msg.notes}</span>
                    <textarea
                      aria-label={msg.notes}
                      readOnly={!editable}
                      value={slide.notes ?? ""}
                      onBlur={() => editor.endGroup()}
                      onChange={(e) =>
                        saveSlide(
                          { ...slide, notes: e.target.value },
                          "notes-" + slide.id,
                        )
                      }
                    />
                  </label>
                )}
              </div>
              {grid ? (
                navigation
              ) : (
                <div
                  className={`ss-rail-dock${railVisible ? "" : " is-collapsed"}`}
                >
                  <button
                    type="button"
                    className="ss-dock zmd-editor-tool"
                    onClick={switchRail}
                    title={dockLabel}
                    aria-label={dockLabel}
                  >
                    <SlideIcon
                      name={targetDock === "left" ? "panel" : "rail"}
                    />
                  </button>
                  {railVisible && navigation}
                </div>
              )}
            </div>
          </>
        )}
        {confirm && (
          <dialog
            ref={confirmDialog}
            className="ss-confirm zmd-editor-dialog"
            aria-label={confirm.label}
            onClose={() => setConfirm(null)}
          >
            <p>{confirm.prompt}</p>
            <footer>
              <button autoFocus onClick={() => confirmDialog.current?.close()}>
                {t("Cancel", "取消", "Отмена")}
              </button>
              <button
                data-primary
                onClick={() => {
                  confirmDialog.current?.close();
                  confirm.run();
                }}
              >
                {confirm.label}
              </button>
            </footer>
          </dialog>
        )}
      </main>
    </PageContext.Provider>
  );
}
