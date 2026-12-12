import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ArtifactError } from "../src/modules/research-package/schema.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesService, SLIDES_LIMITS } from "../src/modules/slides/service.ts";
import { slidesReview } from "../src/modules/slides/review.ts";
import { parseSlide, type SlideDeck } from "../src/modules/slides/schema.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
const figure = (base64 = png) => ({
  id: "chart",
  filename: "chart.png",
  mimeType: "image/png" as const,
  base64,
});
function withImage(deck: SlideDeck = sampleDeck): SlideDeck {
  const first = deck.slides[0];
  return {
    ...deck,
    slides: [
      {
        ...first,
        blocks: [
          ...first.blocks,
          { id: "figure", type: "image", asset: "assets/chart.png" },
        ],
      },
    ],
  };
}
function imagePath(deck: SlideDeck) {
  const block = deck.slides[0].blocks.find((block) => block.type === "image");
  assert.ok(block && block.type === "image");
  return block.asset;
}

test("slides create a native presentation, protect revision updates, and preserve earlier same-name image bytes", async (t) => {
  const f = await setupSlides(t);
  const original = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
    source: sampleSource,
  });
  const item = f.item(original.itemID);
  assert.equal(item.parentItem?.itemTypeID, "presentation");
  assert.equal(item.parentItem.title, sampleDeck.title);
  const known = await slidesService.read(original.ref);
  assert.equal(known.revision, original.revision);
  assert.equal(known.issue, undefined);
  assert.deepEqual(known.source, { ...sampleSource, model: undefined });
  assert.equal((await slidesService.list())[0].itemID, original.itemID);
  const notification: string[] = [];
  t.after(
    slidesService.subscribe(original.itemID, () =>
      notification.push("edition"),
    ),
  );
  const newerPNG = Buffer.concat([
    Buffer.from(png, "base64"),
    Buffer.from("different"),
  ]).toString("base64");
  const next = await slidesService.update(original.itemID, {
    expectedRevision: original.revision,
    deck: withImage(),
    assets: [figure(newerPNG)],
    source: sampleSource,
  });
  assert.deepEqual(notification, ["edition"]);
  assert.notEqual(imagePath(next.deck), imagePath(original.deck));
  assert.equal(next.parentRevision, original.revision);
  assert.equal(
    (
      await slidesService.getAsset(
        original.ref,
        imagePath(original.deck),
        original.revision,
      )
    ).base64,
    png,
  );
  assert.equal(
    (await slidesService.getAsset(original.itemID, imagePath(next.deck)))
      .base64,
    newerPNG,
  );
  await assert.rejects(
    slidesService.getAsset(original.itemID, imagePath(original.deck)),
    { code: "ASSET_NOT_FOUND" },
  );
  await assert.rejects(
    slidesService.update(original.itemID, {
      expectedRevision: original.revision,
      deck: sampleDeck,
      source: sampleSource,
    }),
    { code: "WRITE_CONFLICT", currentRevision: next.revision },
  );
  const patched = await slidesService.update(original.itemID, {
    expectedRevision: next.revision,
    patch: {
      slideId: "s-one",
      blockId: "body",
      value: { id: "body", type: "text", text: "Independent replications." },
    },
    source: sampleSource,
  });
  assert.deepEqual(patched.deck.slides[0].blocks[1], {
    id: "body",
    type: "text",
    text: "Independent replications.",
  });
  assert.equal(imagePath(patched.deck), imagePath(next.deck));
  assert.deepEqual(
    await fs.readdir(path.join(f.storage, item.key, "assets")),
    [imagePath(next.deck), imagePath(original.deck)]
      .map((name) => path.basename(name))
      .sort(),
  );
});

test("linked slides attachments are excluded from the recent Slides list", async (t) => {
  const f = await setupSlides(t);
  const stored = await slidesService.create({ deck: sampleDeck });
  const linked = await slidesService.create({ deck: sampleDeck });
  f.item(linked.itemID).attachmentLinkMode =
    Zotero.Attachments.LINK_MODE_LINKED_FILE;
  assert.deepEqual(
    (await slidesService.list()).map(({ itemID }) => itemID),
    [stored.itemID],
  );
});

