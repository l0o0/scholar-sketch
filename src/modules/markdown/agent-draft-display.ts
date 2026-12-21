import { createAgentPointer, type AgentPointer } from "../../agent-pointer";
import { lastDraftEdit, type agentDraftDiff } from "./agent-draft-diff";
import type { EditorAgentDraft } from "./editor-protocol";

export function updateAgentPointer(slot: Element, pointer?: AgentPointer) {
  if (!pointer || pointer === "none") {
    if (slot.hasChildNodes()) slot.replaceChildren();
  } else if (
    slot.firstElementChild?.getAttribute("data-agent-pointer") !== pointer
  ) {
    slot.replaceChildren(createAgentPointer(slot.ownerDocument, pointer));
  }
}

const html = "http://www.w3.org/1999/xhtml";
const displayed = new WeakMap<
  Element,
  { observer: ResizeObserver; draft?: EditorAgentDraft }
>();

export function disposeAgentDraftCard(node: HTMLElement) {
  displayed.get(node)?.observer.disconnect();
  displayed.delete(node);
}

function positionPointer(caret: HTMLElement) {
  // Leave the next line readable. For edits above the last line, put the
  // icon in the margin of the edited line, retaining the exact inline bar.
  const text = caret.parentElement!;
  const nextLine =
    text.clientHeight > caret.offsetTop + caret.offsetHeight * 1.5;
  caret.toggleAttribute("data-gutter", nextLine);
}

export function createAgentDraftCard(
  doc: Document,
  draft: EditorAgentDraft,
  changes: ReturnType<typeof agentDraftDiff>,
) {
  const node = doc.createElementNS(html, "aside");
  node.className = "zmd-agent-draft";
  const label = doc.createElementNS(html, "span");
  label.className = "zmd-agent-draft-label";
  const text = doc.createElementNS(html, "span");
  text.className = "zmd-agent-draft-text";
  const caret = doc.createElementNS(html, "span");
  caret.className = "zmd-agent-draft-caret";
  caret.setAttribute("aria-hidden", "true");
  text.append(caret);
  node.append(label, text);
  const observer = new doc.defaultView!.ResizeObserver(() =>
    positionPointer(caret),
  );
  observer.observe(text);
  displayed.set(node, { observer });
  updateAgentDraftCard(node, draft, changes);
  return node;
}

export function updateAgentDraftCard(
  node: Element,
  draft: EditorAgentDraft,
  changes: ReturnType<typeof agentDraftDiff>,
) {
  node.setAttribute("aria-label", draft.label);
  const label = node.firstElementChild!;
  if (label.textContent !== draft.label) label.textContent = draft.label;
  const text = label.nextElementSibling!;
  const caret = text.querySelector<HTMLElement>(".zmd-agent-draft-caret")!;
  updateAgentPointer(caret, draft.pointer);
  const state = displayed.get(node)!;
  const previous = state.draft;
  state.draft = draft;
  const sameTarget =
    previous &&
    previous.from === draft.from &&
    previous.quote === draft.quote &&
    previous.label === draft.label;
  if (sameTarget && previous.text === draft.text) return;

  const doc = node.ownerDocument;
  const { added, end } = changes;
  // Highlight against the saved text, but land at the most recent edit, even
  // when a later part of the paragraph still differs from the saved version.
  const latest = sameTarget ? lastDraftEdit(previous.text, draft.text) : null;
  const at = latest?.to ?? end;
  const pointer = caret.firstElementChild;
  const origin =
    sameTarget &&
    pointer?.animate &&
    node.isConnected &&
    doc.defaultView!.matchMedia("(prefers-reduced-motion: no-preference)")
      ?.matches
      ? pointer.getBoundingClientRect()
      : null;
  const content = doc.createDocumentFragment();
  function append(from: number, to: number, inserted: boolean) {
    if (from === to) return;
    if (from < at && at < to) {
      append(from, at, inserted);
      append(at, to, inserted);
      return;
    }
    const part = draft.text.slice(from, to);
    if (!inserted) content.append(part);
    else {
      const ins = doc.createElementNS(html, "ins");
      ins.textContent = part;
      if (latest && to === at && latest.from < to) {
        const highlight = doc.createElementNS(html, "span");
        highlight.className = "zmd-agent-draft-change";
        const start = Math.max(from, latest.from);
        highlight.textContent = draft.text.slice(start, to);
        ins.replaceChildren(draft.text.slice(from, start), highlight);
      }
      content.append(ins);
    }
    if (at === to) content.append(caret);
  }
  if (!draft.text && draft.quote) {
    const del = doc.createElementNS(html, "del");
    del.textContent = draft.quote;
    content.append(del);
  }
  if (!at) content.append(caret);
  let offset = 0;
  for (const { from, to } of added) {
    append(offset, from, false);
    append(from, to, true);
    offset = to;
  }
  append(offset, draft.text.length, false);
  text.replaceChildren(content);
  if (node.isConnected) positionPointer(caret);
  if (pointer && origin) {
    const target = pointer.getBoundingClientRect();
    pointer.animate(
      [
        {
          transform: `translate(${origin.x - target.x}px,${origin.y - target.y}px)`,
        },
        { transform: "none" },
      ],
      { duration: 180, easing: "cubic-bezier(.2,.75,.25,1)" },
    );
  }
}

