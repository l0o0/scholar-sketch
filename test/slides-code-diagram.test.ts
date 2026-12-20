import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  parseSlideFenceInfo,
  renderWebSlide,
  splitHighlightedLines,
} from "../src/modules/slides/page-render";
import type { Slide, SlideDeck } from "../src/modules/slides/schema";

function deckWith(text: string): { deck: SlideDeck; slide: Slide } {
  const slide: Slide = {
    id: "code",
    layout: "content",
    blocks: [
      { id: "h", type: "heading", text: "Method" },
      { id: "t", type: "text", text },
    ],
  };
  return { deck: { schemaVersion: 1, title: "Talk", slides: [slide] }, slide };
}

const base = {
  imageUrl: async () => "",
  missingCitation: "",
  missingImage: "",
};

test("fence info keeps the language and expands focus ranges", () => {
  const { language, focus } = parseSlideFenceInfo("Python {2, 4-5}");
  assert.equal(language, "python");
  assert.deepEqual([...focus], [2, 4, 5]);
  assert.deepEqual([...parseSlideFenceInfo("js").focus], []);
});

test("highlighted spans that cross a line break are closed and reopened per line", () => {
  const lines = splitHighlightedLines(
    '<span class="hljs-comment">/* a\nb */</span> x',
  );
  assert.deepEqual(lines, [
    '<span class="hljs-comment">/* a</span>',
    '<span class="hljs-comment">b */</span> x',
  ]);
});

test("a fenced code block renders highlighted lines and marks focus lines", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const { deck, slide } = deckWith(
    "```python {2}\nimport torch\nx = 1  # keep\n\ny = 2\n```",
  );
  const page = await renderWebSlide(doc, deck, slide, base);
  const pre = page.querySelector<HTMLElement>("pre.zmd-slides-code")!;
  assert.equal(pre.dataset.language, "python");
  assert.ok(pre.hasAttribute("data-line-focus"));
  const lines = [...pre.querySelectorAll<HTMLElement>(".zmd-slides-code-line")];
  assert.equal(lines.length, 4);
  assert.deepEqual(
    lines.map((line) => line.hasAttribute("data-focus")),
    [false, true, false, false],
  );
  assert.ok(
    lines[0].querySelector(".hljs-keyword"),
    "keywords are highlighted",
  );
  // The blank line keeps its height through a zero-width placeholder.
  assert.equal(lines[2].textContent, "​");
  // Source text is preserved exactly (apart from the placeholder).
  assert.equal(lines[1].textContent, "x = 1  # keep");
});

test("unknown languages and raw HTML in code stay escaped text", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const { deck, slide } = deckWith(
    "```weird\n<img src=x onerror=alert(1)>\n```",
  );
  const page = await renderWebSlide(doc, deck, slide, base);
  const pre = page.querySelector("pre.zmd-slides-code")!;
  assert.equal(pre.querySelector("img"), null);
  assert.equal(pre.textContent, "<img src=x onerror=alert(1)>");
});

test("Mermaid fences become images when a renderer is available and keep their source otherwise", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const doc = win.document as unknown as Document;
  const { deck, slide } = deckWith("```mermaid\nflowchart LR\n  A --> B\n```");

  const sources: string[] = [];
  const drawn = await renderWebSlide(doc, deck, slide, {
    ...base,
    renderDiagram: async (source) => {
      sources.push(source);
      return "data:image/svg+xml;base64,AAAA";
    },
  });
  assert.deepEqual(sources, ["flowchart LR\n  A --> B\n"]);
  const figure = drawn.querySelector<HTMLElement>("[data-slides-mermaid]")!;
  assert.equal(figure.dataset.slidesMermaid, "rendered");
  assert.equal(
    figure.querySelector("img")?.getAttribute("src"),
    "data:image/svg+xml;base64,AAAA",
  );

  const failed = await renderWebSlide(doc, deck, slide, {
    ...base,
    diagramError: "Bad diagram",
    renderDiagram: async () => {
      throw new Error("syntax");
    },
  });
  const kept = failed.querySelector<HTMLElement>("[data-slides-mermaid]")!;
  assert.equal(kept.dataset.slidesMermaid, "failed");
  assert.equal(kept.querySelector("p")?.textContent, "Bad diagram");
  assert.match(kept.querySelector("code")!.textContent!, /A --> B/);

  const plain = await renderWebSlide(doc, deck, slide, base);
  assert.match(
    plain.querySelector("[data-slides-mermaid] code")!.textContent!,
    /flowchart/,
  );
});
