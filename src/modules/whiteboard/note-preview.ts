import type { AttachmentSource } from "../../../packages/whiteboard/src/model/academic";
import {
  MAX_NOTE_EDIT_CHARS,
  MAX_NOTE_PREVIEW_CHARS,
  type NoteEditRequest,
  type NoteEditResult,
} from "../../../packages/whiteboard/src/model/protocol";
import { isMarkdownAttachment } from "../markdown/detect";
import { stripFrontmatter } from "../markdown/frontmatter";

export interface NotePreviewDependencies {
  libraryID(source: AttachmentSource): number | null;
  getItem(libraryID: number, key: string): Promise<Zotero.Item | false>;
  isMarkdown(item: Zotero.Item): boolean;
  read(item: Zotero.Item): Promise<string | null>;
}

/**
 * The start of a referenced Markdown note for a whiteboard card, without
 * frontmatter. Anything other than an available Markdown note gives null.
 */
export async function readNotePreview(
  source: AttachmentSource,
  deps: NotePreviewDependencies,
): Promise<string | null> {
  const libraryID = deps.libraryID(source);
  if (libraryID === null) return null;
  const item = await deps.getItem(libraryID, source.attachmentKey);
  if (!item || item.deleted || !deps.isMarkdown(item)) return null;
  const text = await deps.read(item);
  if (text === null) return null;
  const body = stripFrontmatter(text).body.trimStart();
  return body.slice(0, MAX_NOTE_PREVIEW_CHARS);
}

export function zoteroNotePreviewDependencies(
  read: (item: Zotero.Item) => Promise<string | null>,
): NotePreviewDependencies {
  return {
    libraryID: (source) => {
      const id =
        source.library.type === "user"
          ? Zotero.Libraries.userLibraryID
          : Zotero.Groups.get(source.library.groupID)?.libraryID;
      return Number.isSafeInteger(id) && id! > 0 ? id! : null;
    },
    getItem: (libraryID, key) =>
      Zotero.Items.getByLibraryAndKeyAsync(libraryID, key),
    isMarkdown: (item) => isMarkdownAttachment(item),
    read,
  };
}

export interface NoteEditDependencies {
  libraryID(source: AttachmentSource): number | null;
  getItem(libraryID: number, key: string): Promise<Zotero.Item | false>;
  isMarkdown(item: Zotero.Item): boolean;
  editable(item: Zotero.Item): boolean;
  /** The text an open editor shows, else the file. */
  read(item: Zotero.Item): Promise<string>;
  /** Rejects with code WRITE_CONFLICT when the note no longer equals `expected`. */
  write(item: Zotero.Item, markdown: string, expected: string): Promise<void>;
}

function errorCode(error: unknown): unknown {
  return error && typeof error === "object"
    ? (error as { code?: unknown }).code
    : undefined;
}

/**
 * Reads a note for editing on a whiteboard card, or writes the edited text
 * back only if the note still equals what was read. A conflict returns the
 * current text so the card can show it instead of overwriting newer edits.
 */
export async function editNote(
  request: NoteEditRequest,
  deps: NoteEditDependencies,
): Promise<Omit<NoteEditResult, "requestId">> {
  const libraryID = deps.libraryID(request.source);
  const item =
    libraryID === null
      ? false
      : await deps.getItem(libraryID, request.source.attachmentKey);
  if (!item || item.deleted || !deps.isMarkdown(item))
    return { status: "unavailable", markdown: null };
  if (!deps.editable(item)) return { status: "readOnly", markdown: null };
  const current = async (
    status: NoteEditResult["status"],
  ): Promise<Omit<NoteEditResult, "requestId">> => {
    const text = await deps.read(item);
    return text.length > MAX_NOTE_EDIT_CHARS
      ? { status: "tooLarge", markdown: null }
      : { status, markdown: text };
  };
  try {
    if (request.action === "read") return await current("ok");
    await deps.write(item, request.markdown, request.expected);
    return await current("ok");
  } catch (error) {
    if (errorCode(error) === "WRITE_CONFLICT") {
      try {
        return await current("conflict");
      } catch {
        return { status: "conflict", markdown: null };
      }
    }
    ztoolkit.log("Whiteboard note edit failed", error);
    return { status: "failed", markdown: null };
  }
}

export function zoteroNoteEditDependencies(api: {
  read(itemID: number): Promise<{ content: string }>;
  update(
    itemID: number,
    options: { content: string; expectedRevision: string },
  ): Promise<unknown>;
}): NoteEditDependencies {
  const preview = zoteroNotePreviewDependencies(async () => null);
  return {
    libraryID: preview.libraryID,
    getItem: preview.getItem,
    isMarkdown: preview.isMarkdown,
    editable: (item) => {
      const library = Zotero.Libraries.get(item.libraryID);
      return (
        item.isEditable() &&
        !!library &&
        library.editable &&
        library.filesEditable
      );
    },
    read: async (item) => (await api.read(item.id)).content,
    write: async (item, markdown, expected) => {
      await api.update(item.id, {
        content: markdown,
        expectedRevision: expected,
      });
    },
  };
}
