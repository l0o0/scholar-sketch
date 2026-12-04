import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { SlideEditorState } from "../packages/slides/src/editor-state.ts";
import { readFileVersions } from "../src/modules/file-safety.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { sampleDeck, setupSlides } from "./helpers/slides-fixture.ts";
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
