import type { NoteDocument, PortableNote } from "./note-links";

export interface GraphNode {
  id: string;
  title: string;
  /** Number of distinct linked notes, in either direction. */
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface NoteGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export function noteId(note: Pick<PortableNote, "libraryID" | "key">): string {
  return `${note.libraryID}:${note.key}`;
}

/**
 * Notes and the links between them. `resolve` turns a link in one note into
 * the note it names; unresolved links, self links and duplicates are dropped.
 */
export function buildNoteGraph(
  notes: readonly NoteDocument[],
  resolve: (href: string, from: NoteDocument) => PortableNote | undefined,
): NoteGraph {
  const ids = new Set(notes.map(noteId));
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  const neighbours = new Map<string, Set<string>>();
  for (const note of notes) {
    const source = noteId(note);
    for (const link of note.links ?? []) {
      const resolved = resolve(link.href, note);
      if (!resolved) continue;
      const target = noteId(resolved);
      if (target === source || !ids.has(target)) continue;
      const key = `${source}>${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source, target });
      for (const [a, b] of [
        [source, target],
        [target, source],
      ]) {
        if (!neighbours.has(a)) neighbours.set(a, new Set());
        neighbours.get(a)!.add(b);
      }
    }
  }
  return {
    nodes: notes.map((note) => ({
      id: noteId(note),
      title: note.title || note.filename,
      degree: neighbours.get(noteId(note))?.size ?? 0,
    })),
    edges,
  };
}

/** The notes within `depth` links of `center`, in either direction. */
export function localGraph(
  graph: NoteGraph,
  center: string,
  depth: number,
): NoteGraph {
  const keep = new Set([center]);
  let frontier = [center];
  for (let step = 0; step < depth; step++) {
    const next: string[] = [];
    for (const edge of graph.edges)
      for (const [from, to] of [
        [edge.source, edge.target],
        [edge.target, edge.source],
      ])
        if (frontier.includes(from) && !keep.has(to)) {
          keep.add(to);
          next.push(to);
        }
    frontier = next;
  }
  return {
    nodes: graph.nodes.filter((node) => keep.has(node.id)),
    edges: graph.edges.filter(
      (edge) => keep.has(edge.source) && keep.has(edge.target),
    ),
  };
}

export interface Point {
  x: number;
  y: number;
}

/**
 * A deterministic force layout: nodes start on a sunflower spiral, repel
 * each other, are pulled together along links and toward the centre. Cost is O(n²) per step, so callers cap the node count.
 */
export function layoutGraph(
  graph: NoteGraph,
  iterations = 300,
): Map<string, Point> {
  const count = graph.nodes.length;
  const index = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const xs = new Float64Array(count),
    ys = new Float64Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const radius = 30 * Math.sqrt(i + 0.5);
    xs[i] = radius * Math.cos(i * golden);
    ys[i] = radius * Math.sin(i * golden);
  }
  const links = graph.edges.flatMap((edge) => {
    const a = index.get(edge.source),
      b = index.get(edge.target);
    return a === undefined || b === undefined ? [] : [[a, b] as const];
  });
  // Fruchterman–Reingold: repulsion k²/d, attraction d²/k, and moves
  // capped by a temperature that cools to settle the layout.
  const k = 70;
  for (let step = 0; step < iterations; step++) {
    const temperature = 40 * (1 - step / iterations) + 0.5;
    const dx = new Float64Array(count),
      dy = new Float64Array(count);
    for (let i = 0; i < count; i++)
      for (let j = i + 1; j < count; j++) {
        let x = xs[i] - xs[j],
          y = ys[i] - ys[j];
        let distance = Math.hypot(x, y);
        if (distance < 0.01) {
          x = 0.01 * (i - j);
          y = 0.01;
          distance = Math.hypot(x, y);
        }
        const force = (k * k) / distance;
        dx[i] += (x / distance) * force;
        dy[i] += (y / distance) * force;
        dx[j] -= (x / distance) * force;
        dy[j] -= (y / distance) * force;
      }
    for (const [a, b] of links) {
      const x = xs[a] - xs[b],
        y = ys[a] - ys[b];
      const distance = Math.max(0.01, Math.hypot(x, y));
      const force = (distance * distance) / k;
      dx[a] -= (x / distance) * force;
      dy[a] -= (y / distance) * force;
      dx[b] += (x / distance) * force;
      dy[b] += (y / distance) * force;
    }
    for (let i = 0; i < count; i++) {
      // Gravity keeps unlinked notes from drifting off.
      dx[i] -= xs[i] * 0.5;
      dy[i] -= ys[i] * 0.5;
      const length = Math.hypot(dx[i], dy[i]);
      if (!length) continue;
      const move = Math.min(length, temperature);
      xs[i] += (dx[i] / length) * move;
      ys[i] += (dy[i] / length) * move;
    }
  }
  return new Map(
    graph.nodes.map((node, i) => [
      node.id,
      { x: Math.round(xs[i] * 10) / 10, y: Math.round(ys[i] * 10) / 10 },
    ]),
  );
}
