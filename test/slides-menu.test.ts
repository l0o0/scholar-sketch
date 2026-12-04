import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MenuItem, SlideMenu } from "../packages/slides/src/menu";

test("slide menus navigate enabled commands and restore focus when leaving a submenu", async () => {
  const win = new Window();
  const globals = Object.entries({
    window: win,
    document: win.document,
    ResizeObserver: win.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previous = new Map(
    globals.map(([key]) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  const app = win.document.createElement("main");
  app.className = "ss-app";
  win.document.body.append(app);
  for (const [key, value] of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(app as unknown as HTMLElement);
  const calls: string[] = [];
  try {
    const children = ["First", "Unavailable", "Last"].map((label) =>
      createElement(MenuItem, {
        key: label,
        icon: null,
        children: label,
        disabled: label === "Unavailable",
        onClick: () => calls.push(label),
      }),
    );
    await act(() =>
      root.render(
        createElement(SlideMenu, { icon: null, label: "Insert", children }),
      ),
    );
    const trigger = app.querySelector("button")!;
    const key = (key: string) =>
      act(() => {
        win.document.activeElement!.dispatchEvent(
          new win.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    trigger.focus();
    await key("ArrowDown");
    assert.equal(win.document.activeElement?.textContent, "First");
    await key("ArrowDown");
    assert.equal(win.document.activeElement?.textContent, "Last");
    await key("Escape");
    assert.equal(app.querySelector('[role="menu"]'), null);
    assert.equal(win.document.activeElement, trigger);
    assert.deepEqual(calls, []);
    await key("ArrowUp");
    await act(() => (win.document.activeElement as typeof trigger).click());
    assert.deepEqual(calls, ["Last"]);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await act(() =>
      root.render(
        createElement(SlideMenu, {
          icon: null,
          label: "More",
          sections: [{ id: "export", icon: null, label: "Export", children }],
          children: null,
        }),
      ),
    );
    trigger.focus();
    await key("ArrowDown");
    const exportItem = win.document.activeElement!;
    assert.equal(exportItem.textContent, "Export");
    await key("ArrowRight");
    assert.equal(
      app.querySelector('[role="menu"]')?.getAttribute("aria-label"),
      "Export",
    );
    await key("ArrowDown");
    assert.equal(win.document.activeElement?.textContent, "First");
    await key("Escape");
    assert.equal(
      app.querySelector('[role="menu"]')?.getAttribute("aria-label"),
      "More",
    );
    assert.equal(win.document.activeElement?.textContent, "Export");
    await act(() => (win.document.activeElement as typeof trigger).click());
    await key("End");
    await act(() => (win.document.activeElement as typeof trigger).click());
    assert.deepEqual(calls, ["Last", "Last"]);
    assert.equal(app.querySelector('[role="menu"]'), null);
    assert.equal(win.document.activeElement, trigger);
  } finally {
    await act(() => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
});
