import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { EditorView } from "@codemirror/view";
import { showPropertiesPanel } from "../src/modules/markdown/properties-panel";
import { insertTemplate } from "../src/modules/markdown/template-actions";
import {
  TABLE_CELL_ACTIVATE_EVENT,
  TABLE_CELL_COMMIT_EVENT,
} from "../src/editor/table-cell-edit.ts";
import { createFakeZotero } from "../packages/fake-zotero/dist/index.js";
import { createMarkdownEditor } from "../src/modules/markdown/editor.ts";
import { ensureDOMGlobals } from "../src/utils/dom.ts";
import {
  EDITOR_MESSAGE_SOURCE,
  isEditorProtocolMessage,
} from "../src/modules/markdown/editor-protocol.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("conditional editor updates preserve edits across the asynchronous iframe bridge", async (t) => {
  const globals = globalThis as any;
  const previous = new Map(
    Object.getOwnPropertyNames(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globals, key)!,
    ]),
  );
  const fake = createFakeZotero();
  const restoreZotero = fake.install(globals);
  globals.ztoolkit = { log() {} };
  const browser = new Window({ url: "https://host.example/" });
  const container = browser.document.createElement("div");
  browser.document.body.append(container);
  const changes: string[] = [];
  const original = "![remote](https://example.com/photo.png)";
  const replacement = "![remote](assets/photo.png)";
  const editor = createMarkdownEditor(container, {
    win: browser as unknown as Window,
    channel: "conditional-apply-test",
    doc: original,
    pageURL: "https://host.example/editor.html",
    onChange: (value) => changes.push(value),
  });
  const frame = container.querySelector("iframe")!.contentWindow!;
  frame.document.body.innerHTML = '<div id="editor-root"></div>';
  let holdRequests = false;
  const held: any[] = [];
  const replies: any[] = [];
  const deliverToFrame = (message: unknown) =>
    frame.dispatchEvent(
      new frame.MessageEvent("message", { data: message, source: browser }),
    );
  (frame as any).postMessage = (message: any) => {
    if (holdRequests && message.type === "applyIfUnchanged") held.push(message);
    else queueMicrotask(() => deliverToFrame(message));
  };
  (browser as any).postMessage = (message: any) => {
    replies.push(message);
    queueMicrotask(() =>
      browser.dispatchEvent(
        new browser.MessageEvent("message", { data: message, source: frame }),
      ),
    );
  };
  t.after(async () => {
    editor.destroy();
    await browser.happyDOM.close();
    restoreZotero();
    for (const key of Object.getOwnPropertyNames(globals)) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globals, key, descriptor);
      else Reflect.deleteProperty(globals, key);
    }
  });
  assert.equal(await editor.applyIfUnchanged(original, replacement), false);
  ensureDOMGlobals(frame as unknown as Window);
  globals.Window = frame.Window;
  await import("../src/editor/bootstrap.ts");
  frame.document.dispatchEvent(new frame.Event("DOMContentLoaded"));
  await editor.ready;
  await tick();
  const view = EditorView.findFromDOM(
    frame.document.querySelector(".cm-editor") as HTMLElement,
  )!;
  assert.ok(view);

  await t.test(
    "accepted replacements use normal change/save semantics and are undoable",
    async () => {
      const pending = editor.applyIfUnchanged(original, replacement);
      assert.equal(
        editor.getValue(),
        original,
        "the host mirror must not change speculatively",
      );
      assert.equal(await pending, true);
      assert.equal(editor.getValue(), replacement);
      assert.equal(view.state.doc.toString(), replacement);
      assert.deepEqual(changes, [replacement]);
      const acknowledgment = replies.findIndex(
        (message) => message.type === "applyResult",
      );
      assert.ok(
        replies.findIndex((message) => message.type === "change") <
          acknowledgment,
      );
      editor.command("undo");
      await tick();
      assert.equal(editor.getValue(), original);
    },
  );

  await t.test(
    "typing between the host check and iframe handling cannot be overwritten",
    async () => {
      const pending = editor.applyIfUnchanged(original, replacement);
      view.dispatch({
        changes: { from: view.state.doc.length, insert: " typed" },
      });
      assert.equal(await pending, false);
      assert.equal(view.state.doc.toString(), original + " typed");
      assert.equal(editor.getValue(), original + " typed");
      assert.equal(await editor.applyIfUnchanged(original, replacement), false);
      editor.setValue(original);
      await tick();
    },
  );

  await t.test(
    "native composition blocks replacement before the parent learns it has begun",
    async () => {
      view.contentDOM.dispatchEvent(
        new frame.CompositionEvent("compositionstart", { bubbles: true }),
      );
      assert.equal(
        editor.isComposing(),
        false,
        "composition echo is still queued",
      );
      assert.equal(await editor.applyIfUnchanged(original, replacement), false);
      assert.equal(view.state.doc.toString(), original);
      view.contentDOM.dispatchEvent(
        new frame.CompositionEvent("compositionend", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 120));
      assert.equal(editor.isComposing(), false);
    },
  );

  await t.test(
    "read-only content rejects the update in both host and iframe",
    async () => {
      editor.setReadOnly(true);
      await tick();
      assert.equal(await editor.applyIfUnchanged(original, replacement), false);
      deliverToFrame({
        source: EDITOR_MESSAGE_SOURCE,
        channel: "conditional-apply-test",
        type: "applyIfUnchanged",
        payload: {
          requestId: 999,
          expected: original,
          value: replacement,
          expiresAt: Date.now() + 1000,
        },
      });
      assert.equal(
        replies.findLast((message) => message.type === "applyResult").payload
          .applied,
        false,
      );
      assert.equal(view.state.doc.toString(), original);
      editor.setReadOnly(false);
      await tick();
    },
  );

  await t.test(
    "an editing table cell rejects preview and highlight without dispatching transactions during composition",
    async (t) => {
      t.after(async () => {
        view.dom.dispatchEvent(
          new frame.CustomEvent(TABLE_CELL_COMMIT_EVENT, { bubbles: true }),
        );
        await tick();
        editor.setValue(original);
        await tick();
      });
      editor.setValue("| A | B |\n| --- | --- |\n| item | next |");
      editor.setMode("live");
      await tick();
      view.dom.dispatchEvent(
        new frame.CustomEvent(TABLE_CELL_ACTIVATE_EVENT, {
          bubbles: true,
          detail: { tableFrom: 0, rowIndex: 1, columnIndex: 0, caretOffset: 1 },
        }),
      );
      assert.equal(await editor.reserveRangeEdit(), null);
      const beforeTemplate = view.state.doc.toString();
      assert.equal(
        await insertTemplate(
          editor,
          "---\ntemplate: true\nstatus: todo\n---\nBody",
          { title: "Note", date: new Date() },
        ),
        false,
      );
      assert.equal(view.state.doc.toString(), beforeTemplate);
      const draft = {
        from: 0,
        to: 1,
        quote: "|",
        text: "Draft",
        label: "Agent",
      };
      editor.setAgentDraft(draft);
      editor.showAgentRange({ from: 0, to: 1, committed: true, follow: true });
      await tick();
      assert.ok(
        !view.dom.querySelector(".zmd-agent-draft, .zmd-agent-updated"),
      );
      const cell = view.dom.querySelector(".zmd-lp-table-cell-editing");
      assert.ok(cell);
      cell.dispatchEvent(
        new frame.CompositionEvent("compositionstart", { bubbles: true }),
      );
      await tick();
      const before = view.state;
      editor.setAgentDraft(draft);
      editor.setAgentDraft(null);
      editor.showAgentRange(null);
      await tick();
      assert.ok(view.state === before);
      cell.dispatchEvent(
        new frame.CompositionEvent("compositionend", { bubbles: true }),
      );
      await tick();
    },
  );
  await t.test(
    "property edits in a freshly loaded CRLF note use live editor offsets and guard against races",
    async () => {
      const note =
        "---\ntitle: Old\na: a\nb: b\nc: c\nd: d\ne: ee\nf: ff\ng: foo\n---\n\nThe rest.";
      const save = () => {
        const dialog = showPropertiesPanel(browser as unknown as Window, {
          getValue: editor.getValue,
          applyIfUnchanged: editor.applyIfUnchanged,
          readOnly: false,
        });
        const input = [...dialog.querySelectorAll("input")].find(
          (entry) => entry.value === "foo",
        )!;
        input.value = "New";
        input.dispatchEvent(new browser.Event("input") as unknown as Event);
        [...dialog.querySelectorAll("button")]
          .find((entry) => entry.textContent?.endsWith("properties-save"))!
          .click();
        return dialog;
      };
      editor.setValue(note.replaceAll("\n", "\r\n"));
      await tick();
      const dialog = save();
      await tick();
      assert.equal(dialog.isConnected, false);
      assert.equal(editor.getValue(), note.replace("foo", "New"));
      assert.equal(view.state.doc.toString(), editor.getValue());
      editor.command("undo");
      await tick();
      assert.equal(editor.getValue(), note);

      const conflict = save();
      view.dispatch({ changes: { from: 0, insert: "typed " } });
      await tick();
      assert.equal(editor.getValue(), "typed " + note);
      assert.match(conflict.textContent!, /properties-changed/);
      conflict.close();
      editor.setValue(original);
      await tick();
    },
  );

  await t.test(
    "templates add metadata and replace the live body selection in one undoable edit",
    async () => {
      const template =
        "---\ntemplate: true\nstatus: todo\n---\n\n# Read\n".replaceAll(
          "\n",
          "\r\n",
        );
      const values = { title: "Note", date: new Date() };
      for (const [before, from, to, after] of [
        ["", 0, 0, "---\nstatus: todo\n---\n\n# Read\n"],
        ["Text", 0, 4, "---\nstatus: todo\n---\n\n# Read\n"],
        [
          "---\ntitle: Old\n...\nBody",
          0,
          23,
          "---\ntitle: Old\nstatus: todo\n...\n# Read\n",
        ],
        [
          "\uFEFF---  \ntitle: Old\n---extra: field\n--- \nBody",
          0,
          43,
          "\uFEFF---  \ntitle: Old\n---extra: field\nstatus: todo\n--- \n# Read\n",
        ],
        ["---\n---", 0, 7, "---\nstatus: todo\n---\n# Read\n"],
        ["\uFEFFBody", 0, 5, "\uFEFF---\nstatus: todo\n---\n\n# Read\n"],
        ["---\nstatus: kept\n---", 0, 0, "---\nstatus: kept\n---\n# Read\n"],
        [
          "---\ntitle: Old\n---\n\nBody!",
          20,
          24,
          "---\ntitle: Old\nstatus: todo\n---\n\n# Read\n!",
        ],
        [
          "---\nstatus: kept\n---\nBody",
          0,
          0,
          "---\nstatus: kept\n---\n# Read\nBody",
        ],
      ] as const) {
        editor.setValue(before.replaceAll("\n", "\r\n"));
        await tick();
        view.dispatch({ selection: { anchor: from, head: to } });
        assert.equal(await insertTemplate(editor, template, values), true);
        assert.equal(editor.getValue(), after);
        assert.equal(view.state.doc.toString(), after);
        assert.equal(
          view.state.selection.main.head,
          after.indexOf("# Read\n") + "# Read\n".length,
        );
        editor.command("undo");
        await tick();
        assert.equal(editor.getValue(), before);
      }
      const dashed =
        "---\ntemplate: true\n---\n\n---\nStudy data\n---\n\nThe rest.";
      editor.setValue("");
      await tick();
      assert.equal(await insertTemplate(editor, dashed, values), true);
      assert.equal(editor.getValue(), "\n---\nStudy data\n---\n\nThe rest.");
      editor.command("undo");
      await tick();
      assert.equal(editor.getValue(), "");
      const pending = insertTemplate(editor, template, values);
      view.dispatch({ changes: { from: 0, insert: "typed " } });
      assert.equal(await pending, false);
      assert.equal(editor.getValue(), "typed ");
      editor.setValue(original);
      await tick();
    },
  );

  await t.test("a timed-out request cannot apply later", async () => {
    holdRequests = true;
    assert.equal(await editor.applyIfUnchanged(original, replacement), false);
    const message = held.shift();
    assert.ok(message);
    deliverToFrame(message);
    await tick();
    assert.equal(
      replies.findLast((reply) => reply.type === "applyResult").payload.applied,
      false,
    );
    assert.equal(editor.getValue(), original);
    assert.equal(view.state.doc.toString(), original);
    holdRequests = false;
  });

  await t.test(
    "closing the editor settles pending requests and ignores later acknowledgments",
    async () => {
      holdRequests = true;
      const pending = editor.applyIfUnchanged(original, replacement);
      editor.destroy();
      assert.equal(await pending, false);
      assert.equal(await editor.applyIfUnchanged(original, replacement), false);
      assert.equal(editor.getValue(), original);
    },
  );
});