test("slides package export and reimport preserve the deck and raster assets and reject corrupted files", async (t) => {
  const f = await setupSlides(t);
  const original = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
    libraryID: 5,
  });
  assert.deepEqual(original.ref.library, { type: "group", groupID: 17 });
  const exported = await slidesService.exportPackage(original.ref, f.root);
  assert.deepEqual(
    JSON.parse(await fs.readFile(exported.path, "utf8")),
    original.deck,
  );
  const copy = await slidesService.importPackage(exported.directory, {
    parentItemID: f.item(original.itemID).parentID,
  });
  assert.notEqual(copy.itemID, original.itemID);
  assert.deepEqual(copy.deck, original.deck);
  assert.equal(
    (await slidesService.getAsset(copy.ref, imagePath(copy.deck))).base64,
    png,
  );
  assert.equal(f.item(copy.itemID).parentID, f.item(original.itemID).parentID);
  await fs.writeFile(
    path.join(exported.directory, imagePath(copy.deck)),
    Buffer.concat([Buffer.from(png, "base64"), Buffer.from("tampered")]),
  );
  await assert.rejects(slidesService.importPackage(exported.path), {
    code: "INCOMPLETE_PACKAGE",
  });
  const before = f.items.size;
  f.setAttachmentFailure(true);
  await assert.rejects(slidesService.create({ deck: sampleDeck }), {
    code: "OPERATION_FAILED",
  });
  assert.equal(f.items.size, before);
  assert.equal((await fs.readdir(f.storage)).length, 2);
});

test("a corrupted block recovers from an immutable snapshot while portable direct imports preview good blocks read-only", async (t) => {
  const f = await setupSlides(t);
  const saved = await slidesService.create({ deck: sampleDeck });
  const file = await f.item(saved.itemID).getFilePathAsync();
  const tampered = JSON.parse(await fs.readFile(file, "utf8"));
  tampered.slides[0].blocks[0].text = { corrupt: true };
  await fs.writeFile(file, JSON.stringify(tampered));
  const recovered = await slidesService.read(saved.itemID);
  assert.equal(recovered.issue, "damaged");
  assert.deepEqual(recovered.deck, sampleDeck);
  await assert.rejects(
    slidesService.update(saved.itemID, {
      expectedRevision: saved.revision,
      deck: sampleDeck,
      source: sampleSource,
    }),
  );
  delete tampered.revision;
  await fs.writeFile(file, JSON.stringify(tampered));
  const portable = await slidesService.read(saved.itemID);
  assert.equal(portable.issue, "damaged");
  assert.deepEqual(
    portable.deck.slides[0].blocks[1],
    sampleDeck.slides[0].blocks[1],
  );
  await fs.writeFile(file, JSON.stringify(sampleDeck));
  assert.equal((await slidesService.read(saved.itemID)).issue, "portable");
  await assert.rejects(
    slidesService.update(saved.itemID, {
      expectedRevision: saved.revision,
      deck: sampleDeck,
      source: sampleSource,
    }),
  );
});

const boundTheme = {
  presetId: "local-journal",
  name: "Journal club",
  css: ":root { --zmd-slide-background: #fcfbf8; --zmd-slide-accent: #25549a; }",
};

test("a bound theme survives content edits and portable export; restore and unbind use the selected snapshot", async (t) => {
  const f = await setupSlides(t);
  const original = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
    libraryID: 5,
  });
  const bound = await slidesService.setStyle(original.ref, {
    expectedRevision: original.revision,
    style: boundTheme,
  });
  assert.equal(bound.source, undefined);
  assert.equal(bound.deck.style?.name, "Journal club");
  assert.match(bound.deck.style!.css, /#25549a/);
  assert.deepEqual(bound.deck.slides, original.deck.slides);
  const patch = await slidesApi.update(original.ref, {
    expectedRevision: bound.revision,
    source: sampleSource,
    patch: {
      slideId: "s-one",
      blockId: "body",
      value: { id: "body", type: "text", text: "Ready to present" },
    },
  });
  assert.deepEqual(patch.deck.style, bound.deck.style);
  const folder = await slidesService.exportPackage(original.ref, f.root);
  const imported = await slidesService.importPackage(folder.path);
  assert.deepEqual(imported.deck.style, bound.deck.style);
  assert.equal(
    (await slidesService.getAsset(imported.ref, imagePath(imported.deck)))
      .base64,
    png,
  );

  await assert.rejects(
    slidesService.setStyle(original.ref, {
      expectedRevision: bound.revision,
      style: null,
    }),
    { code: "WRITE_CONFLICT" },
  );
  f.group.filesEditable = false;
  await assert.rejects(
    slidesService.setStyle(original.ref, {
      expectedRevision: patch.revision,
      style: null,
    }),
    { code: "READ_ONLY" },
  );
  assert.equal(
    (await slidesService.read(original.ref)).revision,
    patch.revision,
  );
  f.group.filesEditable = true;
  const restored = await slidesService.restoreRevision(original.ref, {
    expectedRevision: patch.revision,
    revisionId: original.revision,
  });
  assert.deepEqual(restored.deck, original.deck);
  const rebound = await slidesService.restoreRevision(original.ref, {
    expectedRevision: restored.revision,
    revisionId: bound.revision,
  });
  assert.deepEqual(rebound.deck, bound.deck);
  const unbound = await slidesService.setStyle(original.ref, {
    expectedRevision: rebound.revision,
    style: null,
  });
  assert.deepEqual(unbound.deck, original.deck);
  assert.deepEqual(
    (await slidesService.read(original.ref, bound.revision)).deck,
    bound.deck,
  );
});

