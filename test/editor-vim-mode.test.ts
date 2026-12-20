import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { EditorView } from "@codemirror/view";
import { Vim, getCM } from "@replit/codemirror-vim";
import { ensureDOMGlobals } from "../src/utils/dom.ts";
import {
  EDITOR_MESSAGE_SOURCE,
  isEditorProtocolMessageForChannel,
} from "../src/modules/markdown/editor-protocol.ts";

test("Vim messages need a lone boolean on the owning channel", () => {
  const message = {
    source: EDITOR_MESSAGE_SOURCE,
    type: "setVimMode",
    channel: "vim",
  };
  for (const enabled of [true, false])
    assert.equal(
      isEditorProtocolMessageForChannel(
        { ...message, payload: { enabled } },
        "vim",
      ),
      true,
    );
  for (const payload of [
    undefined,
    null,
    {},
    { enabled: "yes" },
    { enabled: true, extra: 1 },
  ])
    assert.equal(
      isEditorProtocolMessageForChannel({ ...message, payload }, "vim"),
      false,
    );
  assert.equal(
    isEditorProtocolMessageForChannel(
      { ...message, payload: { enabled: true } },
      "other",
    ),
    false,
  );
  assert.equal(
    isEditorProtocolMessageForChannel(
      {
        source: EDITOR_MESSAGE_SOURCE,
        type: "init",
        channel: "vim",
        payload: { doc: "", vimMode: "on" },
      },
      "vim",
    ),
    false,
  );
});

test("Vim bindings follow the init flag and the live preference", async (t) => {
  const browser = new Window({ url: "https://editor.test/?channel=vim-test" });
  const globals = globalThis as any;
  const previous = new Map(
    Object.getOwnPropertyNames(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globals, key)!,
    ]),
  );
  globals.ztoolkit = { log() {} };
  ensureDOMGlobals(browser as any);
  globals.Window = browser.Window;
  browser.document.body.innerHTML = '<div id="editor-root"></div>';
  const messages: { type: string; payload?: any }[] = [];
  browser.postMessage = (message: any) => messages.push(message);
  const send = (type: string, payload?: unknown) =>
    browser.dispatchEvent(
      new browser.MessageEvent("message", {
        source: browser,
        data: {
          source: EDITOR_MESSAGE_SOURCE,
          channel: "vim-test",
          type,
          payload,
        },
      }),
    );
  await import("../src/editor/bootstrap.ts");
  browser.document.dispatchEvent(new browser.Event("DOMContentLoaded"));
  t.after(async () => {
    send("destroy");
    await browser.happyDOM.close();
    for (const key of Object.getOwnPropertyNames(globals)) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globals, key, descriptor);
      else Reflect.deleteProperty(globals, key);
    }
  });
  const init = (vimMode?: boolean) => {
    send("init", {
      doc: "hello world",
      readOnly: false,
      fontSize: 14,
      theme: "light",
      mode: "source",
      vimMode,
    });
    const view = EditorView.findFromDOM(
      browser.document.querySelector(".cm-editor") as unknown as HTMLElement,
    )!;
    view.dispatch({ selection: { anchor: 0 } });
    return view;
  };

  let view = init();
  assert.equal(getCM(view), null, "off unless enabled");

  view = init(true);
  const cm = getCM(view);
  assert.ok(cm, "init enables Vim");
  Vim.handleKey(cm, "d", "test");
  Vim.handleKey(cm, "w", "test");
  assert.equal(
    view.state.doc.toString(),
    "world",
    "dw deletes a word in the real editor",
  );
  assert.ok(
    messages.some((m) => m.type === "change"),
    "the edit reaches the host like any other",
  );

  send("setVimMode", { enabled: false });
  assert.equal(
    getCM(view),
    null,
    "the preference turns Vim off without reopening",
  );
  send("setVimMode", { enabled: true });
  assert.ok(getCM(view));
});
