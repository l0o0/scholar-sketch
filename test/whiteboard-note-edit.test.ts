import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { WhiteboardLabelsProvider } from "../packages/whiteboard/src/chrome/labels.tsx";
import { NoteCardEditor } from "../packages/whiteboard/src/nodes/note-card-editor.tsx";
import type { WhiteboardLabels } from "../packages/whiteboard/src/model/protocol.ts";
import {
  MAX_NOTE_EDIT_CHARS,
  WHITEBOARD_MESSAGE_SOURCE,
  WHITEBOARD_PROTOCOL_VERSION,
  isParentToWhiteboardMessageForChannel,
  isWhiteboardToParentMessageForChannel,
} from "../packages/whiteboard/src/model/protocol.ts";
import {
  NOTE_CHANGED_EVENT,
  NoteEditorContext,
  createNoteEditClient,
  type NoteEditor,
} from "../packages/whiteboard/src/whiteboard/note-preview.tsx";
import {
  editNote,
  type NoteEditDependencies,
} from "../src/modules/whiteboard/note-preview.ts";

const source = {
  library: { type: "user" as const },
  attachmentKey: "ABCD1234",
};
const envelope = {
  source: WHITEBOARD_MESSAGE_SOURCE,
  v: WHITEBOARD_PROTOCOL_VERSION,
  channel: "board",
};

test("note edit messages are strictly shaped and bounded", () => {
  const request = (payload: unknown) =>
    isWhiteboardToParentMessageForChannel(
      { ...envelope, type: "editNote", payload },
      "board",
    );
  assert.equal(request({ requestId: "r", source, action: "read" }), true);
  const write = {
    requestId: "r",
    source,
    action: "write",
    expected: "a",
    markdown: "b",
  };
  assert.equal(request(write), true);
  assert.equal(request({ ...write, action: "read" }), false);
  assert.equal(request({ requestId: "r", source, action: "delete" }), false);
  assert.equal(
    request({ ...write, markdown: "x".repeat(MAX_NOTE_EDIT_CHARS + 1) }),
    false,
  );
  const reply = (payload: unknown) =>
    isParentToWhiteboardMessageForChannel(
      { ...envelope, type: "noteEditResult", payload },
      "board",
    );
  assert.equal(reply({ requestId: "r", status: "ok", markdown: "text" }), true);
  assert.equal(
    reply({ requestId: "r", status: "conflict", markdown: null }),
    true,
  );
  assert.equal(
    reply({ requestId: "r", status: "toString", markdown: null }),
    false,
  );
  assert.equal(reply({ requestId: "r", status: "ok" }), false);
});

function deps(
  overrides: Partial<NoteEditDependencies> & { text?: string } = {},
) {
  const state = { text: overrides.text ?? "# Note\n", writes: [] as string[] };
  const item = { id: 5, deleted: false } as unknown as Zotero.Item;
  const value: NoteEditDependencies = {
    libraryID: () => 1,
    getItem: async () => item,
    isMarkdown: () => true,
    editable: () => true,
    read: async () => state.text,
    write: async (_item, markdown, expected) => {
      if (expected !== state.text)
        throw Object.assign(new Error("changed"), { code: "WRITE_CONFLICT" });
      state.text = markdown;
      state.writes.push(markdown);
    },
    ...overrides,
  };
  return { value, state };
}

test("the host reads and writes only an editable Markdown note that has not changed", async () => {
  (globalThis as { ztoolkit?: unknown }).ztoolkit = { log() {} };
  const read = { requestId: "r", source, action: "read" as const };
  const ok = deps();
  assert.deepEqual(await editNote(read, ok.value), {
    status: "ok",
    markdown: "# Note\n",
  });
  const write = {
    ...read,
    action: "write" as const,
    expected: "# Note\n",
    markdown: "# New\n",
  };
  assert.deepEqual(await editNote(write, ok.value), {
    status: "ok",
    markdown: "# New\n",
  });
  assert.deepEqual(await editNote(write, ok.value), {
    status: "conflict",
    markdown: "# New\n",
  });
  assert.deepEqual(ok.state.writes, ["# New\n"]);
  assert.equal(
    (await editNote(read, deps({ editable: () => false }).value)).status,
    "readOnly",
  );
  assert.equal(
    (await editNote(read, deps({ isMarkdown: () => false }).value)).status,
    "unavailable",
  );
  assert.equal(
    (await editNote(read, deps({ libraryID: () => null }).value)).status,
    "unavailable",
  );
  assert.equal(
    (
      await editNote(
        read,
        deps({ text: "x".repeat(MAX_NOTE_EDIT_CHARS + 1) }).value,
      )
    ).status,
    "tooLarge",
  );
  const broken = deps({
    write: async () => {
      throw new Error("disk");
    },
  });
  assert.deepEqual(await editNote(write, broken.value), {
    status: "failed",
    markdown: null,
  });
});

