import { diff } from "@codemirror/merge";

const HTML = "http://www.w3.org/1999/xhtml";

export function createSuggestionDiff(
  doc: Document,
  original: string,
  replacement: string,
) {
  const container = doc.createElementNS(HTML, "div");
  container.className = "zmd-suggestion-diff";
  // Scope the diff to this anchored range and bound the work for long proposals.
  const changes = diff(original, replacement, { scanLimit: 500 });
  const before = doc.createElementNS(HTML, "div");
  const after = doc.createElementNS(HTML, "div");
  let fromA = 0;
  let fromB = 0;
  for (const { fromA: startA, toA, fromB: startB, toB } of changes) {
    before.append(original.slice(fromA, startA));
    after.append(replacement.slice(fromB, startB));
    if (toA > startA) {
      const removed = doc.createElementNS(HTML, "del");
      removed.textContent = original.slice(startA, toA);
      before.append(removed);
    }
    if (toB > startB) {
      const inserted = doc.createElementNS(HTML, "ins");
      inserted.textContent = replacement.slice(startB, toB);
      after.append(inserted);
    }
    fromA = toA;
    fromB = toB;
  }
  before.append(original.slice(fromA));
  after.append(replacement.slice(fromB));
  container.append(before, after);
  return container;
}
