import {
  attachmentSourceHref,
  getNoteTitle,
  literatureSourceHref,
  noteReferenceHref,
  quoteSourceHref,
  type CanvasNode,
  type NoteAttachment,
} from "../model/academic";
import type { CanvasDocument } from "../model/document";
import { isSafeAttachmentDataUrl } from "../model/file-attachment";
import { originalImagePreview } from "./file-import";

export function canvasNodeText(node: CanvasNode): string {
  switch (node.kind) {
    case "literature":
      return node.snapshot.title;
    case "quote":
      return (
        [node.snapshot.text, node.snapshot.comment]
          .filter(Boolean)
          .join("\n") ||
        node.snapshot.annotationType ||
        ""
      );
    case "note":
      return node.content;
    case "frame":
      return node.title;
    case "item":
    case "pdf":
    case "attachment":
    case "text":
    case "rect":
    case "ellipse":
    case "line":
    case "arrow":
      return node.data.title;
  }
  node satisfies never;
  throw new Error("Unsupported canvas node kind.");
}

const ACADEMIC_KIND_ORDER = ["literature", "quote", "note", "frame"] as const;

const ACADEMIC_KIND_LABELS = {
  literature: "Literature",
  quote: "Quote",
  note: "Note",
  frame: "Frame",
} as const;

const ACADEMIC_KINDS = new Set<CanvasNode["kind"]>(ACADEMIC_KIND_ORDER);

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function inlineText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function compareNodes(a: CanvasNode, b: CanvasNode): number {
  return (
    compareStrings(
      inlineText(canvasNodeText(a)),
      inlineText(canvasNodeText(b)),
    ) || compareStrings(a.id, b.id)
  );
}

function basicKindLabel(kind: CanvasNode["kind"]): string {
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
}

export interface CanvasMarkdownLabels {
  source: string;
  ungrouped: string;
  evidence: string;
  note: string;
  quote: string;
}

export interface CanvasMarkdownOptions {
  organization?: "type" | "group";
  outlineOnly?: boolean;
  labels?: Partial<CanvasMarkdownLabels>;
}

export function compareReadingOrder(a: CanvasNode, b: CanvasNode): number {
  return (
    a.position.y - b.position.y ||
    a.position.x - b.position.x ||
    compareStrings(a.id, b.id)
  );
}

