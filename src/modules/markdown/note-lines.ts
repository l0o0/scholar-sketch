interface Line {
  start: number;
  end: number;
  text: string;
  next: number;
}

function* scanLines(content: string): Iterable<Line> {
  let start = 0;
  for (const match of content.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    const full = match[0];
    if (!full) break;
    const text = full.replace(/\r?\n$|\r$/, "");
    yield { start, end: start + text.length, text, next: start + full.length };
    start += full.length;
  }
}

export function linesOf(content: string): Line[] {
  return Array.from(scanLines(content));
}

const YAML_OPEN = /^\uFEFF?( {0,3})---[ \t]*$/;

/** Only a whole line at the opening fence's indentation can end metadata. */
function yamlBlock(lines: Iterable<Line>) {
  let opening: Line | undefined;
  let indent = "";
  let lineNumber = 0;
  for (const line of lines) {
    lineNumber++;
    if (!opening) {
      const match = YAML_OPEN.exec(line.text);
      if (!match) return null;
      opening = line;
      indent = match[1];
      continue;
    }
    if (/^( {0,3})(?:---|\.\.\.)[ \t]*$/.exec(line.text)?.[1] === indent) {
      return {
        from: opening.next,
        to: line.start,
        bodyStart: line.next,
        bodyLine: lineNumber,
      };
    }
  }
  return null;
}

/** Scan just the leading block. Offsets include any BOM and original newlines. */
export function frontmatterBounds(content: string) {
  if (!/^\uFEFF? {0,3}---/.test(content)) return null;
  return yamlBlock(scanLines(content));
}

/** Line offsets stay relative to the original note, including its YAML. */
export function firstBodyLine(lines: readonly Line[]): number {
  // Link indexing must not treat unfinished metadata as document links.
  if (!lines.length || !YAML_OPEN.test(lines[0].text)) return 0;
  return yamlBlock(lines)?.bodyLine ?? lines.length;
}
