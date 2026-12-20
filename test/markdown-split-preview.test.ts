import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  SPLIT_PREVIEW_DELAY,
  createSplitPreview,
} from "../src/modules/markdown/split-preview";

test("the side preview renders beside the editor and follows edits", async (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  const host = win.document.createElement("div");
  host.innerHTML = '<div class="zmd-editor-wrap"></div>';
  win.document.body.append(host);
  let text = "# One";
  const renders: string[] = [];
  const clicks: string[] = [];
  const split = createSplitPreview(host as unknown as HTMLElement, {
    label: "Rendered preview",
    read: () => text,
    render: async (source) => {
      renders.push(source);
      return {
        title: "",
        bodyHtml: `<p style="height:2000px">${source}</p><a href="#x">x</a>`,
      };
    },
    showError: (_pane, error) => assert.fail(String(error)),
    mount: (pane, result) => {
      pane.innerHTML = result.bodyHtml;
    },
    click: (_pane, event) => clicks.push((event.target as Element).tagName),
  });
  assert.ok(host.classList.contains("is-split"));
  assert.equal(host.lastElementChild, split.element as unknown);
  assert.equal(split.element.getAttribute("aria-label"), "Rendered preview");

  await split.refresh();
  assert.deepEqual(renders, ["# One"]);
  await split.refresh();
  assert.deepEqual(renders, ["# One"], "unchanged text is not rendered again");

  split.element.scrollTop = 120;
  text = "# Two";
  split.schedule();
  text = "# Three";
  split.schedule();
  assert.deepEqual(renders, ["# One"], "typing waits for a pause");
  await new Promise((resolve) => setTimeout(resolve, SPLIT_PREVIEW_DELAY + 50));
  assert.deepEqual(renders, ["# One", "# Three"], "rapid edits render once");
  assert.equal(split.element.scrollTop, 120, "the pane keeps its place");

  (split.element.querySelector("a") as unknown as HTMLElement).click();
  assert.deepEqual(clicks, ["A"]);

  split.schedule();
  split.dispose();
  await new Promise((resolve) => setTimeout(resolve, SPLIT_PREVIEW_DELAY + 50));
  assert.equal(renders.length, 2, "a closed pane does not render");
  assert.equal(host.classList.contains("is-split"), false);
  assert.equal(host.querySelector(".zotero-markdown-split-preview"), null);
});

test("undoing to the displayed text and closing invalidate slower renders", async (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  let text = "A";
  const pending = Promise.withResolvers<void>();
  const split = createSplitPreview(
    win.document.body as unknown as HTMLElement,
    {
      label: "Preview",
      read: () => text,
      render: async (source) => {
        if (source !== "A") await pending.promise;
        return { title: "", bodyHtml: source };
      },
      showError: (_pane, error) => assert.fail(String(error)),
      mount: (pane, result) => {
        pane.textContent = result.bodyHtml;
      },
      click() {},
    },
  );
  await split.refresh();
  text = "B";
  const slow = split.refresh();
  text = "A";
  await split.refresh();
  pending.resolve();
  await slow;
  assert.equal(split.element.textContent, "A");
  text = "C";
  const closing = split.refresh();
  split.dispose();
  await closing;
  assert.equal(split.element.textContent, "A");
});
