import { getString } from "../../utils/locale";
import type { NoteDocument } from "./note-links";
import {
  dailyNoteTitle,
  newNoteFromTemplate,
  templateInsertion,
  templateKind,
} from "./note-templates";
import { filterPaletteItems, showPalette } from "./palette";

export interface TemplateTarget {
  read(): string;
  replace(from: number, to: number, insert: string): void;
  /** Inserts at the live cursor, replacing any selection. */
  insert(text: string): void;
  title: string;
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
  target: TemplateTarget,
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
      const { body, frontmatter } = templateInsertion(
        target.read(),
        chosen.note.content,
        { title: target.title, date: now() },
      );
      // Frontmatter first: the editor maps the cursor through that edit,
      // so the body still lands where the cursor was.
      if (frontmatter)
        target.replace(frontmatter.from, frontmatter.to, frontmatter.insert);
      if (body) target.insert(body);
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
