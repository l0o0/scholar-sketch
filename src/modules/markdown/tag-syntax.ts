import type MarkdownIt from "markdown-it";

const TAG_BODY = /^[\p{L}\p{N}_\-/]+/u;
const TAG_CHAR = "[\\p{L}\\p{N}_\\-]";

/**
 * An Obsidian tag at `index`: `#` after whitespace or the line start, then
 * letters, digits, `_`, `-` or `/` (nesting), not only digits. `#1` and
 * `a#b` are not tags; a trailing `/` is not part of the tag.
 */
export function parseTagAt(
  text: string,
  index: number,
): { end: number; tag: string } | null {
  if (text[index] !== "#") return null;
  if (index > 0 && !/\s/.test(text[index - 1])) return null;
  const body = TAG_BODY.exec(text.slice(index + 1))?.[0].replace(/\/+$/, "");
  if (!body || /^\d+$/.test(body) || body.startsWith("/")) return null;
  return { end: index + 1 + body.length, tag: body };
}

/** Escape a tag for use inside a regular expression. */
function escapeTag(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A search term for one tag. It matches the tag and its nested tags
 * (`#method` finds `#method/survey`) but not longer names (`#methods`).
 */
export function tagSearchPattern(tag: string): RegExp {
  return new RegExp(`(?<!\\S)#${escapeTag(tag)}(?!${TAG_CHAR})`, "iu");
}

export function tagSyntax(md: InstanceType<typeof MarkdownIt>): void {
  md.inline.ruler.before("emphasis", "zmd_tag", (state, silent) => {
    const tag = parseTagAt(state.src, state.pos);
    if (!tag || tag.end > state.posMax) return false;
    if (!silent) {
      const token = state.push("zmd_tag", "span", 0);
      token.content = tag.tag;
    }
    state.pos = tag.end;
    return true;
  });
  md.renderer.rules.zmd_tag = (tokens, index) => {
    const tag = md.utils.escapeHtml(tokens[index].content);
    return `<span class="zmd-tag" role="link" tabindex="0" data-zmd-tag="${tag}">#${tag}</span>`;
  };
}

export const tagCss = (scope: string) => `
${scope} .zmd-tag {
  padding: 0 0.35em;
  border-radius: 999px;
  background: color-mix(in srgb, var(--zmd-style-link, var(--zmd-accent, #2563eb)) 12%, transparent);
  color: var(--zmd-style-link, var(--zmd-accent, #2563eb));
  font-size: 0.92em;
  cursor: pointer;
}
`;
