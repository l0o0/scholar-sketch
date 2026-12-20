/** 1-based CodeMirror line info for pure helpers (no CM import). */
export interface LineInfo {
  number: number;
  from: number;
  to: number;
  text: string;
}

export interface DocLines {
  lines: number;
  line(n: number): LineInfo;
  lineAt(pos: number): LineInfo;
}

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface AtxHeadingParse {
  level: HeadingLevel;
  /** Exclusive end offset of `#` + following spaces within the line string. */
  markEnd: number;
  textStart: number;
}

export interface PrefixParse {
  /** Exclusive end of list/quote prefix within the line string. */
  markEnd: number;
}

export interface ListPrefixParse extends PrefixParse {
  /** Leading indentation that determines the list nesting level. */
  indent: string;
  /** Source marker, for example `-` or `10.`. */
  marker: string;
  ordered: boolean;
}

export type InlineKind =
  | "mark"
  | "strong"
  | "em"
  | "strike"
  | "highlight"
  | "tag"
  | "blockId"
  | "code"
  | "link";

export interface InlineRange {
  from: number;
  to: number;
  kind: InlineKind;
  /** Shared source extent for a link and its syntax markers (line-relative). */
  linkSource?: { from: number; to: number };
  /** Source URL for links, or the complete [[…]] source for wiki links. */
  href?: string;
}