test("invalid slide CSS is refused by package writes while the reader still shows the text and image", async (t) => {
  const f = await setupSlides(t);
  const styled = await slidesService.create({
    deck: withImage({ ...sampleDeck, style: boundTheme }),
    assets: [figure()],
  });
  const file = await f.item(styled.itemID).getFilePathAsync();
  const brokenStyle = { ...boundTheme, css: ":root { unknown-setting: bad; }" };
  await assert.rejects(
    slidesService.setStyle(styled.ref, {
      expectedRevision: styled.revision,
      style: brokenStyle,
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.equal(
    (await slidesService.read(styled.ref)).revision,
    styled.revision,
  );
  const { deck } = styled;
  const broken = { ...deck, style: brokenStyle };
  for (const data of [{ ...broken, revision: styled.revision }, broken]) {
    await fs.writeFile(file, JSON.stringify(data));
    const preview = await slidesService.read(styled.ref);
    assert.equal(preview.issue, "damaged");
    assert.equal(preview.styleIssue, true);
    assert.equal(preview.deck.style, undefined);
    assert.deepEqual(preview.deck.slides, deck.slides);
    assert.equal(
      (
        await slidesService.getAsset(
          styled.ref,
          imagePath(preview.deck),
          preview.revision,
        )
      ).base64,
      png,
    );
  }
  await assert.rejects(slidesService.importPackage(file), {
    code: "INVALID_ARGUMENT",
  });
});

test("a replacement of the main attachment during protected history wins over the in-flight revision", async (t) => {
  const f = await setupSlides(t);
  const original = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
  });
  const main = await f.item(original.itemID).getFilePathAsync();
  const originalFile = await fs.readFile(main, "utf8");
  const updated = await slidesService.update(original.itemID, {
    expectedRevision: original.revision,
    deck: { ...original.deck, title: "Current title" },
    source: sampleSource,
  });
  assert.equal((await slidesService.list())[0].title, "Current title");
  f.beforeWrite(async (target) => {
    if (
      !target.includes(path.sep + "history" + path.sep) ||
      !target.endsWith("-saved.json")
    )
      return;
    f.beforeWrite();
    await fs.writeFile(main, originalFile);
  });
  await assert.rejects(
    slidesService.update(original.itemID, {
      expectedRevision: updated.revision,
      deck: { ...updated.deck, title: "Unpublished update" },
      source: sampleSource,
    }),
    { code: "WRITE_CONFLICT", currentRevision: original.revision },
  );
  assert.equal(await fs.readFile(main, "utf8"), originalFile);
  assert.equal(
    (await slidesService.read(original.itemID, updated.revision)).revision,
    updated.revision,
  );
  assert.equal(
    (await slidesService.getAsset(original.itemID, imagePath(original.deck)))
      .base64,
    png,
  );

  f.library.filesEditable = false;
  await assert.rejects(
    slidesService.update(original.itemID, {
      expectedRevision: original.revision,
      deck: sampleDeck,
      source: sampleSource,
    }),
    { code: "READ_ONLY" },
  );
  f.library.filesEditable = true;
  await fs.unlink(
    path.join(f.storage, original.ref.key, imagePath(original.deck)),
  );
  await assert.rejects(
    slidesService.update(original.itemID, {
      expectedRevision: original.revision,
      deck: sampleDeck,
      source: sampleSource,
    }),
    { code: "INCOMPLETE_PACKAGE" },
  );
  assert.equal(await fs.readFile(main, "utf8"), originalFile);
});

test("a same-base directory replacement during history preparation cannot publish a missing prepared revision", async (t) => {
  const f = await setupSlides(t);
  const first = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
  });
  const item = f.item(first.itemID);
  const main = await item.getFilePathAsync();
  const directory = path.dirname(main);
  const baseline = path.join(f.root, "downloaded-baseline");
  await fs.cp(directory, baseline, { recursive: true });
  f.beforeWrite(async (target) => {
    if (!target.endsWith("-saved.json")) return;
    f.beforeWrite();
    await fs.rename(directory, path.join(f.root, "displaced-package"));
    await fs.cp(baseline, directory, { recursive: true });
  });
  const before = await fs.readFile(main, "utf8");
  const change = {
    expectedRevision: first.revision,
    deck: { ...first.deck, title: "New packet" },
    source: sampleSource,
  };
  await assert.rejects(slidesService.update(first.itemID, change), {
    code: "WRITE_CONFLICT",
    currentRevision: first.revision,
  });
  assert.equal(await fs.readFile(main, "utf8"), before);
  const current = await slidesService.read(first.ref);
  assert.equal(current.issue, undefined);
  assert.equal(current.revision, first.revision);
  assert.equal(
    (await slidesService.getAsset(first.ref, imagePath(first.deck))).base64,
    png,
  );
  assert.notEqual(
    (await slidesService.update(first.itemID, change)).revision,
    first.revision,
  );
});

