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
import { openTestWorkspace } from "./helpers/slides-workspace-client.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

async function setupReader(t: TestContext) {
  const fixture = await setupSlides(t);
  const win = new Window();
  const mounted: Awaited<ReturnType<typeof openTestWorkspace>>[] = [];
  t.after(async () => {
    await Promise.all(mounted.map((tab) => tab.view.dispose()));
    await win.happyDOM.close();
  });
  async function open(snapshot: SlidesSnapshot) {
    const client = await openTestWorkspace(
      t,
      win,
      fixture.item(snapshot.itemID) as unknown as Zotero.Item,
      snapshot,
    );
    mounted.push(client);
    return {
      ...client,
      background: client.style,
      preview: (id: string) =>
        client.request("previewTheme", {
          css: client.initial().themes.find((theme) => theme.id === id)!.css,
        }),
    };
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
  assert.equal(left.initial().railDock, "bottom");
  await left.request("setRailDock", { dock: "left" });
  const right = await open(second);
  assert.equal(right.initial().railDock, "left");
  const original = right.background();
  assert.ok(original);
  assert.equal(left.background(), original);
  await left.preview("slate");
  const preview = left.background();
  assert.notEqual(preview, original);
  assert.equal(right.background(), original);
  assert.equal((await slidesService.read(first.ref)).revision, first.revision);

  writeSlideStyleSettings({
    ...readSlideStyleSettings(),
    selectedId: "editorial",
  });
  assert.equal(left.background(), preview);
  await t.waitFor(() => assert.notEqual(right.background(), original));
  await left.request("theme", { action: "apply", presetId: "slate" });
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
  await left.request("theme", { action: "unbind" });
  await left.view.flush();
  assert.equal((await slidesService.read(first.ref)).deck.style, undefined);
  assert.equal(left.background(), right.background());
  assert.equal(
    (await slidesService.read(second.ref)).revision,
    second.revision,
  );
});

test("a pending theme write can be observed from another tab without conflicting its own editor", async (t) => {
  const { open, win } = await setupReader(t);
  const original = await slidesService.create({ deck: sampleDeck });
  const editing = await open(original);
  const watching = await open(original);
  const published = Promise.withResolvers<SlidesSnapshot>();
  const release = Promise.withResolvers<void>();
  const setStyle = slidesService.setStyle;
  t.mock.method(
    slidesService,
    "setStyle",
    async (...args: Parameters<typeof setStyle>) => {
      const next = await setStyle(...args);
      published.resolve(next);
      await release.promise;
      return next;
    },
  );
  const write = editing.request("theme", {
    action: "apply",
    presetId: "slate",
  });
  try {
    const next = await published.promise;
    win.dispatchEvent(new win.Event("focus"));
    await t.waitFor(() =>
      assert.ok(
        watching.events.some(
          (e) => e.type === "external" && e.revision === next.revision,
        ),
      ),
    );
    assert.ok(!editing.events.some((e) => e.type === "external"));
  } finally {
    release.resolve();
    await write;
  }
  assert.equal(editing.initial().deck.style?.presetId, "slate");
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
  assert.equal(tab.initial().editable, false);
  await assert.rejects(
    tab.request("theme", { action: "apply", presetId: "slate" }),
    { code: "READ_ONLY" },
  );
  await assert.rejects(tab.request("theme", { action: "unbind" }), {
    code: "READ_ONLY",
  });
  const background = tab.background();
  await tab.preview("slate");
  assert.notEqual(tab.background(), background);
  Object.defineProperty(win, "prompt", { value: () => "Seminar copy" });
  await tab.request("theme", { action: "saveLocal" });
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
  await t.waitFor(() => assert.notEqual(healthy.background(), scholarly));
  const path = await fixture.item(initial.itemID).getFilePathAsync();
  const manifest = JSON.parse(await fs.readFile(path, "utf8"));
  manifest.style = { css: ":root { not-a-slide-property: 1; }" };
  await fs.writeFile(path, JSON.stringify(manifest));
  const degraded = await open(await slidesService.read(initial.ref));
  assert.match(
    JSON.stringify(degraded.initial().deck.slides),
    /Twelve samples were processed/,
  );
  assert.equal(degraded.initial().styleIssue, true);
  assert.equal(degraded.background(), scholarly);
});

test("the workspace shares unresolved review anchors and isolates host composer input from slide navigation", async (t) => {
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
  const tab = await open(saved);
  await tab.request("review", { open: true, slideId: "conclusions" });
  await t.waitFor(() =>
    assert.ok(
      [...tab.events].some(
        (event) =>
          event.type === "pins" &&
          event.pins.some(
            (p) =>
              !p.resolved &&
              p.slideId === "conclusions" &&
              p.blockId === "finding",
          ),
      ) ||
        tab
          .initial()
          .pins.some((p) => !p.resolved && p.slideId === "conclusions"),
    ),
  );
  await tab.request("review", {
    open: true,
    slideId: "conclusions",
    blockId: "finding",
    compose: true,
  });
  const field = tab.host.querySelector("textarea")!;
  assert.ok(field);
  const count = tab.events.length;
  field.dispatchEvent(
    new field.ownerDocument.defaultView!.KeyboardEvent("keydown", {
      key: "g",
      bubbles: true,
    }),
  );
  assert.equal(
    tab.events.slice(count).some((e) => e.type === "goTo"),
    false,
  );
  tab.view.goTo(saved.deck.slides[0].id);
  await t.waitFor(() => assert.equal(tab.events.at(-1)?.type, "goTo"));
});