export const markdownAgentDraftCss = `
.zmd-agent-draft {
  --draft-ink: var(--zmd-accent, light-dark(#395eca, #9bb7ff));
  box-sizing: border-box;
  margin-block: .55em .85em;
  padding: .52em .9em .62em;
  border: 1px solid color-mix(in srgb, var(--draft-ink) 19%, transparent);
  border-inline-start: 3px solid var(--draft-ink);
  border-radius: 5px 10px 10px 5px;
  background: color-mix(in srgb, var(--draft-ink) 5%, transparent);
  color: inherit;
  line-height: 1.7;
  text-align: start;
  max-block-size: 12em;
  overflow: auto;
  overflow-wrap: anywhere;
}
.zmd-agent-draft:has(.zmd-agent-draft-caret > svg) {
  padding-inline-end: 34px;
  padding-block-end: 30px;
}
.zmd-agent-draft-label {
  display: block;
  margin-block-end: .25em;
  font: 600 12px/1.5 system-ui, sans-serif;
  color: var(--draft-ink);
}
.zmd-agent-draft-text { display: block; position: relative; white-space: pre-wrap; }
.zmd-agent-draft-text ins {
  color: inherit;
  border-radius: 3px;
  background-color: color-mix(in srgb, var(--draft-ink) 14%, transparent);
  text-decoration: underline color-mix(in srgb, var(--draft-ink) 70%, transparent);
  text-underline-offset: .22em;
}
.zmd-agent-removed, .zmd-agent-draft-text del {
  border-radius: 3px;
  background-color: color-mix(in srgb, #e26454 13%, transparent);
  text-decoration: line-through light-dark(#b84439, #fb998f);
}
::highlight(zmd-agent-removed) {
  background-color: color-mix(in srgb, #e26454 13%, transparent);
  text-decoration: line-through light-dark(#b84439, #fb998f);
}
.zmd-agent-draft-caret {
  display: inline-block;
  pointer-events: none;
  user-select: none;
  width: 0;
  height: 1.12em;
  vertical-align: -.16em;
  border-inline-start: 2px solid var(--draft-ink);
  margin-inline: -1px;
}
.zmd-agent-draft-caret > svg {
  position: absolute;
  top: calc(100% - .2em);
  width: 28px;
  height: 28px;
  max-width: none;
}
.zmd-agent-draft-caret[data-gutter] > svg {
  top: auto;
  inset-inline-end: -31px;
  margin-block-start: -.25em;
}
.zmd-agent-range {
  background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 6%, transparent);
}
.zmd-agent-updated { background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 22%, transparent); }
@media (prefers-reduced-motion: no-preference) {
  .zmd-agent-updated { animation: zmd-agent-commit 1.5s ease-out forwards; }
  @keyframes zmd-agent-commit { 30% { background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 22%, transparent); } to { background-color: transparent; } }
  .zmd-agent-draft { animation: zmd-agent-arrive 180ms ease-out; }
  .zmd-agent-draft-change { animation: zmd-agent-ink 650ms ease-out; }
  @keyframes zmd-agent-ink {
    from { background-color: color-mix(in srgb, var(--draft-ink) 32%, transparent); }
    to { background-color: transparent; }
  }
  @keyframes zmd-agent-arrive { from { opacity: .35; } to { opacity: 1; } }
}
`;
