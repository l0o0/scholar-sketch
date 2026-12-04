import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { config } from "../package.json";
import {
  recentDocuments,
  rememberRecentDocument,
} from "../src/modules/recent-documents.ts";

const pref = `${config.prefsPrefix}.recentDocuments`;
const legacyPref = "extensions.zotero.zoteromarkdown.recentWhiteboards";

function attachment(
  id: number,
  filename: string,
  mode = 0,
  parentItemID?: number,
) {
  return {
    id,
    parentItemID,
    isAttachment: () => true,
    attachmentFilename: filename,
    attachmentLinkMode: mode,
    deleted: false,
  };
}

function setup(t: TestContext, items: ReturnType<typeof attachment>[]) {
  const prefs = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Attachments: { LINK_MODE_LINKED_URL: 3, LINK_MODE_IMPORTED_FILE: 0 },
      Items: {
        getAsync: async (ids: number | number[]) =>
          Array.isArray(ids)
            ? items.filter((i) => ids.includes(i.id))
            : items.find((i) => i.id === ids) || false,
        loadDataTypes: async () => {},
      },
      Prefs: {
        get: (key: string) => prefs.get(key),
        set: (key: string, value: string) => prefs.set(key, value),
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  return prefs;
}

test("recent documents carry over whiteboards, order mixed documents by last open and omit unavailable items", async (t) => {
  const items = [
    attachment(10, "Flow.canvas"),
    attachment(11, "Draft.md", 2),
    attachment(12, "Talk.slides.json"),
    { ...attachment(13, "Trashed.md"), deleted: true },
    attachment(14, "Talk.slides.json", 2),
    attachment(15, "Paper.pdf"),
  ];
  const prefs = setup(t, items);
  prefs.set(legacyPref, JSON.stringify([99, 10, 10]));
  const list = async () =>
    (await recentDocuments()).map(({ kind, item }) => [kind, item.id]);
  assert.deepEqual(await list(), [["canvas", 10]]);
  for (const id of [11, 12, 13, 14, 15, 11]) rememberRecentDocument(id);
  assert.deepEqual(await list(), [
    ["markdown", 11],
    ["slides", 12],
    ["canvas", 10],
  ]);
  assert.deepEqual(JSON.parse(prefs.get(pref)!), [11, 15, 14, 13, 12, 99, 10]);
  prefs.set(legacyPref, JSON.stringify([12]));
  rememberRecentDocument(10);
  assert.deepEqual(await list(), [
    ["canvas", 10],
    ["markdown", 11],
    ["slides", 12],
  ]);
});

test("recent documents recover from invalid history and bound the number of saved entries", async (t) => {
  const items = Array.from({ length: 10 }, (_, i) =>
    attachment(i + 1, `Note ${i + 1}.md`),
  );
  const prefs = setup(t, items);
  prefs.set(pref, "{");
  assert.deepEqual(await recentDocuments(), []);
  for (const { id } of items) rememberRecentDocument(id);
  assert.deepEqual(
    (await recentDocuments()).map(({ item }) => item.id),
    [10, 9, 8, 7, 6, 5, 4, 3],
  );
  assert.equal(JSON.parse(prefs.get(pref)!).length, 8);
});

test("trashing and restoring a slides parent hides and restores its recent attachment in place", async (t) => {
  const parent = { ...attachment(42, ""), isAttachment: () => false };
  setup(t, [
    parent,
    attachment(1, "First.md"),
    attachment(5, "Deck.slides.json", 0, parent.id),
  ]);
  rememberRecentDocument(1);
  rememberRecentDocument(5);
  const list = async () => (await recentDocuments()).map(({ item }) => item.id);
  assert.deepEqual(await list(), [5, 1]);
  parent.deleted = true;
  assert.deepEqual(await list(), [1]);
  parent.deleted = false;
  assert.deepEqual(await list(), [5, 1]);
});
