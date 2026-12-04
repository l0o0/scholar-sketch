import { findPaperItem } from "./host";
import { parseCitationKey } from "./export";
import { buildDocumentLink } from "../document-link-shared";
import { citationOccurrences } from "./citation-occurrences";
export {
  citationOccurrences,
  type CitationOccurrence,
} from "./citation-occurrences";

export interface ManuscriptCitation {
  id: string;
  exists: boolean;
  title?: string;
  creators?: string;
  year?: string;
  href?: string;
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
