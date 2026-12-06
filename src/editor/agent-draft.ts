import { Facet, StateEffect, StateField, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  ViewPlugin,
  type ViewUpdate,
  type DecorationSet,
} from "@codemirror/view";
import type {
  EditorAgentDraft,
  EditorAgentRange,
} from "../modules/markdown/editor-protocol";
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

const commitMark = StateEffect.define<DecorationSet>();
const committedRanges = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects)
      if (effect.is(commitMark)) return effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
const expireCommittedRange = ViewPlugin.fromClass(
  class {
    timer?: ReturnType<typeof setTimeout>;
    update(update: ViewUpdate) {
      if (
        !update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(commitMark)),
        )
      )
        return;
      clearTimeout(this.timer);
      if (update.state.field(committedRanges).size)
        this.timer = setTimeout(
          () =>
            update.view.dispatch({ effects: commitMark.of(Decoration.none) }),
          1500,
        );
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);
export const agentCommittedDecorations = [
  committedRanges,
  expireCommittedRange,
];

// Selection geometry used by the translation popup is intentionally debounced.
// The presence guard follows the actual gesture, including a drag before mouseup.
export const reportAgentInput = Facet.define<(active: boolean) => void>();
class AgentNavigation {
  private frame = 0;
  private target?: number;
  pointer = false;
  active = false;
  constructor(readonly view: EditorView) {
    view.dom.addEventListener("pointerdown", this.start, true);
    const win = view.dom.ownerDocument.defaultView!;
    win.addEventListener("pointerup", this.end, true);
    win.addEventListener("pointercancel", this.end, true);
    win.addEventListener("blur", this.end);
    this.publish();
  }
  private start = () => {
    this.pointer = true;
    this.publish();
  };
  private end = () => {
    this.pointer = false;
    this.publish();
  };
  private publish() {
    const active =
      this.pointer || this.view.state.selection.ranges.some((r) => !r.empty);
    if (active !== this.active) {
      this.active = active;
      if (active) this.stop();
      for (const notify of this.view.state.facet(reportAgentInput))
        notify(active);
    }
  }
  update(update: ViewUpdate) {
    if (update.docChanged) this.stop();
    if (update.selectionSet || update.docChanged) this.publish();
  }
  stop() {
    this.view.dom.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.target = undefined;
  }
  follow(position: number) {
    if (this.target === position) return;
    this.stop();
    const { view } = this;
    const { scrollDOM } = view;
    const win = view.dom.ownerDocument.defaultView!;
    const rect = scrollDOM.getBoundingClientRect();
    const location = () => view.documentTop + view.lineBlockAt(position).top;
    const top = location();
    if (top >= rect.top && top < rect.bottom - view.defaultLineHeight) return;
    // Gecko interrupts native smooth scrolling when CodeMirror remeasures a
    // newly rendered viewport. Track the live document geometry for the tween.
    const start = scrollDOM.scrollTop,
      began = win.performance.now();
    const reduced = win.matchMedia("(prefers-reduced-motion: reduce)")?.matches;
    this.target = position;
    const step = (now: number) => {
      if (this.active || view.compositionStarted) {
        this.stop();
        return;
      }
      const fraction = reduced ? 1 : Math.min(1, (now - began) / 260);
      const destination =
        scrollDOM.scrollTop +
        location() -
        scrollDOM.getBoundingClientRect().top -
        scrollDOM.clientHeight / 3;
      scrollDOM.scrollTop =
        start + (destination - start) * (1 - (1 - fraction) ** 3);
      if (fraction < 1) this.frame = win.requestAnimationFrame(step);
      else {
        this.stop();
        // The final line height can change once the offscreen range is realized.
        view.dispatch({
          effects: EditorView.scrollIntoView(position, { y: "nearest" }),
        });
      }
    };
    this.frame = win.requestAnimationFrame(step);
  }
  destroy() {
    this.stop();
    this.view.dom.removeEventListener("pointerdown", this.start, true);
    const win = this.view.dom.ownerDocument.defaultView!;
    win.removeEventListener("pointerup", this.end, true);
    win.removeEventListener("pointercancel", this.end, true);
    win.removeEventListener("blur", this.end);
  }
}
export const agentNavigation = ViewPlugin.fromClass(AgentNavigation);
export function showAgentRange(
  view: EditorView,
  range: EditorAgentRange | null,
) {
  if (!range) {
    view.plugin(agentNavigation)?.stop();
    return;
  }
  if (
    range.to > view.state.doc.length ||
    view.compositionStarted ||
    view.plugin(agentNavigation)?.active ||
    view.state.selection.ranges.some((r) => !r.empty)
  )
    return;
  if (range.committed && range.from < range.to) {
    view.dispatch({
      effects: commitMark.of(
        Decoration.set([
          Decoration.mark({ class: "zmd-agent-updated" }).range(
            range.from,
            range.to,
          ),
        ]),
      ),
    });
  }
  if (range.follow) view.plugin(agentNavigation)?.follow(range.from);
}
