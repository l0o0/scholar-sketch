import {
  getNoteType,
  type CanvasNode,
  type FrameNode,
} from "../../../packages/whiteboard/src/model/academic";
import type { CanvasConnection } from "../../../packages/whiteboard/src/model/connection";
import type { CanvasDocument } from "../../../packages/whiteboard/src/model/document";
import {
  canvasCardMarkdown,
  canvasGroups,
} from "../../../packages/whiteboard/src/whiteboard/export-markdown";
import { getString } from "../../utils/locale";
import {
  outlineLabels,
  outlineText,
  outlineDocument,
} from "../whiteboard/outline";
import { suggestSlideLayout } from "./auto-layout";
import { SLIDE_SOURCE_LINK } from "./block-text";
import { deckFromOutline } from "./outline";
import type { Slide, SlideDeck } from "./schema";

const order = [
  "question",
  "literature",
  "quote",
  "evidence",
  "note",
  "claim",
  "summary",
];
function role(node: CanvasNode) {
  if (node.kind === "note") return getNoteType(node);
  if (
    node.kind === "literature" ||
    node.kind === "quote" ||
    node.kind === "frame"
  )
    return node.kind;
  return "note";
}

type Group = {
  frame?: FrameNode;
  nodes: CanvasNode[];
  edges?: CanvasConnection[];
};

/** Frame membership is explicit. Only split an unframed board into separate
 * lines of inquiry, preserving the reading order inside each role. */
function presentationGroups(doc: CanvasDocument): Group[] {
  const groups = canvasGroups(doc);
  if (groups.length !== 1 || groups[0].frame || !doc.connections.length)
    return groups;
  const neighbors = new Map(doc.nodes.map((n) => [n.id, [] as string[]]));
  for (const edge of doc.connections) {
    neighbors.get(edge.source)?.push(edge.target);
    neighbors.get(edge.target)?.push(edge.source);
  }
  const parts = new Map<string, Group>();
  const result: Group[] = [];
  const other: Group = { nodes: [] };
  for (const node of groups[0].nodes) {
    if (!neighbors.get(node.id)?.length) {
      other.nodes.push(node);
      continue;
    }
    if (!parts.has(node.id)) {
      const group: Group = { nodes: [], edges: [] };
      result.push(group);
      const stack = [node.id];
      while (stack.length) {
        const next = stack.pop()!;
        if (parts.has(next)) continue;
        parts.set(next, group);
        for (const neighbor of neighbors.get(next) ?? []) stack.push(neighbor);
      }
    }
    parts.get(node.id)!.nodes.push(node);
  }
  for (const edge of doc.connections) parts.get(edge.source)?.edges?.push(edge);
  if (other.nodes.length) result.push(other);
  return result;
}

function relationLabel(edge: CanvasConnection) {
  const type =
    edge.kind === "academic"
      ? getString(`whiteboard-relation-${edge.relation}`)
      : "";
  return [type, edge.label?.trim()].filter(Boolean).join(" · ");
}

/** A diamond with exactly four directed edges is unambiguous. Don't infer
 * support, direction or a missing relationship from the card positions. */
