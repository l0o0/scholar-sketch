import { createSuggestionDiff } from "./suggestion-diff";
import { StateEffect, StateField, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type {
  EditorSuggestionAction,
  EditorSuggestionRange,
} from "../modules/markdown/editor-protocol";

const show = StateEffect.define<DecorationSet>();

export const suggestionDecorations = [
  StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(show)) return effect.value;
      }
      // A fresh host snapshot must confirm the original text before actions
      // become available again. Never keep actionable widgets on edited text.
      return transaction.docChanged ? Decoration.none : value;
    },
    provide: (field) => EditorView.decorations.from(field),
  }),
  EditorView.baseTheme({
    ".zmd-suggestion-range": {
      backgroundColor: "color-mix(in srgb, #5481e4 18%, transparent)",
      textDecoration: "underline dotted #5481e4",
    },
    ".zmd-suggestion-widget": {
      fontFamily: "system-ui",
      fontSize: "0.9em",
      margin: "4px 0 8px",
      borderInlineStart: "2px solid #5481e4",
      padding: "4px 8px",
    },
    ".zmd-suggestion-widget summary": { cursor: "pointer" },
    ".zmd-suggestion-widget section": { marginBlock: "6px" },
    ".zmd-suggestion-widget button": { marginInlineEnd: "6px" },
    ".zmd-suggestion-diff": {
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
    },
    ".zmd-suggestion-diff del": {
      backgroundColor: "color-mix(in srgb, #d54242 20%, transparent)",
    },
    ".zmd-suggestion-diff ins": {
      backgroundColor: "color-mix(in srgb, #38945a 22%, transparent)",
    },
    ".zmd-suggestion-warning": { color: "light-dark(#9f1414, #ff9e9e)" },
  }),
];

class SuggestionWidget extends WidgetType {
  constructor(
    private readonly range: EditorSuggestionRange,
    private readonly act: (action: EditorSuggestionAction) => void,
  ) {
    super();
  }

  toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const range = this.range;
    const root = doc.createElement("details");
    root.className = "zmd-suggestion-widget";
    const summary = doc.createElement("summary");
    summary.textContent = range.label;
    root.append(summary);
    for (const candidate of range.candidates) {
      const section = doc.createElement("section");
      const reason = doc.createElement("p");
      reason.textContent = candidate.reason;
      section.append(
        createSuggestionDiff(doc, range.before, candidate.replacement),
        reason,
      );
      if (candidate.warning) {
        const warning = doc.createElement("p");
        warning.className = "zmd-suggestion-warning";
        warning.textContent = candidate.warning;
        section.append(warning);
      }
      if (range.editable) {
        for (const action of ["accept", "reject"] as const) {
          const button = doc.createElement("button");
          button.type = "button";
          button.textContent =
            action === "accept" ? range.acceptLabel : range.rejectLabel;
          if (action === "accept" && candidate.warning)
            button.setAttribute("aria-description", candidate.warning);
          button.addEventListener("click", () =>
            this.act({
              action,
              suggestionID: range.id,
              candidateID: candidate.id,
            }),
          );
          section.append(button);
        }
      }
      root.append(section);
    }
    return root;
  }
}

export function showSuggestions(
  doc: Text,
  ranges: EditorSuggestionRange[],
  act: (action: EditorSuggestionAction) => void,
) {
  return show.of(
    Decoration.set(
      ranges.flatMap((range) => {
        const { from, to, before } = range;
        if (to > doc.length || doc.sliceString(from, to) !== before) return [];
        const afterLine = doc.lineAt(to > from ? to - 1 : to).to;
        const widget = Decoration.widget({
          widget: new SuggestionWidget(range, act),
          side: 1,
          block: true,
        }).range(afterLine);
        if (from === to) return [widget];
        return [
          Decoration.mark({ class: "zmd-suggestion-range" }).range(from, to),
          widget,
        ];
      }),
      true,
    ),
  );
}