test("restoring an old deck publishes a new current revision and preserves later slides, assets and reviews", async (t) => {
  await setupSlides(t);
  const first = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
  });
  const newImage = Buffer.concat([
    Buffer.from(png, "base64"),
    Buffer.from("newer"),
  ]).toString("base64");
  const postQuestion = (base: typeof first) =>
    slidesApi.postQuestion(first.ref, {
      expectedRevision: base.revision,
      anchor: { slideId: base.deck.slides[0].id },
      body: "A question bound to its original revision",
      source: sampleSource,
    });
  const beforeFeedback = await postQuestion(first);
  const latest = await slidesService.update(first.ref, {
    expectedRevision: first.revision,
    deck: withImage({ ...sampleDeck, title: "Later slide deck" }),
    assets: [figure(newImage)],
    source: sampleSource,
  });
  const newerFeedback = await postQuestion(latest);
  assert.deepEqual(
    (await slidesService.readSourceRevision(first.itemID, first.revision)).deck,
    first.deck,
  );
  // Native PathUtils cannot inspect a relative package member as a file path.
  t.mock.method(PathUtils, "filename", (file: string) => {
    assert.ok(
      path.isAbsolute(file),
      "Native PathUtils.filename requires an absolute path",
    );
    return path.basename(file);
  });
  const published = await slidesService.restoreRevision(first.ref, {
    revisionId: first.revision,
    expectedRevision: latest.revision,
  });
  assert.notEqual(published.revision, first.revision);
  assert.notEqual(published.revision, latest.revision);
  assert.equal(published.parentRevision, latest.revision);
  assert.deepEqual(published.deck, first.deck);
  assert.equal(
    (await slidesService.read(first.ref)).revision,
    published.revision,
  );
  assert.equal(
    (await slidesService.getAsset(first.ref, imagePath(first.deck))).base64,
    png,
  );
  assert.equal(
    (
      await slidesService.getAsset(
        first.ref,
        imagePath(first.deck),
        first.revision,
      )
    ).base64,
    png,
  );
  assert.equal(
    (
      await slidesService.getAsset(
        first.ref,
        imagePath(latest.deck),
        latest.revision,
      )
    ).base64,
    newImage,
  );
  assert.deepEqual(
    (await slidesService.listSourceRevisions(first.itemID)).map(
      ({ revision }) => revision,
    ),
    [published.revision, latest.revision, first.revision],
  );
  assert.deepEqual(
    (await slidesApi.getReviewBundle(first.ref)).threads
      .map(({ id }) => id)
      .sort(),
    [beforeFeedback.id, newerFeedback.id].sort(),
  );
  await assert.rejects(
    slidesService.restoreRevision(first.ref, {
      revisionId: first.revision,
      expectedRevision: latest.revision,
    }),
    { code: "WRITE_CONFLICT", currentRevision: published.revision },
  );
  assert.equal(
    (await slidesService.listSourceRevisions(first.itemID)).length,
    3,
  );
});

test("slide revision publication rechecks the granted parent after the final file read", async (t) => {
  const f = await setupSlides(t);
  const previous = await slidesService.create({ deck: sampleDeck });
  const other = await slidesService.create({
    deck: { ...sampleDeck, title: "Another deck" },
  });
  const attachment = f.item(previous.itemID);
  const grantedParent = attachment.parentID;
  const main = await attachment.getFilePathAsync();
  const revisionsPath = path.join(path.dirname(main), "revisions");
  const sourceBytes = await fs.readFile(main);
  const revisions = await fs.readdir(revisionsPath);
  const read = Zotero.File.getContentsAsync;
  let reads = 0;
  t.mock.method(Zotero.File, "getContentsAsync", async (file: string) => {
    const bytes = await read(file);
    if (file === main && ++reads === 2)
      attachment.parentID = f.item(other.itemID).parentID;
    return bytes;
  });
  await assert.rejects(
    slidesService.update(
      previous.ref,
      {
        expectedRevision: previous.revision,
        deck: { ...sampleDeck, title: "Updated deck" },
        source: sampleSource,
      },
      () => {
        if (attachment.parentID !== grantedParent)
          throw new ArtifactError("READ_ONLY", "Parent moved");
      },
    ),
    { code: "READ_ONLY" },
  );
  assert.notEqual(attachment.parentID, grantedParent);
  assert.deepEqual(await fs.readFile(main), sourceBytes);
  assert.deepEqual(await fs.readdir(revisionsPath), revisions);
  assert.equal(
    (await slidesService.read(previous.ref)).revision,
    previous.revision,
  );
});

