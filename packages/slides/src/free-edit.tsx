import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ColorPicker } from "../../whiteboard/src/chrome/ColorPicker";
import { colorPalette } from "../../whiteboard/src/chrome/color";
import { useFloatingStyleBar } from "../../whiteboard/src/chrome/FloatingStyleBar";
import { StyleMenu, StyleOption } from "../../whiteboard/src/chrome/StyleMenu";
import {
  IconArrow,
  IconBold,
  IconBringToFront,
  IconEllipse,
  IconImage,
  IconItem,
  IconLine,
  IconOpacity,
  IconQuote,
  IconRect,
  IconSendToBack,
  IconStrokePreview,
  IconStrokeWeight,
  IconText,
  IconTrash,
} from "../../whiteboard/src/whiteboard/icons";
import { MenuItem, SlideMenu } from "./menu";
import { sid } from "./editor-state";
import { slideTextColors } from "./stage";
import type {
  Slide,
  SlideLayout,
  SlideOverlay,
  OverlayStyle,
} from "../../../src/modules/slides/schema";
import { lm } from "./locale";
import {
  PAGE_H,
  PAGE_W,
  dragBox,
  handles,
  moveElement,
  namedLayers,
  overlayBox,
  reorder,
  toFree,
  toLayout,
  type Box,
  type Handle,
} from "./free-geometry";
import "./free-edit.css";

export interface FreeEditProps {
  slide: Slide;
  onChange(next: Slide, group?: string): void;
  locale: string;
  panelHost?: HTMLElement | null;
  insertHost?: HTMLElement | null;
  pickImage(): Promise<{ asset: string; caption?: string } | null>;
  pickCitation(
    kind: "citation-card" | "excerpt-card",
  ): Promise<{ citationKey: string; excerpt?: string; href?: string } | null>;
}

const selector = "[data-block-id],[data-overlay-id]";
const nameOf = (el: Element) =>
  el.getAttribute("data-overlay-id") ?? el.getAttribute("data-block-id");
type Tool = SlideOverlay["type"] | "double-arrow" | "excerpt-card";
type ItemType = Tool | Slide["blocks"][number]["type"];
type Labels = readonly [string, string, string];
const types: Record<ItemType, Labels> = {
  rect: ["Rectangle", "矩形", "Прямоугольник"],
  ellipse: ["Ellipse", "椭圆", "Эллипс"],
  line: ["Line", "直线", "Линия"],
  arrow: ["Arrow", "箭头", "Стрелка"],
  "double-arrow": ["Double arrow", "双向箭头", "Двойная стрелка"],
  text: ["Text", "文本", "Текст"],
  image: ["Image", "图片", "Изображение"],
  "citation-card": ["Citation", "文献卡", "Карточка источника"],
  "excerpt-card": ["PDF excerpt", "PDF 摘录卡", "Цитата из PDF"],
  heading: ["Heading", "标题", "Заголовок"],
};
const insertTools = [
  ["text", <IconText />],
  ["rect", <IconRect />],
  ["ellipse", <IconEllipse />],
  ["line", <IconLine />],
  ["arrow", <IconArrow />],
  ["double-arrow", <IconStrokePreview start end />],
  ["image", <IconImage />],
  ["citation-card", <IconItem />],
  ["excerpt-card", <IconQuote />],
] as const;

function FloatingElementToolbar(props: {
  getAnchor: () => DOMRect | undefined;
  scaledPaper?: Element | null;
  focusSelection: () => void;
  label: string;
  children: ReactNode;
}) {
  const { barRef, position } = useFloatingStyleBar({
    left: 0,
    top: 0,
    getAnchor: props.getAnchor,
    anchorResizeTarget: props.scaledPaper,
  });
  return (
    <div
      ref={barRef}
      className="zmd-board-style-bar is-selection slides-free-tools"
      style={position}
      role="toolbar"
      aria-label={props.label}
      data-slide-control
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          (event.target as Element).closest("[role=dialog]")
        )
          return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          props.focusSelection();
          return;
        }
        if (
          ![
            "ArrowLeft",
            "ArrowRight",
            "ArrowUp",
            "ArrowDown",
            "Home",
            "End",
          ].includes(event.key)
        )
          return;
        event.stopPropagation();
        if (
          (event.target as Element).closest("select") ||
          ["ArrowUp", "ArrowDown"].includes(event.key)
        )
          return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "button:not(:disabled), select:not(:disabled)",
          ),
        ).filter((control) => !control.closest("[role=dialog]"));
        const index = controls.indexOf(event.target as HTMLElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? controls.length - 1
              : (index +
                  (event.key === "ArrowLeft" ? -1 : 1) +
                  controls.length) %
                controls.length;
        event.preventDefault();
        controls[next]?.focus();
      }}
    >
      {props.children}
    </div>
  );
}

