import type {
  Slide,
  SlideOverlay,
  SlidePlacement,
} from "../../../src/modules/slides/schema";

import { blockPlacement } from "../../../src/modules/slides/visuals";
import {
  SLIDE_WIDTH as PAGE_W,
  SLIDE_HEIGHT as PAGE_H,
} from "../../../src/modules/slides/styles";

export { PAGE_W, PAGE_H };
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Handle = "move" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export const handles: readonly Handle[] = [
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
  "nw",
];
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

export function overlayBox(overlay: SlideOverlay): Box {
  if ("from" in overlay) {
    return {
      x: Math.min(overlay.from.x, overlay.to.x),
      y: Math.min(overlay.from.y, overlay.to.y),
      width: Math.abs(overlay.to.x - overlay.from.x),
      height: Math.abs(overlay.to.y - overlay.from.y),
    };
  }
  return {
    x: overlay.x,
    y: overlay.y,
    width: overlay.width,
    height: overlay.height ?? 80,
  };
}

function resizedBox(
  box: Box,
  height: number | undefined,
  measured?: Box,
): SlidePlacement {
  if (height === undefined && box.height === measured?.height)
    return { x: box.x, y: box.y, width: box.width };
  return box;
}

function moveOverlay(
  overlay: SlideOverlay,
  box: Box,
  measured?: Box,
): SlideOverlay {
  if (!("from" in overlay))
    return { ...overlay, ...resizedBox(box, overlay.height, measured) };
  const toRight = overlay.from.x <= overlay.to.x,
    toBottom = overlay.from.y <= overlay.to.y;
  return {
    ...overlay,
    from: {
      x: box.x + (toRight ? 0 : box.width),
      y: box.y + (toBottom ? 0 : box.height),
    },
    to: {
      x: box.x + (toRight ? box.width : 0),
      y: box.y + (toBottom ? box.height : 0),
    },
  };
}

interface AxisResult {
  start: number;
  size: number;
  guide?: number;
}
function adjustAxis(
  start: number,
  size: number,
  delta: number,
  mode: "move" | "start" | "end" | "none",
  bound: number,
  references: number[],
  tolerance: number,
  minimum: number,
): AxisResult {
  if (mode === "none") return { start, size };
  const minSize = Math.min(minimum, size || 1);
  const ends =
    mode === "move"
      ? [start, start + size / 2, start + size]
      : [mode === "start" ? start : start + size];
  let best = tolerance,
    snappedDelta = delta,
    guide: number | undefined;
  for (const edge of ends)
    for (const target of references) {
      const distance = target - edge - delta;
      if (Math.abs(distance) < best) {
        best = Math.abs(distance);
        snappedDelta = delta + distance;
        guide = target;
      }
    }
  let nextStart = start,
    nextSize = size;
  if (mode === "move")
    nextStart = clamp(start + snappedDelta, 0, Math.max(0, bound - size));
  else if (mode === "start") {
    nextStart = clamp(start + snappedDelta, 0, start + size - minSize);
    nextSize = start + size - nextStart;
  } else nextSize = clamp(size + snappedDelta, minSize, bound - start);
  const actualDelta = mode === "end" ? nextSize - size : nextStart - start;
  if (Math.abs(actualDelta - snappedDelta) > 0.01) guide = undefined;
  return { start: Math.round(nextStart), size: Math.round(nextSize), guide };
}

export function dragBox(
  box: Box,
  handle: Handle,
  dx: number,
  dy: number,
  others: Box[],
  tolerance = 5,
  margins = { x: 72, y: 52 },
  minimum = 8,
) {
  const axes = (start: "x" | "y", size: "width" | "height", bound: number) => [
    0,
    margins[start],
    bound / 2,
    bound - margins[start],
    bound,
    ...others.flatMap((v) => [
      v[start],
      v[start] + v[size] / 2,
      v[start] + v[size],
    ]),
  ];
  const mode = (low: string, high: string) =>
    handle === "move"
      ? "move"
      : handle.includes(low)
        ? "start"
        : handle.includes(high)
          ? "end"
          : "none";
  const x = adjustAxis(
    box.x,
    box.width,
    dx,
    mode("w", "e"),
    PAGE_W,
    axes("x", "width", PAGE_W),
    tolerance,
    minimum,
  );
  const y = adjustAxis(
    box.y,
    box.height,
    dy,
    mode("n", "s"),
    PAGE_H,
    axes("y", "height", PAGE_H),
    tolerance,
    minimum,
  );
  return {
    box: { x: x.start, y: y.start, width: x.size, height: y.size },
    guideX: x.guide,
    guideY: y.guide,
  };
}

export function toFree(slide: Slide, boxes: Record<string, Box>): Slide {
  const placements: Record<string, SlidePlacement> = { ...slide.placements };
  for (const { id, type } of slide.blocks) {
    if (blockPlacement(placements, id) || !Object.hasOwn(boxes, id)) continue;
    const { x, y, width, height } = boxes[id];
    placements[id] =
      type === "image" ? { x, y, width, height } : { x, y, width };
  }
  return { ...slide, positioning: "free", placements };
}
export function toLayout(slide: Slide) {
  const { placements: _placements, ...rest } = slide;
  return { ...rest, positioning: "layout" as const };
}

export function moveElement(
  slide: Slide,
  id: string,
  box: Box,
  boxes: Record<string, Box>,
): Slide {
  if (slide.overlays?.some((el) => el.id === id))
    return {
      ...slide,
      overlays: slide.overlays.map((el) =>
        el.id === id ? moveOverlay(el, box, boxes[id]) : el,
      ),
    };
  const next = toFree(slide, boxes);
  const placement = blockPlacement(next.placements, id);
  return {
    ...next,
    placements: {
      ...next.placements,
      [id]: { ...placement, ...resizedBox(box, placement?.height, boxes[id]) },
    },
  };
}

export function namedLayers(slide: Slide) {
  return [
    ...slide.blocks.map((block) => ({
      id: block.id,
      type: block.type,
      text: block.type === "image" ? block.caption : block.text,
      z: blockPlacement(slide.placements, block.id)?.zIndex ?? 0,
    })),
    ...(slide.overlays ?? []).map((o) => ({
      id: o.id,
      type: o.type,
      text:
        "text" in o
          ? o.text
          : "excerpt" in o
            ? o.excerpt
            : "caption" in o
              ? o.caption
              : undefined,
      z: o.zIndex ?? 1,
    })),
  ].sort((a, b) => a.z - b.z);
}
export function reorder(
  slide: Slide,
  ids: string[],
  boxes: Record<string, Box>,
): Slide {
  const order = new Map(ids.map((id, i) => [id, i + 1]));
  const overlays = slide.overlays?.map((el) => ({
    ...el,
    zIndex: order.get(el.id),
  }));
  if (
    slide.positioning !== "free" &&
    slide.blocks.every((block, i) => block.id === ids[i])
  )
    return { ...slide, overlays };
  const next = toFree(slide, boxes);
  const placements = { ...next.placements };
  for (const [id, p] of Object.entries(placements))
    placements[id] = { ...p, zIndex: order.get(id) };
  return {
    ...next,
    placements,
    overlays,
  };
}
