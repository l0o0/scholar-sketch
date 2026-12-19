import type { AttachmentSource } from "../../../packages/whiteboard/src/model/academic";
import { MAX_NOTE_PREVIEW_CHARS } from "../../../packages/whiteboard/src/model/protocol";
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
