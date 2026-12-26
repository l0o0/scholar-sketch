import { diff } from "@codemirror/merge";
import { findClusterBreak } from "@codemirror/state";
import type { EditorReviewRange } from "./editor-protocol";

const limits = { scanLimit: 500, timeout: 10 };
const letter = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u;

function clusterStart(text: string, offset: number) {
  return offset === text.length
    ? offset
    : findClusterBreak(text, findClusterBreak(text, offset), false);
}

function clusterEnd(text: string, offset: number) {
  return offset === 0
    ? 0
    : findClusterBreak(text, findClusterBreak(text, offset, false));
}

// A replacement can share letters inside a word, or code units inside one emoji.
// Keep words legible without expanding one Han character to the whole sentence.
function mark(
  ranges: EditorReviewRange[],
  text: string,
  from: number,
  to: number,
  replacement: boolean,
) {
  from = clusterStart(text, from);
  to = clusterEnd(text, to);
  if (from === to) return;
  if (replacement) {
    const start = from,
      end = to;
    if (letter.test(text.charAt(from)))
      while (from > start - 32 && letter.test(text.charAt(from - 1))) from--;
    if (letter.test(text.charAt(to - 1)))
      while (to < end + 32 && letter.test(text.charAt(to))) to++;
  }
  const last = ranges.at(-1);
  if (last && from <= last.to) last.to = Math.max(last.to, to);
  else ranges.push({ from, to });
}

export function agentDraftDiff(quote: string, text: string) {
  const removed: EditorReviewRange[] = [];
  const added: EditorReviewRange[] = [];
  const changes = diff(quote, text, limits);
  for (const { fromA, toA, fromB, toB } of changes) {
    const replacement = fromA < toA && fromB < toB;
    mark(removed, quote, fromA, toA, replacement);
    mark(added, text, fromB, toB, replacement);
  }
  return {
    removed,
    added,
    end: clusterEnd(text, changes.at(-1)?.toB ?? text.length),
  };
}

// A streamed append should light up only the new suffix, even when the whole
// draft is one insertion relative to the saved document.
export function lastDraftEdit(previous: string, text: string) {
  const last = diff(previous, text, limits).at(-1);
  return (
    last && {
      from: clusterStart(text, last.fromB),
      to: clusterEnd(text, last.toB),
    }
  );
}
