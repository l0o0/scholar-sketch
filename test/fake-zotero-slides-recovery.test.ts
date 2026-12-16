import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { SlideEditorState } from "../packages/slides/src/editor-state.ts";
import {
  preserveFileDraft,
  readFileVersions,
} from "../src/modules/file-safety.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";
import { openTestWorkspace } from "./helpers/slides-workspace-client.ts";

test("revoked group file permission keeps the last typed workspace draft outside the unchanged attachment on close", async (t) => {
  const fixture = await setupSlides(t);
  const original = await slidesService.create({
    deck: sampleDeck,
    libraryID: 5,
  });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const win = new Window();
  const tab = await openTestWorkspace(t, win, item, original);
  try {
    assert.equal(tab.initial().editable, true);
    const first = {
      expectedRevision: original.revision,
      editRev: 1,
      deck: { ...original.deck, title: "First unsaved change" },
    };
    await tab.request("draft", first);
    fixture.group.filesEditable = false;
    const last = {
      ...first,
      editRev: 2,
      deck: { ...first.deck, title: "Latest edit while permissions changed" },
    };
    // The open iframe can send another keystroke before it hears about the change.
    await tab
      .request("draft", last)
      .catch((e) => assert.equal(e.code, "READ_ONLY"));
    await assert.rejects(tab.request("save", last), { code: "READ_ONLY" });
    await tab.view.dispose().catch((e) => assert.equal(e.code, "READ_ONLY"));
    assert.deepEqual((await slidesService.read(item.id)).deck, original.deck);
    const copies = (await readFileVersions(item))
      .filter((v) => v.kind === "draft")
      .map((v) => JSON.parse(v.content));
    assert.ok(
      copies.some(
        (v) =>
          v.expectedRevision === original.revision &&
          v.deck.title === last.deck.title,
      ),
      "latest text is recoverable without group write permission",
    );
  } finally {
    fixture.group.filesEditable = true;
    await tab.view.dispose();
    await win.happyDOM.close();
  }
});
test("undo after autosave restores an image already present when the tab was opened", async (t) => {
  const fixture = await setupSlides(t);
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const original = await slidesService.create({
    deck: {
      ...sampleDeck,
      slides: [
        {
          ...sampleDeck.slides[0],
          blocks: [
            ...sampleDeck.slides[0].blocks,
            { id: "figure", type: "image", asset: "assets/chart.png" },
          ],
        },
      ],
    },
    assets: [
      { id: "chart", filename: "chart.png", mimeType: "image/png", base64 },
    ],
  });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const win = new Window();
  const tab = await openTestWorkspace(t, win, item, original);
  const editor = new SlideEditorState(
    {
      request: tab.request,
      subscribe: () => () => {},
      onFlush: () => () => {},
    },
    tab.initial(),
  );
  try {
    editor.commit({
      ...original.deck,
      slides: original.deck.slides.map((s) => ({
        ...s,
        blocks: s.blocks.filter((b) => b.type !== "image"),
      })),
    });
    await editor.flush();
    assert.equal(
      (await slidesService.read(item.id)).deck.slides[0].blocks.some(
        (b) => b.type === "image",
      ),
      false,
    );
    editor.undo();
    await editor.flush();
    const recovered = await slidesService.read(item.id);
    assert.deepEqual(recovered.deck, original.deck);
    const image = recovered.deck.slides[0].blocks.find(
      (b) => b.type === "image",
    );
    assert.ok(image?.type === "image");
    assert.equal(
      (await slidesService.getAsset(item.id, image.asset, recovered.revision))
        .base64,
      base64,
    );
  } finally {
    editor.dispose();
    try {
      await tab.view.dispose();
    } finally {
      await win.happyDOM.close();
    }
  }
});

