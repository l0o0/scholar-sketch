import type { CanvasNode } from "./academic";
import type { CanvasDocument } from "./document";
import { canvasNodeInk, inkPath } from "./ink";

/** Larger boards draw their first nodes; the embed links to the full board. */
const MAX_NODES = 400;
const PADDING = 24;
const LINE_HEIGHT = 18;

function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char]!,
  );
}

/** Only plain colors reach the SVG; anything else uses the default. */
function color(value: string | undefined, fallback: string): string {
  return value &&
    /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i.test(value.trim())
    ? value.trim()
    : fallback;
}

/** The visible text of a card, as plain lines. */
export function canvasNodeLabel(node: CanvasNode): string {
  const text = (() => {
    switch (node.kind) {
      case "note":
        return node.content;
      case "frame":
        return node.title;
      case "literature":
        return node.snapshot.title;
      case "quote":
        return node.snapshot.text;
      case "line":
      case "arrow":
        return "";
      default:
        return "data" in node && node.data && "title" in node.data
          ? String(node.data.title ?? "")
          : "";
    }
  })();
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(
      /!?\[\[([^\]|]+)\|?([^\]]*)\]\]/g,
      (_m, target, label) => label || target,
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim();
}

function wrap(text: string, width: number, maxLines: number): string[] {
  const perLine = Math.max(4, Math.floor(width / 7.5));
  const lines: string[] = [];
  for (const paragraph of text.split(/\n+/)) {
    let rest = paragraph.trim();
    while (rest && lines.length < maxLines) {
      lines.push(rest.slice(0, perLine));
      rest = rest.slice(perLine);
    }
    if (lines.length >= maxLines) break;
  }
  if (lines.length === maxLines && text.length > lines.join("").length)
    lines[maxLines - 1] = lines[maxLines - 1].replace(/.?$/, "…");
  return lines;
}

/**
 * A static picture of a whiteboard: frames, cards with their first lines of
 * text, strokes and connections. It is a read-only overview for embedding
 * in notes, not a faithful rendering of card styles.
 */
export function canvasOverviewSvg(document: CanvasDocument): string {
  const nodes = document.nodes.slice(0, MAX_NODES);
  if (!nodes.length) return "";
  const left = Math.min(...nodes.map((node) => node.position.x)) - PADDING;
  const top = Math.min(...nodes.map((node) => node.position.y)) - PADDING;
  const right =
    Math.max(...nodes.map((node) => node.position.x + node.width)) + PADDING;
  const bottom =
    Math.max(...nodes.map((node) => node.position.y + node.height)) + PADDING;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parts: string[] = [];
  const ordered = [
    ...nodes.filter((node) => node.kind === "frame"),
    ...nodes.filter((node) => node.kind !== "frame"),
  ];
  for (const connection of document.connections) {
    const from = byId.get(connection.source),
      to = byId.get(connection.target);
    if (!from || !to) continue;
    const x1 = from.position.x + from.width / 2,
      y1 = from.position.y + from.height / 2,
      x2 = to.position.x + to.width / 2,
      y2 = to.position.y + to.height / 2;
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(color(connection.color, "#9ca3af"))}" stroke-width="2"${connection.dashed ? ' stroke-dasharray="6 4"' : ""}${connection.arrow === false ? "" : ' marker-end="url(#zmd-ov-arrow)"'}/>`,
    );
  }
  for (const node of ordered) {
    const { x, y } = node.position;
    const { width, height } = node;
    const style = node.style ?? {};
    const stroke = escapeXml(color(style.stroke, "#9ca3af"));
    const ink = canvasNodeInk(node);
    if (ink) {
      parts.push(
        `<path transform="translate(${x} ${y})" d="${inkPath(ink, width, height)}" fill="none" stroke="${escapeXml(color(style.stroke, "#1f2937"))}" stroke-width="${style.strokeWidth ?? 3}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
      continue;
    }
    if (node.kind === "line" || node.kind === "arrow") {
      const from = node.data.from ?? { x: 0, y: 0 };
      const to = node.data.to ?? { x: width, y: height };
      parts.push(
        `<line x1="${x + from.x}" y1="${y + from.y}" x2="${x + to.x}" y2="${y + to.y}" stroke="${escapeXml(color(style.stroke, "#1f2937"))}" stroke-width="${style.strokeWidth ?? 2}"${node.kind === "arrow" ? ' marker-end="url(#zmd-ov-arrow)"' : ""}/>`,
      );
      continue;
    }
    const label = canvasNodeLabel(node);
    if (node.kind === "frame") {
      parts.push(
        `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${escapeXml(color(style.fill, "#f8fafc"))}" fill-opacity="0.6" stroke="${stroke}" stroke-dasharray="6 4"/>`,
      );
      if (label)
        parts.push(
          `<text x="${x + 10}" y="${y + 20}" font-size="14" font-weight="600" fill="#374151">${escapeXml(wrap(label, width - 20, 1)[0])}</text>`,
        );
      continue;
    }
    const shape =
      node.kind === "ellipse"
        ? `<ellipse cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}"`
        : `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${style.radius ?? 6}"`;
    parts.push(
      `${shape} fill="${escapeXml(color(style.fill, "#ffffff"))}" stroke="${stroke}"/>`,
    );
    const lines = wrap(
      label,
      width - 20,
      Math.max(1, Math.floor((height - 12) / LINE_HEIGHT)),
    );
    lines.forEach((line, index) =>
      parts.push(
        `<text x="${x + 10}" y="${y + 22 + index * LINE_HEIGHT}" font-size="13" fill="${escapeXml(color(style.textColor, "#1f2937"))}">${escapeXml(line)}</text>`,
      ),
    );
  }
  const width = right - left,
    height = bottom - top;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" width="${Math.round(width)}" height="${Math.round(height)}" role="img" font-family="system-ui, sans-serif"><defs><marker id="zmd-ov-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#9ca3af"/></marker></defs>${parts.join("")}</svg>`;
}
