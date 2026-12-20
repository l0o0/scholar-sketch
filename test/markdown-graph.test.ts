import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  buildNoteGraph,
  layoutGraph,
  localGraph,
  noteId,
} from "../src/modules/markdown/note-graph";
import {
  MAX_GRAPH_NODES,
  libraryView,
  showNoteGraph,
} from "../src/modules/markdown/graph-view";
import {
  extractNoteLinks,
  formatNoteLink,
  type NoteDocument,
} from "../src/modules/markdown/note-links";

const doc = (key: string, title: string, content: string) =>
  ({
    libraryID: 1,
    key,
    title,
    filename: `${title}.md`,
    content,
    links: extractNoteLinks(content),
  }) as NoteDocument;
const notes = [
  doc(
    "AAAAAAAA",
    "Hub",
    "[[Spoke one]] [[Spoke two]] [[Spoke one]] [[Hub]] [[Missing]]",
  ),
  doc("BBBBBBBB", "Spoke one", "back to [[Hub]] and [[Far]]"),
  doc("CCCCCCCC", "Spoke two", "no links"),
  doc("DDDDDDDD", "Far", "[[Farther]]"),
  doc("EEEEEEEE", "Farther", ""),
  doc("FFFFFFFF", "Orphan", ""),
];
test("the graph links notes once each way and ignores self and missing links", () => {
  const graph = buildNoteGraph(notes);
  assert.deepEqual(
    graph.edges.map((e) => `${e.source.slice(2, 3)}>${e.target.slice(2, 3)}`),
    ["A>B", "A>C", "B>A", "B>D", "D>E"],
  );
  const degree = Object.fromEntries(
    graph.nodes.map((n) => [n.title, n.degree]),
  );
  assert.deepEqual(degree, {
    Hub: 2,
    "Spoke one": 2,
    "Spoke two": 1,
    Far: 2,
    Farther: 1,
    Orphan: 0,
  });
});

test("the local graph keeps notes within two links of the current note", () => {
  const graph = buildNoteGraph(notes);
  const titles = (g: typeof graph) => g.nodes.map((n) => n.title).sort();
  assert.deepEqual(titles(localGraph(graph, noteId(notes[0]), 2)), [
    "Far",
    "Hub",
    "Spoke one",
    "Spoke two",
  ]);
  assert.deepEqual(titles(localGraph(graph, noteId(notes[5]), 2)), ["Orphan"]);
});

test("the library view hides orphans unless asked and trims large graphs", () => {
  const graph = buildNoteGraph(notes);
  assert.equal(libraryView(graph, false, "none").graph.nodes.length, 5);
  assert.equal(libraryView(graph, true, "none").graph.nodes.length, 6);
  assert.equal(
    libraryView(graph, false, noteId(notes[5])).graph.nodes.length,
    6,
    "the current note stays",
  );
  const big = {
    nodes: Array.from({ length: MAX_GRAPH_NODES + 5 }, (_, i) => ({
      id: `n${i}`,
      title: `${i}`,
      degree: i,
    })),
    edges: [
      { source: "n0", target: "n1" },
      { source: `n${MAX_GRAPH_NODES + 4}`, target: `n${MAX_GRAPH_NODES + 3}` },
    ],
  };
  const view = libraryView(big, true, "n0");
  assert.equal(view.trimmed, true);
  assert.equal(view.graph.nodes.length, MAX_GRAPH_NODES);
  assert.ok(
    view.graph.nodes.some((n) => n.id === "n0"),
    "the current note is kept",
  );
  assert.deepEqual(
    view.graph.edges,
    [big.edges[1]],
    "edges to dropped notes go too",
  );
});

