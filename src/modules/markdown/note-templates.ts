import {
  replaceFrontmatter,
  parseFrontmatter,
  prependFrontmatter,
  stripFrontmatter,
} from "./frontmatter";
import type { EditorDocChange } from "./editor-protocol";
import { frontmatterEditable } from "./properties";

/**
 * Note templates are ordinary Markdown notes marked in frontmatter:
 * `template: true` lists one for insertion, `template: daily` also makes it
 * the template for new daily notes.
 */
export type TemplateKind = "template" | "daily";

export function templateKind(content: string): TemplateKind | null {
  const value: unknown = parseFrontmatter(content).data.template;
  if (value === true || value === "true") return "template";
  if (typeof value === "string" && value.trim().toLowerCase() === "daily")
    return "daily";
  return null;
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/**
 * Formats with YYYY, YY, MMMM, MMM, MM, M, DD, D, dddd, ddd, HH, mm and ss;
 * `[text]` is literal. Month and weekday names follow the app locale.
 */
export function formatDate(date: Date, format: string): string {
  const tokens: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    YY: pad(date.getFullYear() % 100),
    MMMM: date.toLocaleString(undefined, { month: "long" }),
    MMM: date.toLocaleString(undefined, { month: "short" }),
    dddd: date.toLocaleString(undefined, { weekday: "long" }),
    ddd: date.toLocaleString(undefined, { weekday: "short" }),
    MM: pad(date.getMonth() + 1),
    M: String(date.getMonth() + 1),
    DD: pad(date.getDate()),
    D: String(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  };
  return format.replace(
    /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|mm|ss/g,
    (match, literal: string | undefined) =>
      literal !== undefined ? literal : tokens[match],
  );
}

export const DAILY_TITLE_FORMAT = "YYYY-MM-DD";

export function dailyNoteTitle(date: Date): string {
  return formatDate(date, DAILY_TITLE_FORMAT);
}

/**
 * Replaces {{title}}, {{date}}, {{time}} and {{date:FORMAT}}. Unknown
 * placeholders stay as written so templates for other tools survive.
 */
export function fillTemplate(
  text: string,
  values: { title: string; date: Date },
): string {
  return text.replace(
    /\{\{\s*(title|date|time)(?::([^}]*))?\s*\}\}/g,
    (_match, name: string, format: string | undefined) => {
      if (name === "title") return values.title;
      if (format?.trim()) return formatDate(values.date, format.trim());
      return formatDate(
        values.date,
        name === "time" ? "HH:mm" : DAILY_TITLE_FORMAT,
      );
    },
  );
}

/** A filled template without its `template` marker. */
export function templateContent(
  template: string,
  values: { title: string; date: Date },
): { properties: Record<string, unknown>; body: string } {
  const filled = fillTemplate(template, values);
  const { data, body } = parseFrontmatter(filled);
  const properties: Record<string, unknown> = { ...data };
  delete properties.template;
  return { properties, body: body.replace(/^(?:\r?\n)+/, "") };
}

/** Content for a new note made from a template, or from nothing. */
export function newNoteFromTemplate(
  template: string | undefined,
  values: { title: string; date: Date },
): string {
  if (!template)
    return `---\ntitle: ${JSON.stringify(values.title)}\n---\n\n# ${values.title}\n\n`;
  const { properties, body } = templateContent(template, values);
  if (!("title" in properties)) properties.title = values.title;
  // The body is not parsed again: it may start with its own `---` lines.
  return prependFrontmatter(properties, body);
}

/**
 * What inserting a template changes: its body goes in at the cursor, and
 * its properties the note does not have yet are added as one frontmatter
 * edit. Existing values are never replaced, and frontmatter the simple
 * writer cannot reproduce is left alone.
 */
export function templateInsertion(
  source: string,
  template: string,
  values: { title: string; date: Date },
): { body: string; bodyStart: number; frontmatter: EditorDocChange | null } {
  const { properties, body } = templateContent(template, values);
  delete properties.title;
  const { frontmatter, body: rest } = stripFrontmatter(source);
  const bodyStart = source.length - rest.length;
  const existing = parseFrontmatter(source).data;
  const missing = Object.fromEntries(
    Object.entries(properties).filter(([key]) => !(key in existing)),
  );
  if (!Object.keys(missing).length || !frontmatterEditable(frontmatter))
    return { body, bodyStart, frontmatter: null };
  // Rewrite only the frontmatter block, so the body and cursor stay put.
  const next = replaceFrontmatter(
    source,
    { ...existing, ...missing },
    new Set(Object.keys(existing)),
  );
  const insert = next.slice(0, next.length - rest.length);
  return { body, bodyStart, frontmatter: { from: 0, to: bodyStart, insert } };
}
