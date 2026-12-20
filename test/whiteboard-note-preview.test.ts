import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_NOTE_PREVIEW_CHARS,
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  isParentToWhiteboardMessageForChannel,
  isWhiteboardToParentMessageForChannel,
} from "../packages/whiteboard/src/model/protocol.ts";
import {
  createNotePreviewClient,
  isMarkdownCard,
} from "../packages/whiteboard/src/whiteboard/note-preview.tsx";
import {
  readNotePreview,
  type NotePreviewDependencies,
} from "../src/modules/whiteboard/note-preview.ts";

const channel = "note-preview";
const envelope = {
  source: WHITEBOARD_MESSAGE_SOURCE,
  v: WHITEBOARD_PROTOCOL_VERSION,
  channel,
};
const source = {
  library: { type: "user" as const },
  attachmentKey: "ABCD1234",
};

test("note preview messages accept only an attachment source and bounded text", () => {
  const request = (payload: unknown) =>
    isWhiteboardToParentMessageForChannel(
      { ...envelope, type: "readNotePreview", payload },
      channel,
    );
  assert.equal(request({ requestId: "r1", source }), true);
  assert.equal(
    request({
      requestId: "r1",
      source: {
        library: { type: "group", groupID: 7 },
        attachmentKey: "ABCD1234",
      },
    }),
    true,
  );
  assert.equal(request({ requestId: "", source }), false);
  assert.equal(
    request({ requestId: "r1", source: { attachmentKey: "X" } }),
    false,
  );
  assert.equal(request({ requestId: "r1", source, path: "/etc" }), false);

  const reply = (payload: unknown) =>
    isParentToWhiteboardMessageForChannel(
      { ...envelope, type: "notePreviewResult", payload },
      channel,
    );
  assert.equal(reply({ requestId: "r1", markdown: "# Hi" }), true);
  assert.equal(reply({ requestId: "r1", markdown: null }), true);
  assert.equal(
    reply({
      requestId: "r1",
      markdown: "x".repeat(MAX_NOTE_PREVIEW_CHARS + 1),
    }),
    false,
  );
  assert.equal(reply({ requestId: "r1", markdown: 3 }), false);
});

function deps(
  overrides: Partial<NotePreviewDependencies> & { text?: string | null } = {},
): NotePreviewDependencies {
  const item = { deleted: false } as Zotero.Item;
  return {
    libraryID: () => 1,
    getItem: async () => item,
    isMarkdown: () => true,
    read: async () => (overrides.text === undefined ? "Body" : overrides.text),
    ...overrides,
  };
}

test("the host returns a note's text without frontmatter, bounded in length", async () => {
  assert.equal(
    await readNotePreview(
      source,
      deps({ text: "---\ntitle: A\n---\n\n# Heading\nText" }),
    ),
    "# Heading\nText",
  );
  const long = await readNotePreview(
    source,
    deps({ text: "y".repeat(MAX_NOTE_PREVIEW_CHARS * 2) }),
  );
  assert.equal(long?.length, MAX_NOTE_PREVIEW_CHARS);
});

test("anything other than an available Markdown note has no preview", async () => {
  assert.equal(
    await readNotePreview(source, deps({ libraryID: () => null })),
    null,
  );
  assert.equal(
    await readNotePreview(source, deps({ getItem: async () => false })),
    null,
  );
  assert.equal(
    await readNotePreview(
      source,
      deps({ getItem: async () => ({ deleted: true }) as Zotero.Item }),
    ),
    null,
  );
  assert.equal(
    await readNotePreview(source, deps({ isMarkdown: () => false })),
    null,
  );
  assert.equal(await readNotePreview(source, deps({ text: null })), null);
});

test("concurrent card reads of one note share a request; clearing releases them", async () => {
  const sent: string[] = [];
  const client = createNotePreviewClient((requestId) => sent.push(requestId));
  const first = client.read(source);
  const second = client.read(source);
  assert.equal(first, second);
  client.read({
    library: { type: "group", groupID: 2 },
    attachmentKey: "ABCD1234",
  });
  assert.equal(sent.length, 2);
  client.accept(sent[0], "# Note");
  assert.equal(await first, "# Note");
  // A later read asks the host again, so edits made meanwhile appear.
  void client.read(source);
  assert.equal(sent.length, 3);
  const pending = client.read({
    library: { type: "user" },
    attachmentKey: "ZZZZ9999",
  });
  client.clear();
  assert.equal(await pending, null);
});

test("cards ask for previews of Markdown or plain-text attachments only", () => {
  assert.equal(isMarkdownCard("text/markdown", "Notes"), true);
  assert.equal(isMarkdownCard("text/plain; charset=utf-8", "Notes"), true);
  assert.equal(isMarkdownCard(undefined, "Notes"), true);
  assert.equal(isMarkdownCard("application/octet-stream", "draft.md"), true);
  assert.equal(isMarkdownCard("application/pdf", "Paper"), false);
  assert.equal(isMarkdownCard("image/png", "Figure"), false);
});