test("the board client correlates replies", async () => {
  const sent: { requestId: string }[] = [];
  const client = createNoteEditClient((request) => sent.push(request));
  const pending = client.edit({ source, action: "read" });
  client.accept({ requestId: sent[0].requestId, status: "ok", markdown: "hi" });
  assert.deepEqual(await pending, { status: "ok", markdown: "hi" });
  const dropped = client.edit({ source, action: "read" });
  client.clear();
  assert.equal((await dropped).status, "unavailable");
});

test("the card loads the note, saves the draft and offers a reload after a conflict", async (t) => {
  const window = new Window({ url: "https://example.test" });
  const globals = {
    window,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    navigator: window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  // react-dom decides at load time whether the DOM fires input events, so it
  // must load after the globals above exist.
  const { createRoot } = await import("react-dom/client");
  const container = window.document.createElement("div");
  window.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const calls: Parameters<NoteEditor>[0][] = [];
  let note = "# Note";
  let changed = 0;
  window.addEventListener(NOTE_CHANGED_EVENT, () => changed++);
  const edit: NoteEditor = async (input) => {
    calls.push(input);
    if (input.action === "read") return { status: "ok", markdown: note };
    if (input.expected !== note) return { status: "conflict", markdown: note };
    note = input.markdown;
    return { status: "ok", markdown: note };
  };
  await act(async () =>
    root.render(
      createElement(
        WhiteboardLabelsProvider,
        { value: { save: "Save", cancel: "Cancel" } as WhiteboardLabels },
        createElement(
          NoteEditorContext.Provider,
          { value: edit },
          createElement(NoteCardEditor, {
            cardId: "note",
            source,
            preview: createElement("p", { className: "preview" }, "preview"),
          }),
        ),
      ),
    ),
  );
  const button = (text: string) =>
    [...container.querySelectorAll("button")].find(
      (b) => b.textContent === text,
    ) as HTMLButtonElement | undefined;
  const type = async (value: string) => {
    const area = container.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(area, value);
      area.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  assert.ok(container.querySelector(".preview"));
  await act(async () => button("Edit note")!.click());
  assert.equal(
    container.querySelector(".preview"),
    null,
    "the editor replaces the preview",
  );
  assert.equal(container.querySelector("textarea")!.value, "# Note");
  assert.ok(button("Save")!.disabled, "nothing to save before an edit");
  await type("# Edited");
  await act(async () => button("Save")!.click());
  assert.deepEqual(calls.at(-1), {
    source,
    action: "write",
    expected: "# Note",
    markdown: "# Edited",
  });
  assert.equal(note, "# Edited");
  assert.equal(changed, 1, "cards reread the note after saving");
  assert.ok(container.querySelector(".preview"));

  await act(async () => button("Edit note")!.click());
  note = "# Changed in a tab";
  await type("# Mine");
  await act(async () => button("Save")!.click());
  assert.equal(note, "# Changed in a tab", "a stale draft never overwrites");
  assert.ok(container.querySelector('[role="alert"]'));
  assert.equal(
    container.querySelector("textarea")!.value,
    "# Mine",
    "the draft is kept",
  );
  await act(async () => button("Reload")!.click());
  assert.equal(
    container.querySelector("textarea")!.value,
    "# Changed in a tab",
  );

  // A draft over the message limit would never get a reply; it is not sent.
  const writes = calls.length;
  await type("x".repeat(MAX_NOTE_EDIT_CHARS + 1));
  assert.ok(button("Save")!.disabled, "an oversized draft cannot be saved");
  assert.ok(container.querySelector('[role="alert"]'));
  await act(async () => {
    container.querySelector("textarea")!.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        metaKey: true,
        bubbles: true,
      }),
    );
  });
  assert.equal(calls.length, writes, "nothing is sent");
  assert.equal(container.querySelector("textarea")!.readOnly, false);
  await type("# Short again");
  assert.equal(button("Save")!.disabled, false, "the draft stays editable");
  assert.equal(container.querySelector('[role="alert"]'), null);
});
