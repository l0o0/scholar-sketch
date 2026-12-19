import { getString } from "../../utils/locale";
import {
  buildNoteGraph,
  layoutGraph,
  localGraph,
  noteId,
  type NoteGraph,
} from "./note-graph";
import type { NoteDocument } from "./note-links";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
/** The whole-library view keeps the best-connected notes beyond this. */
export const MAX_GRAPH_NODES = 300;
/** Labels stay readable below this; larger graphs label on hover. */
const LABEL_LIMIT = 80;

export interface GraphViewDependencies {
  notes(): Promise<NoteDocument[]>;
  resolve(
    href: string,
    from: NoteDocument,
    notes: NoteDocument[],
  ): NoteDocument | undefined;
  open(note: NoteDocument): Promise<boolean>;
}

type Scope = "local" | "library";

/** Trims a library graph to the most linked notes, optionally dropping orphans. */
export function libraryView(
  graph: NoteGraph,
  orphans: boolean,
  center: string,
): { graph: NoteGraph; trimmed: boolean } {
  let nodes = orphans
    ? graph.nodes
    : graph.nodes.filter((node) => node.degree > 0 || node.id === center);
  const trimmed = nodes.length > MAX_GRAPH_NODES;
  if (trimmed)
    nodes = [...nodes]
      .sort(
        (a, b) =>
          Number(b.id === center) - Number(a.id === center) ||
          b.degree - a.degree,
      )
      .slice(0, MAX_GRAPH_NODES);
  const keep = new Set(nodes.map((node) => node.id));
  return {
    graph: {
      nodes,
      edges: graph.edges.filter(
        (edge) => keep.has(edge.source) && keep.has(edge.target),
      ),
    },
    trimmed,
  };
}

/**
 * The note graph: by default the current note and the notes within two
 * links of it, or the whole library. Click or press Enter on a note to open
 * it; drag to pan and scroll to zoom.
 */