function ElementColorControl(props: {
  target: "color" | "stroke" | "fill";
  inline?: boolean;
  value?: string;
  defaultColor: string;
  t: (...labels: Labels) => string;
  onChange: (color?: string, group?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const colorGesture = useRef<string | undefined>(undefined);
  const { target, t } = props;
  const value = props.value ?? props.defaultColor;
  const title =
    target === "fill"
      ? t("Fill", "填充", "Заливка")
      : target === "stroke"
        ? t("Stroke color", "线条颜色", "Цвет линии")
        : t("Text color", "文字颜色", "Цвет текста");
  const swatch = (
    <span
      aria-hidden="true"
      className={`zmd-board-color-swatch slides-free-color-sample is-${target}${value === "transparent" ? " is-transparent" : ""}`}
      style={
        target === "stroke"
          ? { borderColor: value }
          : { backgroundColor: value }
      }
    />
  );
  const icon =
    target === "color" ? (
      <span aria-hidden="true" className="slides-free-color-letter">
        A{swatch}
      </span>
    ) : (
      swatch
    );
  const picker = (
    <ColorPicker
      compact
      title={title}
      labels={{
        commonColors: t("Common colors", "常用颜色", "Основные цвета"),
        transparent: t("Transparent", "透明", "Прозрачно"),
        resetColor: t("Reset color", "恢复默认颜色", "Сбросить цвет"),
        customColor: t("Custom color", "自定义颜色", "Свой цвет"),
        opacity: t("Opacity", "不透明度", "Непрозрачность"),
      }}
      color={value}
      defaultColor={props.defaultColor}
      presets={colorPalette(target === "fill")}
      allowTransparent={target === "fill"}
      onChange={(color) => {
        colorGesture.current ??= sid();
        props.onChange(color, colorGesture.current);
      }}
      onChangeEnd={() => {
        colorGesture.current = undefined;
      }}
      onReset={() => props.onChange(undefined)}
    />
  );
  if (props.inline)
    return (
      <details
        className="slides-free-panel-color"
        onToggle={() => {
          colorGesture.current = undefined;
        }}
      >
        <summary className="zmd-editor-tool">
          {icon}
          {title}
        </summary>
        {picker}
      </details>
    );
  return (
    <StyleMenu
      label={title}
      kind="color"
      colorTarget={target}
      open={open}
      onOpenChange={(next) => {
        colorGesture.current = undefined;
        setOpen(next);
      }}
      icon={icon}
    >
      {picker}
    </StyleMenu>
  );
}
const layoutNames: Record<SlideLayout, Labels> = {
  title: ["Title", "封面", "Титульный"],
  section: ["Section", "章节", "Раздел"],
  content: ["Content", "正文", "Содержание"],
  statement: ["Statement", "论点", "Тезис"],
  fact: ["Key figure", "关键指标", "Показатель"],
  "two-column": ["Two columns", "双栏", "Две колонки"],
  "image-left": ["Image left", "左图右文", "Изображение слева"],
  "image-right": ["Image right", "左文右图", "Изображение справа"],
  quote: ["Quotation", "引言", "Цитата"],
  blank: ["Blank", "空白", "Пустой"],
};
function stageBoxes(root: HTMLElement) {
  const bounds = root.getBoundingClientRect();
  const sx = bounds.width / PAGE_W,
    sy = bounds.height / PAGE_H;
  const boxes: Record<string, Box> = {};
  if (!sx || !sy) return boxes;
  for (const el of root.querySelectorAll(selector)) {
    const id = nameOf(el);
    if (!id || el.closest(".slides-free-layer")) continue;
    const box = el.getBoundingClientRect();
    if (!box.width && !box.height) continue;
    const x = Math.max(
      0,
      Math.min(PAGE_W - 1, Math.round((box.x - bounds.x) / sx)),
    );
    const y = Math.max(
      0,
      Math.min(PAGE_H - 1, Math.round((box.y - bounds.y) / sy)),
    );
    boxes[id] = {
      x,
      y,
      width: Math.max(1, Math.min(PAGE_W - x, Math.round(box.width / sx))),
      height: Math.max(1, Math.min(PAGE_H - y, Math.round(box.height / sy))),
    };
  }
  return boxes;
}
function elementFor(root: HTMLElement, id: string) {
  return Array.from(
    root.querySelectorAll<HTMLElement | SVGElement>(selector),
  ).find((el) => nameOf(el) === id);
}
function currentBox(slide: Slide, id: string, boxes: Record<string, Box>) {
  const overlay = slide.overlays?.find((o) => o.id === id);
  if (overlay) {
    const box = overlayBox(overlay);
    if (!("from" in overlay) && overlay.height === undefined && boxes[id])
      box.height = boxes[id].height;
    return box;
  }
  return boxes[id];
}
function editable(target: Element | null) {
  return target?.closest(
    "input,textarea,select,button,a[href],[contenteditable=true]",
  );
}
interface Drag {
  id: string;
  pointer: number;
  handle: Handle;
  startX: number;
  startY: number;
  base: Box;
  boxes: Record<string, Box>;
  scale: number;
  margins: { x: number; y: number };
  slide: Slide;
  moved: boolean;
  preview?: ReturnType<typeof dragBox>;
  element?: HTMLElement | SVGElement;
  previous?: { translate: string; scale: string; transformOrigin: string };
}

export function FreeEditLayer(props: FreeEditProps) {
  const layer = useRef<HTMLDivElement>(null);
  const outline = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const drag = useRef<Drag | null>(null);
  const [selected, setSelected] = useState<string>();
  const selection = useRef(selected);
  selection.current = selected;
  const [bounds, setBounds] = useState<Box>();
  const [textSurface, setTextSurface] =
    useState<ReturnType<typeof slideTextColors>>();
  const [textEditor, setTextEditor] = useState<string>();
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [error, setError] = useState("");
  const [strokeMenu, setStrokeMenu] = useState(false);
  const { slide, onChange, panelHost, insertHost, locale } = props;
  const t = (en: string, zh: string, ru: string) => lm(locale, en, zh, ru);
  const selectedOverlay = slide.overlays?.find((o) => o.id === selected);
  const selectedBlock = slide.blocks.find((o) => o.id === selected);
  const placement = selectedBlock && slide.placements?.[selectedBlock.id];
  const style =
    selectedOverlay && "style" in selectedOverlay
      ? selectedOverlay.style
      : undefined;
  const layers = namedLayers(slide);
  function boxes() {
    const root = layer.current?.parentElement;
    return root ? stageBoxes(root) : {};
  }
  function release(g: Drag) {
    if (g.element && g.previous) Object.assign(g.element.style, g.previous);
    drag.current = null;
    setGuides({});
  }
  function commit(next: Slide, group?: string) {
    setError("");
    try {
      onChange(next, group);
    } catch (e) {
      setError(String(e));
    }
  }
  function remove() {
    if (!selected) return;
    if (selectedOverlay)
      commit({
        ...slide,
        overlays: slide.overlays?.filter((o) => o.id !== selected),
      });
    else if (selectedBlock) {
      const placements = { ...slide.placements };
      delete placements[selected];
      commit({
        ...slide,
        blocks: slide.blocks.filter((b) => b.id !== selected),
        ...(slide.placements ? { placements } : {}),
      });
    }
    setSelected(undefined);
  }
  function updateStyle(patch: OverlayStyle, group?: string) {
    if (!selected) return;
    if (
      selectedOverlay &&
      "x" in selectedOverlay &&
      (selectedOverlay.type === "image" ||
        selectedOverlay.type === "citation-card")
    )
      return;
    if (selectedOverlay) {
      commit(
        {
          ...slide,
          overlays: slide.overlays?.map((o) =>
            o.id === selected ? { ...o, style: { ...style, ...patch } } : o,
          ),
        },
        group,
      );
    } else {
      const next = toFree(slide, boxes());
      const current = next.placements?.[selected];
      if (current)
        commit(
          {
            ...next,
            placements: {
              ...next.placements,
              [selected]: { ...current, ...patch },
            },
          },
          group,
        );
    }
  }
  function changeOrder(id: string, at: number) {
    const ids = layers.map((l) => l.id).filter((k) => k !== id);
    ids.splice(at, 0, id);
    commit(reorder(slide, ids, boxes()));
  }
  async function insert(tool: Tool) {
    setError("");
    const id = sid();
    const owner = layer.current;
    let data: SlideOverlay;
    const at = {
      x: Math.min(330, 174 + ((slide.overlays?.length ?? 0) % 8) * 18),
      y: Math.min(270, 132 + ((slide.overlays?.length ?? 0) % 8) * 18),
    };
    try {
      if (tool === "image") {
        const value = await props.pickImage();
        if (!value) return;
        data = {
          id,
          type: "image",
          ...at,
          width: 400,
          height: 256,
          asset: value.asset,
          ...(value.caption ? { caption: value.caption } : {}),
        };
      } else if (tool === "citation-card" || tool === "excerpt-card") {
        const value = await props.pickCitation(tool);
        if (!value) return;
        data = { id, type: "citation-card", ...at, width: 420, ...value };
      } else if (tool === "text") {
        data = {
          id,
          type: tool,
          ...at,
          width: 320,
          text: t("Text", "文本", "Текст"),
        };
      } else if (
        tool === "line" ||
        tool === "arrow" ||
        tool === "double-arrow"
      ) {
        data = {
          id,
          type: tool === "double-arrow" ? "arrow" : tool,
          from: at,
          to: { x: at.x + 180, y: at.y + 60 },
          ...(tool === "double-arrow" ? { double: true } : {}),
          style: { stroke: "#b73e35", strokeWidth: 3 },
        };
      } else {
        data = {
          id,
          type: tool,
          ...at,
          width: 240,
          height: 130,
          style: { fill: "transparent", stroke: "#b73e35", strokeWidth: 3 },
        };
      }
      if (
        !owner ||
        layer.current !== owner ||
        latest.current.slide.id !== slide.id
      )
        return;
      const current = latest.current;
      current.onChange({
        ...current.slide,
        overlays: [...(current.slide.overlays ?? []), data],
      });
      setSelected(id);
      if (tool === "text") setTextEditor(id);
    } catch (e) {
      if (owner === layer.current && latest.current.slide.id === slide.id)
        setError(String(e));
    }
  }
  useEffect(() => {
    setSelected(undefined);
    setTextEditor(undefined);
    setError("");
  }, [slide.id]);
  useLayoutEffect(() => {
    const root = layer.current?.parentElement;
    if (!root || !selected) {
      setBounds(undefined);
      return;
    }
    const measure = () => {
      if (drag.current?.moved) return;
      const element = elementFor(root, selected);
      const text = element?.matches('[data-overlay-type="text"]')
        ? element
        : element?.matches(
              '[data-block-type="heading"], [data-block-type="text"]',
            )
          ? element.firstElementChild
          : null;
      const surface = text ? slideTextColors(text) : undefined;
      setTextSurface((previous) =>
        previous?.color === surface?.color &&
        previous?.backgroundColor === surface?.backgroundColor
          ? previous
          : surface,
      );
      const box = currentBox(slide, selected, stageBoxes(root));
      setBounds((prev) =>
        prev &&
        box &&
        prev.x === box.x &&
        prev.y === box.y &&
        prev.width === box.width &&
        prev.height === box.height
          ? prev
          : box,
      );
    };
    measure();
    const observer = new MutationObserver((records) => {
      if (records.some((r) => !layer.current?.contains(r.target))) measure();
    });
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    root.addEventListener("load", measure, true);
    return () => {
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener("load", measure, true);
    };
  }, [slide, selected]);
  useEffect(() => {
    const root = layer.current?.parentElement;
    if (!root) return;
    const doc = root.ownerDocument;
    const win = doc.defaultView!;
    let swallowClick = false;
    function down(e: PointerEvent) {
      if (e.button !== 0 || !e.isPrimary) return;
      const target = e.target as Element;
      if (editable(target) && !target.closest("a[href]")) return;
      const handle = target.closest<HTMLElement>("[data-resize]")?.dataset
        .resize as Handle | undefined;
      const id = handle
        ? selection.current
        : nameOf(target.closest(selector) ?? target);
      if (!id) {
        setSelected(undefined);
        setTextEditor(undefined);
        return;
      }
      const current = latest.current.slide;
      const measured = stageBoxes(root!);
      const base = currentBox(current, id, measured);
      if (!base) return;
      const page = root!.querySelector(".zmd-slides-page");
      const css = page && win.getComputedStyle(page);
      const scale = root!.getBoundingClientRect().width / PAGE_W;
      drag.current = {
        id,
        pointer: e.pointerId,
        handle: handle ?? "move",
        base,
        startX: e.clientX,
        startY: e.clientY,
        scale,
        boxes: measured,
        margins: {
          x: parseFloat(css?.paddingLeft ?? "72"),
          y: parseFloat(css?.paddingTop ?? "52"),
        },
        moved: false,
        slide: current,
        element: elementFor(root!, id),
      };
      setSelected(id);
      if (handle) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    function move(e: PointerEvent) {
      const g = drag.current;
      if (!g || e.pointerId !== g.pointer) return;
      if (g.slide !== latest.current.slide) {
        release(g);
        return;
      }
      const dx = e.clientX - g.startX,
        dy = e.clientY - g.startY;
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      e.preventDefault();
      if (!g.moved) {
        g.moved = true;
        layer.current?.focus({ preventScroll: true });
        doc.getSelection()?.removeAllRanges();
        if (g.element)
          g.previous = {
            translate: g.element.style.translate,
            scale: g.element.style.scale,
            transformOrigin: g.element.style.transformOrigin,
          };
        root!.setPointerCapture(e.pointerId);
      }
      const others = Object.entries(g.boxes)
        .filter(([id]) => id !== g.id)
        .map(([, b]) => b);
      const next = dragBox(
        g.base,
        g.handle,
        dx / g.scale,
        dy / g.scale,
        others,
        e.altKey ? 0 : 5 / g.scale,
        g.margins,
      );
      g.preview = next;
      const b = next.box;
      if (g.element) {
        g.element.style.translate = `${b.x - g.base.x}px ${b.y - g.base.y}px`;
        g.element.style.transformOrigin =
          g.element.namespaceURI === "http://www.w3.org/2000/svg"
            ? `${g.base.x}px ${g.base.y}px`
            : "0 0";
        g.element.style.scale = `${g.base.width ? b.width / g.base.width : 1} ${g.base.height ? b.height / g.base.height : 1}`;
      }
      setBounds(b);
      setGuides({ x: next.guideX, y: next.guideY });
    }
    function end(e: PointerEvent) {
      const g = drag.current;
      if (!g || e.pointerId !== g.pointer) return;
      release(g);
      if (root!.hasPointerCapture(e.pointerId))
        root!.releasePointerCapture(e.pointerId);
      if (!g.moved) return;
      swallowClick = true;
      const state = latest.current;
      if (e.type === "pointerup" && g.preview && g.slide === state.slide) {
        try {
          state.onChange(moveElement(g.slide, g.id, g.preview.box, g.boxes));
        } catch (err) {
          setError(String(err));
          setBounds(g.base);
        }
      } else setBounds(g.base);
    }
    function click(e: MouseEvent) {
      if (swallowClick) {
        swallowClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const el = (e.target as Element).closest("[data-overlay-id]");
      const id = el && nameOf(el);
      if (
        id &&
        latest.current.slide.overlays?.some(
          (o) => o.id === id && o.type === "text",
        )
      ) {
        setSelected(id);
        setTextEditor(id);
        e.stopPropagation();
      } else if (id) layer.current?.focus({ preventScroll: true });
    }
    const resetClick = () => {
      swallowClick = false;
    };
    function key(e: KeyboardEvent) {
      const id = selection.current;
      if (
        !id ||
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        editable(e.target as Element)
      )
        return;
      const dir: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      if (e.key === "Escape") {
        setSelected(undefined);
        e.stopPropagation();
        return;
      }
      const d = dir[e.key];
      if (!d) return;
      const current = latest.current;
      const measured = stageBoxes(root!);
      const b = currentBox(current.slide, id, measured);
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 8 : 1;
      const result = dragBox(b, "move", d[0] * step, d[1] * step, [], 0);
      current.onChange(moveElement(current.slide, id, result.box, measured));
    }
    const preventNativeDrag = (event: DragEvent) => {
      if (drag.current && (event.target as Element).closest(selector))
        event.preventDefault();
    };
    root.addEventListener("dragstart", preventNativeDrag);
    root.addEventListener("pointerdown", resetClick, true);
    root.addEventListener("pointerdown", down, true);
    win.addEventListener("pointermove", move, { passive: false });
    win.addEventListener("pointerup", end, true);
    win.addEventListener("pointercancel", end, true);
    root.addEventListener("click", click, true);
    root.addEventListener("keydown", key, true);
    return () => {
      if (drag.current) release(drag.current);
      root.removeEventListener("dragstart", preventNativeDrag);
      root.removeEventListener("pointerdown", resetClick, true);
      root.removeEventListener("pointerdown", down, true);
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", end, true);
      win.removeEventListener("pointercancel", end, true);
      root.removeEventListener("click", click, true);
      root.removeEventListener("keydown", key, true);
    };
  }, [slide.id]);
  const hasText =
    selectedOverlay?.type === "text" ||
    (selectedBlock && selectedBlock.type !== "image");
  const hasStroke =
    selectedOverlay &&
    ["rect", "ellipse", "line", "arrow"].includes(selectedOverlay.type);
  function flipArrow(axis: "x" | "y") {
    if (!selectedOverlay || !("from" in selectedOverlay)) return;
    const arrow = selectedOverlay;
    commit({
      ...slide,
      overlays: slide.overlays?.map((o) =>
        o.id !== arrow.id
          ? o
          : {
              ...arrow,
              from: { ...arrow.from, [axis]: arrow.to[axis] },
              to: { ...arrow.to, [axis]: arrow.from[axis] },
            },
      ),
    });
  }
  const isTextEditing =
    selectedOverlay?.type === "text" && textEditor === selected;
  const editFont = placement?.fontSize ?? style?.fontSize ?? 28;
  const insertion = (
    <SlideMenu
      key={slide.id}
      icon={<IconRect />}
      label={t("Canvas elements", "画布元素", "Элементы холста")}
    >
      {insertTools.map(([type, icon]) => (
        <MenuItem key={type} icon={icon} onClick={() => void insert(type)}>
          {t(...types[type])}
        </MenuItem>
      ))}
    </SlideMenu>
  );
  const panel = (
    <aside
      className="slides-free-panel"
      aria-label={t("Adjust", "调整", "Настроить")}
    >
      <label>
        {t("Layout", "版式", "Макет")}
        <select
          value={slide.layout}
          onChange={(e) =>
            commit({
              ...toLayout(slide),
              layout: e.target.value as SlideLayout,
            })
          }
        >
          {Object.entries(layoutNames).map(([id, label]) => (
            <option key={id} value={id}>
              {t(...label)}
            </option>
          ))}
        </select>
      </label>
      <div
        role="group"
        className="slides-free-switch"
        aria-label={t("Positioning", "摆放", "Размещение")}
      >
        <button
          aria-pressed={slide.positioning !== "free"}
          onClick={() => {
            if (slide.positioning === "free") commit(toLayout(slide));
          }}
        >
          {t("Automatic", "版式", "Авто")}
        </button>
        <button
          aria-pressed={slide.positioning === "free"}
          onClick={() => {
            if (slide.positioning !== "free") commit(toFree(slide, boxes()));
          }}
        >
          {t("Free", "自由", "Свободно")}
        </button>
      </div>
      {!insertHost && insertion}
      {selectedOverlay && "from" in selectedOverlay && (
        <div className="slides-free-switch">
          <button onClick={() => flipArrow("x")}>
            {t("Flip horizontally", "水平翻转", "По горизонтали")}
          </button>
          <button onClick={() => flipArrow("y")}>
            {t("Flip vertically", "垂直翻转", "По вертикали")}
          </button>
        </div>
      )}
      {(selectedOverlay?.type === "rect" ||
        selectedOverlay?.type === "ellipse") && (
        <ElementColorControl
          key={selected}
          inline
          target="fill"
          value={style?.fill}
          defaultColor="transparent"
          t={t}
          onChange={(fill, group) => updateStyle({ fill }, group)}
        />
      )}
      <h3>{t("Layers", "图层", "Слои")}</h3>
      <ol className="slides-free-layers">
        {layers
          .slice()
          .reverse()
          .map((entry, i) => (
            <li
              key={entry.id}
              draggable
              onDragStart={(e) =>
                e.dataTransfer.setData("application/x-slide-layer", entry.id)
              }
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/x-slide-layer"))
                  e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("application/x-slide-layer");
                if (id !== entry.id && layers.some((l) => l.id === id))
                  changeOrder(id, layers.length - i - 1);
              }}
            >
              <button
                aria-pressed={entry.id === selected}
                onClick={() => {
                  setSelected(entry.id);
                  layer.current?.focus({ preventScroll: true });
                }}
              >
                <span aria-hidden="true">⠿</span> {t(...types[entry.type])}
                {entry.text && " · " + entry.text.slice(0, 48)}
              </button>
            </li>
          ))}
      </ol>
    </aside>
  );
  const stage = layer.current?.closest<HTMLElement>(".ss-stage-area");
  const page =
    selected &&
    layer.current?.parentElement?.querySelector<HTMLElement>(
      ".zmd-slides-page",
    );
  const pageStyle = page && getComputedStyle(page);
  const bold = (placement?.fontWeight ?? style?.fontWeight) === 700;
  const muted = (placement?.opacity ?? style?.opacity) === 0.5;
  const toolbar = selected && bounds && (selectedOverlay || selectedBlock) && (
    <FloatingElementToolbar
      key={selected}
      getAnchor={() => outline.current?.getBoundingClientRect()}
      scaledPaper={layer.current?.closest(".ss-paper-space")}
      focusSelection={() => layer.current?.focus({ preventScroll: true })}
      label={t("Element format", "元素格式", "Формат элемента")}
    >
      {hasText && (
        <>
          <label className="zmd-board-style-group">
            <select
              value={editFont}
              title={t("Font size", "字号", "Размер шрифта")}
              aria-label={t("Font size", "字号", "Размер шрифта")}
              onChange={(e) => updateStyle({ fontSize: +e.target.value })}
            >
              {[...new Set([16, 20, 24, 28, 32, 40, 48, 64, 80, editFont])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n}>{n}</option>
                ))}
            </select>
          </label>
          <button
            type="button"
            title={t("Bold", "粗体", "Полужирный")}
            aria-label={t("Bold", "粗体", "Полужирный")}
            aria-pressed={bold}
            className={bold ? "is-active" : undefined}
            onClick={() => updateStyle({ fontWeight: bold ? 400 : 700 })}
          >
            <IconBold />
          </button>
        </>
      )}
      {(hasText || hasStroke) && (
        <>
          <ElementColorControl
            key={hasStroke ? "stroke" : "color"}
            target={hasStroke ? "stroke" : "color"}
            value={
              hasStroke
                ? style?.stroke
                : (style?.color ?? placement?.color ?? textSurface?.color)
            }
            defaultColor={
              (pageStyle &&
                pageStyle
                  .getPropertyValue(hasStroke ? "--accent" : "--ink")
                  .trim()) ||
              (hasStroke ? "#25549a" : "#242a35")
            }
            t={t}
            onChange={(value, group) =>
              updateStyle(
                hasStroke ? { stroke: value } : { color: value },
                group,
              )
            }
          />
          {hasStroke && (
            <StyleMenu
              label={t("Stroke width", "线宽", "Толщина линии")}
              icon={<IconStrokeWeight />}
              open={strokeMenu}
              onOpenChange={setStrokeMenu}
            >
              {([1, 2, 3, 4, 6, 8] as const).map((width) => (
                <StyleOption
                  key={width}
                  label={`${width} px`}
                  selected={(style?.strokeWidth ?? 3) === width}
                  onClick={() => updateStyle({ strokeWidth: width })}
                >
                  <IconStrokePreview width={width} />
                  {width} px
                </StyleOption>
              ))}
            </StyleMenu>
          )}
          {(selectedOverlay?.type === "rect" ||
            selectedOverlay?.type === "ellipse") && (
            <ElementColorControl
              target="fill"
              value={style?.fill}
              defaultColor="transparent"
              t={t}
              onChange={(fill, group) => updateStyle({ fill }, group)}
            />
          )}
          <button
            type="button"
            title={t("Mute", "弱化", "Приглушить")}
            aria-label={t("Mute", "弱化", "Приглушить")}
            aria-pressed={muted}
            className={muted ? "is-active" : undefined}
            onClick={() => updateStyle({ opacity: muted ? 1 : 0.5 })}
          >
            <IconOpacity />
          </button>
        </>
      )}
      <button
        type="button"
        title={t("Bring to front", "置于顶层", "На передний план")}
        aria-label={t("Bring to front", "置于顶层", "На передний план")}
        disabled={layers.at(-1)?.id === selected}
        onClick={() => changeOrder(selected, layers.length - 1)}
      >
        <IconBringToFront />
      </button>
      <button
        type="button"
        title={t("Send to back", "置于底层", "На задний план")}
        aria-label={t("Send to back", "置于底层", "На задний план")}
        disabled={layers[0]?.id === selected}
        onClick={() => changeOrder(selected, 0)}
      >
        <IconSendToBack />
      </button>
      <button
        type="button"
        title={t("Delete", "删除", "Удалить")}
        aria-label={t("Delete", "删除", "Удалить")}
        onClick={remove}
      >
        <IconTrash />
      </button>
    </FloatingElementToolbar>
  );
  return (
    <div
      ref={layer}
      tabIndex={-1}
      className="slides-free-layer"
      data-layer="edit"
    >
      {insertHost && createPortal(insertion, insertHost)}
      {panelHost && createPortal(panel, panelHost)}
      {selected && bounds && (
        <>
          <div
            ref={outline}
            className="slides-free-selection"
            aria-hidden="true"
            style={{
              left: bounds.x,
              top: bounds.y,
              width: bounds.width,
              height: bounds.height,
            }}
          >
            {handles.map((h) => (
              <span key={h} data-resize={h} className={"slides-handle " + h} />
            ))}
          </div>
          {stage && !drag.current?.moved && createPortal(toolbar, stage)}
          {isTextEditing && selectedOverlay?.type === "text" && page && (
            <textarea
              data-slide-control
              autoFocus
              className="slides-free-editor"
              aria-label={t("Edit text", "编辑文本", "Изменить текст")}
              style={{
                left: bounds.x,
                top: bounds.y,
                width: bounds.width,
                height: Math.max(50, bounds.height),
                fontSize: editFont,
                ...(textSurface ?? slideTextColors(page)),
              }}
              value={selectedOverlay.text}
              onFocus={(e) => e.target.select()}
              onChange={(e) =>
                commit({
                  ...slide,
                  overlays: slide.overlays?.map((o) =>
                    o.id === selected && o.type === "text"
                      ? { ...o, text: e.target.value }
                      : o,
                  ),
                })
              }
              onBlur={() => setTextEditor(undefined)}
              onKeyDown={(e) => {
                if (
                  e.key === "Escape" ||
                  (e.key === "Enter" && (e.ctrlKey || e.metaKey))
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  setTextEditor(undefined);
                  layer.current?.focus();
                }
              }}
            />
          )}
        </>
      )}
      {guides.x !== undefined && (
        <i className="slides-free-guide-x" style={{ left: guides.x }} />
      )}
      {guides.y !== undefined && (
        <i className="slides-free-guide-y" style={{ top: guides.y }} />
      )}
      {error && (
        <div role="alert" className="slides-free-error">
          {error}
        </div>
      )}
    </div>
  );
}