test("conditional edit messages reject malformed payloads", () => {
  const request = {
    source: EDITOR_MESSAGE_SOURCE,
    type: "applyIfUnchanged",
    payload: {
      requestId: 1,
      expected: "a",
      value: "b",
      expiresAt: Date.now() + 1500,
    },
  };
  assert.equal(isEditorProtocolMessage(request), true);
  for (const payload of [
    null,
    { ...request.payload, requestId: -1 },
    { ...request.payload, expected: null },
    { ...request.payload, value: 1 },
    {
      ...request.payload,
      value: {
        body: { start: 2, text: "body" },
        frontmatter: { from: 0, to: 2, insert: "x" },
      },
    },
    { ...request.payload, value: { body: 1, frontmatter: null } },
    { ...request.payload, expiresAt: Infinity },
  ]) {
    assert.equal(isEditorProtocolMessage({ ...request, payload }), false);
  }
  assert.equal(
    isEditorProtocolMessage({
      source: EDITOR_MESSAGE_SOURCE,
      type: "applyResult",
      payload: { requestId: 1, applied: true },
    }),
    true,
  );
  assert.equal(
    isEditorProtocolMessage({
      source: EDITOR_MESSAGE_SOURCE,
      type: "applyResult",
      payload: { requestId: 1, applied: "true" },
    }),
    false,
  );
});

test("the editor only accepts built-in pointer IDs on an agent draft", () => {
  function accepts(pointer?: string) {
    return isEditorProtocolMessage({
      source: EDITOR_MESSAGE_SOURCE,
      type: "setAgentDraft",
      payload: {
        rev: 1,
        draft: {
          from: 0,
          to: 0,
          quote: "",
          text: "Draft",
          label: "Pi",
          pointer,
        },
      },
    });
  }
  assert.equal(accepts("cat"), true);
  assert.equal(accepts("none"), true);
  assert.equal(accepts(), true);
  assert.equal(accepts("https://example.com/cursor.svg"), false);
});
