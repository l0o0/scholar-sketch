import type { SlidesMessages } from "./locale";
import {
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { ElementFormat } from "./element-format";
import { ElementGeometry } from "./element-geometry";
import {
  IconBringToFront,
  IconSendToBack,
  IconTrash,
  useFloatingStyleBar,
} from "../../whiteboard/src/chrome";
import { elementNames } from "./insert-menu";
import { SlideIcon } from "./slide-icons";
import { slideTextColors } from "./stage";
import type {
  Slide,
  SlideLayout,
  SlideOverlay,
  OverlayStyle,
} from "../../../src/modules/slides/schema";
import { slidesWebMessages } from "./locale";
import { retainSlideSteps } from "../../../src/modules/slides/schema";
import { sid } from "./editor-state";
import { blockPlacement } from "../../../src/modules/slides/visuals";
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
  onSelectionChange?(active: boolean): void;
  locale: string;
  panelHost?: HTMLElement | null;
  onClosePanel(): void;
  insertOverlayRef: Ref<(overlay: SlideOverlay) => void>;
}

const selector = "[data-block-id],[data-overlay-id]";
const nameOf = (el: Element) =>
  el.getAttribute("data-overlay-id") ?? el.getAttribute("data-block-id");
type Labels = keyof SlidesMessages;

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

