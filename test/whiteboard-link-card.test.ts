import assert from "node:assert/strict";
import test from "node:test";
import {
  canvasDocumentToFile,
  canvasFileToDocument,
} from "../packages/whiteboard/src/model/canvas-file.ts";
import { parseCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import {
  canvasNodeLinkUrl,
  createLinkCardNode,
  linkCardHost,
  pastedWebUrl,
} from "../packages/whiteboard/src/model/link-card.ts";
import { updateCanvasNodeText } from "../packages/whiteboard/src/whiteboard/document.ts";

const NOW = "2026-12-19T00:00:00.000Z";

test("only a single pasted http(s) address becomes a link card", () => {
  assert.equal(
    pastedWebUrl("  https://example.org/paper?id=1  "),
    "https://example.org/paper?id=1",
  );
  assert.equal(
    pastedWebUrl("http://localhost:8080/x"),
    "http://localhost:8080/x",
  );
  for (const text of [
    "see https://example.org",
    "https://a.org https://b.org",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "zotero://select/library/items/ABCD1234",
    "example.org",
    `https://example.org/${"a".repeat(2100)}`,
  ])
    assert.equal(pastedWebUrl(text), undefined, text);
  assert.equal(
    linkCardHost("https://www.example.org:8443/a"),
    "www.example.org:8443",
  );
});

test("a created link card saves as a JSON Canvas link node and reads back", () => {
  const node = createLinkCardNode(
    "https://example.org/paper",
    { x: 10, y: 20 },
    "link-1",
  );
  assert.equal(canvasNodeLinkUrl(node), "https://example.org/paper");
  const document = parseCanvasDocument({
    version: 2,
    nodes: [node],
    connections: [],
  });
  const file = canvasDocumentToFile(document.document, { now: NOW });
  const saved = file.nodes.find((entry) => entry.id === "link-1");
  assert.equal(saved?.type, "link");
  assert.equal(saved?.url, "https://example.org/paper");
  const reopened = canvasFileToDocument(JSON.parse(JSON.stringify(file)));
  const card = reopened.document.nodes.find((entry) => entry.id === "link-1");
  assert.ok(card);
  assert.equal(canvasNodeLinkUrl(card), "https://example.org/paper");
});

test("an imported Obsidian link node is a link card; unsafe or non-link markers are not", () => {
  const parsed = canvasFileToDocument({
    nodes: [
      {
        id: "web",
        type: "link",
        x: 0,
        y: 0,
        width: 300,
        height: 96,
        url: "https://example.org",
      },
      {
        id: "script",
        type: "link",
        x: 0,
        y: 120,
        width: 300,
        height: 96,
        url: "javascript:alert(1)",
      },
      {
        id: "plain",
        type: "text",
        x: 0,
        y: 240,
        width: 200,
        height: 60,
        text: "Hi",
      },
    ],
    edges: [],
  });
  const urls = Object.fromEntries(
    parsed.document.nodes.map((node) => [node.id, canvasNodeLinkUrl(node)]),
  );
  assert.deepEqual(urls, {
    web: "https://example.org",
    script: undefined,
    plain: undefined,
  });
});

test("editing a link card's title keeps its address", () => {
  const node = createLinkCardNode("https://example.org", { x: 0, y: 0 }, "l");
  const edited = updateCanvasNodeText(node, "Project site");
  assert.equal(edited.kind === "text" && edited.data.title, "Project site");
  assert.equal(canvasNodeLinkUrl(edited), "https://example.org");
});