export function buildCanvasMarkdown(
  doc: CanvasDocument,
  options: CanvasMarkdownOptions = {},
): string {
  const labels: CanvasMarkdownLabels = {
    source: "Source",
    ungrouped: "Ungrouped",
    evidence: "Evidence",
    note: "Note",
    quote: "Quote",
    ...options.labels,
  };
  const lines = ["# Academic Canvas", ""];
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));
  const textCounts = new Map<string, number>();
  for (const node of doc.nodes) {
    const text = inlineText(canvasNodeText(node)) || node.kind;
    textCounts.set(text, (textCounts.get(text) ?? 0) + 1);
  }

  const endpointText = (id: string): string => {
    const node = byId.get(id);
    if (!node) return `[missing: ${id}]`;
    const text = inlineText(canvasNodeText(node)) || node.kind;
    return (textCounts.get(text) ?? 0) > 1 ? `${text} [${node.id}]` : text;
  };

  const appendNode = (node: CanvasNode, level?: 2 | 3) => {
    const text = inlineText(canvasNodeText(node)) || node.kind;
    if (
      node.kind === "literature" ||
      node.kind === "quote" ||
      node.kind === "note" ||
      node.kind === "frame"
    ) {
      // A quote or multi-line note already supplies the slide body. Reusing
      // it as a heading duplicates whole excerpts and PDF coordinate links.
      const noteBody =
        node.kind === "note" &&
        (/\r?\n/.test(node.content) ||
          (options.outlineOnly && node.content.includes("](zotero://")));
      if (options.outlineOnly && (node.kind === "quote" || noteBody)) {
        const title = node.kind === "note" && getNoteTitle(node);
        if (level !== 3 || title) {
          const fallback =
            node.kind === "quote"
              ? labels.quote
              : node.kind === "note" && node.noteType === "evidence"
                ? labels.evidence
                : labels.note;
          lines.push(
            "#".repeat(level ?? 2) + " " + inlineText(title || fallback),
            "",
          );
        }
      } else {
        lines.push(
          "#".repeat(level ?? 2) +
            " " +
            ACADEMIC_KIND_LABELS[node.kind] +
            ": " +
            text,
          "",
        );
      }
      if (node.kind === "literature") {
        const citation = [node.snapshot.creators, node.snapshot.year]
          .filter(Boolean)
          .join(" · ");
        if (citation) lines.push(citation, "");
        lines.push(
          `[${escapeMarkdownImageAlt(labels.source)}](${literatureSourceHref(node.source)})`,
          "",
        );
      } else if (node.kind === "quote") {
        if (node.snapshot.image && !options.outlineOnly)
          lines.push(
            `![${node.snapshot.annotationType || "Annotation"}](${node.snapshot.image})`,
            "",
          );
        lines.push(
          ...(
            node.snapshot.text ||
            node.snapshot.comment ||
            "Open the source to view this annotation"
          )
            .split(/\r?\n/)
            .map((line) => `> ${line}`),
          "",
        );
        if (node.snapshot.text && node.snapshot.comment)
          lines.push(node.snapshot.comment, "");
        const metadata = [
          node.snapshot.annotationType
            ? `Type: ${node.snapshot.annotationType}`
            : undefined,
          node.snapshot.pageLabel
            ? `Page: ${node.snapshot.pageLabel}`
            : undefined,
          node.snapshot.citation,
          node.snapshot.tags?.length
            ? `Tags: ${node.snapshot.tags.join(", ")}`
            : undefined,
        ].filter(Boolean);
        if (metadata.length) lines.push(metadata.join(" · "), "");
        lines.push(
          `[${escapeMarkdownImageAlt(labels.source)}](${quoteSourceHref(node.source)})`,
          "",
        );
      } else if (node.kind === "note" && noteBody) {
        lines.push(node.content, "");
      }
      if (node.kind === "note" && node.references?.length) {
        lines.push(
          ...node.references.map(
            (reference) =>
              `- [${escapeMarkdownImageAlt(reference.title)}](${noteReferenceHref(reference)})`,
          ),
          "",
        );
      }
      if (node.kind === "note" && node.attachments?.length) {
        lines.push(
          ...node.attachments.map((attachment) => {
            const href = options.outlineOnly
              ? undefined
              : noteAttachmentExportHref(attachment);
            return href
              ? `- [${escapeMarkdownImageAlt(attachment.title)}](${href})`
              : `- ${escapeMarkdownImageAlt(attachment.title)} (${attachment.contentType})`;
          }),
          "",
        );
      }
      return;
    }

    lines.push(
      `${level ? "#".repeat(level) : "-"} ${basicKindLabel(node.kind)}: ${text} [${node.id}]`,
    );
    if (level) lines.push("");
    if (
      !options.outlineOnly &&
      (node.kind === "attachment" || node.kind === "pdf")
    ) {
      const preview = originalImagePreview(
        node.data.image,
        node.data.fileData,
        node.data.contentType,
      );
      const indent = level ? "" : "  ";
      if (preview) {
        lines.push(
          `${indent}![${escapeMarkdownImageAlt(node.data.title)}](${preview})`,
        );
      } else {
        const fileHref = attachmentExportHref(node);
        if (fileHref) {
          lines.push(
            `${indent}[${escapeMarkdownImageAlt(node.data.title)}](${fileHref})`,
          );
        }
      }
      if (level) lines.push("");
    }
  };

  if (options.organization === "group") {
    const frames = doc.nodes
      .filter((node) => node.kind === "frame")
      .sort(compareReadingOrder);
    const members = new Map(
      frames.map((frame) => [frame.id, [] as CanvasNode[]]),
    );
    const ungrouped: CanvasNode[] = [];
    for (const node of doc.nodes) {
      if (node.kind === "frame") continue;
      const group = node.frameId ? members.get(node.frameId) : undefined;
      (group ?? ungrouped).push(node);
    }
    for (const frame of frames) {
      lines.push(
        `## ${inlineText(frame.title) || ACADEMIC_KIND_LABELS.frame}`,
        "",
      );
      for (const node of members.get(frame.id)!.sort(compareReadingOrder))
        appendNode(node, 3);
    }
    if (frames.length && ungrouped.length) {
      lines.push(`## ${inlineText(labels.ungrouped)}`, "");
    }
    for (const node of ungrouped.sort(compareReadingOrder)) {
      appendNode(node, frames.length ? 3 : 2);
    }
  } else {
    for (const kind of ACADEMIC_KIND_ORDER) {
      const nodes = doc.nodes
        .filter((node) => node.kind === kind)
        .sort(compareNodes);
      for (const node of nodes) appendNode(node);
    }
    const basicNodes = doc.nodes
      .filter((node) => !ACADEMIC_KINDS.has(node.kind))
      .sort((a, b) => compareStrings(a.kind, b.kind) || compareNodes(a, b));
    if (basicNodes.length) {
      lines.push("## Other objects", "");
      for (const node of basicNodes) appendNode(node);
      lines.push("");
    }
  }

  if (doc.connections.length) {
    const relationships = doc.connections
      .map((connection) => ({
        id: connection.id,
        relation:
          connection.kind === "academic"
            ? connection.relation
            : inlineText(connection.label ?? "") || "connects",
        source: endpointText(connection.source),
        target: endpointText(connection.target),
      }))
      .sort(
        (a, b) =>
          compareStrings(a.relation, b.relation) ||
          compareStrings(a.source, b.source) ||
          compareStrings(a.target, b.target) ||
          compareStrings(a.id, b.id),
      );
    lines.push("## Relationships", "");
    for (const relationship of relationships) {
      lines.push(
        `- ${relationship.relation}: ${relationship.source} → ${relationship.target}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n") + "\n";
}

export function attachmentExportHref(
  node: Extract<CanvasNode, { kind: "attachment" | "pdf" }>,
): string | undefined {
  const fileData = node.data.fileData;
  if (!fileData && node.data.source)
    return attachmentSourceHref(node.data.source);
  if (!fileData || !isSafeAttachmentDataUrl(fileData)) return undefined;
  const mimeType = fileData.slice(5, fileData.indexOf(",")).split(";", 1)[0];
  if (
    /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)$/iu.test(mimeType)
  ) {
    return undefined;
  }
  return fileData;
}

function noteAttachmentExportHref(
  attachment: NoteAttachment,
): string | undefined {
  if (!attachment.fileData && attachment.source)
    return attachmentSourceHref(attachment.source);
  if (!isSafeAttachmentDataUrl(attachment.fileData)) return undefined;
  const mimeType = attachment.fileData
    .slice(5, attachment.fileData.indexOf(","))
    .split(";", 1)[0];
  return /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)$/iu.test(
    mimeType,
  )
    ? undefined
    : attachment.fileData;
}

function escapeMarkdownImageAlt(value: string): string {
  return value.replace(/[[\]\\]/g, "\\$&").replace(/[\r\n]/g, " ");
}
