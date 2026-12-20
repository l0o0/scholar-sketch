import { toEditorText, type EditorNoteEdit } from "./editor-protocol";
import { getString } from "../../utils/locale";
import { filterPaletteItems, showPalette, type PaletteItem } from "./palette";
import {
  applyProperties,
  invalidPropertyRows,
  libraryTagCounts,
  minimalEdit,
  propertiesChanged,
  readProperties,
  type PropertyRow,
} from "./properties";

const HTML_NS = "http://www.w3.org/1999/xhtml";

/** Lists the library's tags by use; choosing one searches for it. */
export async function showTagPane(
  win: Window,
  currentItem: Zotero.Item,
  search: (query: string) => void,
) {
  const { readLibraryNotes } = await import("./note-library");
  let tags: PaletteItem[] | undefined;
  const load = async () => {
    if (!tags) {
      const notes = await readLibraryNotes(currentItem.libraryID);
      tags = libraryTagCounts(notes).map(({ tag, count }) => ({
        id: tag,
        label: `#${tag}`,
        detail: getString("tag-pane-count", { args: { count } }),
      }));
    }
    return tags;
  };
  showPalette(win, {
    title: getString("tag-pane-title"),
    placeholder: getString("tag-pane-placeholder"),
    empty: getString("tag-pane-empty"),
    items: async (query) =>
      filterPaletteItems(await load(), query.replace(/^#/, "")),
    choose: (item) => search(`#${item.id}`),
  });
}

export interface PropertiesTarget {
  /** The note's current text, including unsaved edits. */
  getValue(): string;
  applyIfUnchanged(expected: string, edit: EditorNoteEdit): Promise<boolean>;
  readOnly: boolean;
}

/**
 * Edits frontmatter as a list of properties. Frontmatter the simple writer
 * cannot reproduce (comments, nested values) is shown read-only.
 */
export function showPropertiesPanel(win: Window, target: PropertiesTarget) {
  const doc = win.document;
  const element = <T extends HTMLElement>(tag: string, text?: string) => {
    const node = doc.createElementNS(HTML_NS, tag) as T;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // Before the first change the host may still have the file's CRLF text.
  // CodeMirror positions and the conditional commit both use LF.
  const initial = toEditorText(target.getValue());
  const { editable: parsable, rows: start } = readProperties(initial);
  const editable = parsable && !target.readOnly;
  const rows: PropertyRow[] = start.map((row) => ({ ...row }));

  const dialog = element<HTMLDialogElement>("dialog");
  dialog.className = "zmd-properties";
  dialog.setAttribute("aria-label", getString("properties-title"));
  dialog.style.cssText =
    "width:min(560px,85vw);max-height:80vh;padding:20px;background:Canvas;color:CanvasText;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:10px;font:13px/1.5 system-ui,sans-serif";
  const heading = element<HTMLHeadingElement>(
    "h2",
    getString("properties-title"),
  );
  heading.style.cssText = "margin:0 0 12px;font-size:16px";
  const notice = element<HTMLParagraphElement>("p");
  notice.setAttribute("role", "status");
  notice.style.cssText = "margin:0 0 10px;opacity:.8";
  if (!parsable) notice.textContent = getString("properties-unsupported");
  else if (target.readOnly)
    notice.textContent = getString("properties-read-only");
  const table = element<HTMLDivElement>("div");
  table.style.cssText =
    "display:grid;grid-template-columns:minmax(90px,1fr) 2fr auto;gap:6px;align-items:center;max-height:50vh;overflow:auto";
  const actions = element<HTMLDivElement>("div");
  actions.style.cssText =
    "display:flex;gap:8px;justify-content:flex-end;margin-top:14px";
  const button = (label: string, onClick: () => void) => {
    const node = element<HTMLButtonElement>("button", label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  };
  const input = (
    value: string,
    label: string,
    onInput: (v: string) => void,
  ) => {
    const node = element<HTMLInputElement>("input");
    node.value = value;
    node.readOnly = !editable;
    node.setAttribute("aria-label", label);
    node.style.cssText = "min-width:0;padding:4px 6px";
    node.addEventListener("input", () => onInput(node.value));
    return node;
  };
  const render = () => {
    table.replaceChildren();
    const invalid = new Set(invalidPropertyRows(rows));
    rows.forEach((row, index) => {
      const key = input(row.key, getString("properties-key"), (value) => {
        row.key = value;
        key.toggleAttribute(
          "aria-invalid",
          invalidPropertyRows(rows).includes(index),
        );
      });
      if (invalid.has(index)) key.setAttribute("aria-invalid", "true");
      const value = input(
        row.value,
        row.list
          ? getString("properties-list-value")
          : getString("properties-value"),
        (text) => (row.value = text),
      );
      if (row.list) value.placeholder = getString("properties-list-hint");
      const remove = button("×", () => {
        rows.splice(index, 1);
        render();
      });
      remove.setAttribute(
        "aria-label",
        getString("properties-remove", { args: { key: row.key } }),
      );
      remove.disabled = !editable;
      table.append(key, value, remove);
    });
    if (!rows.length) {
      const empty = element<HTMLParagraphElement>(
        "p",
        getString("properties-empty"),
      );
      empty.style.cssText = "grid-column:1/-1;margin:0;opacity:.7";
      table.append(empty);
    }
  };
  const add = button(getString("properties-add"), () => {
    rows.push({ key: "", value: "", list: false });
    render();
    table.querySelectorAll("input")[rows.length * 2 - 2]?.focus();
  });
  add.disabled = !editable;
  const cancel = button(getString("properties-cancel"), () => dialog.close());
  const save = button(getString("properties-save"), async () => {
    const invalid = invalidPropertyRows(rows);
    if (invalid.length) {
      notice.textContent = getString("properties-invalid-key");
      render();
      table.querySelectorAll("input")[invalid[0] * 2]?.focus();
      return;
    }
    // Saving without changes must not rewrite the note in any way.
    if (!propertiesChanged(start, rows)) {
      dialog.close();
      return;
    }
    const edit = minimalEdit(initial, applyProperties(initial, rows, start));
    if (edit) {
      dialog.inert = true;
      const applied = await target.applyIfUnchanged(initial, {
        frontmatter: edit,
      });
      if (!dialog.open) return;
      dialog.inert = false;
      if (!applied) {
        notice.textContent = getString("properties-changed");
        return;
      }
    }
    dialog.close();
  });
  save.disabled = !editable;
  actions.append(add, cancel, save);
  dialog.append(heading, notice, table, actions);
  dialog.addEventListener("close", () => dialog.remove());
  render();
  (doc.body ?? doc.documentElement).append(dialog);
  dialog.showModal();
  (table.querySelector("input") ?? cancel).focus();
  return dialog;
}