test("lost permission preserves the base main and immutable resources in the downloaded package", async (t) => {
  const f = await setupSlides(t);
  const first = await slidesService.create({ deck: sampleDeck });
  const item = f.item(first.itemID);
  const main = await item.getFilePathAsync();
  const directory = path.dirname(main);
  const before = await fs.readFile(main, "utf8");
  const remote = await slidesService.update(first.itemID, {
    expectedRevision: first.revision,
    deck: withImage(),
    assets: [figure()],
    source: sampleSource,
  });
  const downloaded = path.join(f.root, "downloaded-history");
  await fs.cp(directory, downloaded, { recursive: true });
  await fs.writeFile(path.join(downloaded, path.basename(main)), before);
  await fs.writeFile(main, before);
  await fs.unlink(path.join(directory, "revisions", remote.revision + ".json"));
  await fs.rm(path.join(directory, "assets"), { recursive: true });
  const move = IOUtils.move;
  t.mock.method(
    IOUtils,
    "move",
    async (from: string, to: string, options?: { noOverwrite?: boolean }) => {
      await move(from, to, options);
      if (path.dirname(to) !== path.join(directory, "revisions")) return;
      await fs.rename(
        directory,
        path.join(f.root, "displaced-with-unpublished-revision"),
      );
      await fs.cp(downloaded, directory, { recursive: true });
      f.library.filesEditable = false;
    },
  );
  await assert.rejects(
    slidesService.update(first.itemID, {
      expectedRevision: first.revision,
      deck: withImage(),
      assets: [figure()],
      source: sampleSource,
    }),
    { code: "READ_ONLY" },
  );
  assert.equal(await fs.readFile(main, "utf8"), before);
  assert.equal((await slidesService.read(first.ref)).revision, first.revision);
  await assert.rejects(
    slidesService.readSourceRevision(first.itemID, remote.revision),
    { code: "REVISION_NOT_FOUND" },
  );
  const historical = await slidesService.read(first.ref, remote.revision);
  assert.equal(
    (
      await slidesService.getAsset(
        first.ref,
        imagePath(historical.deck),
        remote.revision,
      )
    ).base64,
    png,
  );
});

test("publication verifies the prepared revision even when the staged main and all image files survive", async (t) => {
  const f = await setupSlides(t);
  const first = await slidesService.create({
    deck: withImage(),
    assets: [figure()],
  });
  const item = f.item(first.itemID);
  const main = await item.getFilePathAsync();
  const revisions = path.join(path.dirname(main), "revisions");
  const before = await fs.readFile(main, "utf8");
  const move = IOUtils.move;
  t.mock.method(
    IOUtils,
    "move",
    async (from: string, to: string, options?: { noOverwrite?: boolean }) => {
      await move(from, to, options);
      if (path.dirname(to) === revisions) await fs.unlink(to);
    },
  );
  await assert.rejects(
    slidesService.update(first.itemID, {
      expectedRevision: first.revision,
      deck: { ...first.deck, title: "Snapshot unavailable at final guard" },
      source: sampleSource,
    }),
    { code: "INCOMPLETE_PACKAGE" },
  );
  assert.equal(await fs.readFile(main, "utf8"), before);
  assert.equal((await slidesService.read(first.ref)).revision, first.revision);
  assert.equal(
    (await slidesService.getAsset(first.ref, imagePath(first.deck))).base64,
    png,
  );
});

