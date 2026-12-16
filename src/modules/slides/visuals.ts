import {
  array,
  id,
  invalid,
  record,
  text,
  unique,
} from "../research-package/schema";
import { parseCitationKey } from "../markdown/paper/export";
import { parsePdfDocumentLink } from "../markdown/document-link-shared";

export interface SlidePoint {
  x: number;
  y: number;
}
export const slideFontFamilies = ["sans-serif", "serif", "monospace"] as const;
export interface TextFormat {
  fontFamily?: (typeof slideFontFamilies)[number];
  fontSize?: number;
  fontWeight?: 400 | 700;
  color?: string;
  opacity?: 0.5 | 1;
}
export interface SlidePlacement extends SlidePoint, TextFormat {
  width: number;
  height?: number;
  zIndex?: number;
}
export function blockPlacement(
  placements: Record<string, SlidePlacement> | undefined,
  id: string,
): SlidePlacement | undefined {
  return placements && Object.hasOwn(placements, id)
    ? placements[id]
    : undefined;
}
export interface OverlayStyle extends TextFormat {
  stroke?: string;
  fill?: string;
  strokeWidth?: 1 | 2 | 3 | 4 | 6 | 8;
  radius?: 0 | 4 | 8 | 16;
}
interface OverlayBase {
  id: string;
  zIndex?: number;
}
type Box = SlidePoint & { width: number; height?: number };
export type SlideOverlay = OverlayBase &
  (
    | (Box & { type: "text"; text: string; style?: OverlayStyle })
    | (Box & { type: "rect" | "ellipse"; height: number; style?: OverlayStyle })
    | {
        type: "line" | "arrow";
        from: SlidePoint;
        to: SlidePoint;
        double?: boolean;
        style?: OverlayStyle;
      }
    | (Box & { type: "image"; height: number; asset: string; caption?: string })
    | (Box & {
        type: "citation-card";
        citationKey: string;
        href?: string;
        excerpt?: string;
      })
  );

