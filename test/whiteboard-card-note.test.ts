import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasNode } from "../packages/whiteboard/src/model/academic.ts";
import {
  cardNoteText,
  linkCardToNote,
  noteTitleFromText,
} from "../packages/whiteboard/src/model/card-note.ts";
import { createLinkCardNode } from "../packages/whiteboard/src/model/link-card.ts";
import {
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  isParentToWhiteboardMessageForChannel,
  isWhiteboardToParentMessageForChannel,
} from "../packages/whiteboard/src/model/protocol.ts";

const base = { position: { x: 10, y: 20 }, width: 238, height: 126 };
const note = (extra: Record<string, unknown> = {}) =>
  ({
    id: "n",
    kind: "note",
    content: "# Idea\n\nBody",
    ...base,
    ...extra,
  }) as CanvasNode;
const source = {
  library: { type: "group", groupID: 7 },
  attachmentKey: "ABCD2345",
} as const;

test("only cards whose whole content is text can become a note", () => {
  assert.equal(cardNoteText(note()), "# Idea\n\nBody");
  assert.equal(cardNoteText(note({ content: "  \n " })), undefined);
  assert.equal(
    cardNoteText({
      id: "t",
      kind: "text",
      data: { title: " hi " },
      ...base,
    } as CanvasNode),
    "hi",
  );
  for (const extra of [
    { attachments: [{ id: "a" }] },
    { references: [{ id: "r" }] },
    { source: { kind: "zotero-note" } },
  ])
    assert.equal(cardNoteText(note(extra)), undefined, JSON.stringify(extra));
  const link = createLinkCardNode("https://example.org", { x: 0, y: 0 }, "l");
  assert.equal(cardNoteText(link as CanvasNode), undefined);
  // Pictures dropped on a card live in the board package; a new note
  // would keep a path to a folder it does not have.
  const asset = `assets/f-${"a".repeat(64)}.png`;
  assert.equal(
    cardNoteText(note({ content: `# Plot\n\n![plot](${asset})` })),
    undefined,
  );
  assert.equal(
    cardNoteText(note({ content: `See [data][d]\n\n[d]: ${asset}` })),
    undefined,
  );
  assert.equal(
    cardNoteText(
      note({ content: "`![x](assets/f-1.png)` and ![web](https://a.b/c.png)" }),
    ),
    "`![x](assets/f-1.png)` and ![web](https://a.b/c.png)",
    "code and web images are not board files",
  );
});

test("note titles come from the first heading or line without Markdown", () => {
  assert.equal(noteTitleFromText("intro\n## **Key** idea", "x"), "Key idea");
  assert.equal(
    noteTitleFromText("- [[Paper A|Smith]] says `x`", "x"),
    "Smith says x",
  );
  assert.equal(
    noteTitleFromText("[site](https://a.b) notes", "x"),
    "site notes",
  );
  assert.equal(noteTitleFromText("**", "Fallback"), "Fallback");
  assert.equal(noteTitleFromText("a".repeat(200), "x").length, 80);
});

test("the linked card keeps its id, place and frame and previews the note", () => {
  const linked = linkCardToNote(
    note({ frameId: "f", style: { color: "red" } }),
    source,
    "Idea",
  );
  assert.deepEqual(linked, {
    id: "n",
    kind: "attachment",
    position: { x: 10, y: 20 },
    width: 238,
    height: 200,
    frameId: "f",
    data: {
      title: "Idea",
      source,
      contentType: "text/markdown",
      availability: "available",
    },
  });
});

test("save-as-note requests and link commands are strictly shaped", () => {
  const envelope = {
    source: WHITEBOARD_MESSAGE_SOURCE,
    v: WHITEBOARD_PROTOCOL_VERSION,
    channel: "board",
  };
  const action = (payload: unknown) =>
    isWhiteboardToParentMessageForChannel(
      { ...envelope, type: "canvasCardAction", payload },
      "board",
    );
  const save = { action: "save-as-note", generation: 2, nodeId: "n" };
  assert.equal(action(save), true);
  assert.equal(action({ ...save, nodeId: "" }), false);
  assert.equal(action({ ...save, nodeIds: ["n"] }), false);
  const command = (input: unknown) =>
    isParentToWhiteboardMessageForChannel(
      {
        ...envelope,
        type: "canvasCardCommand",
        payload: { requestId: "r", generation: 2, input },
      },
      "board",
    );
  const link = {
    command: "linkNote",
    nodeId: "n",
    text: "Body",
    source,
    title: "Idea",
  };
  assert.equal(command(link), true);
  assert.equal(command({ ...link, text: "" }), false);
  assert.equal(command({ ...link, title: "x".repeat(201) }), false);
  assert.equal(
    command({ ...link, source: { ...source, itemKey: "X" } }),
    false,
  );
  assert.equal(command({ ...link, extra: 1 }), false);
});
