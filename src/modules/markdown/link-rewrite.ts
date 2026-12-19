import {
  extractNoteLinks,
  noteIgnoredRanges,
  parseNoteLink,
  portableNoteFilename,
  resolveNoteLink,
  type PortableNote,
} from "./note-links";

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

function firstUnescaped(value: string, char: string): number {
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\") i++;
    else if (value[i] === char) return i;
  }
  return -1;
}

const encodeSegment = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * The target a link to `note` should use: its title, as people write links,
 * with `.md` kept when the old target had it.
 */
function newTarget(oldTarget: string, note: PortableNote): string {
  // A title may still carry the file extension (Zotero stores "New.md" as
  // the attachment title); the extension is added back only when wanted.
  const strip = (value: string) =>
    value.trim().replace(/\.(?:md|markdown|mdown|mkd|mkdn)$/i, "");
  const name = strip(note.title) || strip(portableNoteFilename(note));
  return /\.md$/i.test(oldTarget.trim()) ? `${name}.md` : name;
}

/** `[[Old#h|label]]` or `![[Old]]` with only the note name replaced. */
function rewriteWiki(raw: string, note: PortableNote): string | null {
  const embed = raw.startsWith("!");
  const inner = raw.slice(embed ? 3 : 2, -2);
  const separator = firstUnescaped(inner, "|");
  const destination = separator < 0 ? inner : inner.slice(0, separator);
  const hash = destination.indexOf("#");
  const target = hash < 0 ? destination : destination.slice(0, hash);
  if (!target.trim()) return null;
  const replacement = newTarget(target, note).replace(/([\\\]|])/g, "\\$1");
  const leading = /^\s*/.exec(target)![0];
  const trailing = /\s*$/.exec(target)![0];
  const rest = inner.slice(target.length);
  return `${embed ? "![[" : "[["}${leading}${replacement}${trailing}${rest}]]`;
}

/**
 * Edits that point the links in `content` (a note in `notes`) at `renamed`'s
 * new filename. `notes` describes the library before the rename, so links
 * are resolved exactly as they were; links by Zotero key or to the current
 * note's own headings still work and are left alone. Every rewritten link
 * is resolved again against the library after the rename; one that would
 * not lead back to the same note uniquely is kept as written and counted
 * in `skipped`.
 */
