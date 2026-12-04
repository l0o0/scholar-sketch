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
  assert.equal(save.disabled, true);
  await win.happyDOM.waitUntilComplete();
  assert.deepEqual(citationLookups, ["saved-second"]);
  assert.equal(
    document.querySelector("[data-slides-citation]")?.textContent,
    "Vaswani 2017",
  );
});
