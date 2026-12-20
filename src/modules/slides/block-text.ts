import type { Slide, SlideBlock } from "./schema";

// Zotero source labels can contain escaped brackets. Keep the destination
// intact in the deck, but never read out PDF coordinates in a UI label.
export const SLIDE_SOURCE_LINK =
  /(?<!!)\[((?:\\.|[^[\]\\\n])*)\]\((zotero:\/\/[^)\s]*)\)/g;

export function slideBlockLabel(slide: Slide, block: SlideBlock) {
  const text =
    block.type === "image"
      ? (block.caption ?? "")
      : block.type === "heading"
        ? slideHeading(slide, block.text)
        : block.text;
  return text.replace(SLIDE_SOURCE_LINK, (_, label: string) =>
    label.replace(/\\([\\[\]])/g, "$1"),
  );
}

export function tableFields(line: string) {
  const cells: Array<{ start: number; end: number }> = [];
  let start = 0,
    escaped = false;
  for (let i = 0; i <= line.length; i++) {
    if (i === line.length || (line[i] === "|" && !escaped)) {
      if (i !== 0 && (i !== line.length || start !== line.length)) {
        const raw = line.slice(start, i),
          left = raw.search(/\S/u),
          right = raw.trimEnd().length;
        cells.push({
          start: start + Math.max(left, 0),
          end: start + Math.max(right, left, 0),
        });
      }
      start = i + 1;
    }
    escaped = line[i] === "\\" ? !escaped : false;
  }
  return cells;
}

// An explicit heading opts in. A hand-written number, including one from
// an older deck, must never be silently reinterpreted as an average.
export function slideHeading(slide: Slide, heading: string): string {
  if (heading !== "{{mean}}") return heading;
  // The template puts the measurement row after the heading and caption.
  // Later additions (including other tables) must never change its source.
  const table = slide.blocks[2];
  if (table?.type !== "text") return "—";
  const lines = table.text.split(/\r?\n/);
  if (
    lines.length !== 3 ||
    lines.some((line) => /^(?: {4}| {0,3}\t)/.test(line))
  )
    return "—";
  const [headers, separator, values] = lines.map((line) => {
    const row = line.trim();
    return tableFields(row).map(({ start, end }) => row.slice(start, end));
  });
  if (
    values.length < 2 ||
    values.length > 4 ||
    headers.length !== values.length ||
    separator.length !== values.length ||
    !separator.every((cell) => /^:?-+:?$/.test(cell))
  )
    return "—";
  let places = 2,
    unit: string | undefined;
  const numbers: { integer: string; fraction: string }[] = [];
  for (const cell of values) {
    const match = /^([+−-]?\d+)(?:\.(\d+))?\s*([\p{L}°%‰µ²³/]+)?$/u.exec(cell);
    if (!match || cell.length > 12) return "—";
    const suffix = match[3] ?? "";
    if (unit !== undefined && unit !== suffix) return "—";
    unit = suffix;
    places = Math.max(places, match[2]?.length ?? 0);
    numbers.push({
      integer: match[1].replace("−", "-"),
      fraction: match[2] ?? "",
    });
  }
  // Sum exact decimal units and round ties away from zero. Floating-point
  // summation can otherwise change the displayed result on column reorder.
  const sum = numbers.reduce(
    (total, { integer, fraction }) =>
      total + BigInt(integer + fraction.padEnd(places, "0")),
    BigInt(0),
  );
  const count = BigInt(numbers.length);
  const half = count / BigInt(2);
  const rounded = (sum < 0 ? sum - half : sum + half) / count;
  const digits = (rounded < 0 ? -rounded : rounded)
    .toString()
    .padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/, "");
  const average =
    (rounded < 0 ? "-" : "") +
    digits.slice(0, -places) +
    (fraction ? "." + fraction : "");
  return average + (unit && !/^[%‰]$/.test(unit) ? " " : "") + unit;
}
