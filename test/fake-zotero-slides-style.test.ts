import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import { slidesReview } from "../src/modules/slides/review.ts";
import {
  slidesService,
  type SlidesSnapshot,
} from "../src/modules/slides/service.ts";
import {
  readSlideStyleSettings,
  writeSlideStyleSettings,
} from "../src/modules/slides/style-preferences.ts";
import { mountSlidesReviewView } from "../src/modules/slides/review-view.ts";
import { getString } from "../src/utils/locale.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

async function setupReader(t: TestContext) {
  const fixture = await setupSlides(t);
  const win = new Window();
  const doc = win.document as unknown as Document;
  const mounted: ReturnType<typeof mountSlidesReviewView>[] = [];
  t.after(async () => {
    await Promise.all(mounted.map((view) => view.dispose()));
    await win.happyDOM.close();
  });
  async function open(snapshot: SlidesSnapshot) {
    const host = doc.createElement("div");
    doc.body.append(host);
    const item = fixture.item(snapshot.itemID) as unknown as Zotero.Item;
    const view = mountSlidesReviewView(
      host,
      item,
      snapshot,
      undefined,
      () => {},
    );
    mounted.push(view);
    await t.waitFor(() => assert.ok(host.querySelector(".zmd-slides-page")));
    function action(id: Parameters<typeof getString>[0]) {
      const label = getString(id);
      const node = [...host.querySelectorAll("button")].find(
        (button) =>
          button.getAttribute("aria-label") === label ||
          button.textContent === label,
      );
      assert.ok(node, label);
      return node;
    }
    function preview(id: string) {
      const select = host.querySelector<HTMLSelectElement>(
        `select[aria-label="${getString("slides-reader-theme")}"]`,
      )!;
      select.closest("details")!.open = true;
      select.value = id;
      assert.equal(select.value, id);
      select.dispatchEvent(
        new win.Event("change", { bubbles: true }) as unknown as Event,
      );
    }
    function background() {
      return host
        .querySelector<HTMLElement>(".zmd-slides-page")!
        .style.getPropertyValue("--zmd-slide-background");
    }
    function key(target: Element, key: string) {
      const event = new win.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event as unknown as KeyboardEvent);
      return event;
    }
    return { host, view, action, preview, background, key };
  }
  return { fixture, win, open };
}

test("theme preview is local to a reader; bound and unbound tabs respond to changed profile defaults", async (t) => {
  const { open } = await setupReader(t);
  const first = await slidesService.create({ deck: sampleDeck });
  const second = await slidesService.create({
    deck: { ...sampleDeck, title: "Related talk" },
  });
  const left = await open(first);
  const right = await open(second);
  const original = right.background();
  assert.ok(original);
  assert.equal(left.background(), original);
  left.preview("slate");
  const preview = left.background();
  assert.notEqual(preview, original);
  assert.equal(right.background(), original);
  assert.equal((await slidesService.read(first.ref)).revision, first.revision);

  writeSlideStyleSettings({
    ...readSlideStyleSettings(),
    selectedId: "editorial",
  });
  assert.equal(left.background(), preview);
  assert.notEqual(right.background(), original);
  left.action("slides-reader-apply").click();
  await left.view.flush();
  assert.equal(
    (await slidesService.read(first.ref)).deck.style?.presetId,
    "slate",
  );
  writeSlideStyleSettings({
    ...readSlideStyleSettings(),
    selectedId: "keynote",
  });
  assert.equal(left.background(), preview);
  assert.notEqual(right.background(), preview);
  left.action("slides-reader-follow-default").click();
  await left.view.flush();
  assert.equal((await slidesService.read(first.ref)).deck.style, undefined);
  assert.equal(left.background(), right.background());
  assert.equal(
    (await slidesService.read(second.ref)).revision,
    second.revision,
  );
});

