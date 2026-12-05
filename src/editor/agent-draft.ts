import { StateEffect, StateField, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import type { EditorAgentDraft } from "../modules/markdown/editor-protocol";
import {
  createAgentDraftCard,
  updateAgentDraftCard,
} from "../modules/markdown/agent-draft-display";

const setDraft = StateEffect.define<DecorationSet>();
export const agentDraftDecorations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects)
      if (effect.is(setDraft)) return effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

class DraftWidget extends WidgetType {
  constructor(readonly draft: EditorAgentDraft) {
    super();
  }
  toDOM(view: EditorView) {
    return createAgentDraftCard(view.dom.ownerDocument, this.draft);
  }
  updateDOM(node: HTMLElement) {
    updateAgentDraftCard(node, this.draft);
    return true;
  }
}

export function showAgentDraft(doc: Text, draft: EditorAgentDraft | null) {
  if (
    !draft ||
    draft.to > doc.length ||
    doc.sliceString(draft.from, draft.to) !== draft.quote
  ) {
    return setDraft.of(Decoration.none);
  }
  const line = doc.lineAt(draft.to > draft.from ? draft.to - 1 : draft.from);
  const row = Decoration.widget({
    widget: new DraftWidget(draft),
    side: 1,
    block: true,
  }).range(line.to);
  return setDraft.of(
    Decoration.set(
      draft.from === draft.to
        ? [row]
        : [
            Decoration.mark({ class: "zmd-agent-range" }).range(
              draft.from,
              draft.to,
            ),
            row,
          ],
      true,
    ),
  );
}
