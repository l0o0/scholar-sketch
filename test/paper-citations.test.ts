import assert from "node:assert/strict";
import test from "node:test";
import { watchPaperCitations } from "../src/modules/markdown/paper/citation-monitor.ts";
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
    "`" + cite(group) + "`",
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
  const refs = await getManuscriptCitations(content, 1);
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
  lookup.length = 0;
  const scoped = await getManuscriptCitations(content, 99);
  assert.deepEqual(lookup, ["99/BBBB2222"]);
  assert.deepEqual(
    scoped.map(({ id, exists, title }) => [id, exists, title !== undefined]),
    [
      [user, false, false],
      [group, true, true],
      [missing, false, false],
    ],
  );
});

test("an editor can mark citations without a chrome-global AbortController and drops lookups after teardown", async (t) => {
  const globals = Object.getOwnPropertyDescriptors(globalThis);
  const calls: Array<() => Promise<void>> = [];
  const marks: string[][] = [];
  const win = {
    setTimeout: (f: () => Promise<void>) => calls.push(f),
    clearTimeout() {},
  } as unknown as Window;
  let finish: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Object.defineProperty(globalThis, "AbortController", {
    value: undefined,
    configurable: true,
  });
  Object.defineProperty(globalThis, "Zotero", {
    value: {
      Libraries: { userLibraryID: 1 },
      Items: {
        getByLibraryAndKeyAsync: async (_id: number, key: string) => {
          if (key === "BBB22222") await pending;
          return false;
        },
      },
    },
    configurable: true,
  });
  t.after(() => {
    for (const key of ["AbortController", "Zotero"]) {
      if (globals[key]) Object.defineProperty(globalThis, key, globals[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  let text = "[@zotero-user-AAA11111]";
  const watcher = watchPaperCitations(
    win,
    1,
    () => text,
    (m) => marks.push(m.map((x) => x.id)),
  );
  watcher.schedule();
  await calls.shift()!();
  assert.deepEqual(marks, [["zotero-user-AAA11111"]]);
  text = "[@zotero-user-BBB22222]";
  watcher.schedule();
  const late = calls.shift()!();
  watcher.dispose();
  finish();
  await late;
  assert.equal(marks.length, 1);
});