export async function showNoteGraph(
  win: Window,
  currentItem: Zotero.Item,
  deps: GraphViewDependencies,
) {
  const doc = win.document;
  const html = <T extends HTMLElement>(tag: string, text?: string) => {
    const node = doc.createElementNS(HTML_NS, tag) as T;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = <T extends SVGElement>(
    tag: string,
    attrs: Record<string, string | number> = {},
  ) => {
    const node = doc.createElementNS(SVG_NS, tag) as T;
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, String(value));
    return node;
  };
  const dialog = html<HTMLDialogElement>("dialog");
  dialog.className = "zmd-graph";
  dialog.setAttribute("aria-label", getString("graph-title"));
  dialog.style.cssText =
    "width:min(960px,92vw);height:min(720px,86vh);padding:0;display:flex;flex-direction:column;background:Canvas;color:CanvasText;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:10px;font:13px/1.4 system-ui,sans-serif;overflow:hidden";
  const bar = html<HTMLDivElement>("div");
  bar.style.cssText =
    "display:flex;gap:10px;align-items:center;padding:10px 14px;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,Canvas)";
  const heading = html<HTMLHeadingElement>("h2", getString("graph-title"));
  heading.style.cssText = "margin:0;font-size:15px;flex:1";
  const scopeSelect = html<HTMLSelectElement>("select");
  scopeSelect.setAttribute("aria-label", getString("graph-scope"));
  for (const [value, label] of [
    ["local", getString("graph-scope-local")],
    ["library", getString("graph-scope-library")],
  ]) {
    const option = html<HTMLOptionElement>("option", label);
    option.value = value;
    scopeSelect.append(option);
  }
  const orphansLabel = html<HTMLLabelElement>("label");
  const orphans = html<HTMLInputElement>("input");
  orphans.type = "checkbox";
  orphansLabel.append(orphans, ` ${getString("graph-orphans")}`);
  const close = html<HTMLButtonElement>("button", getString("graph-close"));
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  bar.append(heading, scopeSelect, orphansLabel, close);
  const status = html<HTMLParagraphElement>("p");
  status.setAttribute("role", "status");
  status.style.cssText =
    "margin:0;padding:4px 14px;opacity:.75;min-height:1.4em";
  const canvas = svg<SVGSVGElement>("svg", { role: "group" });
  canvas.setAttribute("aria-label", getString("graph-title"));
  (canvas as unknown as HTMLElement).style.cssText =
    "flex:1;width:100%;cursor:grab;user-select:none";
  dialog.append(bar, status, canvas);
  dialog.addEventListener("close", () => dialog.remove());
  (doc.body ?? doc.documentElement).append(dialog);
  dialog.showModal();
  status.textContent = getString("graph-loading");

  const notes = await deps.notes();
  if (!dialog.isConnected) return dialog;
  const byId = new Map(notes.map((note) => [noteId(note), note]));
  const full = buildNoteGraph(notes, (href, from) =>
    deps.resolve(href, from, notes),
  );
  const center = noteId(
    currentItem as unknown as { libraryID: number; key: string },
  );
  let view = { x: -400, y: -300, width: 800, height: 600 };
  const applyView = () =>
    canvas.setAttribute(
      "viewBox",
      `${view.x} ${view.y} ${view.width} ${view.height}`,
    );

  const render = () => {
    const scope = scopeSelect.value as Scope;
    orphansLabel.hidden = scope === "local";
    const { graph, trimmed } =
      scope === "local"
        ? { graph: localGraph(full, center, 2), trimmed: false }
        : libraryView(full, orphans.checked, center);
    status.textContent = !graph.nodes.length
      ? getString("graph-empty")
      : trimmed
        ? getString("graph-trimmed", { args: { count: MAX_GRAPH_NODES } })
        : getString("graph-count", {
            args: { notes: graph.nodes.length, links: graph.edges.length },
          });
    canvas.replaceChildren();
    const positions = layoutGraph(graph);
    const xs = [...positions.values()].map((p) => p.x),
      ys = [...positions.values()].map((p) => p.y);
    const pad = 60;
    view = xs.length
      ? {
          x: Math.min(...xs) - pad,
          y: Math.min(...ys) - pad,
          width: Math.max(200, Math.max(...xs) - Math.min(...xs) + 2 * pad),
          height: Math.max(160, Math.max(...ys) - Math.min(...ys) + 2 * pad),
        }
      : view;
    applyView();
    const edgeLayer = svg<SVGGElement>("g", {
      stroke: "currentColor",
      "stroke-opacity": 0.25,
    });
    const lines = new Map<string, SVGLineElement[]>();
    for (const edge of graph.edges) {
      const a = positions.get(edge.source)!,
        b = positions.get(edge.target)!;
      const line = svg<SVGLineElement>("line", {
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
      });
      edgeLayer.append(line);
      for (const id of [edge.source, edge.target]) {
        if (!lines.has(id)) lines.set(id, []);
        lines.get(id)!.push(line);
      }
    }
    canvas.append(edgeLayer);
    const showLabels = graph.nodes.length <= LABEL_LIMIT;
    for (const node of graph.nodes) {
      const point = positions.get(node.id)!;
      const current = node.id === center;
      const group = svg<SVGGElement>("g", {
        transform: `translate(${point.x} ${point.y})`,
        tabindex: 0,
        role: "link",
        "aria-label": node.title,
        "data-note": node.id,
      });
      (group as unknown as HTMLElement).style.cursor = "pointer";
      const radius = 4 + Math.min(10, Math.sqrt(node.degree) * 2);
      group.append(
        svg("circle", {
          r: radius,
          fill: current
            ? "var(--zmd-accent, #2563eb)"
            : "color-mix(in srgb, CanvasText 55%, Canvas)",
          stroke: "Canvas",
          "stroke-width": 1.5,
        }),
      );
      const label = svg<SVGTextElement>("text", {
        y: radius + 12,
        "text-anchor": "middle",
        "font-size": 11,
        fill: "currentColor",
      });
      label.textContent =
        node.title.length > 40 ? `${node.title.slice(0, 39)}…` : node.title;
      if (!showLabels && !current) label.setAttribute("visibility", "hidden");
      group.append(label);
      const highlight = (on: boolean) => {
        for (const line of lines.get(node.id) ?? [])
          line.setAttribute("stroke-opacity", on ? "0.9" : "");
        if (!showLabels && !current)
          label.setAttribute("visibility", on ? "visible" : "hidden");
      };
      group.addEventListener("mouseenter", () => highlight(true));
      group.addEventListener("mouseleave", () => highlight(false));
      group.addEventListener("focus", () => highlight(true));
      group.addEventListener("blur", () => highlight(false));
      const open = () => {
        const note = byId.get(node.id);
        if (note)
          void deps.open(note).then((opened) => {
            if (opened) dialog.close();
          });
      };
      group.addEventListener("click", open);
      group.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
      canvas.append(group);
    }
  };

  let drag: { x: number; y: number; view: typeof view } | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if ((event.target as Element).closest("[data-note]")) return;
    drag = { x: event.clientX, y: event.clientY, view: { ...view } };
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const scale = view.width / Math.max(1, canvas.clientWidth || 800);
    view = {
      ...drag.view,
      x: drag.view.x - (event.clientX - drag.x) * scale,
      y: drag.view.y - (event.clientY - drag.y) * scale,
    };
    applyView();
  });
  canvas.addEventListener("pointerup", () => (drag = null));
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
      const cx = view.x + view.width / 2,
        cy = view.y + view.height / 2;
      view = {
        width: view.width * factor,
        height: view.height * factor,
        x: cx - (view.width * factor) / 2,
        y: cy - (view.height * factor) / 2,
      };
      applyView();
    },
    { passive: false },
  );
  scopeSelect.addEventListener("change", render);
  orphans.addEventListener("change", render);
  render();
  (
    canvas.querySelector<SVGGElement>(`[data-note="${center}"]`) ?? close
  ).focus();
  return dialog;
}
