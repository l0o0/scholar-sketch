import { findPaperItem } from "./host";
import { parseCitationKey } from "./export";
import { buildDocumentLink } from "../document-link-shared";
import { noteIgnoredRanges } from "../note-links";

export interface ManuscriptCitation {
  id: string;
  exists: boolean;
  title?: string;
  creators?: string;
  year?: string;
  href?: string;
}

export interface CitationOccurrence {
  id: string;
  from: number;
  to: number;
}

function escaped(text: string, at: number) {
  let start = at;
  while (start > 0 && text[start - 1] === "\\") start--;
  return (at - start) % 2 !== 0;
}

/** UTF-16 offsets for portable Pandoc citations in prose, including grouped citations. */
export function citationOccurrences(content: string): CitationOccurrence[] {
  if (!content.includes("@zotero-")) return [];
  const ignored = noteIgnoredRanges(content);
  const result: CitationOccurrence[] = [];
  let cursor = 0;
  for (const bracket of content.matchAll(/\[([^[\]]*?@zotero-[^[\]]*)\]/g)) {
    const at = bracket.index!;
    if (
      escaped(content, at) ||
      ["!", "["].includes(content[at - 1]) ||
      ["(", "["].includes(content[at + bracket[0].length])
    )
      continue;
    for (const entry of bracket[1].matchAll(/@((?:zotero-)[\w-]+)/g)) {
      const from = at + 1 + entry.index!;
      while (ignored[cursor] && ignored[cursor].to <= from) cursor++;
      if (
        (ignored[cursor] && ignored[cursor].from <= from) ||
        escaped(content, from) ||
        /[\w@]/.test(content[from - 1])
      )
        continue;
      result.push({ id: entry[1], from, to: from + entry[0].length });
    }
  }
  return result;
}

export async function resolveManuscriptCitations(
  ids: Iterable<string>,
  documentLibraryID: number,
  isCurrent = () => true,
) {
  const results: ManuscriptCitation[] = [];
  const unique = [...new Set(ids)];
  for (let from = 0; from < unique.length; from += 24) {
    if (!isCurrent()) break;
    const batch = await Promise.all(
      unique
        .slice(from, from + 24)
        .map(async (id): Promise<ManuscriptCitation> => {
          const item = await findPaperItem(id, documentLibraryID);
          const ref = parseCitationKey(id);
          if (!item || !ref) return { id, exists: false };
          return {
            id,
            exists: true,
            title: String(item.getField("title") || id),
            creators: String(item.getField("firstCreator") || ""),
            year: String(item.getField("date") || "").match(/\b\d{4}\b/)?.[0],
            href: buildDocumentLink({
              key: item.key,
              libraryID: item.libraryID,
              isGroup: ref.library !== "user",
              groupID: ref.library === "user" ? undefined : ref.library,
            }),
          };
        }),
    );
    results.push(...batch);
  }
  return results;
}

export function getManuscriptCitations(
  content: string,
  documentLibraryID: number,
): Promise<ManuscriptCitation[]> {
  return resolveManuscriptCitations(
    citationOccurrences(content).map((x) => x.id),
    documentLibraryID,
  );
}
