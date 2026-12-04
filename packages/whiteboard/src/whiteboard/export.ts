import type { CanvasArtifactPreviews } from "../model/artifact";
import { attachmentExportHref, canvasNodeText } from "./export-markdown";
export {
  buildCanvasMarkdown,
  canvasNodeText,
  type CanvasMarkdownOptions,
  type CanvasMarkdownLabels,
} from "./export-markdown";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NoteTypeIcon } from "./icons";
import { noteTypeLabel, noteTypePrompt } from "../chrome/labels";
import { connectionDisplayLabel } from "../chrome/ConnectionEditor";
import type { WhiteboardLabels, WhiteboardTheme } from "../model/protocol";
import { getBezierPath, Position } from "@xyflow/react";
import {
  canvasNodeUiSurfaceDefaults,
  canvasThemePalette,
  getNoteType,
  getNoteTitle,
  effectiveCanvasNodeTextStyle,
  type CanvasNode,
} from "../model/academic";
import { nodeFillInk } from "../model/colorSchemes";
import type { CanvasNodeStyle } from "../model/core";
import type { CanvasDocument } from "../model/document";
import { isConnectionSide } from "../model/connection";
import { originalImagePreview } from "./file-import";
import { glyphWidth, wrappedTextLines } from "../model/text-layout";
import { quoteNodeStyle } from "../nodes/annotationStyle";

export function connectionEndpoint(
  node: Pick<CanvasNode, "position" | "width" | "height">,
  handle: string | null | undefined,
  fallback: Position,
) {
  const position = isConnectionSide(handle) ? (handle as Position) : fallback;
  return {
    x:
      node.position.x +
      (position === Position.Left
        ? 0
        : position === Position.Right
          ? node.width
          : node.width / 2),
    y:
      node.position.y +
      (position === Position.Top
        ? 0
        : position === Position.Bottom
          ? node.height
          : node.height / 2),
    position,
  };
}

function strokeLabelBounds(
  node: Extract<CanvasNode, { kind: "line" | "arrow" }>,
) {
  const style = node.style;
  const from = node.data.from ?? { x: 0, y: node.height / 2 };
  const to = node.data.to ?? { x: node.width, y: node.height / 2 };
  const { x, y } = node.position;
  const fontSize = effectiveCanvasNodeTextStyle(node.kind, style).fontSize;
  const labelWidth = Math.min(
    280,
    Math.max(
      72,
      26 +
        Math.max(
          ...node.data.title
            .split("\n")
            .map((line) =>
              [...line].reduce(
                (sum, char) => sum + glyphWidth(char, fontSize),
                0,
              ),
            ),
        ),
    ),
  );
  const labelHeight =
    wrappedTextLines(node.data.title, labelWidth - 24, fontSize).length *
      fontSize *
      1.25 +
    16;
  const labelX = x + (from.x + to.x) / 2 - labelWidth / 2;
  const labelY = y + (from.y + to.y) / 2 - labelHeight / 2;
  return { x: labelX, y: labelY, width: labelWidth, height: labelHeight };
}

export function boundsOf(nodes: CanvasNode[]) {
  if (!nodes.length) return { x: 0, y: 0, width: 800, height: 600 };
  const boxes = nodes.flatMap((node) => [
    { ...node.position, width: node.width, height: node.height },
    ...((node.kind === "line" || node.kind === "arrow") && node.data.title
      ? [strokeLabelBounds(node)]
      : []),
  ]);
  const left = Math.min(...boxes.map((n) => n.x));
  const top = Math.min(...boxes.map((n) => n.y));
  const right = Math.max(...boxes.map((n) => n.x + n.width));
  const bottom = Math.max(...boxes.map((n) => n.y + n.height));
  return {
    x: left - 40,
    y: top - 40,
    width: right - left + 80,
    height: bottom - top + 80,
  };
}

function escapeXml(value: string): string {
  let xmlSafe = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    xmlSafe +=
      codePoint === 0x9 ||
      codePoint === 0xa ||
      codePoint === 0xd ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff)
        ? character
        : "\ufffd";
  }
  return xmlSafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function strokeDash(
  style: CanvasNodeStyle,
  defaultDashed = false,
): string | undefined {
  if (style.strokeStyle === "dotted") return "2 6";
  if (style.strokeStyle === "dashed") return "12 9";
  if (style.strokeStyle === "solid") return undefined;
  return (style.dashed ?? defaultDashed) ? "12 9" : undefined;
}

