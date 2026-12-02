import assert from "node:assert/strict";
import test from "node:test";
import {
  citationOccurrences,
  getManuscriptCitations,
} from "../src/modules/markdown/paper/citations.ts";

test("manuscript citations preserve offsets, resolve personal and group items, and skip Markdown examples", async (t) => {
  const user = "zotero-user-AAAA1111",
    group = "zotero-group-4-BBBB2222",
    missing = "zotero-user-CCCC3333";
  const lookup: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Libraries: { userLibraryID: 1 },
      Groups: { get: (id: number) => id === 4 && { libraryID: 99 } },
      Items: {
        getByLibraryAndKeyAsync: async (id: number, key: string) => {
          lookup.push(id + "/" + key);
          if (key === "CCCC3333") return { deleted: true };
          return {
            key,
            libraryID: id,
            isRegularItem: () => true,
            getField: (field: string) =>
              ({ title: "Methods", firstCreator: "Wang", date: "2023-07" })[
                field
              ],
          };
        },
      },
    },
  });
  t.after(() =>
    previous
      ? Object.defineProperty(globalThis, "Zotero", previous)
      : Reflect.deleteProperty(globalThis, "Zotero"),
  );
  const cite = (id: string) => "[@" + id + "]";
  const prose =
    "研究参考 [see @" +
    user +
    ", p. 12; -@" +
    group +
    "], " +
    cite(missing) +
    " and " +
    cite(user) +
    ".";
  const content = [
    "---",
    "title: " + cite(user),
    "---",
    prose,
    String.fromCharCode(92) + cite(user),
    "\`" + cite(group) + "\`",
    "~~~",
    cite(missing),
    "~~~",
    "!" + cite(missing) + "(assets/a.png)",
  ].join("\n");
  const ranges = citationOccurrences(content);
  assert.deepEqual(
    ranges.map((r) => content.slice(r.from, r.to)),
    [user, group, missing, user].map((id) => "@" + id),
  );
  const refs = await getManuscriptCitations(content);
  assert.deepEqual(
    refs.map((ref) => [ref.id, ref.exists, ref.href]),
    [
      [user, true, "zotero://select/library/items/AAAA1111"],
      [group, true, "zotero://select/groups/4/items/BBBB2222"],
      [missing, false, undefined],
    ],
  );
  assert.deepEqual(lookup, ["1/AAAA1111", "99/BBBB2222", "1/CCCC3333"]);
  assert.equal(refs[0].year, "2023");
});
