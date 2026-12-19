import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import {
  filterPaletteItems,
  fuzzyScore,
  showPalette,
  type PaletteItem,
} from "../src/modules/markdown/palette";
import {
  EDITOR_MESSAGE_SOURCE,
  isEditorProtocolMessage,
} from "../src/modules/markdown/editor-protocol";

test("fuzzy matching prefers word starts and contiguous runs", () => {
  assert.equal(fuzzyScore("Export: PDF", "xyz"), null);
  const items: PaletteItem[] = [
    { id: "a", label: "Show in folder" },
    { id: "b", label: "Export: PDF" },
    { id: "c", label: "Export: HTML" },
  ];
  assert.deepEqual(
    filterPaletteItems(items, "ex pdf").map((item) => item.id),
    ["b"],
  );
  assert.deepEqual(
    filterPaletteItems(items, "exp").map((item) => item.id),
    ["b", "c"],
  );
  assert.deepEqual(
    filterPaletteItems(items, "").map((item) => item.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    filterPaletteItems(
      [
        { id: "loose", label: "a long sentence with doc" },
        { id: "tight", label: "Document info" },
      ],
      "doc",
    ).map((item) => item.id),
    ["tight", "loose"],
  );
});

test("palette messages carry only a known kind", () => {
  const message = (payload: unknown) => ({
    source: EDITOR_MESSAGE_SOURCE,
    type: "palette",
    payload,
  });
  assert.equal(isEditorProtocolMessage(message({ kind: "switcher" })), true);
  assert.equal(isEditorProtocolMessage(message({ kind: "commands" })), true);
  assert.equal(isEditorProtocolMessage(message({ kind: "eval" })), false);
  assert.equal(isEditorProtocolMessage(message(undefined)), false);
});

test("the palette filters as you type, moves with arrows and runs the chosen entry", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const chosen: string[] = [];
  const items: PaletteItem[] = [
    { id: "one", label: "Rename" },
    { id: "two", label: "Export: PDF" },
    { id: "three", label: "Export: HTML" },
  ];
  const doc = win.document as unknown as Document;
  showPalette(win as unknown as Window, {
    title: "Commands",
    placeholder: "Type",
    empty: "None",
    items: (query) => filterPaletteItems(items, query),
    choose: (item) => chosen.push(item.id),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const input = doc.querySelector<HTMLInputElement>(".zmd-palette-input")!;
  assert.equal(doc.activeElement, input);
  assert.equal(doc.querySelectorAll(".zmd-palette-item").length, 3);
  input.value = "export";
  input.dispatchEvent(new win.Event("input") as unknown as Event);
  const key = (name: string) =>
    input.dispatchEvent(
      new win.KeyboardEvent("keydown", {
        key: name,
        cancelable: true,
      }) as unknown as Event,
    );
  // Enter before the debounced search settles still uses the new query.
  key("ArrowDown");
  key("Enter");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(chosen, ["two"]);
  assert.equal(doc.querySelector(".zmd-palette"), null);

  showPalette(win as unknown as Window, {
    title: "Commands",
    placeholder: "Type",
    empty: "None",
    items: (query) => filterPaletteItems(items, query),
    choose: (item) => chosen.push(item.id),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const second = doc.querySelector<HTMLInputElement>(".zmd-palette-input")!;
  second.value = "zzz";
  second.dispatchEvent(new win.Event("input") as unknown as Event);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(doc.querySelector(".zmd-palette-empty")?.textContent, "None");
  second.dispatchEvent(
    new win.KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    }) as unknown as Event,
  );
  assert.equal(doc.querySelector(".zmd-palette"), null);
  assert.deepEqual(chosen, ["two"]);
});

test("opening a second palette replaces the first", async (t) => {
  const win = new Window();
  t.after(() => win.happyDOM.close());
  const options = {
    title: "T",
    placeholder: "P",
    empty: "E",
    items: () => [],
    choose: () => {},
  };
  showPalette(win as unknown as Window, options);
  showPalette(win as unknown as Window, options);
  assert.equal(win.document.querySelectorAll(".zmd-palette").length, 1);
});