function attribute(name: string, value: string | number | undefined): string {
  return value === undefined ? "" : ` ${name}="${escapeXml(String(value))}"`;
}

function textPadding(
  node: CanvasNode,
  width: number,
  height: number,
): {
  horizontal: number;
  vertical: number;
} {
  if (node.style?.shape === "diamond") {
    return {
      horizontal: width * 0.23,
      vertical: height * 0.21,
    };
  }
  return {
    horizontal: 12,
    vertical: node.kind === "line" || node.kind === "arrow" ? 0 : 12,
  };
}

function textElement(
  node: CanvasNode,
  width: number,
  height: number,
  clipId: string,
  lineHeightRatio = 1.25,
  paddingOverride?: { horizontal: number; vertical: number },
  textOverride?: string,
): string {
  const title = textOverride ?? canvasNodeText(node);
  if (!title) return "";
  const style = effectiveCanvasNodeTextStyle(node.kind, node.style, {
    width,
    height,
    text: title,
  });
  const padding = paddingOverride ?? textPadding(node, width, height);
  const fontSize = style.fontSize;
  const lineHeight = fontSize * lineHeightRatio;
  const availableWidth = Math.max(1, width - padding.horizontal * 2);
  const availableHeight = Math.max(0, height - padding.vertical * 2);
  const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
  const lines = wrappedTextLines(title, availableWidth, fontSize).slice(
    0,
    maxLines,
  );
  const align = style.textAlign;
  const vertical = style.verticalAlign;
  const x =
    node.position.x +
    (align === "left"
      ? padding.horizontal
      : align === "right"
        ? width - padding.horizontal
        : width / 2);
  const blockHeight = fontSize + (lines.length - 1) * lineHeight;
  const firstBaseline =
    node.position.y +
    (vertical === "top"
      ? padding.vertical + fontSize * 0.8
      : vertical === "bottom"
        ? height -
          padding.vertical -
          fontSize * 0.2 -
          (lines.length - 1) * lineHeight
        : height / 2 - blockHeight / 2 + fontSize * 0.8);
  const anchor =
    align === "left" ? "start" : align === "right" ? "end" : "middle";
  const tspans = lines
    .map(
      (line, index) =>
        `<tspan${attribute("x", x)}${attribute("y", firstBaseline + index * lineHeight)}>${escapeXml(line)}</tspan>`,
    )
    .join("");
  return `<text${attribute("x", x)}${attribute("y", firstBaseline)}${attribute("font-family", style.fontFamily)}${attribute("font-size", fontSize)}${attribute("font-weight", style.fontWeight)}${attribute("font-style", style.fontStyle)}${attribute("text-decoration", style.textDecoration)}${attribute("text-anchor", anchor)}${attribute("fill", style.textColor)}${attribute("opacity", style.textOpacity)}${attribute("clip-path", `url(#${clipId})`)}>${tspans}</text>`;
}

export function containGeometry(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(
    targetWidth / sourceWidth,
    targetHeight / sourceHeight,
  );
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return {
    x: (targetWidth - width) / 2,
    y: (targetHeight - height) / 2,
    width,
    height,
  };
}

export function buildCanvasSvg(
  doc: CanvasDocument,
  labels?: WhiteboardLabels,
  appearance?: {
    fontFamily: string;
    backgroundColor: string;
    theme?: WhiteboardTheme;
    artifactPreviews?: CanvasArtifactPreviews;
  },
): string {
  const theme = appearance?.theme ?? "light";
  const palette = canvasThemePalette(theme);
  doc = {
    ...doc,
    nodes: doc.nodes.map((node) => {
      if (node.kind !== "quote") return node;
      const style = quoteNodeStyle(node.snapshot, node.style);
      const ink = nodeFillInk(style);
      return {
        ...node,
        style: {
          ...style,
          ...(style.textColor === undefined && ink
            ? { textColor: ink.text }
            : {}),
        },
      };
    }),
  };
  if (appearance) {
    doc = {
      ...doc,
      nodes: doc.nodes.map((node) => {
        const style = node.style ?? {};
        return {
          ...node,
          style: {
            ...style,
            textColor:
              style.textColor ?? nodeFillInk(style)?.text ?? palette.text,
            fontFamily: style.fontFamily || appearance.fontFamily,
          },
        };
      }),
      connections: doc.connections.map((edge) => ({
        ...edge,
        textStyle: {
          ...edge.textStyle,
          textColor: edge.textStyle?.textColor ?? palette.text,
          fontFamily: edge.textStyle?.fontFamily || appearance.fontFamily,
        },
      })),
    };
  }
  const backgroundColor =
    appearance && /^#[\da-f]{6}$/i.test(appearance.backgroundColor)
      ? appearance.backgroundColor
      : "#fbfbfc";
  const bounds = boundsOf(doc.nodes);
  const definitions = new Map<string, string>();
  const paintIds = new Map<string, string>();
  let nextPaintId = 0;
  const paintId = (prefix: "arrow" | "hatch", color: string) => {
    const key = `${prefix}\u0000${color}`;
    const existing = paintIds.get(key);
    if (existing) return existing;
    const id = `canvas-${prefix}-${nextPaintId}`;
    nextPaintId += 1;
    paintIds.set(key, id);
    return id;
  };
  const arrowMarker = (color: string) => {
    const id = paintId("arrow", color);
    definitions.set(
      id,
      `<marker id="${escapeXml(id)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${escapeXml(color)}"/></marker>`,
    );
    return id;
  };
  const fillValue = (fill: string, fillStyle: CanvasNodeStyle["fillStyle"]) => {
    if (fillStyle === "none" || fill === "transparent") return "none";
    if (fillStyle !== "hatch") return fill;
    const id = paintId("hatch", fill);
    definitions.set(
      id,
      `<pattern id="${escapeXml(id)}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${escapeXml(fill)}"/><path d="M-2 2L2-2M0 8L8 0M6 10L10 6" stroke="currentColor" stroke-width="1" opacity="0.25"/></pattern>`,
    );
    return `url(#${id})`;
  };
  const orderedNodes = [
    ...doc.nodes.filter((node) => node.kind === "frame"),
    ...doc.nodes.filter((node) => node.kind !== "frame"),
  ];
  const frameCount = orderedNodes.findIndex((node) => node.kind !== "frame");
  const renderedNodes = orderedNodes.map((node, index) => {
    const x = node.position.x;
    const y = node.position.y;
    const width = node.width;
    const height = node.height;
    const style = node.style ?? {};
    const defaults = canvasNodeUiSurfaceDefaults(
      node.kind,
      theme,
      node.kind === "note" ? getNoteType(node) : undefined,
    );
    const stroke = style.stroke || defaults.stroke;
    const fill = fillValue(style.fill || defaults.fill, style.fillStyle);
    const strokeWidth = style.strokeWidth ?? defaults.strokeWidth;
    const borderStyle =
      style.strokeStyle ??
      (style.dashed === undefined
        ? defaults.strokeStyle
        : style.dashed
          ? "dashed"
          : "solid");
    const dash =
      node.kind === "line" || node.kind === "arrow"
        ? strokeDash(style, defaults.strokeStyle !== "solid")
        : borderStyle === "dotted"
          ? `${strokeWidth} ${strokeWidth}`
          : borderStyle === "dashed"
            ? `${strokeWidth * 3} ${strokeWidth * 3}`
            : undefined;
    const common = `${attribute("fill", fill)}${attribute("stroke", stroke)}${attribute("stroke-width", strokeWidth)}${attribute("stroke-opacity", style.strokeOpacity)}${attribute("stroke-dasharray", dash)}`;
    const clipId = `canvas-node-clip-${index}`;
    let text = textElement(
      node,
      width,
      height,
      clipId,
      undefined,
      undefined,
      canvasNodeText(node, appearance?.artifactPreviews),
    );
    if (text) {
      const padding = textPadding(node, width, height);
      const clip =
        node.style?.shape === "diamond"
          ? `<polygon${attribute("points", `${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${y + height} ${x},${y + height / 2}`)}/>`
          : `<rect${attribute("x", x + padding.horizontal)}${attribute("y", y + padding.vertical)}${attribute("width", Math.max(0, width - padding.horizontal * 2))}${attribute("height", Math.max(0, height - padding.vertical * 2))}/>`;
      definitions.set(clipId, `<clipPath id="${clipId}">${clip}</clipPath>`);
    }
    if (node.kind === "note") {
      const type = getNoteType(node);
      const heading = labels ? noteTypeLabel(labels, type) : type;
      const title = getNoteTitle(node);
      const prompt = labels
        ? noteTypePrompt(labels, type)
        : "Write your thoughts or reading notes.";
      const body = node.content === "" ? prompt : node.content;
      const headerColor = style.textColor ?? "#816b4e";
      const icon = renderToStaticMarkup(createElement(NoteTypeIcon, { type }));
      definitions.set(
        clipId,
        `<clipPath id="${clipId}"><rect x="${x + 14}" y="${y + 12}" width="${Math.max(0, width - 28)}" height="${Math.max(0, height - 24)}"/></clipPath>`,
      );
      const bodyNode = {
        ...node,
        content: body,
        position: { x: x + 2, y: y + 22 },
        style: {
          ...style,
          textOpacity:
            (style.textOpacity ?? 1) * (node.content === "" ? 0.65 : 1),
        },
      };
      text =
        `<g clip-path="url(#${clipId})"><svg x="${x + 14}" y="${y + 12}" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" color="${escapeXml(headerColor)}">${icon.replace(/<svg[^>]*>|<\/svg>/g, "")}</svg><text x="${x + 34}" y="${y + 23}" font-family="${escapeXml(appearance?.fontFamily || "system-ui, sans-serif")}" font-size="11" font-weight="500" fill="${escapeXml(headerColor)}">${escapeXml(heading.toUpperCase() + (title ? ` · ${title}` : ""))}</text></g>` +
        textElement(
          bodyNode,
          width - 4,
          Math.max(0, height - 22),
          clipId,
          1.45,
        );
    }
    if (node.kind === "quote") {
      const { snapshot } = node;
      const heading = snapshot.annotationType
        ? (labels?.annotationTypeLabels?.[snapshot.annotationType] ??
          snapshot.annotationType)
        : (labels?.kindQuote ?? "Quote");
      const body =
        [snapshot.text, snapshot.comment].filter(Boolean).join("\n") ||
        labels?.annotationNoText ||
        "Open the source to view this annotation";
      const metadata = [
        [
          snapshot.citation,
          snapshot.pageLabel
            ? `${labels?.annotationPage ?? "Page"} ${snapshot.pageLabel}`
            : undefined,
        ]
          .filter(Boolean)
          .join(" · "),
        snapshot.tags?.map((tag) => `#${tag}`).join(" "),
      ]
        .filter(Boolean)
        .join("\n");
      const headerColor =
        style.textColor ?? nodeFillInk(style)?.muted ?? palette.text;
      definitions.set(
        clipId,
        `<clipPath id="${clipId}"><rect x="${x + 12}" y="${y + 12}" width="${Math.max(0, width - 24)}" height="${Math.max(0, height - 24)}"/></clipPath>`,
      );
      text =
        `<text x="${x + 12}" y="${y + 23}" font-family="${escapeXml(appearance?.fontFamily || "system-ui, sans-serif")}" font-size="11" font-weight="500" fill="${escapeXml(headerColor)}" clip-path="url(#${clipId})">${escapeXml(heading)}</text>` +
        textElement(
          { ...node, position: { x, y: y + 22 } },
          width,
          Math.max(0, height - 22),
          clipId,
          1.45,
          undefined,
          [body, metadata].filter(Boolean).join("\n\n"),
        );
      if (snapshot.image) {
        const imageHeight = Math.max(0, height - 92);
        const caption = [snapshot.text, snapshot.comment, metadata]
          .filter(Boolean)
          .join("\n");
        text =
          `<text x="${x + 12}" y="${y + 23}" font-size="11" fill="${escapeXml(headerColor)}">${escapeXml(heading)}</text>` +
          `<image x="${x + 12}" y="${y + 34}" width="${Math.max(0, width - 24)}" height="${imageHeight}" preserveAspectRatio="xMidYMid meet" href="${escapeXml(snapshot.image)}"/>` +
          textElement(
            { ...node, position: { x, y: y + 34 + imageHeight } },
            width,
            Math.max(0, height - imageHeight - 34),
            clipId,
            1.45,
            undefined,
            caption,
          );
      }
    }
    if (node.kind === "line" || node.kind === "arrow") {
      const from = node.data.from ?? { x: 0, y: height / 2 };
      const to = node.data.to ?? { x: width, y: height / 2 };
      let label = "";
      if (node.data.title) {
        const {
          x: labelX,
          y: labelY,
          width: labelWidth,
          height: labelHeight,
        } = strokeLabelBounds(node);
        const box = `${attribute("x", labelX)}${attribute("y", labelY)}${attribute("width", labelWidth)}${attribute("height", labelHeight)}${attribute("rx", 8)}`;
        definitions.set(
          clipId,
          `<clipPath id="${clipId}"><rect${box}/></clipPath>`,
        );
        label =
          `<rect${box} fill="${palette.surface}" stroke="${palette.border}"/>` +
          textElement(
            {
              ...node,
              position: { x: labelX, y: labelY },
              style: { ...style, verticalAlign: "middle" },
            },
            labelWidth,
            labelHeight,
            clipId,
          );
      }
      const marker =
        node.kind === "arrow"
          ? attribute("marker-end", `url(#${arrowMarker(stroke)})`)
          : "";
      return `<g><line${attribute("x1", x + from.x)}${attribute("y1", y + from.y)}${attribute("x2", x + to.x)}${attribute("y2", y + to.y)}${attribute("stroke", stroke)}${attribute("stroke-width", strokeWidth)}${attribute("stroke-opacity", style.strokeOpacity)}${attribute("stroke-dasharray", dash)}${marker}/>${label}</g>`;
    }
    if (node.kind === "pdf" || node.kind === "attachment") {
      const preview = originalImagePreview(
        node.data.image,
        node.data.fileData,
        node.data.contentType,
      );
      if (preview) {
        const previewWidth = Math.max(1, width - 24);
        const previewHeight = Math.max(
          1,
          Math.min(height * 0.56, Math.max(1, height - 42)),
        );
        const sourceWidth = node.data.imageWidth ?? 16;
        const sourceHeight = node.data.imageHeight ?? 9;
        const geometry = containGeometry(
          sourceWidth,
          sourceHeight,
          previewWidth,
          previewHeight,
        );
        const textHeight = Math.max(1, height - previewHeight - 8);
        const textNode = {
          ...node,
          position: { x, y: y + previewHeight + 8 },
          height: textHeight,
        };
        definitions.set(
          clipId,
          `<clipPath id="${clipId}"><rect x="${x}" y="${y + previewHeight + 8}" width="${width}" height="${textHeight}"/></clipPath>`,
        );
        const fileHref = attachmentExportHref(node);
        const opening = fileHref
          ? `<a href="${escapeXml(fileHref)}" download="${escapeXml(node.data.title)}">`
          : "";
        const closing = fileHref ? "</a>" : "";
        const rx = style.radius ?? defaults.radius;
        const surface = `<rect${attribute("x", x)}${attribute("y", y)}${attribute("width", width)}${attribute("height", height)}${attribute("rx", rx)}${common}/>`;
        return `<g>${opening}${surface}<image${attribute("x", x + 12 + geometry.x)}${attribute("y", y + 12 + geometry.y)}${attribute("width", geometry.width)}${attribute("height", geometry.height)} preserveAspectRatio="none" href="${escapeXml(preview)}"/>${textElement(textNode, width, textHeight, clipId)}${closing}</g>`;
      }
    }
    if (node.style?.shape === "diamond") {
      const points = `${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${y + height} ${x},${y + height / 2}`;
      return `<g><polygon${attribute("points", points)}${common}/>${text}</g>`;
    }
    if (node.kind === "ellipse") {
      return `<g><ellipse${attribute("cx", x + width / 2)}${attribute("cy", y + height / 2)}${attribute("rx", width / 2)}${attribute("ry", height / 2)}${common}/>${text}</g>`;
    }
    const rx = style.radius ?? defaults.radius;
    return `<g><rect${attribute("x", x)}${attribute("y", y)}${attribute("width", width)}${attribute("height", height)}${attribute("rx", rx)}${common}/>${text}</g>`;
  });
  const splitIndex = frameCount < 0 ? renderedNodes.length : frameCount;
  const frames = renderedNodes.slice(0, splitIndex).join("\n");
  const shapes = renderedNodes.slice(splitIndex).join("\n");
  const edges = doc.connections
    .map((edge) => {
      const source = doc.nodes.find((n) => n.id === edge.source);
      const target = doc.nodes.find((n) => n.id === edge.target);
      if (!source || !target) return "";
      const from = connectionEndpoint(
        source,
        edge.sourceHandle,
        Position.Right,
      );
      const to = connectionEndpoint(target, edge.targetHandle, Position.Left);
      const [path, labelX, labelY] = getBezierPath({
        sourceX: from.x,
        sourceY: from.y,
        sourcePosition: from.position,
        targetX: to.x,
        targetY: to.y,
        targetPosition: to.position,
      });
      const color = edge.color || (appearance ? palette.edge : "#94a3b8");
      const marker =
        edge.arrow === false
          ? ""
          : attribute("marker-end", `url(#${arrowMarker(color)})`);
      const startMarker =
        edge.startArrow === true
          ? attribute("marker-start", `url(#${arrowMarker(color)})`)
          : "";
      const relation =
        edge.kind === "academic"
          ? attribute("data-relation", edge.relation)
          : "";
      const label = labels
        ? connectionDisplayLabel(edge, labels)
        : (edge.label ??
          (edge.kind === "academic" ? edge.relation : undefined));
      let labelSvg = "";
      if (label) {
        const style = { fontSize: 12, ...edge.textStyle };
        const lines = label.split("\n");
        const fontSize = style.fontSize;
        const width =
          Math.max(
            ...lines.map((line) =>
              [...line].reduce(
                (sum, char) => sum + glyphWidth(char, fontSize),
                0,
              ),
            ),
          ) + 24;
        const height = lines.length * fontSize * 1.25 + 14;
        const clipId = `canvas-edge-label-${definitions.size}`;
        const x = labelX - width / 2;
        const y = labelY - height / 2;
        definitions.set(
          clipId,
          `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${width}" height="${height}"/></clipPath>`,
        );
        labelSvg =
          `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${palette.surface}"/>` +
          textElement(
            {
              id: edge.id,
              kind: "text",
              position: { x, y },
              width,
              height,
              data: { title: label },
              style: { ...style, textAlign: "center", verticalAlign: "middle" },
            },
            width,
            height,
            clipId,
            1.25,
            { horizontal: 12, vertical: 7 },
          );
      }
      return `<path${relation}${attribute("d", path)} fill="none"${attribute("stroke", color)} stroke-width="1.5"${attribute("stroke-dasharray", edge.dashed ? "6 4" : undefined)}${startMarker}${marker}/>${labelSvg}`;
    })
    .filter(Boolean)
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}">
<defs>${[...definitions.values()].join("")}</defs>
<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${backgroundColor}"/>
${frames}
${edges}
${shapes}
</svg>`;
}

export function svgToPngDataUrl(
  svg: string,
  width = 1600,
  height = 1200,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const encoded = encodeURIComponent(svg);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas unavailable"));
        return;
      }
      ctx.fillStyle = "#fbfbfc";
      ctx.fillRect(0, 0, width, height);
      const target = containGeometry(
        image.naturalWidth,
        image.naturalHeight,
        width,
        height,
      );
      ctx.drawImage(image, target.x, target.y, target.width, target.height);
      try {
        resolve(canvas.toDataURL("image/png"));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    image.onerror = () => reject(new Error("SVG render failed"));
    image.src = `data:image/svg+xml;charset=utf-8,${encoded}`;
  });
}