const layoutNames: Record<SlideLayout, Labels> = {
  title: "title",
  section: "section",
  content: "content",
  statement: "statement",
  fact: "keyFigure",
  "two-column": "columns",
  "image-left": "imageLeft",
  "image-right": "imageRight",
  quote: "quotation",
  blank: "blank",
};
function stageBoxes(root: HTMLElement) {
  const bounds = root.getBoundingClientRect();
  const sx = bounds.width / PAGE_W,
    sy = bounds.height / PAGE_H;
  const boxes: Record<string, Box> = Object.create(null);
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
  const placement = blockPlacement(slide.placements, id);
  const measured = boxes[id];
  if (!placement || !measured) return measured;
  return {
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height ?? measured.height,
  };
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
  captureTarget: HTMLElement;
  minimum: number;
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
  const onSelectionChange = props.onSelectionChange;
  useLayoutEffect(() => {
    onSelectionChange?.(!!selected);
    return () => onSelectionChange?.(false);
  }, [selected, onSelectionChange]);
  const selection = useRef(selected);
  selection.current = selected;
  const [bounds, setBounds] = useState<Box>();
  const [textSurface, setTextSurface] = useState<
    ReturnType<typeof slideTextColors> & {
      fontSize: number;
      fontWeight: number;
      fontFamily: string;
      lineHeight: string;
    }
  >();
  const [textEditor, setTextEditor] = useState<string>();
  const textGesture = useRef<string | undefined>(undefined);
  const columnGesture = useRef<string | undefined>(undefined);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [error, setError] = useState("");
  const { slide, panelHost, locale } = props;
  const msg = slidesWebMessages(locale);
  const selectedOverlay = slide.overlays?.find((o) => o.id === selected);
  const selectedBlock = slide.blocks.find((o) => o.id === selected);
  const placement =
    selectedBlock && blockPlacement(slide.placements, selectedBlock.id);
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
    if (g.captureTarget.hasPointerCapture(g.pointer))
      g.captureTarget.releasePointerCapture(g.pointer);
    drag.current = null;
    setGuides({});
  }
  function commit(next: Slide, group?: string) {
    setError("");
    try {
      latest.current.onChange(next, group);
    } catch (e) {
      setError(String(e));
    }
  }
  function remove() {
    const selected = selection.current;
    const slide = latest.current.slide;
    if (!selected) return;
    if (slide.overlays?.some((o) => o.id === selected)) {
      const overlays = slide.overlays?.filter((o) => o.id !== selected);
      commit({
        ...slide,
        overlays,
        steps: retainSlideSteps(slide.steps, {
          blocks: slide.blocks,
          overlays,
        }),
      });
    } else {
      const placements = { ...slide.placements };
      delete placements[selected];
      const blocks = slide.blocks.filter((b) => b.id !== selected);
      commit({
        ...slide,
        blocks,
        ...(slide.placements ? { placements } : {}),
        steps: retainSlideSteps(slide.steps, {
          blocks,
          overlays: slide.overlays,
        }),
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
  useImperativeHandle(
    props.insertOverlayRef,
    () => (overlay: SlideOverlay) => {
      const current = latest.current;
      current.onChange({
        ...current.slide,
        overlays: [...(current.slide.overlays ?? []), overlay],
      });
      setError("");
      setSelected(overlay.id);
      if (overlay.type === "text") setTextEditor(overlay.id);
      else layer.current?.focus({ preventScroll: true });
    },
    [],
  );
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
      const computed = text && getComputedStyle(text);
      const surface =
        text && computed
          ? {
              ...slideTextColors(text),
              fontSize: parseFloat(computed.fontSize) || 28,
              fontWeight: Number(computed.fontWeight) || 400,
              fontFamily: computed.fontFamily,
              lineHeight: computed.lineHeight,
            }
          : undefined;
      setTextSurface((previous) =>
        previous?.fontSize === surface?.fontSize &&
        previous?.fontWeight === surface?.fontWeight &&
        previous?.fontFamily === surface?.fontFamily &&
        previous?.lineHeight === surface?.lineHeight &&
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
    let nudgeGroup: string | undefined;
    const finishNudge = () => {
      nudgeGroup = undefined;
    };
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
        captureTarget: root!,
        minimum: current.overlays?.some((o) => o.id === id && "from" in o)
          ? 0
          : 8,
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
        g.minimum,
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
      const target = e.target as Element;
      if (editable(target)) return;
      const el = target.closest(selector);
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
      finishNudge();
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
        finishNudge();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        remove();
        finishNudge();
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
      if (result.box.x === b.x && result.box.y === b.y) return;
      nudgeGroup ??= sid();
      current.onChange(
        moveElement(current.slide, id, result.box, measured),
        nudgeGroup,
      );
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
    root.addEventListener("focusout", finishNudge);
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
      root.removeEventListener("focusout", finishNudge);
    };
  }, [slide.id]);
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
  const editFont =
    placement?.fontSize ??
    style?.fontSize ??
    (textSurface ? Math.round(textSurface.fontSize * 10) / 10 : 28);
  const stage = layer.current?.closest<HTMLElement>(".ss-stage-area");
  const page =
    selected &&
    layer.current?.parentElement?.querySelector<HTMLElement>(
      ".zmd-slides-page",
    );
  const pageStyle = page ? getComputedStyle(page) : undefined;
  const kind = selectedOverlay?.type ?? selectedBlock?.type;
  const formatProps = kind && {
    kind,
    textBox: selectedOverlay?.type === "text",
    style: placement ?? style ?? {},
    editFont,
    bold:
      (placement?.fontWeight ??
        style?.fontWeight ??
        textSurface?.fontWeight ??
        400) >= 600,
    textColor: textSurface?.color,
    ink: pageStyle?.getPropertyValue("--ink").trim() || "#242a35",
    accent: pageStyle?.getPropertyValue("--accent").trim() || "#25549a",
    updateStyle,
    msg,
  };
  const slideLabel = msg.single;
  const closeLabel = msg.closePropertiesPanel;
  const panel = (
    <aside className="slides-free-panel" aria-label={msg.adjust}>
      <header className="slides-panel-header">
        {selected && formatProps ? (
          <>
            <button
              type="button"
              className="slides-property-back"
              onClick={() => {
                setSelected(undefined);
                setTextEditor(undefined);
              }}
            >
              {slideLabel}
            </button>
            <span aria-hidden="true">/</span>
            <h3>{msg[elementNames[formatProps.kind]]}</h3>
          </>
        ) : (
          <h3>{slideLabel}</h3>
        )}
        <button
          type="button"
          className="zmd-editor-tool slides-panel-close"
          title={closeLabel}
          aria-label={closeLabel}
          onClick={props.onClosePanel}
        >
          <SlideIcon name="close" />
        </button>
      </header>
      {selected && formatProps ? (
        <section className="slides-properties" key={selected}>
          <ElementFormat {...formatProps} panel />
          {selectedOverlay && "from" in selectedOverlay && (
            <div className="slides-free-switch">
              <button onClick={() => flipArrow("x")}>
                {msg.flipHorizontally}
              </button>
              <button onClick={() => flipArrow("y")}>
                {msg.flipVertically}
              </button>
            </div>
          )}
          {bounds && (
            <ElementGeometry
              box={bounds}
              line={Boolean(selectedOverlay && "from" in selectedOverlay)}
              msg={msg}
              onChange={(box) =>
                commit(moveElement(slide, selected, box, boxes()))
              }
            />
          )}
          <label className="slides-build-step">
            {msg.buildStep}
            <select
              value={slide.steps?.[selected] ?? 0}
              onChange={(e) => {
                const steps = { ...slide.steps };
                const value = Number(e.target.value);
                if (value) steps[selected] = value;
                else delete steps[selected];
                commit({
                  ...slide,
                  steps: Object.keys(steps).length ? steps : undefined,
                });
              }}
            >
              <option value={0}>{msg.buildStepNone}</option>
              {Array.from({ length: 9 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        </section>
      ) : (
        <>
          <label>
            {msg.layout}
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
                  {msg[label]}
                </option>
              ))}
            </select>
          </label>
          {slide.positioning !== "free" &&
            ["two-column", "image-left", "image-right"].includes(
              slide.layout,
            ) && (
              <label className="slides-column-ratio">
                {msg.leftColumnWidth}
                <output>{Math.round((slide.columnRatio ?? 0.5) * 100)}%</output>
                <input
                  type="range"
                  min="28"
                  max="72"
                  step="1"
                  value={Math.round((slide.columnRatio ?? 0.5) * 100)}
                  aria-valuetext={
                    Math.round((slide.columnRatio ?? 0.5) * 100) + "%"
                  }
                  onChange={(e) => {
                    columnGesture.current ??= sid();
                    commit(
                      { ...slide, columnRatio: e.target.valueAsNumber / 100 },
                      columnGesture.current,
                    );
                  }}
                  onPointerUp={() => {
                    columnGesture.current = undefined;
                  }}
                  onKeyUp={() => {
                    columnGesture.current = undefined;
                  }}
                  onBlur={() => {
                    columnGesture.current = undefined;
                  }}
                />
              </label>
            )}
          <div
            role="group"
            className="slides-free-switch"
            aria-label={msg.positioning}
          >
            <button
              aria-pressed={slide.positioning !== "free"}
              onClick={() => {
                if (slide.positioning === "free") commit(toLayout(slide));
              }}
            >
              {msg.automatic}
            </button>
            <button
              aria-pressed={slide.positioning === "free"}
              onClick={() => {
                if (slide.positioning !== "free")
                  commit(toFree(slide, boxes()));
              }}
            >
              {msg.free}
            </button>
          </div>
        </>
      )}
      <h3>{msg.layers}</h3>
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
                <span aria-hidden="true">⠿</span>{" "}
                {msg[elementNames[entry.type]]}
                {entry.text && " · " + entry.text.slice(0, 48)}
              </button>
            </li>
          ))}
      </ol>
    </aside>
  );
  const toolbar = selected && bounds && formatProps && (
    <FloatingElementToolbar
      key={selected}
      getAnchor={() => outline.current?.getBoundingClientRect()}
      scaledPaper={layer.current?.closest(".ss-paper-space")}
      focusSelection={() => layer.current?.focus({ preventScroll: true })}
      label={msg.elementFormat}
    >
      <ElementFormat {...formatProps} />
      <button
        type="button"
        title={msg.bringToFront}
        aria-label={msg.bringToFront}
        disabled={layers.at(-1)?.id === selected}
        onClick={() => changeOrder(selected, layers.length - 1)}
      >
        <IconBringToFront />
      </button>
      <button
        type="button"
        title={msg.sendToBack}
        aria-label={msg.sendToBack}
        disabled={layers[0]?.id === selected}
        onClick={() => changeOrder(selected, 0)}
      >
        <IconSendToBack />
      </button>
      <button
        type="button"
        title={msg.delete}
        aria-label={msg.delete}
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
              aria-label={msg.editText}
              style={{
                left: bounds.x,
                top: bounds.y,
                width: bounds.width,
                height: bounds.height,
                fontSize: editFont,
                ...(textSurface ?? slideTextColors(page)),
              }}
              value={selectedOverlay.text}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                textGesture.current ??= sid();
                commit(
                  {
                    ...slide,
                    overlays: slide.overlays?.map((o) =>
                      o.id === selected && o.type === "text"
                        ? { ...o, text: e.target.value }
                        : o,
                    ),
                  },
                  textGesture.current,
                );
              }}
              onBlur={() => {
                textGesture.current = undefined;
                setTextEditor(undefined);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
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
