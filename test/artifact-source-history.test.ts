import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  attachSessionRecord,
  mountSourceHistory,
} from "../src/modules/source-history.ts";

test("one agent and session group combines revisions and review, with explicit ID copy", async (t) => {
  const win = new Window();
  t.after(() => win.close());
  const doc = win.document as unknown as Document;
  const host = doc.createElement("aside");
  const status = doc.createElement("p");
  let copied: string | undefined;
  class Clipboard {
    addText(value: string) {
      copied = value;
      return this;
    }
    copy() {}
  }
  const previous = globalThis.ztoolkit;
  Object.assign(globalThis, { ztoolkit: { Clipboard } });
  t.after(() => Object.assign(globalThis, { ztoolkit: previous }));
  const source = {
    agent: "Assistant",
    sessionId: "analysis-1",
    at: "2026-12-01T00:00:00.000Z",
  };
  const history = mountSourceHistory(host, status);
  history.render([
    { source, revision: "1234567890abcdef" },
    { source, review: "Reviewed the evidence." },
    {
      source: { ...source, sessionId: "analysis-2" },
      review: "Separate work.",
    },
    {
      source: { ...source, agent: "human" },
      review: "Private author material.",
    },
  ]);
  const groups = host.querySelectorAll("details details");
  assert.equal(groups.length, 2);
  assert.deepEqual(
    Array.from(groups, (entry) => entry.querySelector("summary")?.textContent),
    ["Assistant · analysis-1", "Assistant · analysis-2"],
  );
  assert.match(groups[0].textContent ?? "", /Reviewed the evidence/);
  assert.equal(
    groups[0].querySelector("[title]")?.getAttribute("title"),
    "1234567890abcdef",
  );
  groups[0].querySelector("button")!.click();
  assert.equal(copied, "analysis-1");
  assert.ok(!host.textContent?.includes("Private author material"));
});

test("session files use the selected path opaquely and require current group and parent permission", async (t) => {
  const imports: unknown[] = [];
  const library = { editable: true, filesEditable: true, libraryType: "group" };
  const parent = {
    id: 10,
    libraryID: 5,
    isRegularItem: () => true,
    isEditable: () => true,
  };
  let current = true;
  const attachment = { parentItem: parent };
  const previous = globalThis.Zotero;
  Object.assign(globalThis, {
    Zotero: {
      Libraries: { get: () => library },
      Attachments: { importFromFile: (input: unknown) => imports.push(input) },
    },
  });
  t.after(() => Object.assign(globalThis, { Zotero: previous }));
  const item = attachment as unknown as Zotero.Item;
  const select = async () => "/chosen/session record.json";
  const active = () => current;
  assert.equal(
    await attachSessionRecord(
      { parentItem: false } as Zotero.Item,
      () =>
        assert.fail(
          "standalone attachments have no parent for the selected file",
        ),
      () => true,
      active,
    ),
    false,
  );
  assert.equal(
    await attachSessionRecord(item, select, () => false, active),
    false,
  );
  assert.equal(imports.length, 0);
  assert.equal(
    await attachSessionRecord(item, select, () => true, active),
    true,
  );
  assert.deepEqual(imports, [
    { file: "/chosen/session record.json", parentItemID: 10 },
  ]);
  await assert.rejects(
    attachSessionRecord(
      item,
      async () => {
        attachment.parentItem = { ...parent, id: 11 };
        return select();
      },
      () => true,
      active,
    ),
    /source-history-parent-changed/,
  );
  current = false;
  assert.equal(
    await attachSessionRecord(item, select, () => true, active),
    false,
  );
  assert.equal(imports.length, 1);
});