test("the layout is deterministic, finite and keeps linked notes closer", () => {
  const graph = buildNoteGraph(notes);
  const a = layoutGraph(graph);
  assert.deepEqual(a, layoutGraph(graph));
  for (const point of a.values())
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
  const distance = (x: string, y: string) => {
    const p = a.get(x)!,
      q = a.get(y)!;
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  assert.ok(
    distance(noteId(notes[0]), noteId(notes[1])) <
      distance(noteId(notes[0]), noteId(notes[4])),
  );
});

test("the dialog draws the local graph and opens a clicked note", async (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const opened: string[] = [];
  const dialog = (await showNoteGraph(
    win as unknown as Window,
    notes[0] as unknown as Zotero.Item,
    {
      notes: async () => notes,
      open: async (note) => {
        opened.push(note.title);
        return true;
      },
    },
  )) as unknown as HTMLElement;
  const labels = [...dialog.querySelectorAll("[data-note]")]
    .map((n) => n.getAttribute("aria-label"))
    .sort();
  assert.deepEqual(labels, ["Far", "Hub", "Spoke one", "Spoke two"]);
  assert.equal(dialog.querySelectorAll("line").length, 4);
  const select = dialog.querySelector("select")!;
  select.value = "library";
  select.dispatchEvent(new win.Event("change"));
  assert.equal(dialog.querySelectorAll("[data-note]").length, 5);
  (
    dialog.querySelector('[aria-label="Far"]') as unknown as HTMLElement
  ).dispatchEvent(new win.MouseEvent("click"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(opened, ["Far"]);
  assert.equal(dialog.isConnected, false, "opening a note closes the graph");
});

test("graph resolution keeps aliases, stable keys, library boundaries and ambiguity", () => {
  const one = {
    ...doc("BBBBBBBB", "New name", ""),
    filename: "folder/zmd-Paper.md",
  };
  const two = doc("CCCCCCCC", "Second", "");
  const group = { ...doc("DDDDDDDD", "Second", ""), groupID: 7, libraryID: 2 };
  const hub = doc(
    "AAAAAAAA",
    "Hub",
    [
      "[[paper]]",
      "[[Old--BBBBBBBB]]",
      formatNoteLink(one),
      "[[Second]]",
      "[[Collision]]",
      "[[Unique to group]]",
      "[legacy](zotero://select/library/items/EEEEEEEE)",
    ].join(" "),
  );
  const graph = buildNoteGraph([
    hub,
    one,
    two,
    group,
    doc("EEEEEEEE", "Legacy", ""),
    doc("FFFFFFFF", "Collision", ""),
    doc("GGGGGGGG", "Collision", ""),
    { ...doc("HHHHHHHH", "Unique to group", ""), libraryID: 2 },
  ]);
  assert.deepEqual(
    graph.edges.map((edge) => edge.target),
    ["1:BBBBBBBB", "1:CCCCCCCC", "1:EEEEEEEE"],
  );
  assert.equal(
    buildNoteGraph([doc("AAAAAAAA", "Hub", "[[Paper]]"), one]).edges.length,
    1,
  );
  assert.equal(
    buildNoteGraph([doc("AAAAAAAA", "Hub", "[[Old--BBBBBBBB]]"), one]).edges
      .length,
    1,
  );
});

test("the two-hop layout is bounded even for a hub with hundreds of neighbours", async (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const spokes = Array.from({ length: MAX_GRAPH_NODES + 1 }, (_, n) =>
    doc(String(n).padStart(8, "0"), "Leaf " + n, "[[Center]]"),
  );
  const center = doc("CENTER01", "Center", "");
  const dialog = await showNoteGraph(
    win as unknown as Window,
    center as unknown as Zotero.Item,
    {
      notes: async () => [...spokes, center],
      open: async () => true,
    },
  );
  assert.equal(dialog.querySelectorAll("[data-note]").length, MAX_GRAPH_NODES);
  assert.ok(dialog.querySelector('[data-note="1:CENTER01"]'));
  assert.equal(dialog.querySelectorAll("line").length, MAX_GRAPH_NODES - 1);
});
