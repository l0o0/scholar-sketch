import { noteIgnoredRanges } from "../note-links";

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
