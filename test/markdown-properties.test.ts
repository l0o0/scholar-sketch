import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  applyProperties,
  bodyTags,
  frontmatterEditable,
  frontmatterTags,
  invalidPropertyRows,
  libraryTagCounts,
  minimalEdit,
  noteTags,
  readProperties,
} from "../src/modules/markdown/properties";
import { showPropertiesPanel } from "../src/modules/markdown/properties-panel";
import { candidateQuery, searchNotes } from "../src/modules/markdown/search";
import type { NoteDocument } from "../src/modules/markdown/note-links";

const note = `---
title: Reading
year: 2024
tags:
  - method
  - to-read
---

# Body #method/survey and \`#code\`

\`\`\`
#fenced
\`\`\`
Text #Method again.
`;

test("properties read as rows and only simple YAML is editable", () => {
  const { editable, rows } = readProperties(note);
  assert.equal(editable, true);
  assert.deepEqual(rows, [
    { key: "title", value: "Reading", list: false },
    { key: "year", value: "2024", list: false },
    { key: "tags", value: "method, to-read", list: true },
  ]);
  assert.equal(frontmatterEditable(null), true);
  for (const yaml of [
    "# comment\ntitle: x",
    "tags: [a, b]",
    "abstract: |\n  long",
    "meta:\n  nested: 1",
    "anchor: &a x",
  ])
    assert.equal(frontmatterEditable(yaml), false, yaml);
  assert.equal(readProperties(`---\ntags: [a, b]\n---\nx`).editable, false);
});

test("saving properties rewrites only the frontmatter", () => {
  const rows = [
    { key: "tags", value: "method, new ", list: true },
    { key: "title", value: "Reading 2", list: false },
    { key: "rating", value: "5", list: false },
    { key: "draft", value: "true", list: false },
    { key: "empty", value: "  ", list: false },
  ];
  const next = applyProperties(note, rows);
  assert.equal(
    next.slice(0, next.indexOf("# Body")),
    "---\ntitle: Reading 2\ntags:\n  - method\n  - new\nrating: 5\ndraft: true\n---\n\n",
  );
  assert.ok(next.endsWith("Text #Method again.\n"));
  assert.equal(applyProperties(note, []).startsWith("# Body"), true);
  assert.deepEqual(
    invalidPropertyRows([
      ...rows,
      { key: "title", value: "", list: false },
      { key: "bad key", value: "", list: false },
    ]),
    [5, 6],
  );
});

test("a minimal edit touches only the changed span", () => {
  assert.equal(minimalEdit("abc", "abc"), null);
  assert.deepEqual(minimalEdit("title: a\nbody", "title: bb\nbody"), {
    from: 7,
    to: 8,
    insert: "bb",
  });
  const before = "x".repeat(10);
  const edit = minimalEdit(before, "y" + before)!;
  assert.equal(
    before.slice(0, edit.from) + edit.insert + before.slice(edit.to),
    "y" + before,
  );
});

test("tags come from frontmatter and the body, outside code", () => {
  assert.deepEqual(frontmatterTags(note), ["method", "to-read"]);
  assert.deepEqual(frontmatterTags('---\ntags: [a, "#b", 2024]\n---\n'), [
    "a",
    "b",
  ]);
  assert.deepEqual(frontmatterTags("---\ntags: a, b c\n---\n"), [
    "a",
    "b",
    "c",
  ]);
  assert.deepEqual(bodyTags(note), ["method/survey", "Method"]);
  assert.deepEqual(noteTags(note), ["method", "to-read", "method/survey"]);
  assert.deepEqual(
    libraryTagCounts([
      { content: note },
      { content: "#to-read later" },
      { content: "#zeta", readError: "gone" },
    ]),
    [
      { tag: "to-read", count: 2 },
      { tag: "method", count: 1 },
      { tag: "method/survey", count: 1 },
    ],
  );
});

test("a #tag search finds notes that list the tag only in frontmatter", () => {
  const doc = (key: string, content: string) =>
    ({
      key,
      libraryID: 1,
      title: key,
      filename: `${key}.md`,
      content,
    }) as NoteDocument;
  const notes = [
    doc("a", note),
    doc("b", "---\ntags: [method]\n---\nplain"),
    doc("c", "methods #methodology"),
  ];
  assert.deepEqual(
    searchNotes(notes, "#method").map((m) => m.note.key),
    ["a", "b"],
  );
  assert.equal(candidateQuery("#method foo #to-read"), "method foo to-read");
});

test("the panel saves edits as one replacement and refuses a changed note", (t) => {
  const win = new Window();
  t.after(() => void win.happyDOM.close());
  let text = note;
  const replaced: [number, number, string][] = [];
  const target = {
    read: () => text,
    replace: (from: number, to: number, insert: string) => {
      replaced.push([from, to, insert]);
      text = text.slice(0, from) + insert + text.slice(to);
    },
    readOnly: false,
  };
  const button = (dialog: HTMLElement, key: string) =>
    [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent!.endsWith(key),
    )!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new win.Event("input"));
  };
  let dialog = showPropertiesPanel(
    win as unknown as Window,
    target,
  ) as unknown as HTMLElement;
  let inputs = [...dialog.querySelectorAll("input")];
  assert.equal(inputs.length, 6);
  type(inputs[1], "Reading 2");
  button(dialog, "properties-add").click();
  inputs = [...dialog.querySelectorAll("input")];
  type(inputs[6], "status");
  type(inputs[7], "draft");
  button(dialog, "properties-save").click();
  assert.equal(replaced.length, 1);
  assert.match(
    text,
    /^---\ntitle: Reading 2\nyear: 2024\ntags:\n {2}- method\n {2}- to-read\nstatus: draft\n---\n/,
  );
  assert.equal(dialog.isConnected, false, "saving closes the panel");

  dialog = showPropertiesPanel(
    win as unknown as Window,
    target,
  ) as unknown as HTMLElement;
  text += "typed meanwhile";
  button(dialog, "properties-save").click();
  assert.equal(replaced.length, 1, "a changed note is not overwritten");
  assert.match(dialog.textContent!, /properties-changed/);
  button(dialog, "properties-cancel").click();

  const locked = showPropertiesPanel(win as unknown as Window, {
    ...target,
    read: () => "---\n# c\nx: 1\n---\n",
  }) as unknown as HTMLElement;
  assert.ok(button(locked, "properties-save").disabled);
  assert.match(locked.textContent!, /properties-unsupported/);
});
