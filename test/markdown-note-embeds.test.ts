import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { renderMarkdownCore } from "../src/modules/markdown/preview-render-core";
import {
  parseMarkdownImages,
  referencedAssets,
} from "../src/modules/markdown/images/model";
import { hydrateNoteEmbeds } from "../src/modules/markdown/note-embeds";
import type { LinkPreviewContent } from "../src/modules/markdown/link-preview-content";

test("![[note]] renders an embed placeholder while ![[image.png]] stays an image", () => {
  const html = renderMarkdownCore(
    "![[Reading--ABCD1234#Methods|Methods]]\n\n![[figure.png]]\n\n![[Plain note]]",
  );
  const win = new Window();
  try {
    win.document.body.innerHTML = html;
    const embeds = [...win.document.querySelectorAll(".zmd-note-embed")];
    assert.deepEqual(
      embeds.map((node) => [
        node.getAttribute("data-zmd-embed"),
        node.querySelector("[data-zmd-wikilink]")?.textContent,
      ]),
      [
        ["Reading--ABCD1234#Methods", "Methods"],
        ["Plain note", "Plain note"],
      ],
    );
    assert.equal(win.document.querySelectorAll("img").length, 1);
  } finally {
    void win.happyDOM.close();
  }
});

test("a note embed is not an image for editor widgets, but cleanup still protects a same-named asset", () => {
  const source = "![[Plain note]]\n![[chart.webp|240]]";
  assert.deepEqual(
    parseMarkdownImages(source).map((image) => image.source),
    ["assets/chart.webp"],
  );
  assert.ok(referencedAssets(source).includes("assets/Plain note"));
});

function previewWith(html: string) {
  const win = new Window();
  win.document.body.innerHTML = `<main>${html}</main>`;
  return {
    win,
    host: win.document.querySelector("main") as unknown as HTMLElement,
  };
}

const context = {
  currentItem: {} as Zotero.Item,
  win: {} as Window,
};

test("resolved embeds show the target section; unresolved ones keep their link", async (t) => {
  const { win, host } = previewWith(
    renderMarkdownCore("![[Good#Results]]\n\n![[Missing]]"),
  );
  t.after(() => win.happyDOM.close());
  const requests: string[] = [];
  await hydrateNoteEmbeds(
    host,
    {
      async load(href): Promise<LinkPreviewContent> {
        requests.push(href);
        if (href !== "[[Good#Results]]") return { status: "unresolved", href };
        return {
          status: "resolved",
          kind: "markdown",
          href,
          sourceItemID: 7,
          title: "Good note",
          bodyHtml:
            '<h2>Results</h2><p>Effect size 0.4</p><img src="assets/x.png"><span class="zmd-note-embed" data-zmd-embed="Deeper"><span data-zmd-wikilink="Deeper">Deeper</span></span>',
        };
      },
    },
    context,
    () => true,
  );
  assert.deepEqual(requests, ["[[Good#Results]]", "[[Missing]]"]);
  const [good, missing] = host.querySelectorAll<HTMLElement>(
    ":scope .zmd-note-embed[data-embed-state]",
  );
  assert.equal(good.dataset.embedState, "loaded");
  const header = good.querySelector(
    ".zmd-note-embed-header [data-zmd-wikilink]",
  );
  assert.equal(header?.textContent, "Good note");
  assert.equal(header?.getAttribute("data-zmd-wikilink"), "Good#Results");
  const body = good.querySelector(".zmd-note-embed-body")!;
  assert.match(body.textContent!, /Effect size 0\.4/);
  assert.equal(body.querySelector("img"), null, "embedded media is dropped");
  assert.equal(
    body.querySelector(".zmd-note-embed")?.hasAttribute("data-embed-state"),
    false,
    "embeds inside an embed stay links",
  );
  assert.equal(missing.dataset.embedState, "unavailable");
  assert.equal(
    missing.querySelector("[data-zmd-wikilink]")?.textContent,
    "Missing",
  );
});

test("a late result for a replaced preview does not change it", async (t) => {
  const { win, host } = previewWith(renderMarkdownCore("![[Good]]"));
  t.after(() => win.happyDOM.close());
  let current = true;
  await hydrateNoteEmbeds(
    host,
    {
      async load(href) {
        current = false; // A newer render started while this one loaded.
        return {
          status: "resolved",
          kind: "markdown",
          href,
          sourceItemID: 7,
          title: "Good",
          bodyHtml: "<p>late</p>",
        };
      },
    },
    context,
    () => current,
  );
  assert.equal(host.textContent!.trim(), "Good");
  assert.equal(host.querySelector(".zmd-note-embed-body"), null);
});
