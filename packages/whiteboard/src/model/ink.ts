import { createBasicNode } from "./basic";
import type { CanvasNode } from "./academic";
import type { CanvasPoint } from "./core";

// A freehand stroke is a borderless rect whose Bamboo extension carries the
// points. Other JSON Canvas apps see an empty rectangle; resizing the node
// scales the stroke because points are stored relative to the drawn box.
const BAMBOO = "bamboo";
const INK = "ink";
const MAX_POINTS = 2000;
/** Room around the path so wide strokes are not clipped by the node box. */
export const INK_PADDING = 8;
const MIN_SIZE = 2 * INK_PADDING;

export interface InkStroke {
  /** Points relative to the node box at the size it was drawn. */
  points: CanvasPoint[];
  width: number;
  height: number;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The stroke of an ink node, or undefined for any other node. */
export function canvasNodeInk(node: CanvasNode): InkStroke | undefined {
  if (node.kind !== "rect") return undefined;
  const bamboo = node.extensions?.[BAMBOO];
  if (!bamboo || typeof bamboo !== "object") return undefined;
  const ink = (bamboo as Record<string, unknown>)[INK];
  if (!ink || typeof ink !== "object") return undefined;
  const { points, width, height } = ink as Record<string, unknown>;
  if (
    typeof points !== "string" ||
    !finite(width) ||
    !finite(height) ||
    width <= 0 ||
    height <= 0
  )
    return undefined;
  const values = points
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (values.length < 4 || values.length % 2 || !values.every(Number.isFinite))
    return undefined;
  const parsed: CanvasPoint[] = [];
  for (let i = 0; i < values.length && parsed.length < MAX_POINTS; i += 2)
    parsed.push({ x: values[i], y: values[i + 1] });
  return { points: parsed, width, height };
}

/** Drops points closer than `tolerance` to the last kept one. */
export function simplifyInk(
  points: readonly CanvasPoint[],
  tolerance = 1.5,
): CanvasPoint[] {
  const kept: CanvasPoint[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= tolerance)
      kept.push(point);
  }
  const end = points.at(-1);
  if (end && kept.at(-1) !== end && kept.length > 1) kept.push(end);
  if (kept.length <= MAX_POINTS) return kept;
  const step = kept.length / MAX_POINTS;
  return Array.from(
    { length: MAX_POINTS },
    (_, i) => kept[Math.floor(i * step)],
  );
}

/** Creates an ink node from points in canvas coordinates. */
export function createInkNode(
  points: readonly CanvasPoint[],
  id: string,
): CanvasNode | undefined {
  const kept = simplifyInk(points);
  if (kept.length < 2) return undefined;
  const xs = kept.map((point) => point.x),
    ys = kept.map((point) => point.y);
  const left = Math.min(...xs) - INK_PADDING,
    top = Math.min(...ys) - INK_PADDING;
  const width = Math.max(MIN_SIZE, Math.max(...xs) + INK_PADDING - left),
    height = Math.max(MIN_SIZE, Math.max(...ys) + INK_PADDING - top);
  const round = (value: number) => Math.round(value * 10) / 10;
  const node = createBasicNode("rect", { x: left, y: top }, id);
  return {
    ...node,
    width: round(width),
    height: round(height),
    style: { strokeWidth: 3 },
    extensions: {
      [BAMBOO]: {
        [INK]: {
          points: kept
            .map((point) => `${round(point.x - left)},${round(point.y - top)}`)
            .join(" "),
          width: round(width),
          height: round(height),
        },
      },
    },
  } as CanvasNode;
}

/** An SVG path for a stroke drawn into a box of the given size. */
export function inkPath(
  stroke: InkStroke,
  width = stroke.width,
  height = stroke.height,
): string {
  const sx = width / stroke.width,
    sy = height / stroke.height;
  const points = stroke.points.map((point) => ({
    x: point.x * sx,
    y: point.y * sy,
  }));
  return livePath(points);
}

/** Smooths with quadratic curves through midpoints. */
export function livePath(points: readonly CanvasPoint[]): string {
  if (!points.length) return "";
  const f = (value: number) => Math.round(value * 10) / 10;
  if (points.length < 3)
    return points
      .map((point, i) => `${i ? "L" : "M"}${f(point.x)} ${f(point.y)}`)
      .join(" ");
  let d = `M${f(points[0].x)} ${f(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mid = {
      x: (points[i].x + points[i + 1].x) / 2,
      y: (points[i].y + points[i + 1].y) / 2,
    };
    d += ` Q${f(points[i].x)} ${f(points[i].y)} ${f(mid.x)} ${f(mid.y)}`;
  }
  const last = points.at(-1)!;
  return `${d} L${f(last.x)} ${f(last.y)}`;
}
