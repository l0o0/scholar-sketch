import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { Window } from "happy-dom";
import { readFileVersions } from "../src/modules/file-safety.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { mountSlidesTabEditor } from "../src/modules/slides/tab-editor.ts";
import { mountSlidesWorkspace } from "../src/modules/slides/workspace.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

function tabWindow() {
  return new Window({
    url: "https://zotero.test/",
    settings: {
      disableCSSFileLoading: true,
      handleDisabledFileLoadingAsSuccess: true,
      fetch: {
        interceptor: {
          async beforeAsyncRequest({ request, window }) {
            const uri = new URL(request.url);
            assert.equal(uri.protocol, "chrome:");
            const html = await readFile(
              new URL("../addon" + uri.pathname, import.meta.url),
              "utf8",
            );
            return new window.Response(html, {
              headers: { "Content-Type": "text/html" },
            });
          },
        },
      },
    },
  });
}

test("the tab opens packaged HTML, saves a human revision, and keeps an invalid draft in local recovery", async (t) => {
  const host = await setupSlides(t);
  const created = await slidesService.create({ deck: sampleDeck });
  const item = host.item(created.itemID) as unknown as Zotero.Item;
  const win = tabWindow();
  let saved: string | undefined;
  const tab = mountSlidesTabEditor(
    win.document.body as unknown as HTMLElement,
    item,
    created,
    {
      styleCss: "",
      editable: true,
      onSlideChange() {},
      onSaved(snapshot) {
        saved = snapshot.revision;
      },
      onError() {},
      onOpenTools() {},
      onReload() {},
    },
  );
  t.after(async () => {
    tab.dispose();
    await win.happyDOM.close();
  });
  await tab.ready;
  const document = win.document.querySelector("iframe")!.contentDocument!;
  document
    .querySelector<HTMLButtonElement>('button[aria-label="Edit"]')!
    .click();
  const field = [...document.querySelectorAll("label")].find(
    (label) => label.textContent === "Presentation title",
  )!;
  const input = field.querySelector("input")!;
  function editTitle(title: string) {
    input.value = title;
    input.dispatchEvent(
      new document.defaultView!.Event("input", { bubbles: true }),
    );
  }

  editTitle("Revised from Zotero");
  await tab.flush();
  const reopened = await slidesService.read(created.itemID);
  assert.equal(reopened.revision, saved);
  assert.equal(reopened.parentRevision, created.revision);
  assert.equal(reopened.source, undefined);
  assert.equal(reopened.deck.title, "Revised from Zotero");
  assert.equal(tab.needsSave(), false);

  editTitle("");
  await assert.rejects(tab.flush());
  assert.equal(tab.needsSave(), true);
  await tab.preserveDraft();
  const versions = await readFileVersions(item);
  const draft = versions.find((entry) => entry.kind === "draft")!;
  assert.deepEqual(JSON.parse(draft.content), { ...reopened.deck, title: "" });
  assert.equal((await slidesService.read(created.itemID)).revision, saved);

  const copy = document.querySelector<HTMLButtonElement>(
    'button[aria-label="Download draft JSON"]',
  )!;
  const status = document.querySelector('[role="status"]')!;
  let destination: string | false = false;
  let pickerCount = 0;
  Object.assign(ztoolkit, {
    FilePicker: class {
      async open() {
        pickerCount++;
        return destination;
      }
    },
  });
  async function download() {
    const finished = new Promise<void>((resolve) => {
      const observer = new document.defaultView!.MutationObserver(() => {
        if (!copy.disabled) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(copy, {
        attributes: true,
        attributeFilter: ["disabled"],
      });
    });
    copy.click();
    copy.click();
    await finished;
  }
  const initialError = status.textContent;
  await download();
  assert.equal(pickerCount, 1);
  assert.equal(status.textContent, initialError);

  destination = join(host.root, "existing.json");
  await writeFile(destination, "existing bytes");
  await download();
  assert.equal(await readFile(destination, "utf8"), "existing bytes");
  assert.match(status.textContent, /Could not save the draft copy/);

  destination = join(host.root, "recovered.slides.json");
  await download();
  assert.deepEqual(
    JSON.parse(await readFile(destination, "utf8")),
    JSON.parse(draft.content),
  );
  assert.equal(status.textContent, "Draft copy saved.");
  assert.equal(tab.needsSave(), true);
  assert.equal((await slidesService.read(created.itemID)).revision, saved);
});

test("the tab enables edits when access returns and protects a dirty deck when a new revision arrives", async (t) => {
  const fixture = await setupSlides(t);
  const original = await slidesService.create({ deck: sampleDeck });
  const item = fixture.item(original.itemID) as unknown as Zotero.Item;
  const win = tabWindow();
  const doc = win.document;
  fixture.library.filesEditable = false;
  const view = mountSlidesWorkspace(
    doc.body as unknown as HTMLElement,
    item,
    original,
    undefined,
    () => {},
    () => true,
  );
  t.after(() => win.happyDOM.close());
  const editButton = () =>
    doc
      .querySelector("iframe")
      ?.contentDocument?.querySelector<HTMLButtonElement>(
        'button[aria-label="Edit"]',
      );
  await t.waitFor(() => assert.ok(editButton()?.hidden));
  fixture.library.filesEditable = true;
  win.dispatchEvent(new win.Event("focus"));
  await t.waitFor(() => assert.equal(editButton()?.hidden, false));
  editButton()!.click();
  const inner = doc.querySelector("iframe")!.contentDocument!;
  const input = inner.querySelector<HTMLInputElement>("aside input")!;
  input.value = "My draft";
  input.dispatchEvent(new inner.defaultView!.Event("input", { bubbles: true }));
  const external = await slidesService.update(item.id, {
    expectedRevision: original.revision,
    deck: { ...sampleDeck, title: "External update" },
    source: sampleSource,
  });
  await t.waitFor(() => assert.ok(doc.querySelector('[role="status"] button')));
  await assert.rejects(view.flush());
  assert.equal(view.needsSave(), true);
  assert.equal(inner, doc.querySelector("iframe")!.contentDocument);
  assert.equal(input.value, "My draft");
  await view.dispose();
  const backup = (await readFileVersions(item)).find(
    (v) => v.kind === "draft",
  )!;
  assert.equal(JSON.parse(backup.content).title, "My draft");
  assert.equal((await slidesService.read(item.id)).revision, external.revision);
});