export function renamedLinkPlan(
  content: string,
  current: PortableNote,
  notes: readonly PortableNote[],
  before: PortableNote,
  after: PortableNote,
): { edits: TextEdit[]; skipped: number } {
  const same = (note: PortableNote) =>
    note.libraryID === before.libraryID && note.key === before.key;
  const leadsTo = (
    href: string,
    from: PortableNote,
    library: readonly PortableNote[],
  ) => {
    const result = resolveNoteLink(href, from, library);
    return result.status === "resolved" && same(result.note);
  };
  const notesAfter = notes.map((note) => (same(note) ? after : note));
  const currentAfter = same(current) ? after : current;
  const points = (href: string) => leadsTo(href, current, notes);
  const stillPoints = (href: string) =>
    leadsTo(probe(href), currentAfter, notesAfter);
  // A stable `Name--KEY` target resolves by key whatever the note is called.
  const stable = (target: string) =>
    new RegExp(`--${before.key}(?:\\.md)?$`, "i").test(target.trim());
  // Block references (`#^id`) name the note the same way; resolve the note
  // part alone, since the parser accepts headings but not block ids.
  const probe = (href: string) => href.replace(/#\^[^|\]]*/, "");
  const edits: TextEdit[] = [];
  let skipped = 0;
  const propose = (edit: TextEdit, href: string) => {
    if (stillPoints(href)) edits.push(edit);
    else skipped += 1;
  };
  for (const link of extractNoteLinks(content)) {
    const href = link.syntax === "wiki" ? probe(link.href) : link.href;
    const parsed = parseNoteLink(href);
    if (!parsed || !parsed.target || stable(parsed.target)) continue;
    if (!points(href)) continue;
    if (link.syntax === "wiki") {
      const insert = rewriteWiki(content.slice(link.from, link.to), after);
      if (insert)
        propose(
          { from: link.from, to: link.to, insert },
          insert.replace(/^!/, ""),
        );
      continue;
    }
    // Markdown: replace only the path part of the destination.
    const source = content.slice(link.from, link.to);
    const at = source.lastIndexOf(link.href);
    if (at < 0) continue;
    const hash = link.href.indexOf("#");
    const path = hash < 0 ? link.href : link.href.slice(0, hash);
    const decoded = (() => {
      try {
        return decodeURIComponent(path);
      } catch {
        return path;
      }
    })();
    const folder = decoded.includes("/")
      ? path.slice(0, path.lastIndexOf("/") + 1)
      : "";
    const insert = folder + encodeSegment(newTarget(decoded, after));
    propose(
      { from: link.from + at, to: link.from + at + path.length, insert },
      insert + link.href.slice(path.length),
    );
  }
  // Note embeds are not links to extract, but name the note the same way.
  const ignored = noteIgnoredRanges(content);
  for (const match of content.matchAll(/!\[\[([^\]\n]+?)\]\]/g)) {
    const from = match.index!;
    if (ignored.some((range) => from >= range.from && from < range.to))
      continue;
    const href = probe(`[[${match[1]}]]`);
    const parsed = parseNoteLink(href);
    if (!parsed || !parsed.target || stable(parsed.target)) continue;
    if (!points(href)) continue;
    const insert = rewriteWiki(match[0], after);
    if (insert)
      propose(
        { from, to: from + match[0].length, insert },
        insert.replace(/^!/, ""),
      );
  }
  return {
    edits: edits
      .filter((edit) => content.slice(edit.from, edit.to) !== edit.insert)
      .sort((a, b) => a.from - b.from),
    skipped,
  };
}

export function renamedLinkEdits(
  content: string,
  current: PortableNote,
  notes: readonly PortableNote[],
  before: PortableNote,
  after: PortableNote,
): TextEdit[] {
  return renamedLinkPlan(content, current, notes, before, after).edits;
}

export function applyEdits(content: string, edits: readonly TextEdit[]) {
  let result = content;
  for (const edit of [...edits].sort((a, b) => b.from - a.from))
    result = result.slice(0, edit.from) + edit.insert + result.slice(edit.to);
  return result;
}

export interface RenameLinkDependencies {
  read(itemID: number): Promise<string>;
  write(itemID: number, content: string, expected: string): Promise<void>;
  itemID(note: PortableNote): number | undefined;
}

/**
 * Rewrites links in every note that pointed at the renamed note. Each note is
 * re-read and written against that exact text, so a note changed meanwhile
 * fails alone instead of losing edits.
 */
export async function rewriteRenamedLinks(
  notes: readonly (PortableNote & { content?: string; readError?: string })[],
  before: PortableNote,
  after: PortableNote,
  deps: RenameLinkDependencies,
): Promise<{
  notes: number;
  links: number;
  failed: number;
  skipped: number;
}> {
  let changed = 0,
    links = 0,
    failed = 0,
    skipped = 0;
  for (const note of notes) {
    if (note.readError || note.libraryID !== before.libraryID) continue;
    // Cheap prefilter on the indexed text; the real check uses a fresh read.
    if (note.content !== undefined && !note.content.includes("[")) continue;
    const itemID = deps.itemID(note);
    if (itemID === undefined) continue;
    try {
      const content = await deps.read(itemID);
      const current = note.key === before.key ? before : note;
      const plan = renamedLinkPlan(content, current, notes, before, after);
      skipped += plan.skipped;
      const edits = plan.edits;
      if (!edits.length) continue;
      await deps.write(itemID, applyEdits(content, edits), content);
      changed += 1;
      links += edits.length;
    } catch {
      failed += 1;
    }
  }
  return { notes: changed, links, failed, skipped };
}
