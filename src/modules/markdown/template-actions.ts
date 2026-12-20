import { getString } from "../../utils/locale";
import { toEditorText } from "./editor-protocol";
import type { MarkdownEditorHandle } from "./editor";
import type { NoteDocument } from "./note-links";
import {
  dailyNoteTitle,
  newNoteFromTemplate,
  templateInsertion,
  templateKind,
} from "./note-templates";
import { filterPaletteItems, showPalette } from "./palette";

type TemplateEditor = Pick<
  MarkdownEditorHandle,
  "getValue" | "applyIfUnchanged"
>;

export function insertTemplate(
  editor: TemplateEditor,
  template: string,
  values: { title: string; date: Date },
) {
  const source = toEditorText(editor.getValue());
  const { frontmatter, body, bodyStart } = templateInsertion(
    source,
    template,
    values,
  );
  if (!body && !frontmatter) return Promise.resolve(true);
  return editor.applyIfUnchanged(source, {
    frontmatter,
    body: body ? { start: bodyStart, text: body } : undefined,
  });
}

/** Template notes, daily ones first, then by title. */
export function libraryTemplates(notes: readonly NoteDocument[]) {
  return notes
    .flatMap((note) => {
      if (note.readError || !note.content) return [];
      const kind = templateKind(note.content);
      return kind ? [{ note, kind }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.kind === "daily") - Number(a.kind === "daily") ||
        a.note.title.localeCompare(b.note.title),
    );
}

/** Lists the library's template notes and inserts the chosen one. */
export function showTemplatePicker(
  win: Window,
  libraryID: number,
  target: { editor: TemplateEditor; title: string },
  now: () => Date = () => new Date(),
) {
  let templates: ReturnType<typeof libraryTemplates> | undefined;
  const load = async () => {
    if (!templates) {
      const { readLibraryNotes } = await import("./note-library");
      templates = libraryTemplates(await readLibraryNotes(libraryID));
    }
    return templates;
  };
  showPalette(win, {
    title: getString("template-picker-title"),
    placeholder: getString("template-picker-placeholder"),
    empty: getString("template-picker-empty"),
    items: async (query) =>
      filterPaletteItems(
        (await load()).map(({ note, kind }) => ({
          id: `${note.libraryID}:${note.key}`,
          label: note.title,
          detail:
            kind === "daily" ? getString("template-picker-daily") : undefined,
        })),
        query,
      ),
    choose: (item) => {
      const chosen = templates?.find(
        ({ note }) => `${note.libraryID}:${note.key}` === item.id,
      );
      if (!chosen?.note.content) return;
      void insertTemplate(target.editor, chosen.note.content, {
        title: target.title,
        date: now(),
      }).then((applied) => {
        if (!applied && !win.closed)
          win.alert(getString("template-insert-failed"));
      });
    },
  });
}

export interface DailyNoteDependencies {
  notes(libraryID: number): Promise<NoteDocument[]>;
  find(note: NoteDocument): Zotero.Item | false | null | undefined;
  create(title: string, content: string): Promise<Zotero.Item | null>;
}

/**
 * Today's note in a library: the top-level or child note titled with
 * today's date, created from the `template: daily` note when missing.
 */
export async function dailyNote(
  libraryID: number,
  date: Date,
  deps: DailyNoteDependencies,
): Promise<{ item: Zotero.Item; created: boolean } | null> {
  const title = dailyNoteTitle(date);
  const notes = await deps.notes(libraryID);
  const existing = notes.find(
    (note) =>
      note.title === title && !(note.content && templateKind(note.content)),
  );
  const found = existing && deps.find(existing);
  if (found) return { item: found, created: false };
  const template = libraryTemplates(notes).find(({ kind }) => kind === "daily");
  const item = await deps.create(
    title,
    newNoteFromTemplate(template?.note.content, { title, date }),
  );
  return item ? { item, created: true } : null;
}
