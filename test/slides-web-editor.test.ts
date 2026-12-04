import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { mountSlidesWeb } from "../src/slides-web/editor.ts";
import type { SlideDeck } from "../src/modules/slides/schema.ts";
import { sampleDeck } from "./helpers/slides-fixture.ts";

test("edits made during a web save stay pending and use the acknowledged revision on the next save", async (t) => {
  const win = new Window();
  const { document } = win;
  const writes: { deck: SlideDeck; expectedRevision: string }[] = [];
  const first = Promise.withResolvers<{ revision: string }>();
  const second = Promise.withResolvers<{ revision: string }>();
  const citationID = "zotero-user-ABCD1234";
  const citationLookups: string[] = [];
  const editor = mountSlidesWeb(
    document.body as unknown as HTMLElement,
    {
      deck: sampleDeck,
      revision: "initial",
      editable: true,
      styleCss: "",
      locale: "en",
    },
    {
      save(deck, expectedRevision) {
        writes.push({ deck, expectedRevision });
        return writes.length === 1 ? first.promise : second.promise;
      },
      imageUrl() {
        throw new Error("The sample deck contains no images");
      },
      async loadCitations(revision) {
        citationLookups.push(revision);
        return [
          { id: citationID, exists: true, creators: "Vaswani", year: "2017" },
        ];
      },
    },
  );
  t.after(async () => {
    editor.dispose();
    await win.happyDOM.close();
  });
  document
    .querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!
    .click();
  const heading = document.getElementById(
    [...document.querySelectorAll("label")].find(
      (label) => label.textContent === "Heading",
    )!.htmlFor,
  ) as HTMLTextAreaElement;
  const save = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Save"]',
  )!;
  function typeHeading(text: string) {
    heading.value = text;
    heading.dispatchEvent(new win.Event("input", { bubbles: true }));
  }

  typeHeading("First edit");
  save.click();
  const latestText = `Second edit during save [@${citationID}]`;
  typeHeading(latestText);
  assert.equal(writes[0].expectedRevision, "initial");
  assert.deepEqual(writes[0].deck.slides[0].blocks[0], {
    id: "heading",
    type: "heading",
    text: "First edit",
  });
  first.resolve({ revision: "saved-first" });
  await first.promise;
  await win.happyDOM.waitUntilComplete();
  assert.equal(heading.value, latestText);
  assert.deepEqual(citationLookups, []);
  assert.equal(save.disabled, false);
  save.click();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].expectedRevision, "saved-first");
  assert.deepEqual(writes[1].deck.slides[0].blocks[0], {
    id: "heading",
    type: "heading",
    text: latestText,
  });
  second.resolve({ revision: "saved-second" });
  await second.promise;
  await win.happyDOM.waitUntilComplete();
  assert.equal(save.disabled, true);
  assert.deepEqual(citationLookups, ["saved-second"]);
  assert.equal(
    document.querySelector("[data-slides-citation]")?.textContent,
    "Vaswani 2017",
  );
});

test("the embedded editor uses host navigation and retains its draft when a close-time save conflicts", async (t) => {
  const win = new Window();
  const { document } = win;
  const citation = {
    id: "zotero-user-ABCD1234",
    exists: true,
    title: "Study",
    href: "zotero://select/library/items/ABCD1234",
  };
  const calls: string[] = [];
  const writes: string[] = [];
  const first = Promise.withResolvers<{ revision: string }>();
  const second = Promise.withResolvers<{ revision: string }>();
  const editor = mountSlidesWeb(
    document.body as unknown as HTMLElement,
    {
      deck: {
        ...sampleDeck,
        slides: [
          ...sampleDeck.slides,
          {
            id: "links",
            layout: "content",
            blocks: [
              {
                id: "references",
                type: "text",
                text:
                  "[Study](https://example.org/study) [@" + citation.id + "]",
              },
            ],
          },
        ],
      },
      revision: "initial",
      slideId: "links",
      editable: true,
      styleCss: "",
      citations: [citation],
      locale: "en",
    },
    {
      save(_deck, base) {
        writes.push(base);
        return writes.length === 1 ? first.promise : second.promise;
      },
      imageUrl: () => "",
      loadCitations: async () => [],
      onSlideChange: (id) => calls.push(id),
      onOpenTools: () => calls.push("tools"),
      onReload: () => calls.push("reload"),
      openCitation: (href) => calls.push(href),
      openLink: (href) => calls.push(href),
    },
  );
  t.after(async () => {
    editor.dispose();
    await win.happyDOM.close();
  });
  const button = (name: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  await win.happyDOM.waitUntilComplete();
  assert.equal(editor.currentSlideId(), "links");
  for (const link of document.querySelectorAll<HTMLElement>(
    ".ssw-stage a[href]",
  ))
    link.click();
  button("Review and tools").click();
  editor.selectSlide("s-one");
  assert.deepEqual(calls, [
    "links",
    "https://example.org/study",
    citation.href,
    "tools",
    "s-one",
  ]);
  editor.focus();
  assert.ok(document.activeElement?.classList.contains("ssw-stage"));
  button("Edit").click();
  const heading = document.getElementById(
    "ssw-block-heading",
  ) as HTMLTextAreaElement;
  heading.value = "First edit";
  heading.dispatchEvent(new win.Event("input", { bubbles: true }));
  button("Save").click();
  heading.value = "Further edit";
  heading.dispatchEvent(new win.Event("input", { bubbles: true }));
  const closing = editor.save();
  first.resolve({ revision: "saved-first" });
  await win.happyDOM.waitUntilComplete();
  assert.deepEqual(writes, ["initial", "saved-first"]);
  second.reject(Object.assign(new Error("stale"), { code: "WRITE_CONFLICT" }));
  assert.equal(await closing, false);
  assert.equal(editor.isDirty(), true);
  assert.equal(heading.value, "Further edit");
  const recovery = editor.snapshotDraft();
  const body = recovery.slides[0].blocks[0];
  assert.ok(body.type === "heading");
  assert.equal(body.text, "Further edit");
  body.text = "External modification of the recovery copy";
  assert.deepEqual(editor.snapshotDraft().slides[0].blocks[0], {
    id: "heading",
    type: "heading",
    text: "Further edit",
  });
  assert.equal(button("Reload").hidden, false);
  button("Reload").click();
  assert.equal(calls.at(-1), "reload");
});
