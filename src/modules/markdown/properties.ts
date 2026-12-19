import {
  applyFrontmatterPatch,
  parseFrontmatter,
  stripFrontmatter,
} from "./frontmatter";
import { parseTagAt } from "./tag-syntax";

export interface PropertyRow {
  key: string;
  value: string;
  /** Lists edit as comma-separated text and save as YAML lists. */
  list: boolean;
}

export const PROPERTY_KEY = /^[A-Za-z0-9_-]+$/;

/**
 * The simple frontmatter writer keeps only `key: value` lines and string
 * lists. Anything else (comments, nested maps, flow lists, block scalars)
 * would be lost or changed, so such frontmatter is shown but not edited.
 */
export function frontmatterEditable(frontmatter: string | null): boolean {
  if (frontmatter === null) return true;
  let inList = false;
  for (const line of frontmatter.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (inList && /^\s+-\s+\S/.test(line)) continue;
    const entry = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (!entry) return false;
    const value = entry[2]?.trim() ?? "";
    if (/^[[{|>&*!#]/.test(value)) return false;
    inList = !value;
  }
  return true;
}

export function readProperties(source: string): {
  editable: boolean;
  rows: PropertyRow[];
} {
  const { frontmatter } = stripFrontmatter(source);
  const { data } = parseFrontmatter(source);
  return {
    editable: frontmatterEditable(frontmatter),
    rows: Object.entries(data).map(([key, value]) =>
      Array.isArray(value)
        ? { key, value: value.map(String).join(", "), list: true }
        : { key, value: value === undefined ? "" : String(value), list: false },
    ),
  };
}

function rowValue(row: PropertyRow): unknown {
  const text = row.value.trim();
  if (row.list)
    return text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  if (/^-?\d+(?:\.\d+)?$/.test(text) && !/^-?0\d/.test(text))
    return Number(text);
  if (text === "true" || text === "false") return text === "true";
  return text;
}

/** Rows that cannot be saved: an invalid or repeated key. */
export function invalidPropertyRows(rows: readonly PropertyRow[]): number[] {
  const seen = new Set<string>();
  return rows.flatMap((row, index) => {
    const key = row.key.trim();
    if (!PROPERTY_KEY.test(key) || seen.has(key)) return [index];
    seen.add(key);
    return [];
  });
}

/** The note with its frontmatter replaced by these properties. */
export function applyProperties(
  source: string,
  rows: readonly PropertyRow[],
): string {
  const before = Object.keys(parseFrontmatter(source).data);
  const set: Record<string, unknown> = {};
  for (const row of rows) {
    const value = rowValue(row);
    // Empty values are dropped, as the serializer omits them anyway.
    if (Array.isArray(value) ? value.length : value !== "")
      set[row.key.trim()] = value;
  }
  // Rebuild from the rows: known fields (title, tags…) keep the standard
  // order of the writer, other properties follow in the panel's order.
  const cleared = applyFrontmatterPatch(source, { delete: before });
  return Object.keys(set).length
    ? applyFrontmatterPatch(cleared, { set })
    : cleared;
}

/** The smallest single replacement turning `before` into `after`. */
export function minimalEdit(
  before: string,
  after: string,
): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  return {
    from: start,
    to: before.length - end,
    insert: after.slice(start, after.length - end),
  };
}

function cleanTag(value: string): string | undefined {
  const tag = value
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^#/, "");
  const parsed = parseTagAt(`#${tag}`, 0);
  return parsed && parsed.end === tag.length + 1 ? parsed.tag : undefined;
}

/** Tags listed in frontmatter `tags` (list, flow list or comma text). */
export function frontmatterTags(source: string): string[] {
  const { data } = parseFrontmatter(source);
  // Hand-written frontmatter may hold a string despite the declared type.
  const raw: unknown = data.tags;
  const values: string[] = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw.replace(/^\[|\]$/g, "").split(/[,\s]+/)
      : [];
  return values.flatMap((value) => cleanTag(value) ?? []);
}

/** `#tags` in the body, outside fenced and inline code. */
export function bodyTags(source: string): string[] {
  const tags: string[] = [];
  let fence: string | null = null;
  for (const line of stripFrontmatter(source).body.split("\n")) {
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length)
        fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const text = line.replace(/`[^`]*`/g, (code) => " ".repeat(code.length));
    for (let index = text.indexOf("#"); index >= 0;) {
      const tag = parseTagAt(text, index);
      if (tag) tags.push(tag.tag);
      index = text.indexOf("#", tag ? tag.end : index + 1);
    }
  }
  return tags;
}

/** Distinct tags of a note; case-insensitive, first spelling wins. */
export function noteTags(source: string): string[] {
  const seen = new Map<string, string>();
  for (const tag of [...frontmatterTags(source), ...bodyTags(source)])
    if (!seen.has(tag.toLocaleLowerCase()))
      seen.set(tag.toLocaleLowerCase(), tag);
  return [...seen.values()];
}

/** How many notes carry each tag, most used first. */
export function libraryTagCounts(
  notes: readonly { content: string; readError?: string }[],
): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const note of notes) {
    if (note.readError) continue;
    for (const tag of noteTags(note.content)) {
      const key = tag.toLocaleLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
  );
}
