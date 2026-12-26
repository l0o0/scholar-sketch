import MarkdownIt from "markdown-it";
import {
  attachmentSourceHref,
  getNoteTitle,
  literatureSourceHref,
  noteReferenceHref,
  noteSourceHref,
  quoteSourceHref,
  type AcademicNode,
  type CanvasNode,
  type FrameNode,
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

export function canvasGroups(doc: CanvasDocument) {
  const groups: { frame?: FrameNode; nodes: CanvasNode[] }[] = [];
  const members = new Map<string, CanvasNode[]>();
  for (const frame of doc.nodes
    .filter((node) => node.kind === "frame")
    .sort(compareReadingOrder)) {
    const nodes: CanvasNode[] = [];
    groups.push({ frame, nodes });
    members.set(frame.id, nodes);
  }
  const ungrouped: CanvasNode[] = [];
  for (const node of doc.nodes) {
    if (node.kind === "frame") continue;
    const group = node.frameId ? members.get(node.frameId) : undefined;
    (group ?? ungrouped).push(node);
  }
  if (ungrouped.length) groups.push({ nodes: ungrouped });
  for (const group of groups) group.nodes.sort(compareReadingOrder);
  return groups;
}

const markdown = new MarkdownIt({ html: false });

// If a following paragraph belongs to an unfinished fence, explicitly close
// it so the generated Zotero link can't appear as literal code on export.
function closeFence(value: string) {
  if (!/~~~|```/.test(value)) return value;
  const end = markdown.parse(value + "\n\nSource", {}).at(-1);
  return end?.type === "fence" ? value + "\n" + end.markup : value;
}

function sourceLink(label: string, href: string) {
  return `[${escapeMarkdownImageAlt(label)}](${href})`;
}

function appendDetails(
  lines: string[],
  node: AcademicNode,
  source: string,
  mode: "markdown" | "outline" | "card",
) {
  const appendCitation = (href: string, details: string) => {
    const link = sourceLink(source, href);
    if (mode === "card") {
      lines.push([link, inlineText(details)].filter(Boolean).join(" · "), "");
      return;
    }
    if (details) lines.push(details, "");
    lines.push(link, "");
  };
  if (node.kind === "literature") {
    const citation = [node.snapshot.creators, node.snapshot.year]
      .filter(Boolean)
      .join(" · ");
    appendCitation(literatureSourceHref(node.source), citation);
  } else if (node.kind === "quote") {
    const { text, comment, image, pageLabel, citation, annotationType, tags } =
      node.snapshot;
    if (image && mode === "markdown")
      lines.push(`![${annotationType || "Annotation"}](${image})`, "");
    const excerpt =
      text ||
      comment ||
      (mode === "card" ? "" : "Open the source to view this annotation");
    if (excerpt)
      lines.push(...excerpt.split(/\r?\n/).map((line) => `> ${line}`), "");
    if (text && comment)
      lines.push(mode === "markdown" ? comment : closeFence(comment), "");
    const metadata = (
      mode === "card"
        ? [citation, pageLabel, tags?.map((tag) => `#${tag}`).join(" ")]
        : [
            annotationType ? `Type: ${annotationType}` : undefined,
            pageLabel ? `Page: ${pageLabel}` : undefined,
            citation,
            tags?.length ? `Tags: ${tags.join(", ")}` : undefined,
          ]
    ).filter(Boolean);
    appendCitation(quoteSourceHref(node.source), metadata.join(" · "));
  } else if (node.kind === "note") {
    if (node.source && mode !== "markdown")
      lines.push(sourceLink(source, noteSourceHref(node.source)), "");
    if (node.references?.length)
      lines.push(
        ...node.references.map(
          (ref) => `- ${sourceLink(ref.title, noteReferenceHref(ref))}`,
        ),
        "",
      );
    if (node.attachments?.length)
      lines.push(
        ...node.attachments.map((attachment) => {
          const href =
            mode === "markdown"
              ? noteAttachmentExportHref(attachment)
              : attachment.source
                ? attachmentSourceHref(attachment.source)
                : undefined;
          return href
            ? `- ${sourceLink(attachment.title, href)}`
            : `- ${escapeMarkdownImageAlt(attachment.title)} (${attachment.contentType})`;
        }),
        "",
      );
  }
}

/** A slide block retains the card's Markdown and portable links, without document headings. */
export function canvasCardMarkdown(
  node: CanvasNode,
  labels: Partial<CanvasMarkdownLabels> = {},
): string {
  const source = labels.source ?? "Source";
  if (node.kind === "frame") return node.title;
  if (node.kind === "pdf" || node.kind === "attachment")
    return node.data.source
      ? sourceLink(
          node.data.title || source,
          attachmentSourceHref(node.data.source),
        )
      : node.data.title;
  if (
    node.kind !== "note" &&
    node.kind !== "quote" &&
    node.kind !== "literature"
  )
    return node.data.title;

  const lines: string[] = [];
  if (node.kind === "note") {
    const title = getNoteTitle(node);
    if (title) lines.push(`**${inlineText(title)}**`, "");
    if (node.content) {
      const more =
        node.source || node.references?.length || node.attachments?.length;
      lines.push(more ? closeFence(node.content) : node.content, "");
    }
  } else if (node.kind === "literature") {
    lines.push(closeFence(inlineText(node.snapshot.title)), "");
  }
  appendDetails(lines, node, source, "card");
  return lines.join("\n").trimEnd();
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
      if (node.kind === "note" && noteBody)
        lines.push(
          options.outlineOnly ? closeFence(node.content) : node.content,
          "",
        );
      appendDetails(
        lines,
        node,
        labels.source,
        options.outlineOnly ? "outline" : "markdown",
      );
      return;
    }

    lines.push(
      `${level ? "#".repeat(level) : "-"} ${basicKindLabel(node.kind)}: ${text} [${node.id}]`,
    );
    if (level) lines.push("");
    if (node.kind === "attachment" || node.kind === "pdf") {
      if (options.outlineOnly) {
        if (node.data.source)
          lines.push(
            sourceLink(labels.source, attachmentSourceHref(node.data.source)),
            "",
          );
        return;
      }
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
    const groups = canvasGroups(doc);
    const grouped = groups[0]?.frame !== undefined;
    for (const { frame, nodes } of groups) {
      if (frame)
        lines.push(
          `## ${inlineText(frame.title) || ACADEMIC_KIND_LABELS.frame}`,
          "",
        );
      else if (grouped) lines.push(`## ${inlineText(labels.ungrouped)}`, "");
      for (const node of nodes) appendNode(node, grouped ? 3 : 2);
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
