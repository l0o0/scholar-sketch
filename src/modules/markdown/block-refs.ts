import type MarkdownIt from "markdown-it";

/** Obsidian block IDs: letters, digits and dashes after a `^`. */
const ID = "[A-Za-z0-9-]{1,64}";
/** A block ID ends the block's last line, after whitespace or on its own. */
export const BLOCK_ID_MARKER = new RegExp(`(?:^|[ \\t])\\^(${ID})[ \\t]*$`);
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export interface BlockRange {
  /** Start of the block. */
  from: number;
  /** End of the block's text, before its ID marker. */
  markerFrom: number;
  /** End of the line carrying the marker. */
  to: number;
}

interface Line {
  from: number;
  text: string;
}

function lines(content: string): Line[] {
  const result: Line[] = [];
  let from = 0;
  for (const text of content.split("\n")) {
    result.push({ from, text: text.replace(/\r$/, "") });
    from += text.length + 1;
  }
  return result;
}

/**
 * The block a `^id` names: the paragraph or list item whose last line ends
 * with the ID, or for an ID on its own line, the block just above it. IDs
 * inside fenced code are ignored. Matching ignores case, like Obsidian.
 */
export function noteBlockRange(content: string, id: string): BlockRange | null {
  const wanted = id.replace(/^\^/, "").toLowerCase();
  if (!new RegExp(`^${ID}$`).test(wanted)) return null;
  const all = lines(content);
  let fence: string | null = null;
  for (let index = 0; index < all.length; index++) {
    const line = all[index];
    const opener = FENCE.exec(line.text)?.[1];
    if (fence) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length)
        fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const match = BLOCK_ID_MARKER.exec(line.text);
    if (!match || match[1].toLowerCase() !== wanted) continue;
    const markerFrom = line.from + match.index;
    const to = line.from + line.text.length;
    if (!line.text.slice(0, match.index).trim()) {
      // `^id` alone names the block above it (a table, quote or list).
      let last = index - 1;
      while (last >= 0 && !all[last].text.trim()) last--;
      if (last < 0) return null;
      let first = last;
      while (first > 0 && all[first - 1].text.trim()) first--;
      const end = all[last].from + all[last].text.length;
      return { from: all[first].from, markerFrom: end, to };
    }
    if (LIST_ITEM.test(line.text) || HEADING.test(line.text))
      return { from: line.from, markerFrom, to };
    let first = index;
    while (
      first > 0 &&
      all[first - 1].text.trim() &&
      !HEADING.test(all[first - 1].text) &&
      !LIST_ITEM.test(all[first - 1].text) &&
      !FENCE.test(all[first - 1].text)
    )
      first--;
    return { from: all[first].from, markerFrom, to };
  }
  return null;
}

const BLOCK_OPEN = /_open$/;

/**
 * Renders `text ^id` without the marker and tags the block with
 * `data-zmd-block` so links can scroll to it. A marker alone in a paragraph
 * tags the block before it and disappears.
 */
export function blockIdSyntax(md: InstanceType<typeof MarkdownIt>): void {
  md.core.ruler.after("inline", "zmd_block_id", (state) => {
    const tokens = state.tokens;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.type !== "inline" || !token.children?.length) continue;
      const last = token.children[token.children.length - 1];
      if (last.type !== "text") continue;
      const match = BLOCK_ID_MARKER.exec(last.content);
      if (!match) continue;
      const open = tokens[index - 1];
      if (!open || !BLOCK_OPEN.test(open.type)) continue;
      const alone =
        token.children.length === 1 &&
        !last.content.slice(0, match.index).trim();
      if (alone && open.type === "paragraph_open") {
        // Tag the block just above: a leaf token itself, or the opener
        // matching the close token that ends it.
        let target = -1;
        const before = tokens[index - 2];
        if (before?.nesting === 0 && before.block) target = index - 2;
        else if (before?.nesting === -1) {
          let depth = 0;
          for (let back = index - 2; back >= 0; back--) {
            depth -= tokens[back].nesting;
            if (depth === 0) {
              target = back;
              break;
            }
          }
        }
        if (target < 0) continue;
        tokens[target].attrSet("data-zmd-block", match[1]);
        tokens.splice(index - 1, 3);
        index -= 2;
        continue;
      }
      last.content = last.content.slice(0, match.index).replace(/[ \t]+$/, "");
      open.attrSet("data-zmd-block", match[1]);
      // A list item's paragraph is often hidden; tag the item too.
      const item = tokens[index - 2];
      if (open.hidden && item?.type === "list_item_open")
        item.attrSet("data-zmd-block", match[1]);
    }
    return true;
  });
}
