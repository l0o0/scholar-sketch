import type MarkdownIt from "markdown-it";

type Md = InstanceType<typeof MarkdownIt>;

const CALLOUT_HEADER = /^\[!([A-Za-z][\w-]{0,30})\]([+-]?)[ \t]*(.*)$/;

/** Obsidian groups several names under one look; unknown types look like `note`. */
const CALLOUT_ALIASES: Record<string, string> = {
  summary: "abstract",
  tldr: "abstract",
  hint: "tip",
  important: "tip",
  check: "success",
  done: "success",
  help: "question",
  faq: "question",
  caution: "warning",
  attention: "warning",
  fail: "failure",
  missing: "failure",
  error: "danger",
  cite: "quote",
};
const CALLOUT_STYLES = new Set([
  "note",
  "abstract",
  "info",
  "todo",
  "tip",
  "success",
  "question",
  "warning",
  "failure",
  "danger",
  "bug",
  "example",
  "quote",
]);

export function calloutStyle(type: string): string {
  const name = CALLOUT_ALIASES[type] ?? type;
  return CALLOUT_STYLES.has(name) ? name : "note";
}

function defaultTitle(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/**
 * Obsidian callouts: a blockquote whose first line is `[!type] Title`.
 * `[!type]-` starts folded and `[!type]+` starts open; both render as
 * `<details>` so readers can toggle them without script.
 */
export function calloutSyntax(md: Md): void {
  md.core.ruler.before("inline", "zmd_callout", (state) => {
    const tokens = state.tokens;
    for (let index = 0; index < tokens.length; index++) {
      const open = tokens[index];
      const paragraph = tokens[index + 1];
      const inline = tokens[index + 2];
      if (
        open.type !== "blockquote_open" ||
        paragraph?.type !== "paragraph_open" ||
        inline?.type !== "inline"
      )
        continue;
      const newline = inline.content.indexOf("\n");
      const header =
        newline < 0 ? inline.content : inline.content.slice(0, newline);
      const match = CALLOUT_HEADER.exec(header.trim());
      if (!match) continue;
      let closeIndex = index + 1;
      while (
        closeIndex < tokens.length &&
        !(
          tokens[closeIndex].type === "blockquote_close" &&
          tokens[closeIndex].level === open.level
        )
      )
        closeIndex++;
      if (closeIndex >= tokens.length) continue;
      const close = tokens[closeIndex];
      const type = match[1].toLowerCase();
      const fold = match[2];
      const tag = fold ? "details" : "div";
      open.type = "callout_open";
      open.tag = tag;
      open.attrJoin("class", "zmd-callout");
      open.attrSet("data-callout", calloutStyle(type));
      open.attrSet("data-callout-type", type);
      if (fold === "+") open.attrSet("open", "");
      close.type = "callout_close";
      close.tag = tag;

      const make = (type: string, tag: string, nesting: 1 | 0 | -1) => {
        const token = new state.Token(type, tag, nesting);
        token.block = true;
        token.map = paragraph.map;
        return token;
      };
      const titleOpen = make("callout_title_open", fold ? "summary" : "div", 1);
      titleOpen.attrSet("class", "zmd-callout-title");
      const title = make("inline", "", 0);
      title.content = match[3].trim() || defaultTitle(type);
      title.children = [];
      const titleClose = make(
        "callout_title_close",
        fold ? "summary" : "div",
        -1,
      );
      const bodyOpen = make("callout_content_open", "div", 1);
      bodyOpen.attrSet("class", "zmd-callout-content");
      bodyOpen.map = open.map;
      const bodyClose = make("callout_content_close", "div", -1);

      const rest = newline < 0 ? "" : inline.content.slice(newline + 1);
      // Insert the body close first so earlier indexes stay valid.
      tokens.splice(closeIndex, 0, bodyClose);
      if (rest.trim()) {
        inline.content = rest;
        tokens.splice(index + 1, 0, titleOpen, title, titleClose, bodyOpen);
      } else {
        // The header was the whole first paragraph.
        tokens.splice(index + 1, 3, titleOpen, title, titleClose, bodyOpen);
      }
    }
  });
}

const CALLOUT_COLORS: Record<string, string> = {
  note: "#2563eb",
  abstract: "#0891b2",
  info: "#2563eb",
  todo: "#2563eb",
  tip: "#0d9488",
  success: "#16a34a",
  question: "#ca8a04",
  warning: "#ea580c",
  failure: "#dc2626",
  danger: "#dc2626",
  bug: "#dc2626",
  example: "#7c3aed",
  quote: "#6b7280",
};

export function calloutColor(type: string): string {
  return CALLOUT_COLORS[calloutStyle(type)] ?? CALLOUT_COLORS.note;
}

/** `[!type]` header of a callout's first quoted line, for live preview. */
export function calloutHeader(
  text: string,
): { markerEnd: number; type: string } | null {
  const match = /^\[!([A-Za-z][\w-]{0,30})\][+-]?/.exec(text);
  return match
    ? { markerEnd: match[0].length, type: match[1].toLowerCase() }
    : null;
}

/** Callout look shared by note previews, exports and slides. */
export function calloutCss(scope: string): string {
  return `
${scope} .zmd-callout {
  --zmd-callout-color: ${CALLOUT_COLORS.note};
  margin: 0 0 1em;
  padding: 0.55em 0.85em;
  border-inline-start: 4px solid var(--zmd-callout-color);
  border-radius: 6px;
  background: color-mix(in srgb, var(--zmd-callout-color) 9%, transparent);
}
${Object.entries(CALLOUT_COLORS)
  .filter(([name]) => name !== "note")
  .map(
    ([name, color]) =>
      `${scope} .zmd-callout[data-callout="${name}"] { --zmd-callout-color: ${color}; }`,
  )
  .join("\n")}
${scope} .zmd-callout-title {
  font-weight: 600;
  color: var(--zmd-callout-color);
}
${scope} summary.zmd-callout-title { cursor: pointer; }
${scope} .zmd-callout-content > :first-child { margin-top: 0.35em; }
${scope} .zmd-callout-content > :last-child { margin-bottom: 0; }
`;
}