test("permission loss during history preparation leaves the original package byte-for-byte unchanged", async (t) => {
  const f = await setupSlides(t);
  const first = await slidesService.create({ deck: sampleDeck, libraryID: 5 });
  const item = f.item(first.itemID);
  const main = await item.getFilePathAsync();
  const directory = path.dirname(main);
  async function files() {
    const entries = await fs.readdir(directory, {
      recursive: true,
      withFileTypes: true,
    });
    return Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async ({ name, parentPath }) => {
          const absolute = path.join(parentPath, name);
          return [
            path.relative(directory, absolute),
            await fs.readFile(absolute),
          ] as const;
        }),
    );
  }
  const before = await files();
  const mtimeBefore = (await fs.stat(main)).mtimeMs;
  const syncStateBefore = item.attachmentSyncState;
  f.beforeWrite(async (target) => {
    if (target.endsWith("-saved.json")) f.group.filesEditable = false;
  });
  await assert.rejects(
    slidesService.update(first.itemID, {
      expectedRevision: first.revision,
      deck: { ...withImage(), title: "Unpublished methods" },
      assets: [figure()],
      source: sampleSource,
    }),
    { code: "READ_ONLY" },
  );
  assert.deepEqual(await files(), before);
  assert.equal((await fs.stat(main)).mtimeMs, mtimeBefore);
  assert.equal(item.attachmentSyncState, syncStateBefore);
  assert.equal(
    (await slidesService.read(first.ref)).deck.title,
    sampleDeck.title,
  );
});

test("permission loss after the prepared files reach the original package rolls them back", async (t) => {
  const f = await setupSlides(t);
  const first = await slidesService.create({ deck: sampleDeck, libraryID: 5 });
  const directory = path.dirname(await f.item(first.itemID).getFilePathAsync());
  const before = (await fs.readdir(directory, { recursive: true })).sort();
  const move = IOUtils.move;
  let attempted = "";
  t.mock.method(
    IOUtils,
    "move",
    async (from: string, to: string, options?: { noOverwrite?: boolean }) => {
      await move(from, to, options);
      if (path.dirname(to) === path.join(directory, "revisions")) {
        attempted = path.basename(to, ".json");
        f.group.filesEditable = false;
      }
    },
  );
  await assert.rejects(
    slidesService.update(first.itemID, {
      expectedRevision: first.revision,
      deck: { ...withImage(), title: "Rejected update after preparation" },
      assets: [figure()],
      source: sampleSource,
    }),
    { code: "READ_ONLY" },
  );
  assert.ok(attempted);
  assert.deepEqual(
    (await fs.readdir(directory, { recursive: true }))
      .filter((entry) => entry !== "assets")
      .sort(),
    before,
  );
  await assert.rejects(slidesService.read(first.ref, attempted), {
    code: "REVISION_NOT_FOUND",
  });
  assert.equal((await slidesService.read(first.ref)).revision, first.revision);
});

test("external semantic edits retain the visual layer and portable image while a local layout reset clears it", async (t) => {
  const host = await setupSlides(t);
  const base = await slidesService.create({ deck: sampleDeck });
  const slide = sampleDeck.slides[0];
  const styled: SlideDeck = {
    ...sampleDeck,
    slides: [
      {
        ...slide,
        layout: "image-right",
        columnRatio: 0.4,
        positioning: "free",
        placements: { body: { x: 88, y: 162, width: 472, fontWeight: 700 } },
        overlays: [
          {
            id: "detail",
            type: "image",
            asset: "assets/chart.png",
            x: 660,
            y: 90,
            width: 500,
            height: 470,
          },
        ],
      },
    ],
  };
  const local = await slidesService.saveEdits(base.ref, {
    deck: styled,
    expectedRevision: base.revision,
    source: { ...sampleSource, agent: "human" },
    assets: [figure()],
  });
  const overlay = local.deck.slides[0].overlays?.[0];
  assert.ok(overlay?.type === "image");
  assert.match(overlay.asset, /^assets\/[a-f0-9]{64}\.png$/);
  const source = {
    ...sampleDeck,
    slides: [
      {
        ...slide,
        blocks: [
          {
            id: "body",
            type: "text" as const,
            text: "Updated by an external editor",
          },
        ],
      },
    ],
  };
  const next = await slidesService.update(base.ref, {
    deck: source,
    source: sampleSource,
    expectedRevision: local.revision,
  });
  const reopened = await slidesService.read(base.ref, next.revision);
  assert.deepEqual(reopened.visualReviewSlideIds, [slide.id]);
  assert.deepEqual(
    reopened.deck.slides[0].placements,
    styled.slides[0].placements,
  );
  assert.equal(reopened.deck.slides[0].columnRatio, 0.4);
  assert.deepEqual(reopened.deck.slides[0].overlays, [overlay]);
  const exported = await slidesService.exportPackage(base.ref, host.root);
  const imported = await slidesService.importPackage(exported.directory);
  assert.equal(
    (await slidesService.getAsset(imported.ref, overlay.asset)).base64,
    png,
  );
  const cleared = await slidesService.saveEdits(base.ref, {
    deck: source,
    expectedRevision: next.revision,
    source: { ...sampleSource, agent: "human" },
  });
  assert.equal(cleared.deck.slides[0].placements, undefined);
  assert.equal(cleared.visualReviewSlideIds, undefined);
  assert.equal(
    (await slidesService.getAsset(base.ref, overlay.asset, next.revision))
      .base64,
    png,
  );
});