function bounded(
  value: unknown,
  min: number,
  max: number,
  field: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    invalid(field);
  return value;
}
function choice<T extends number>(
  value: unknown,
  choices: readonly T[],
  field: string,
): T {
  const found = choices.find((n) => n === value);
  return found === undefined ? invalid(field) : found;
}
function color(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^(?:#[0-9a-f]{3}(?:[0-9a-f]{3})?|transparent)$/i.test(value)
  )
    invalid("slide color");
  return value;
}
function layer(input: Record<string, unknown>) {
  if (input.zIndex === undefined) return {};
  const zIndex = bounded(input.zIndex, 0, 65535, "slide layer order");
  if (!Number.isInteger(zIndex)) invalid("slide layer order");
  return { zIndex };
}
function format(input: Record<string, unknown>): TextFormat {
  const family = input.fontFamily;
  return {
    ...(family === undefined
      ? {}
      : {
          fontFamily:
            slideFontFamilies.find((entry) => entry === family) ??
            invalid("slide font family"),
        }),
    ...(input.fontSize === undefined
      ? {}
      : { fontSize: bounded(input.fontSize, 6, 256, "slide font size") }),
    ...(input.fontWeight === undefined
      ? {}
      : {
          fontWeight: choice(
            input.fontWeight,
            [400, 700] as const,
            "slide font weight",
          ),
        }),
    ...(input.color === undefined ? {} : { color: color(input.color) }),
    ...(input.opacity === undefined
      ? {}
      : { opacity: choice(input.opacity, [0.5, 1] as const, "slide opacity") }),
  };
}
const textFields = ["fontFamily", "fontSize", "fontWeight", "color", "opacity"];
function overlayStyle(value: unknown): { style?: OverlayStyle } {
  if (value === undefined) return {};
  const input = record(
    value,
    [...textFields, "stroke", "fill", "strokeWidth", "radius"],
    "slide overlay style",
  );
  return {
    style: {
      ...format(input),
      ...(input.stroke === undefined ? {} : { stroke: color(input.stroke) }),
      ...(input.fill === undefined ? {} : { fill: color(input.fill) }),
      ...(input.strokeWidth === undefined
        ? {}
        : {
            strokeWidth: choice(
              input.strokeWidth,
              [1, 2, 3, 4, 6, 8] as const,
              "stroke width",
            ),
          }),
      ...(input.radius === undefined
        ? {}
        : {
            radius: choice(
              input.radius,
              [0, 4, 8, 16] as const,
              "corner radius",
            ),
          }),
    },
  };
}
const boxFields = ["x", "y", "width", "height"];
function point(input: Record<string, unknown>): SlidePoint {
  return {
    x: bounded(input.x, 0, 1280, "slide x"),
    y: bounded(input.y, 0, 720, "slide y"),
  };
}
export function parseSlidePoint(value: unknown): SlidePoint {
  return point(record(value, ["x", "y"], "slide point"));
}
function box(input: Record<string, unknown>): Box {
  return {
    ...point(input),
    width: bounded(input.width, 1, 1280, "slide width"),
    ...(input.height === undefined
      ? {}
      : { height: bounded(input.height, 1, 720, "slide height") }),
  };
}
function overlay(
  value: unknown,
  assetPath: (value: unknown) => string,
): SlideOverlay {
  if (!value || typeof value !== "object" || !("type" in value))
    invalid("slide overlay");
  const type = value.type;
  const read = (fields: string[]) =>
    record(value, ["id", "type", "zIndex", ...fields], "slide overlay");
  const base = (input: Record<string, unknown>) => ({
    id: id(input.id, "overlay ID"),
    ...layer(input),
  });
  if (type === "line" || type === "arrow") {
    const input = read([
      "from",
      "to",
      "style",
      ...(type === "arrow" ? ["double"] : []),
    ]);
    if (input.double !== undefined && typeof input.double !== "boolean")
      invalid("arrow direction");
    return {
      ...base(input),
      type,
      from: parseSlidePoint(input.from),
      to: parseSlidePoint(input.to),
      ...(input.double === undefined ? {} : { double: input.double }),
      ...overlayStyle(input.style),
    };
  }
  if (type === "rect" || type === "ellipse") {
    const input = read([...boxFields, "style"]);
    return {
      ...base(input),
      type,
      ...box(input),
      height: bounded(input.height, 1, 720, "slide height"),
      ...overlayStyle(input.style),
    };
  }
  if (type === "image") {
    const input = read([...boxFields, "asset", "caption"]);
    return {
      ...base(input),
      type,
      ...box(input),
      height: bounded(input.height, 1, 720, "slide height"),
      asset: assetPath(input.asset),
      ...(input.caption === undefined
        ? {}
        : { caption: text(input.caption, "overlay caption", 32768, true) }),
    };
  }
  if (type === "text") {
    const input = read([...boxFields, "text", "style"]);
    return {
      ...base(input),
      type,
      ...box(input),
      text: text(input.text, "overlay text", 32768, true),
      ...overlayStyle(input.style),
    };
  }
  if (type === "citation-card") {
    const input = read([...boxFields, "citationKey", "href", "excerpt"]);
    const key = text(input.citationKey, "citation key", 120);
    if (!parseCitationKey(key)) invalid("citation key");
    const href =
      input.href === undefined
        ? undefined
        : text(input.href, "slide citation PDF", 16384);
    if (href !== undefined && !parsePdfDocumentLink(href))
      invalid("slide citation PDF");
    return {
      ...base(input),
      type,
      ...box(input),
      citationKey: key,
      ...(href ? { href } : {}),
      ...(input.excerpt === undefined
        ? {}
        : { excerpt: text(input.excerpt, "citation excerpt", 32768, true) }),
    };
  }
  return invalid("slide overlay type");
}
export function parseSlideVisuals(
  input: Record<string, unknown>,
  ids: Set<string>,
  assetPath: (value: unknown) => string,
): {
  positioning?: "layout" | "free";
  columnRatio?: number;
  placements?: Record<string, SlidePlacement>;
  overlays?: SlideOverlay[];
} {
  const positioning = input.positioning;
  if (
    positioning !== undefined &&
    positioning !== "layout" &&
    positioning !== "free"
  )
    invalid("slide positioning");
  let placements: Record<string, SlidePlacement> | undefined;
  if (input.placements !== undefined) {
    if (positioning !== "free")
      invalid("manual placements require free positioning");
    const raw = record(input.placements, [...ids], "slide placements");
    placements = Object.fromEntries(
      Object.entries(raw).map(([key, v]) => {
        const p = record(
          v,
          [...boxFields, ...textFields, "zIndex"],
          "slide placement",
        );
        return [key, { ...box(p), ...format(p), ...layer(p) }];
      }),
    );
  }
  const overlays =
    input.overlays === undefined
      ? undefined
      : unique(
          array(input.overlays, "slide overlays", 128).map((v) =>
            overlay(v, assetPath),
          ),
          (o) => o.id,
          "slide overlay IDs",
        );
  if (overlays?.some((o) => ids.has(o.id)))
    invalid("duplicate slide element ID");
  return {
    ...(input.columnRatio === undefined
      ? {}
      : {
          columnRatio: bounded(
            input.columnRatio,
            0.28,
            0.72,
            "slide column ratio",
          ),
        }),
    ...(positioning === undefined ? {} : { positioning }),
    ...(placements ? { placements } : {}),
    ...(overlays ? { overlays } : {}),
  };
}
