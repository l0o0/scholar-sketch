import { SLIDE_SOURCE_LINK } from "./block-text";
import type { SlideBlock, SlideLayout } from "./schema";

// Keep the original Markdown (especially PDF coordinates) in the editable
// blocks. Only the label contributes to the space needed on screen.
function visible(text: string) {
  return text.replace(SLIDE_SOURCE_LINK, "$1").trim();
}

function compactColumn(text: string) {
  const lines = visible(text).split(/\r?\n/).filter(Boolean);
  return (
    lines.length >= 2 &&
    lines.length <= 5 &&
    /^\*\*[^*]+\*\*$/.test(lines[0]) &&
    lines.slice(1).every((line) => /^[-*+] \S/.test(line)) &&
    lines.join("").replace(/[^\u0020-\u00ff]/gu, "xx").length <= 104
  );
}

/** Choose an ordinary editable layout once, without changing a block or deriving a claim. */
export function suggestSlideLayout(blocks: SlideBlock[]): SlideLayout {
  const [first, second, third] = blocks;
  if (!first) return "blank";
  const images = blocks.filter((b) => b.type === "image").length;
  if (images === 1 && blocks.some((b) => b.type === "text"))
    return "image-right";
  if (images || blocks.length > 3) return "content";
  if (
    first.type === "text" &&
    second?.type === "text" &&
    !third &&
    /^> [^\n]+$/.test(first.text) &&
    visible(first.text).length <= 70 &&
    !second.text.includes("\n") &&
    visible(second.text).length <= 40
  )
    return "quote";
  if (first.type !== "heading" || visible(first.text).length > 32)
    return "content";
  if (!second) return "statement";
  if (second.type !== "text") return "content";
  if (
    third?.type === "text" &&
    compactColumn(second.text) &&
    compactColumn(third.text)
  )
    return "two-column";
  if (
    !third &&
    /^[+−-]?\d+(?:[.,]\d+)?\s*(?:[%‰]|°[CF]|[a-zA-Zµ]{1,4})$/.test(
      first.text,
    ) &&
    first.text.length <= 12 &&
    !second.text.includes("\n") &&
    visible(second.text).length <= 120
  )
    return "fact";
  return "content";
}

/** Two short labelled lists written together in a note match the comparison template. */
export function comparisonColumns(text: string): [string, string] | undefined {
  const parts = text.split(/\n{2,}(?=\*\*)/);
  if (parts.length === 2 && parts.every(compactColumn))
    return [parts[0], parts[1]];
  return undefined;
}