test("a failed recovery copy leaves a write conflict actionable and the latest draft recoverable on retry", async (t) => {
  const fixture = await setupSlides(t);
  const original = await slidesService.create({ deck: sampleDeck });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const win = new Window();
  const tab = await openTestWorkspace(t, win, item, original);
  const draft = {
    deck: { ...original.deck, title: "Unsaved" },
    editRev: 1,
    expectedRevision: original.revision,
  };
  try {
    const remote = await slidesService.update(original.ref, {
      deck: { ...sampleDeck, title: "Remote" },
      expectedRevision: original.revision,
      source: sampleSource,
    });
    fixture.beforeWrite((path) => {
      if (path.endsWith("-draft.json")) throw Error("Disk full");
    });
    await assert.rejects(tab.request("save", draft), {
      code: "WRITE_CONFLICT",
      message: /draft-backup-failed/,
    });
    assert.equal(
      (await slidesService.read(original.ref)).revision,
      remote.revision,
    );
    fixture.beforeWrite(undefined);
    await tab.request("reload", {});
    assert.equal(tab.initial().deck.title, "Remote");
    const backups = await readFileVersions(item);
    assert.ok(
      backups.some(
        (v) => JSON.parse(v.content).deck.title === draft.deck.title,
      ),
    );
  } finally {
    await tab.view.dispose();
    await win.happyDOM.close();
  }
});

test("a slide's visual review notice follows the saved revision in the open editor", async (t) => {
  const fixture = await setupSlides(t);
  const slide = sampleDeck.slides[0];
  const original = await slidesService.create({
    deck: { ...sampleDeck, slides: [{ ...slide, positioning: "free" }] },
  });
  const remote = await slidesService.update(original.ref, {
    deck: {
      ...sampleDeck,
      slides: [
        {
          ...slide,
          blocks: [{ id: "heading", type: "heading", text: "Updated" }],
        },
      ],
    },
    expectedRevision: original.revision,
    source: sampleSource,
  });
  const win = new Window();
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const tab = await openTestWorkspace(t, win, item, remote);
  const editor = new SlideEditorState(
    {
      request: tab.request,
      subscribe: () => () => {},
      onFlush: () => () => {},
    },
    tab.initial(),
  );
  try {
    assert.deepEqual(editor.changedPages, [slide.id]);
    editor.commit({ ...editor.deck, title: "New title" });
    await editor.flush();
    assert.deepEqual(
      editor.changedPages,
      [slide.id],
      "changing the deck title does not review the slide",
    );
    editor.commit({
      ...editor.deck,
      slides: editor.deck.slides.map((s) => ({
        ...s,
        notes: "Placement reviewed",
      })),
    });
    await editor.flush();
    assert.deepEqual(editor.changedPages, []);
    assert.deepEqual(
      (await slidesService.read(original.ref)).visualReviewSlideIds ?? [],
      [],
    );
  } finally {
    editor.dispose();
    await tab.view.dispose();
    await win.happyDOM.close();
  }
});

test("degraded decks without source revisions have no restore or preview action", async (t) => {
  const fixture = await setupSlides(t);
  const deck = await slidesService.create({ deck: sampleDeck });
  const win = new Window();
  const item = fixture.item(deck.itemID) as unknown as Zotero.Item;
  const tab = await openTestWorkspace(t, win, item, {
    ...deck,
    issue: "portable",
  });
  try {
    await tab.request("history", {});
    const actions = tab.host.querySelectorAll<HTMLButtonElement>(
      ".zmd-slides-history-actions button",
    );
    assert.equal(actions.length, 2);
    assert.ok([...actions].every((button) => button.disabled));
  } finally {
    await tab.view.dispose();
    await win.happyDOM.close();
  }
});