test("a read-only shared theme can be previewed or saved locally without writing a group revision", async (t) => {
  const { open, fixture, win } = await setupReader(t);
  const original = await slidesService.create({
    libraryID: 5,
    deck: {
      ...sampleDeck,
      style: {
        name: "Shared seminar",
        css: ":root { --zmd-slide-accent: #336699; }",
      },
    },
  });
  fixture.group.filesEditable = false;
  const tab = await open(original);
  assert.equal(tab.action("slides-reader-apply").hidden, true);
  assert.equal(tab.action("slides-reader-follow-default").hidden, true);
  const background = tab.background();
  tab.preview("slate");
  assert.notEqual(tab.background(), background);
  Object.defineProperty(win, "prompt", { value: () => "Seminar copy" });
  const save = tab.action("slides-reader-save-preset");
  assert.equal(save.hidden, false);
  save.click();
  const local = readSlideStyleSettings().presets.find(
    (preset) => preset.name === "Seminar copy",
  );
  assert.equal(local?.css, original.deck.style?.css);
  assert.equal(
    (await slidesService.read(original.ref)).revision,
    original.revision,
  );
});

test("a damaged external theme shows the fallback notice and keeps readable slides on the built-in theme", async (t) => {
  const { open, fixture } = await setupReader(t);
  const initial = await slidesService.create({ deck: sampleDeck });
  const healthy = await open(initial);
  const scholarly = healthy.background();
  writeSlideStyleSettings({ ...readSlideStyleSettings(), selectedId: "slate" });
  assert.notEqual(healthy.background(), scholarly);
  const path = await fixture.item(initial.itemID).getFilePathAsync();
  const manifest = JSON.parse(await fs.readFile(path, "utf8"));
  manifest.style = { css: ":root { not-a-slide-property: 1; }" };
  await fs.writeFile(path, JSON.stringify(manifest));
  const degraded = await open(await slidesService.read(initial.ref));
  assert.match(
    degraded.host.querySelector(".zmd-slides-stage")!.textContent!,
    /Twelve samples were processed/,
  );
  assert.ok(
    degraded.host.textContent!.includes(
      getString("slides-reader-invalid-style"),
    ),
  );
  assert.equal(degraded.background(), scholarly);
  assert.equal(degraded.action("slides-reader-apply").hidden, true);
});

test("overview navigation carries unresolved review counts and leaves typing in the review composer alone", async (t) => {
  const { open } = await setupReader(t);
  const saved = await slidesService.create({
    deck: {
      ...sampleDeck,
      slides: [
        ...sampleDeck.slides,
        {
          id: "conclusions",
          layout: "section",
          blocks: [{ id: "finding", type: "heading", text: "Conclusions" }],
        },
      ],
    },
  });
  await slidesReview.postQuestion(saved.ref, {
    expectedRevision: saved.revision,
    anchor: { slideId: "conclusions", blockId: "finding" },
    source: sampleSource,
    body: "Check this result",
  });
  const { host, view, key, action } = await open(saved);
  const stage = host.querySelector<HTMLElement>(".zmd-slides-stage")!;
  const grid = host.querySelector<HTMLElement>(
    `nav[aria-label="${getString("slides-reader-overview")}"]`,
  )!;
  assert.equal(key(stage, "o").defaultPrevented, true);
  assert.equal(grid.hidden, false);
  const [first, second] = grid.querySelectorAll("button");
  assert.equal(first.getAttribute("aria-current"), "page");
  assert.match(second.textContent!, /Conclusions/);
  await t.waitFor(() =>
    assert.equal(
      second.querySelector<HTMLElement>("[aria-label]")?.textContent,
      "1",
    ),
  );
  second.click();
  await t.waitFor(() =>
    assert.equal(
      stage.querySelector("[data-slide-id]")?.getAttribute("data-slide-id"),
      "conclusions",
    ),
  );
  assert.equal(grid.hidden, true);
  assert.equal(key(stage, "g").defaultPrevented, true);
  assert.equal(second.getAttribute("aria-current"), "page");
  assert.equal(key(second, "Escape").defaultPrevented, true);
  assert.equal(grid.hidden, true);
  key(stage, "g");
  view.goTo(saved.deck.slides[0].id);
  await t.waitFor(() =>
    assert.equal(
      stage.querySelector<HTMLElement>("[data-slide-id]")?.dataset.slideId,
      saved.deck.slides[0].id,
    ),
  );
  assert.equal(stage.hidden, false);
  assert.equal(grid.hidden, true);
  action("markdown-review-title").click();
  action("slides-view-comment-block").click();
  const field = host.querySelector("textarea")!;
  assert.equal(field.ownerDocument.activeElement, field);
  assert.equal(key(field, "g").defaultPrevented, false);
  assert.equal(grid.hidden, true);
});