test("visual geometry and portable citation cards reject malformed external data before publication", () => {
  const base = sampleDeck.slides[0];
  const rect = {
    id: "rectangle",
    type: "rect",
    x: 0,
    y: 0,
    width: 150,
    height: 100,
  };
  for (const data of [
    { columnRatio: 0.9 },
    { positioning: "free", placements: { removed: { x: 1, y: 1, width: 50 } } },
    { overlays: [{ ...rect, x: -10 }] },
    { overlays: [{ ...rect, style: { fill: "url(https://example.com)" } }] },
    { overlays: [{ ...rect, style: { strokeWidth: 9 } }] },
    {
      overlays: [
        {
          id: "card",
          type: "citation-card",
          x: 0,
          y: 0,
          width: 50,
          citationKey: "zotero-user-ABCDEFGH",
          href: "https://example.com/",
        },
      ],
    },
  ])
    assert.throws(() => parseSlide({ ...base, ...data }), {
      code: "INVALID_ARGUMENT",
    });
});

function editorSave(
  snapshot: { itemID: number; revision: string; deck: SlideDeck },
  sessionId: string,
  title: string,
) {
  return slidesService.saveEdits(snapshot.itemID, {
    deck: { ...snapshot.deck, title },
    expectedRevision: snapshot.revision,
    source: {
      agent: "Scholar Sketch",
      sessionId,
      at: new Date().toISOString(),
    },
  });
}

test("autosaves within one editing session replace that session's head instead of exhausting revisions", async (t) => {
  await setupSlides(t);
  const base = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  let snapshot = await editorSave(base, "editor-a", "Draft 0");
  const firstSave = snapshot.revision;
  for (let index = 1; index < 250; index++)
    snapshot = await editorSave(snapshot, "editor-a", `Draft ${index}`);

  assert.equal(snapshot.deck.title, "Draft 249");
  assert.equal(snapshot.parentRevision, base.revision);
  assert.deepEqual(
    (await slidesService.listSourceRevisions(base.itemID)).map(
      ({ revision }) => revision,
    ),
    [snapshot.revision, base.revision],
  );
  await assert.rejects(slidesService.read(base.ref, firstSave), {
    code: "REVISION_NOT_FOUND",
  });
  // A client still holding a replaced revision must re-read before writing.
  await assert.rejects(
    slidesService.update(base.ref, {
      expectedRevision: firstSave,
      deck: sampleDeck,
      source: sampleSource,
    }),
    { code: "WRITE_CONFLICT", currentRevision: snapshot.revision },
  );
});

test("autosave keeps revisions from other sessions and revisions referenced by review", async (t) => {
  await setupSlides(t);
  const base = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const otherSession = await editorSave(base, "editor-a", "From A");
  const reviewed = await editorSave(otherSession, "editor-b", "Reviewed");
  await slidesApi.postQuestion(base.ref, {
    expectedRevision: reviewed.revision,
    anchor: { slideId: reviewed.deck.slides[0].id },
    body: "Which source supports this?",
    source: sampleSource,
  });
  const drafted = await editorSave(reviewed, "editor-b", "Drafted");
  await slidesReview.saveDraft(base.ref, {
    expectedRevision: drafted.revision,
    anchor: { slideId: drafted.deck.slides[0].id },
    body: "A private comment on this version",
  });
  const latest = await editorSave(drafted, "editor-b", "Latest");

  assert.deepEqual(
    (await slidesService.listSourceRevisions(base.itemID)).map(
      ({ revision }) => revision,
    ),
    [
      latest.revision,
      drafted.revision,
      reviewed.revision,
      otherSession.revision,
      base.revision,
    ],
  );
});

