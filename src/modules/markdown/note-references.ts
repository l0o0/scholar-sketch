import {
  describeDocumentLinkTargets,
  type DocumentLinkCandidate,
} from "./document-links";
import {
  parsePdfDocumentLink,
  parseDocumentLink,
} from "./document-link-shared";
import { readSavedNote, type NoteReadFailure } from "./note-library";
import {
  extractNoteLinks,
  noteLinkExcerpt,
  noteLinkLabel,
  parseNoteLink,
  type ExtractedNoteLink,
} from "./note-links";

export interface NoteReferenceOccurrence {
  /** Keep the persisted destination, including a heading, PDF page or annotation. */
  href: string;
  position: number;
  excerpt: string;
}

export interface NoteReference {
  id: string;
  title: string;
  category: "literature" | "note" | "attachment" | "unresolved";
  status: "resolved" | "pending" | "unavailable";
  candidate?: DocumentLinkCandidate;
  occurrences: NoteReferenceOccurrence[];
}

interface ReferenceTarget {
  id: string;
  libraryID?: number;
  key?: string;
  status: "pending" | "unavailable";
}

function referenceCategory(
  candidate?: DocumentLinkCandidate,
): NoteReference["category"] {
  if (!candidate) return "unresolved";
  if (candidate.kind === "regular") return "literature";
  if (candidate.kind === "markdown" || candidate.kind === "note") return "note";
  return "attachment";
}

function referenceTarget(
  link: ExtractedNoteLink,
  currentItem: Zotero.Item,
): ReferenceTarget | null {
  const native =
    parsePdfDocumentLink(link.href)?.reference ?? parseDocumentLink(link.href);
  if (native) {
    const libraryID =
      native.scope === "library"
        ? Zotero.Libraries.userLibraryID
        : Zotero.Groups.get(native.groupID)?.libraryID;
    return {
      id: libraryID
        ? `${libraryID}/${native.key}`
        : `group/${native.scope === "group" ? native.groupID : "unknown"}/${native.key}`,
      ...(libraryID ? { libraryID } : {}),
      key: native.key,
      status: "unavailable",
    };
  }
  const note = parseNoteLink(link.href);
  // Absolute/remote links, image embeds and local heading-only links do not
  // refer to another Zotero resource in this panel.
  if (!note || !note.target) return null;
  const key = !/[\\/]/.test(note.target)
    ? /--([A-Za-z0-9]{8})(?:\.md)?$/i.exec(note.target)?.[1]
    : undefined;
  if (key) {
    return {
      id: `${currentItem.libraryID}/${key}`,
      libraryID: currentItem.libraryID,
      key,
      status: "unavailable",
    };
  }
  // A legacy title may address a note, a canvas or a regular item. Leave it
  // pending until navigation instead of searching every title during render.
  return { id: `pending/${note.target}`, status: "pending" };
}

/** Read this saved note and metadata for its explicit targets, never target bodies. */
export async function getOutgoingNoteReferences(item: Zotero.Item): Promise<{
  entries: NoteReference[];
  failure?: NoteReadFailure;
}> {
  const note = await readSavedNote(item);
  if (!note) return { entries: [] };
  if (note.readFailure) return { entries: [], failure: note.readFailure };
  const links = note.links ?? extractNoteLinks(note.content);
  const references: { link: ExtractedNoteLink; target: ReferenceTarget }[] = [];
  const targets = new Map<string, { libraryID: number; key: string }>();
  for (const link of links) {
    const target = referenceTarget(link, item);
    if (!target || target.id === `${item.libraryID}/${item.key}`) continue;
    references.push({ link, target });
    if (target.libraryID && target.key)
      targets.set(target.id, { libraryID: target.libraryID, key: target.key });
  }
  const sources = new Map<string, DocumentLinkCandidate>();
  for (const candidate of await describeDocumentLinkTargets([
    ...targets.values(),
  ])) {
    sources.set(
      `${candidate.libraryID}/${candidate.key}`,
      candidate.pdfParent ?? candidate,
    );
  }
  // Group in source order so links to a paper and its PDFs stay interleaved.
  const groups = new Map<string, NoteReference>();
  for (const { link, target } of references) {
    const candidate = sources.get(target.id);
    const id = candidate
      ? `${candidate.libraryID}/${candidate.key}`
      : target.id;
    let reference = groups.get(id);
    if (!reference) {
      reference = {
        id,
        title: candidate?.title ?? noteLinkLabel(link),
        category: referenceCategory(candidate),
        status: candidate ? "resolved" : target.status,
        candidate,
        occurrences: [],
      };
      groups.set(id, reference);
    }
    reference.occurrences.push({
      href: link.href,
      position: link.from,
      excerpt: noteLinkExcerpt(note.content, link, links),
    });
  }
  return { entries: [...groups.values()] };
}
