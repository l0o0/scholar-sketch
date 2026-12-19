import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEdits,
  renamedLinkEdits,
  renamedLinkPlan,
  rewriteRenamedLinks,
} from "../src/modules/markdown/link-rewrite";
import {
  extractNoteLinks,
  resolveNoteLink,
  type PortableNote,
} from "../src/modules/markdown/note-links";

const before: PortableNote = {
  libraryID: 1,
  key: "OLDKEY12",
  filename: "Old Name.md",
  title: "Old Name",
};
const after: PortableNote = {
  ...before,
  filename: "New Name.md",
  title: "New Name",
};
const other: PortableNote = {
  libraryID: 1,
  key: "OTHER123",
  filename: "Other.md",
  title: "Other",
};
const notes = [before, other];

const rewrite = (content: string, current = other) => {
  const next = applyEdits(
    content,
    renamedLinkEdits(content, current, notes, before, after),
  );
  // Whatever was rewritten must find the renamed note afterwards.
  for (const link of extractNoteLinks(next))
    if (link.href.includes("New")) {
      const result = resolveNoteLink(
        link.href.replace(/#\^[^|\]]*/, ""),
        current,
        [after, other],
      );
      assert.equal(
        result.status === "resolved" && result.note.key,
        before.key,
        link.href,
      );
    }
  return next;
};

test("wiki links keep their heading, label and extension style", () => {
  assert.equal(
    rewrite(
      "See [[Old Name]], [[old name#Part 2|the part]] and [[Old Name.md]].",
    ),
    "See [[New Name]], [[New Name#Part 2|the part]] and [[New Name.md]].",
  );
  assert.equal(
    rewrite("Embed ![[Old Name#^abc123]] here, [[Old Name#^abc123|ref]]"),
    "Embed ![[New Name#^abc123]] here, [[New Name#^abc123|ref]]",
  );
});

test("Markdown links change only the path", () => {
  assert.equal(
    rewrite("[label](Old%20Name.md#Heading) and [x](<Old Name.md>)"),
    "[label](New%20Name.md#Heading) and [x](<New%20Name.md>)",
  );
});

test("other notes, code, same-note headings and key links are left alone", () => {
  const content = [
    "[[Other]] `[[Old Name]]`",
    "```",
    "[[Old Name]]",
    "```",
    "[[Old Name--OLDKEY12]] [[#Local]] [[Missing]]",
  ].join("\n");
  assert.equal(rewrite(content), content);
  assert.equal(
    rewrite("[[#Intro]] [[Old Name#Intro]]", before),
    "[[#Intro]] [[New Name#Intro]]",
    "self links update too",
  );
});

test("a title that still carries .md does not double the extension", () => {
  // Zotero stores the attachment title as the filename, "New.md".
  const old: PortableNote = {
    libraryID: 1,
    key: "OLDKEY12",
    filename: "Old.md",
    title: "Old",
  };
  const renamed = { ...old, filename: "New.md", title: "New.md" };
  const content = "[Read](Old.md#Part) [[Old.md]] [[Old]] ![[Old#^b1]]";
  const next = applyEdits(
    content,
    renamedLinkEdits(content, other, [old, other], old, renamed),
  );
  assert.equal(next, "[Read](New.md#Part) [[New.md]] [[New]] ![[New#^b1]]");
  const indexed = { ...renamed, title: "New" };
  for (const link of extractNoteLinks(next)) {
    const result = resolveNoteLink(link.href, other, [indexed, other]);
    assert.equal(
      result.status === "resolved" && result.note.key,
      old.key,
      link.href,
    );
  }
});

test("a new name that another note already uses keeps the links", () => {
  const taken = {
    ...other,
    key: "TAKEN123",
    filename: "New Name.md",
    title: "New Name",
  };
  const plan = renamedLinkPlan(
    "[[Old Name]] and [x](Old%20Name.md)",
    other,
    [before, other, taken],
    before,
    after,
  );
  assert.deepEqual(plan, { edits: [], skipped: 2 });
});

test("ambiguous links are not guessed", () => {
  const twin = { ...before, key: "TWINKEY1" };
  const content = "[[Old Name]]";
  assert.deepEqual(
    renamedLinkEdits(content, other, [before, twin, other], before, after),
    [],
  );
});

test("every linking note is rewritten against what was read", async () => {
  const files = new Map<number, string>([
    [1, "[[Old Name]] twice [[Old Name|x]]"],
    [2, "no links"],
    [3, "[[Old Name]] but changes"],
  ]);
  const written: number[] = [];
  const result = await rewriteRenamedLinks(
    [
      { ...before, content: "self" },
      { ...other, content: files.get(1) },
      { ...other, key: "PLAIN123", content: "no links" },
      { ...other, key: "RACE1234", content: "[[Old Name]]" },
      { ...other, key: "BROKEN12", readError: "gone" },
    ],
    before,
    after,
    {
      itemID: (note) =>
        ({ OLDKEY12: 9, OTHER123: 1, PLAIN123: 2, RACE1234: 3 })[note.key],
      read: async (id) => files.get(id) ?? "",
      write: async (id, content, expected) => {
        if (id === 3) throw new Error("WRITE_CONFLICT");
        assert.equal(files.get(id), expected);
        files.set(id, content);
        written.push(id);
      },
    },
  );
  assert.deepEqual(result, { notes: 1, links: 2, failed: 1, skipped: 0 });
  assert.deepEqual(written, [1]);
  assert.equal(files.get(1), "[[New Name]] twice [[New Name|x]]");
});
