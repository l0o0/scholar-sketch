import assert from "node:assert/strict";
import test from "node:test";
import {
  closeSlidesWebAccess,
  launchSlidesWebEditor,
  SLIDES_WEB_PATH,
} from "../src/modules/slides/web-access.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { BUILTIN_SLIDE_PRESETS } from "../src/modules/slides/style-settings.ts";
import { setupSlides, sampleDeck } from "./helpers/slides-fixture.ts";

test("browser edits publish a human revision only for the opened deck and current baseline", async (t) => {
  const host = await setupSlides(t);
  const address = "127.0.0.1:23119";
  const server = {
    port: 23119,
    Endpoints: {} as Record<
      string,
      new () => { init(req: unknown): Promise<[number, unknown, string]> }
    >,
  };
  let launched = "";
  Object.assign(Zotero, {
    Server: server,
    launchURL(url: string) {
      launched = url;
    },
  });
  const a = await slidesService.create({ deck: sampleDeck });
  const b = await slidesService.create({
    deck: { ...sampleDeck, title: "Other presentation" },
  });
  const options = {
    item: host.item(a.itemID) as unknown as Zotero.Item,
    revision: a.revision,
    slideId: sampleDeck.slides[0].id,
    styleCss: BUILTIN_SLIDE_PRESETS[1].css,
    writable: true,
  };
  launchSlidesWebEditor(options);
  const url = new URL(launched);
  assert.equal(url.host, address);
  assert.equal(url.pathname, SLIDES_WEB_PATH);
  const handler = new server.Endpoints[SLIDES_WEB_PATH]();
  const request = async (
    data: unknown,
    change: Record<string, string> = {},
    token = url.hash.slice(1),
  ) => {
    const [status, , result] = await handler.init({
      method: "POST",
      searchParams: new URLSearchParams(),
      data,
      headers: {
        host: address,
        origin: url.origin,
        authorization: "Bearer " + token,
        "content-type": "application/json",
        ...change,
      },
    });
    return { status, data: JSON.parse(result) };
  };
  assert.equal(
    (await request({ action: "open" }, { origin: "https://example.org" }))
      .status,
    403,
  );
  assert.equal(
    (await request({ action: "open" }, {}, "no-session")).status,
    403,
  );
  const opened = await request({ action: "open" });
  assert.equal(opened.data.deck.title, sampleDeck.title);
  assert.equal(opened.data.styleCss, options.styleCss);
  const citedItem = host.item(a.itemID).parentItem!;
  const citationID = "zotero-user-" + citedItem.key;
  const edit = {
    action: "save",
    expectedRevision: a.revision,
    deck: {
      ...sampleDeck,
      title: "Human edit",
      slides: [{ ...sampleDeck.slides[0], notes: `See [@${citationID}].` }],
    },
  };
  const saved = await request(edit);
  assert.equal(saved.status, 200);
  const stored = await slidesService.read(a.itemID);
  assert.equal(saved.data.revision, stored.revision);
  assert.equal(stored.parentRevision, a.revision);
  assert.equal(stored.source, undefined);
  assert.equal(stored.deck.title, "Human edit");
  const reopened = await request({ action: "open" });
  assert.equal(reopened.data.revision, stored.revision);
  assert.equal(reopened.data.styleCss, BUILTIN_SLIDE_PRESETS[0].css);
  const resolved = await request({
    action: "citations",
    revision: stored.revision,
  });
  assert.equal(resolved.data[0].id, citationID);
  assert.equal(resolved.data[0].exists, true);
  assert.equal((await request(edit)).data.code, "WRITE_CONFLICT");
  assert.equal((await slidesService.read(b.itemID)).revision, b.revision);
  launchSlidesWebEditor({ ...options, writable: false });
  const historicToken = new URL(launched).hash.slice(1);
  assert.equal(
    (await request({ action: "open" }, {}, historicToken)).data.revision,
    a.revision,
  );
  assert.equal(
    (
      await request(
        { ...edit, expectedRevision: stored.revision },
        {},
        historicToken,
      )
    ).data.code,
    "READ_ONLY",
  );
  host.library.filesEditable = false;
  assert.equal(
    (await request({ ...edit, expectedRevision: stored.revision })).data.code,
    "READ_ONLY",
  );
  host.library.filesEditable = true;
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  host.beforeWrite(async () => {
    entered.resolve();
    await resume.promise;
  });
  const pending = request({
    ...edit,
    expectedRevision: stored.revision,
    deck: { ...sampleDeck, title: "Edit during shutdown" },
  });
  await entered.promise;
  let drained = false;
  const shutdown = Promise.resolve(closeSlidesWebAccess()).then(() => {
    drained = true;
  });
  try {
    assert.equal(server.Endpoints[SLIDES_WEB_PATH], undefined);
    assert.equal((await request({ action: "open" })).status, 403);
    assert.equal(
      drained,
      false,
      "shutdown must wait for staged writes to finish",
    );
    assert.throws(() => launchSlidesWebEditor(options));
  } finally {
    resume.resolve();
    await Promise.all([shutdown, pending]);
  }
  assert.equal((await pending).status, 403);
  assert.equal((await slidesService.read(a.itemID)).revision, stored.revision);
});