test("a deck at the revision limit prunes its oldest unreferenced revisions and keeps recent history restorable", async (t) => {
  const f = await setupSlides(t);
  const base = await slidesService.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  // A submitted question keeps its base revision readable after pruning.
  await slidesApi.postQuestion(base.ref, {
    expectedRevision: base.revision,
    anchor: { slideId: base.deck.slides[0].id },
    body: "Which source supports this?",
    source: sampleSource,
  });
  const revisionsPath = path.join(
    path.dirname(await f.item(base.itemID).getFilePathAsync()),
    "revisions",
  );
  const saved: string[] = [];
  let snapshot: Awaited<ReturnType<typeof editorSave>> = base;
  for (let index = 0; index < 230; index++) {
    snapshot = await editorSave(snapshot, `session-${index}`, `V${index}`);
    saved.push(snapshot.revision);
    const files = (await fs.readdir(revisionsPath)).filter((name) =>
      /^[a-f0-9]{64}\.json$/.test(name),
    );
    assert.ok(files.length <= 200, `${files.length} revision files`);
  }

  const history = (await slidesService.listSourceRevisions(base.itemID)).map(
    ({ revision }) => revision,
  );
  assert.ok(history.length > 100 && history.length < 200);
  assert.deepEqual(history, saved.slice(-history.length).reverse());
  await assert.rejects(slidesService.read(base.ref, saved[0]), {
    code: "REVISION_NOT_FOUND",
  });
  assert.equal(
    (await slidesService.read(base.ref, base.revision)).deck.title,
    sampleDeck.title,
  );
  const restored = await slidesService.restoreRevision(base.ref, {
    revisionId: history.at(-1)!,
    expectedRevision: snapshot.revision,
  });
  assert.equal(restored.deck.title, `V${230 - history.length}`);
});

test("an editor reads a stored image by content hash and refuses changed or unaddressed files", async (t) => {
  const f = await setupSlides(t);
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const saved = await slidesService.create({
    deck: {
      ...sampleDeck,
      slides: [
        {
          ...sampleDeck.slides[0],
          blocks: [{ id: "figure", type: "image", asset: "assets/chart.png" }],
        },
      ],
    },
    assets: [
      { id: "chart", filename: "chart.png", mimeType: "image/png", base64 },
    ],
  });
  const block = saved.deck.slides[0].blocks[0];
  assert.ok(block.type === "image");
  const stored = await slidesService.readStoredImage(saved.itemID, block.asset);
  assert.equal(stored.base64, base64);
  assert.equal(stored.mimeType, "image/png");
  await assert.rejects(
    slidesService.readStoredImage(saved.itemID, "assets/chart.png"),
    { code: "ASSET_NOT_FOUND" },
  );
  await assert.rejects(
    slidesService.readStoredImage(saved.itemID, `assets/${"0".repeat(64)}.png`),
    { code: "ASSET_NOT_FOUND" },
  );
  const directory = path.dirname(await f.item(saved.itemID).getFilePathAsync());
  const file = path.join(directory, block.asset);
  const bytes = await fs.readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(file, bytes);
  await assert.rejects(
    slidesService.readStoredImage(saved.itemID, block.asset),
  );
});

test("images held only by replaced revisions free their storage when the image quota is reached", async (t) => {
  const f = await setupSlides(t);
  const size = 14 * 1024 * 1024;
  const image = (index: number) => {
    const bytes = Buffer.alloc(size);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    Buffer.from("IHDR").copy(bytes, 12);
    bytes.writeUInt32BE(index + 1, 40);
    return {
      id: `figure-${index}`,
      filename: `figure-${index}.png`,
      mimeType: "image/png" as const,
      base64: bytes.toString("base64"),
    };
  };
  const deckWith = (filename: string, title: string): SlideDeck => ({
    ...sampleDeck,
    title,
    slides: [
      {
        ...sampleDeck.slides[0],
        blocks: [{ id: "figure", type: "image", asset: `assets/${filename}` }],
      },
    ],
  });
  const source = (sessionId: string) => ({
    agent: "Scholar Sketch",
    sessionId,
    at: new Date().toISOString(),
  });
  const created = await slidesService.create({ deck: sampleDeck });
  const kept = image(0);
  // Another session's revision keeps its image for the whole test.
  let latest = await slidesService.saveEdits(created.itemID, {
    deck: deckWith(kept.filename, "Kept"),
    expectedRevision: created.revision,
    assets: [kept],
    source: source("other"),
  });
  const keptRevision = latest;
  for (let index = 1; index <= 8; index++) {
    const next = image(index);
    latest = await slidesService.saveEdits(created.itemID, {
      deck: deckWith(next.filename, `Figure ${index}`),
      expectedRevision: latest.revision,
      assets: [next],
      source: source("editing"),
    });
  }
  const directory = path.dirname(
    await f.item(created.itemID).getFilePathAsync(),
  );
  const folder = path.join(directory, "assets");
  let stored = 0;
  for (const name of await fs.readdir(folder))
    stored += (await fs.stat(path.join(folder, name))).size;
  assert.ok(stored <= SLIDES_LIMITS.storedAssetBytes);
  for (const snapshot of [latest, keptRevision]) {
    const block = snapshot.deck.slides[0].blocks[0];
    assert.ok(block.type === "image");
    assert.equal(
      (
        await slidesService.getAsset(
          created.itemID,
          block.asset,
          snapshot.revision,
        )
      ).size,
      size,
    );
  }
});
