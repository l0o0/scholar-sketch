import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { EditorPaperCitation } from "../modules/markdown/editor-protocol";

const setMarks = StateEffect.define<DecorationSet>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setMarks)) return effect.value;
    return value.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});
export const paperCitationDecorations = [
  marks,
  EditorView.baseTheme({
    ".zmd-paper-cited": {
      textDecoration: "underline dotted",
      textUnderlineOffset: "3px",
    },
    ".zmd-paper-missing": {
      color: "#ae2828",
      textDecoration: "underline wavy",
      textUnderlineOffset: "3px",
    },
    "&dark .zmd-paper-missing": { color: "#ffabab" },
  }),
];

export function showPaperCitations(
  view: EditorView,
  citations: EditorPaperCitation[],
  missing: string,
) {
  const ranges = citations.flatMap(({ id, from, to, href }) => {
    if (
      to > view.state.doc.length ||
      view.state.sliceDoc(from, to) !== "@" + id
    )
      return [];
    return [
      Decoration.mark({
        class: href ? "zmd-paper-cited" : "zmd-paper-missing",
        attributes: href
          ? {}
          : { title: missing, "aria-label": missing + " " + id },
        href,
        id,
      }).range(from, to),
    ];
  });
  view.dispatch({ effects: setMarks.of(Decoration.set(ranges, true)) });
}

type CitationLink = { href: string; from: number; to: number };

export function paperLinkAt(
  state: EditorState,
  at: number,
): CitationLink | null {
  let result: CitationLink | null = null;
  state.field(marks, false)?.between(at, at, (from, to, mark) => {
    if (
      from <= at &&
      at < to &&
      mark.spec.href &&
      state.sliceDoc(from, to) === "@" + mark.spec.id
    )
      result = { from, to, href: mark.spec.href };
  });
  return result;
}
