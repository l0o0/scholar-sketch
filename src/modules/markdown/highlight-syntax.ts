import type MarkdownIt from "markdown-it";

/**
 * Obsidian highlight: `==text==` renders as `<mark>`. The content keeps
 * normal inline Markdown; it must not start or end with whitespace, so
 * `a == b == c` stays literal.
 */
export function highlightSyntax(md: InstanceType<typeof MarkdownIt>): void {
  md.inline.ruler.before("emphasis", "zmd_highlight", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d)
      return false;
    if (start > 0 && src.charCodeAt(start - 1) === 0x3d) return false;
    const contentStart = start + 2;
    if (contentStart >= state.posMax || /[\s=]/.test(src[contentStart]))
      return false;
    let close = src.indexOf("==", contentStart);
    while (
      close !== -1 &&
      close < state.posMax &&
      (src[close - 1] === "\\" || /\s/.test(src[close - 1]))
    )
      close = src.indexOf("==", close + 1);
    if (close === -1 || close + 2 > state.posMax) return false;
    if (!silent) {
      const max = state.posMax;
      state.push("mark_open", "mark", 1).markup = "==";
      state.pos = contentStart;
      state.posMax = close;
      state.md.inline.tokenize(state);
      state.push("mark_close", "mark", -1).markup = "==";
      state.posMax = max;
    }
    state.pos = close + 2;
    return true;
  });
}
