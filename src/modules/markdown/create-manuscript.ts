import { reserveItemKey, removeOwnedPaths } from "../artifacts/repository";
import {
  ArtifactError,
  invalid,
  record,
  type ArtifactSource,
} from "../artifacts/schema";
import { parseCollabSource } from "./collab-model";
import { initializeAutoDraft } from "./collab-storage";
import { invalidateNoteLibrary } from "./note-library";

export interface CreateManuscriptOptions {
  title: string;
  content: string;
  libraryID?: number;
  collectionID?: number;
  source?: ArtifactSource;
}

/** Publish the manuscript container and its stored Markdown as one native transaction. */
export async function createManuscriptAttachment(
  options: CreateManuscriptOptions,
  externalDraft = false,
): Promise<Zotero.Item> {
  record(
    options,
    ["title", "content", "libraryID", "collectionID", "source"],
    "manuscript options",
  );
  const { title, content, collectionID, source } = options;
  const origin = source === undefined ? undefined : parseCollabSource(source);
  const libraryID = options.libraryID ?? Zotero.Libraries.userLibraryID;
  if (typeof title !== "string" || !title.trim()) invalid("manuscript title");
  if (typeof content !== "string") invalid("manuscript content");
  if (!Number.isSafeInteger(libraryID) || libraryID <= 0)
    invalid("manuscript library");
  const checkTarget = () => {
    const library = Zotero.Libraries.get(libraryID);
    if (!library || !library.editable || !library.filesEditable)
      throw new ArtifactError(
        "READ_ONLY",
        "Library does not allow manuscript creation",
      );
    if (collectionID === undefined) return;
    if (!Number.isSafeInteger(collectionID) || collectionID <= 0)
      invalid("manuscript collection");
    const collection = Zotero.Collections.get(collectionID);
    if (!collection || collection.deleted || collection.libraryID !== libraryID)
      invalid("manuscript collection");
  };
  checkTarget();

  const key = await reserveItemKey(libraryID);
  const destination = Zotero.Attachments.getStorageDirectoryByLibraryAndKey(
    libraryID,
    key,
  ).path;
  const directory = PathUtils.parent(destination)!;
  await IOUtils.makeDirectory(directory, {
    ignoreExisting: true,
    createAncestors: true,
  });
  const staging = await IOUtils.createUniqueDirectory(directory, ".manuscript");
  const filename = "paper.md";
  let placed = false;
  try {
    await IOUtils.writeUTF8(PathUtils.join(staging, filename), content, {
      flush: true,
    });
    if (externalDraft || origin) await initializeAutoDraft(staging, origin);
    await IOUtils.move(staging, destination, { noOverwrite: true });
    placed = true;
    const manuscript = new Zotero.Item("manuscript");
    const attachment = new Zotero.Item("attachment");
    manuscript.libraryID = attachment.libraryID = libraryID;
    attachment.key = key;
    await Zotero.DB.executeTransaction(async () => {
      checkTarget();
      await attachment.loadPrimaryData(false);
      if (attachment.id)
        throw new ArtifactError(
          "WRITE_CONFLICT",
          "Manuscript attachment key is in use",
        );
      manuscript.setField("title", title.trim());
      if (collectionID !== undefined) manuscript.setCollections([collectionID]);
      await manuscript.save({ skipSelect: true });
      attachment.parentID = manuscript.id;
      attachment.attachmentLinkMode =
        Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
      attachment.attachmentFilename = filename;
      attachment.attachmentCharset = "utf-8";
      attachment.attachmentContentType = "text/markdown";
      attachment.setField("title", title.trim());
      await attachment.save({ skipSelect: true });
    });
    invalidateNoteLibrary(libraryID);
    return attachment;
  } catch (error) {
    if (placed && !Zotero.Items.getIDFromLibraryAndKey(libraryID, key))
      await removeOwnedPaths([destination], true);
    throw error;
  } finally {
    await removeOwnedPaths([staging], true);
  }
}