function comparison(
  id: string,
  nodes: CanvasNode[],
  edges: CanvasConnection[],
  source: string,
): Slide | undefined {
  if (
    nodes.length !== 4 ||
    edges.length !== 4 ||
    nodes.some((n) => n.kind !== "note")
  )
    return;
  const [question, a, b, claim] = nodes;
  if (
    role(question) !== "question" ||
    role(a) !== "evidence" ||
    role(b) !== "evidence" ||
    !["claim", "summary"].includes(role(claim))
  )
    return;
  const texts = nodes.map((n) => canvasCardMarkdown(n, { source }));
  if (
    texts.some(
      (t, i) =>
        !t.trim() ||
        /^\s|[\r\n]|^[-#>*_~\x60]|^\{\{mean\}\}$/.test(t) ||
        t.replace(SLIDE_SOURCE_LINK, "$1").replace(/[^\u0020-\u00ff]/gu, "xx")
          .length > [56, 80, 80, 92][i],
    )
  )
    return;
  const blocks: Slide["blocks"] = [
    { id: id + "-question", type: "heading", text: texts[0] },
  ];
  for (const [i, node] of [a, b].entries()) {
    const incoming = edges.find(
      (e) => e.source === question.id && e.target === node.id,
    );
    const outgoing = edges.find(
      (e) => e.source === node.id && e.target === claim.id,
    );
    if (
      !incoming ||
      !outgoing ||
      [incoming, outgoing].some((e) => e.startArrow || e.arrow === false)
    )
      return;
    const captions = [incoming, outgoing].map(relationLabel);
    if (
      captions.some(
        (c) =>
          c.replace(/[^\u0020-\u00ff]/gu, "xx").length > 28 ||
          /[\n\r*\x60[\]<>]/.test(c),
      )
    )
      return;
    const [from, to] = captions.map((c) => (c ? "↓ " + c : "↓"));
    blocks.push({
      id: id + "-evidence-" + (i + 1),
      type: "text",
      text: "**" + from + "**\n\n" + texts[i + 1] + "\n\n*" + to + "*",
    });
  }
  blocks.push({ id: id + "-finding", type: "heading", text: texts[3] });
  return { id, layout: "two-column", blocks };
}

function slideLines(markdown: string) {
  return markdown
    .replace(SLIDE_SOURCE_LINK, "$1")
    .split("\n")
    .reduce(
      (total, line) =>
        total +
        Math.max(
          1,
          Math.ceil(line.replace(/[^\u0020-\u00ff]/gu, "xx").length / 72),
        ),
      0,
    );
}

/** Use the checked snapshot directly. Parsing a concatenated outline lets a heading
 * or an unfinished fence in one card change the meaning of the following cards. */
export function deckFromCanvas(title: string, doc: CanvasDocument): SlideDeck {
  const labels = {
    ...outlineLabels(),
    frame: getString("whiteboard-kind-frame"),
    question: getString("whiteboard-add-question"),
    claim: getString("whiteboard-add-claim"),
    summary: getString("whiteboard-add-summary"),
    literature: getString("whiteboard-kind-literature"),
  };
  const groups = presentationGroups(outlineDocument(doc));
  const framed = groups.some((group) => group.frame);
  const slides: Slide[] = [];
  const addPage = (heading: string, bodies: string[]) => {
    const id = "slide-" + (slides.length + 1);
    const blocks: Slide["blocks"] = [
      { id: id + "-heading", type: "heading", text: heading },
      ...bodies.map((text, i) => ({
        id: id + "-card-" + (i + 1),
        type: "text" as const,
        text,
      })),
    ];
    slides.push({
      id,
      blocks,
      layout: bodies.length ? suggestSlideLayout(blocks) : "section",
    });
  };
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  const numbered = new Map<string, number>();
  for (const node of doc.nodes)
    counts.set(role(node), (counts.get(role(node)) ?? 0) + 1);
  const name = (node: CanvasNode) => {
    const key = role(node);
    const index = (numbered.get(key) ?? 0) + 1;
    numbered.set(key, index);
    const text =
      labels[key] +
      (counts.get(key)! > 1 ? " " + String(index).padStart(2, "0") : "");
    names.set(node.id, text);
    return text;
  };
  const connected = new Set(
    doc.connections.flatMap((edge) => [edge.source, edge.target]),
  );
  const shown = new Set<string>();
  for (const { frame, nodes, edges } of groups) {
    // Respect an author's frame order. On an unframed research board a
    // vertically centred question can otherwise appear after its evidence.
    if (edges && nodes.some((n) => role(n) === "question")) {
      nodes.sort((a, b) => order.indexOf(role(a)) - order.indexOf(role(b)));
      const page = comparison(
        "slide-" + (slides.length + 1),
        nodes,
        edges,
        labels.source,
      );
      if (page) {
        slides.push(page);
        for (const edge of edges) shown.add(edge.id);
        continue;
      }
    }
    const groupTitle = frame
      ? outlineText(frame.title.trim()) || labels.frame
      : framed
        ? labels.ungrouped
        : undefined;
    if (frame && groupTitle) {
      names.set(frame.id, groupTitle);
      if (!nodes.length) addPage(groupTitle, []);
    }
    let bodies: string[] = [],
      lines = 0,
      previous = "";
    const flush = () => {
      if (bodies.length) addPage(groupTitle || previous, bodies);
      bodies = [];
      lines = 0;
    };
    for (const node of nodes) {
      const label = name(node);
      const kind = role(node);
      const heading = labels[kind];
      let body = canvasCardMarkdown(node, labels);
      if (!body.trim()) body = label;
      const pairable =
        kind === "evidence" &&
        !body.includes("\n") &&
        !/^[#>*_~\x60-]/.test(body);
      if (
        connected.has(node.id) &&
        (groupTitle || counts.get(kind)! > 1) &&
        body !== label
      )
        body = "**" + label + "**\n\n" + (pairable ? "- " : "") + body;
      const size = slideLines(body);
      if (
        (!groupTitle && heading !== previous) ||
        bodies.length >= 4 ||
        lines + size > 11 ||
        (kind === "evidence" && bodies.length === 2)
      )
        flush();
      bodies.push(body);
      previous = heading;
      lines += size + 1;
    }
    flush();
  }
  // Retain explicit edges only. Repeating whole excerpts here would duplicate
  // PDF destinations and allow one card's formatting to spill into another.
  const relation = getString("whiteboard-edge-relation");
  const links = doc.connections
    .filter((edge) => !shown.has(edge.id))
    .map((edge) => {
      const arrow = edge.startArrow
        ? edge.arrow === false
          ? "←"
          : "↔"
        : edge.arrow === false
          ? "—"
          : "→";
      const caption = relationLabel(edge);
      return (
        "**" +
        names.get(edge.source) +
        "**　" +
        arrow +
        "　**" +
        names.get(edge.target) +
        "**" +
        (caption ? "　" + outlineText(caption) : "")
      );
    });
  for (let i = 0; i < links.length; i += 4)
    addPage(relation, links.slice(i, i + 4));
  return slides.length
    ? { schemaVersion: 1, title, slides }
    : deckFromOutline(title, "");
}
