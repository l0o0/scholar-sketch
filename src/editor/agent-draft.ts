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
  disposeAgentDraftCard,
  updateAgentDraftCard,
} from "../modules/markdown/agent-draft-display";
import { agentDraftDiff } from "../modules/markdown/agent-draft-diff";

// Live-preview cells own a native editable surface outside CodeMirror’s content DOM.
export const agentWidgetBusy = Facet.define<() => boolean>();
function widgetBusy(view: EditorView) {
  return view.state.facet(agentWidgetBusy).some((check) => check());
}
const setDraft = StateEffect.define<DecorationSet>();
export const agentDraftDecorations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (
      tr.docChanged ||
      (value.size &&
        tr.startState.facet(agentWidgetBusy).some((check) => check()))
    )
      return Decoration.none;
    for (const effect of tr.effects)
      if (effect.is(setDraft)) return effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

class DraftWidget extends WidgetType {
  readonly changes;
  constructor(readonly draft: EditorAgentDraft) {
    super();
    this.changes = agentDraftDiff(draft.quote, draft.text);
  }
  toDOM(view: EditorView) {
    return createAgentDraftCard(
      view.dom.ownerDocument,
      this.draft,
      this.changes,
    );
  }
  updateDOM(node: HTMLElement) {
    updateAgentDraftCard(node, this.draft, this.changes);
    return true;
  }
  destroy(node: HTMLElement) {
    disposeAgentDraftCard(node);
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
  const widget = new DraftWidget(draft);
  const row = Decoration.widget({
    widget,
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
            ...widget.changes.removed.map(({ from, to }) =>
              Decoration.mark({ class: "zmd-agent-removed" }).range(
                draft.from + from,
                draft.from + to,
              ),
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
    if (
      tr.docChanged ||
      (value.size &&
        tr.startState.facet(agentWidgetBusy).some((check) => check()))
    )
      return Decoration.none;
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
      const ranges = update.state.field(committedRanges);
      if (ranges === update.startState.field(committedRanges)) return;
      clearTimeout(this.timer);
      this.timer = undefined;
      if (!ranges.size) return;
      const view = update.view;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        if (!view.compositionStarted && !widgetBusy(view))
          view.dispatch({ effects: commitMark.of(Decoration.none) });
      }, 1500);
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);
export function clearAgentOverlays(view: EditorView) {
  const effects = [];
  if (view.state.field(agentDraftDecorations).size)
    effects.push(setDraft.of(Decoration.none));
  if (view.state.field(committedRanges).size)
    effects.push(commitMark.of(Decoration.none));
  if (effects.length) view.dispatch({ effects });
}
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
  private pressed?: { x: number; y: number };
  private dragging = false;
  active = false;
  constructor(readonly view: EditorView) {
    view.dom.addEventListener("pointerdown", this.start, true);
    const win = view.dom.ownerDocument.defaultView!;
    win.addEventListener("pointermove", this.move, true);
    win.addEventListener("pointerup", this.end, true);
    win.addEventListener("pointercancel", this.end, true);
    win.addEventListener("blur", this.end);
    this.refreshInput();
  }
  private start = (event: PointerEvent) => {
    this.stop();
    this.pressed = { x: event.clientX, y: event.clientY };
  };
  private move = (event: PointerEvent) => {
    if (
      this.pressed &&
      !this.dragging &&
      (this.pressed.x !== event.clientX || this.pressed.y !== event.clientY)
    ) {
      this.dragging = true;
      this.refreshInput();
    }
  };
  private end = () => {
    this.pressed = undefined;
    this.dragging = false;
    this.refreshInput();
  };
  refreshInput() {
    const active =
      this.dragging ||
      widgetBusy(this.view) ||
      this.view.state.selection.ranges.some((r) => !r.empty);
    if (active !== this.active) {
      this.active = active;
      if (active) this.stop();
      for (const notify of this.view.state.facet(reportAgentInput))
        notify(active);
    }
  }
  update(update: ViewUpdate) {
    if (update.docChanged) this.stop();
    this.refreshInput();
  }
  stop() {
    this.view.dom.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.target = undefined;
  }
  follow(position: number) {
    if (this.pressed || this.target === position) return;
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
      if (this.active || view.compositionStarted || widgetBusy(view)) {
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
    win.removeEventListener("pointermove", this.move, true);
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
