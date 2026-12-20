import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dailyNoteTitle,
  fillTemplate,
  formatDate,
  newNoteFromTemplate,
  templateInsertion,
  templateKind,
} from "../src/modules/markdown/note-templates";
import {
  dailyNote,
  libraryTemplates,
} from "../src/modules/markdown/template-actions";
import type { NoteDocument } from "../src/modules/markdown/note-links";

const date = new Date(2026, 0, 5, 9, 7, 3);
const meeting = `---
template: true
tags:
  - meeting
status: open
---

## {{title}} — {{date:YYYY/M/D}} {{time}}
- {{unknown}}
`;

test("template kinds come from the frontmatter marker", () => {
  assert.equal(templateKind(meeting), "template");
  assert.equal(templateKind("---\ntemplate: Daily\n---\nx"), "daily");
  assert.equal(templateKind("---\ntemplate: false\n---\nx"), null);
  assert.equal(templateKind("template: true"), null);
});

test("dates format with tokens and literal brackets", () => {
  assert.equal(formatDate(date, "YYYY-MM-DD HH:mm:ss"), "2026-01-05 09:07:03");
  assert.equal(formatDate(date, "YY/M/D [Week of] MM"), "26/1/5 Week of 01");
  assert.equal(
    formatDate(date, "dddd MMMM"),
    `${date.toLocaleString(undefined, { weekday: "long" })} ${date.toLocaleString(undefined, { month: "long" })}`,
  );
  assert.equal(dailyNoteTitle(date), "2026-01-05");
  assert.equal(
    fillTemplate("{{ title }} {{date}} {{ time:HH }} {{other}}", {
      title: "T",
      date,
    }),
    "T 2026-01-05 09 {{other}}",
  );
});

test("inserting a template adds the body and only missing properties", () => {
  const source = "---\ntitle: Notes\nstatus: done\n---\n\nBody";
  const { body, frontmatter } = templateInsertion(source, meeting, {
    title: "Notes",
    date,
  });
  assert.equal(body, "## Notes — 2026/1/5 09:07\n- {{unknown}}\n");
  assert.ok(frontmatter);
  const next = frontmatter.insert + source.slice(frontmatter.to);
  assert.equal(
    next,
    "---\ntitle: Notes\ntags:\n  - meeting\nstatus: done\n---\n\nBody",
  );
  assert.equal(source.slice(frontmatter.to), "\nBody", "the body is untouched");

  const plain = templateInsertion("Body", meeting, { title: "x", date });
  assert.equal(
    plain.frontmatter!.insert,
    "---\ntags:\n  - meeting\nstatus: open\n---\n\n",
  );
  assert.equal(plain.frontmatter!.to, 0);

  assert.equal(
    templateInsertion("---\n# keep\na: 1\n---\nBody", meeting, {
      title: "x",
      date,
    }).frontmatter,
    null,
    "frontmatter the writer cannot reproduce is left alone",
  );
  assert.equal(
    templateInsertion(source, "---\ntemplate: true\nstatus: x\n---\nhi", {
      title: "x",
      date,
    }).frontmatter,
    null,
    "no edit when every property already exists",
  );
});

test("template merging keeps existing list entries and literal values", () => {
  const source =
    '---\ntitle: Notes\ntags:\n  - One\n\n  - Two\nidentifier: "0042"\n---\n\nBody';
  const { frontmatter } = templateInsertion(source, meeting, {
    title: "Notes",
    date,
  });
  assert.ok(frontmatter);
  assert.equal(
    frontmatter.insert + source.slice(frontmatter.to),
    source.replace("\n---\n", "\nstatus: open\n---\n"),
  );
});

test("new notes take the template's properties and a title", () => {
  assert.equal(
    newNoteFromTemplate(undefined, { title: "2026-01-05", date }),
    '---\ntitle: "2026-01-05"\n---\n\n# 2026-01-05\n\n',
  );
  assert.equal(
    newNoteFromTemplate(
      "---\ntemplate: daily\nmood: \n---\n# {{date:D MMM}}\n",
      { title: "2026-01-05", date },
    ),
    `---\ntitle: 2026-01-05\n---\n\n# 5 ${date.toLocaleString(undefined, { month: "short" })}\n`,
  );
});

const note = (key: string, title: string, content: string) =>
  ({
    libraryID: 1,
    key,
    title,
    filename: `${key}.md`,
    content,
  }) as NoteDocument;

test("templates list daily ones first and skip unreadable notes", () => {
  const list = libraryTemplates([
    note("A", "Meeting", meeting),
    note("B", "Plain", "text"),
    note("C", "Daily", "---\ntemplate: daily\n---\n"),
    { ...note("D", "Broken", ""), readError: "gone" },
  ]);
  assert.deepEqual(
    list.map(({ note, kind }) => `${note.title}:${kind}`),
    ["Daily:daily", "Meeting:template"],
  );
});

test("today's note opens an existing note or is created from the daily template", async () => {
  const created: Array<[string, string]> = [];
  const items = new Map<string, Zotero.Item>();
  const deps = (notes: NoteDocument[]) => ({
    notes: async () => notes,
    find: (n: NoteDocument) => items.get(n.key),
    create: async (title: string, content: string) => {
      created.push([title, content]);
      return { id: 9 } as Zotero.Item;
    },
  });
  items.set("T", { id: 1 } as Zotero.Item);
  const existing = await dailyNote(
    1,
    date,
    deps([note("T", "2026-01-05", "hi")]),
  );
  assert.deepEqual(existing, { item: { id: 1 }, created: false });
  assert.equal(created.length, 0);

  const fresh = await dailyNote(
    1,
    date,
    deps([
      note("X", "2026-01-05", "---\ntemplate: daily\n---\n## {{date}}\n"),
      note("Y", "2026-01-05", "missing item"),
    ]),
  );
  assert.deepEqual(fresh, { item: { id: 9 }, created: true });
  assert.deepEqual(created, [
    ["2026-01-05", "---\ntitle: 2026-01-05\n---\n\n## 2026-01-05\n"],
  ]);
});