test("restoring a recovery copy does not replace edits delivered during its write", async (t) => {
  const fixture = await setupSlides(t);
  const original = await slidesService.create({ deck: sampleDeck });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const recovery = { ...original.deck, title: "Older recovery copy" };
  await preserveFileDraft(item, JSON.stringify({ deck: recovery, assets: [] }));
  const win = new Window();
  Object.defineProperty(win, "confirm", { value: () => true });
  const tab = await openTestWorkspace(t, win, item, original);
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const saveEdits = slidesService.saveEdits;
  t.mock.method(
    slidesService,
    "saveEdits",
    async (...args: Parameters<typeof saveEdits>) => {
      writing.resolve();
      await release.promise;
      return saveEdits(...args);
    },
  );
  try {
    await tab.request("history", {});
    const recover = [...tab.host.querySelectorAll("dialog button")].find((b) =>
      b.textContent?.includes("file-history-review"),
    )!;
    recover.click();
    await writing.promise;
    const latest = {
      deck: { ...original.deck, title: "Still editing" },
      editRev: 1,
      expectedRevision: original.revision,
    };
    await tab.request("draft", latest);
    release.resolve();
    await t.waitFor(() =>
      assert.ok(tab.events.some((e) => e.type === "external")),
    );
    assert.equal(
      tab.initial().revision,
      original.revision,
      "the iframe must not be reset over unsaved input",
    );
    await tab.request("reload", {});
    assert.equal(tab.initial().deck.title, recovery.title);
    const backups = await readFileVersions(item);
    assert.ok(
      backups.some(
        (b) => JSON.parse(b.content).deck.title === latest.deck.title,
      ),
    );
  } finally {
    release.resolve();
    await tab.view.dispose();
    await win.happyDOM.close();
  }
});

test("revision history says when the oldest revisions were pruned", async (t) => {
  const fixture = await setupSlides(t);
  const fresh = await slidesService.create({ deck: sampleDeck });
  let latest = await slidesService.create({ deck: sampleDeck });
  for (let index = 0; index < 205; index++)
    latest = await slidesService.saveEdits(latest.itemID, {
      deck: { ...latest.deck, title: `Version ${index}` },
      expectedRevision: latest.revision,
      source: { ...sampleSource, sessionId: `session-${index}` },
    });
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const note = async (snapshot: typeof latest) => {
    const item = fixture.item(snapshot.itemID) as unknown as Zotero.Item;
    const tab = await openTestWorkspace(t, win, item, snapshot);
    try {
      await tab.request("history", {});
      return tab.host.querySelector(".zmd-slides-history-truncated");
    } finally {
      await tab.view.dispose();
    }
  };
  assert.ok(await note(latest), "pruned history is labelled");
  assert.equal(await note(fresh), null);
});

test("undo restores an image whose last revision this session already replaced", async (t) => {
  const fixture = await setupSlides(t);
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const withImage = {
    ...sampleDeck,
    slides: [
      {
        ...sampleDeck.slides[0],
        blocks: [
          ...sampleDeck.slides[0].blocks,
          { id: "figure", type: "image" as const, asset: "assets/chart.png" },
        ],
      },
    ],
  };
  const original = await slidesService.create({
    deck: withImage,
    assets: [
      { id: "chart", filename: "chart.png", mimeType: "image/png", base64 },
    ],
  });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const win = new Window();
  const tab = await openTestWorkspace(t, win, item, original);
  const editor = new SlideEditorState(
    {
      request: tab.request,
      subscribe: () => () => {},
      onFlush: () => () => {},
    },
    tab.initial(),
  );
  try {
    const renamed = { ...original.deck, title: "Renamed with the figure" };
    editor.commit(renamed);
    await editor.flush();
    const withFigure = await slidesService.read(item.id);
    editor.commit({
      ...renamed,
      slides: renamed.slides.map((s) => ({
        ...s,
        blocks: s.blocks.filter((b) => b.type !== "image"),
      })),
    });
    await editor.flush();
    // The figure-free save replaced the earlier save from this session.
    await assert.rejects(slidesService.read(item.id, withFigure.revision), {
      code: "REVISION_NOT_FOUND",
    });
    editor.undo();
    await editor.flush();
    const recovered = await slidesService.read(item.id);
    assert.deepEqual(recovered.deck, withFigure.deck);
    const image = recovered.deck.slides[0].blocks.find(
      (b) => b.type === "image",
    );
    assert.ok(image?.type === "image");
    assert.equal(
      (await slidesService.getAsset(item.id, image.asset, recovered.revision))
        .base64,
      base64,
    );
  } finally {
    editor.dispose();
    try {
      await tab.view.dispose();
    } finally {
      await win.happyDOM.close();
    }
  }
});
