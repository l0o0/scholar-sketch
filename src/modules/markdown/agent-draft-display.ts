import { createAgentPointer, type AgentPointer } from "../../agent-pointer";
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

export function createAgentDraftCard(doc: Document, draft: EditorAgentDraft) {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", "aside");
  node.className = "zmd-agent-draft";
  const label = doc.createElementNS(node.namespaceURI!, "span");
  label.className = "zmd-agent-draft-label";
  const text = doc.createElementNS(node.namespaceURI!, "span");
  text.className = "zmd-agent-draft-text";
  const caret = doc.createElementNS(node.namespaceURI!, "span");
  caret.className = "zmd-agent-draft-caret";
  caret.setAttribute("aria-hidden", "true");
  node.append(label, text, caret);
  updateAgentDraftCard(node, draft);
  return node as HTMLElement;
}

export function updateAgentDraftCard(node: Element, draft: EditorAgentDraft) {
  node.setAttribute("aria-label", draft.label);
  const label = node.firstElementChild!;
  if (label.textContent !== draft.label) label.textContent = draft.label;
  const text = label.nextElementSibling!;
  updateAgentPointer(node.lastElementChild!, draft.pointer);
  const previous = text.textContent ?? "";
  if (previous === draft.text) return;
  const prefix = draft.text.startsWith(previous) ? previous : "";
  const change = node.ownerDocument.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "span",
  );
  change.className = "zmd-agent-draft-change";
  change.textContent = draft.text.slice(prefix.length);
  text.replaceChildren(prefix, change);
}

export const markdownAgentDraftCss = `
.zmd-agent-draft {
  --draft-ink: var(--zmd-accent, light-dark(#395eca, #9bb7ff));
  box-sizing: border-box;
  margin-block: .45em .75em;
  border-inline-start: 2px solid var(--draft-ink);
  padding: .35em .8em .5em;
  padding-inline-end: max(.8em, 32px);
  padding-block-end: max(.5em, 22px);
  border-radius: 0 5px 5px 0;
  background: color-mix(in srgb, var(--draft-ink) 9%, transparent);
  color: inherit;
  max-block-size: 12em;
  overflow: auto;
  overflow-wrap: anywhere;
}
.zmd-agent-draft-label {
  display: block;
  font: 600 11px/1.6 system-ui, sans-serif;
  color: var(--draft-ink);
}
.zmd-agent-draft-text { white-space: pre-wrap; }
.zmd-agent-draft-caret {
  display: inline-block;
  position: relative;
  pointer-events: none;
  user-select: none;
  width: 2px;
  height: .95em;
  margin-inline-start: 2px;
  vertical-align: -.1em;
  background: var(--draft-ink);
}
.zmd-agent-draft-caret > svg {
  position: absolute;
  inset-inline-start: 2px;
  top: .3em;
  width: 28px;
  height: 28px;
  max-width: none;
}
.zmd-agent-range {
  background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 17%, transparent);
}
.zmd-agent-updated { background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 22%, transparent); }
@media (prefers-reduced-motion: no-preference) {
  .zmd-agent-updated { animation: zmd-agent-commit 1.5s ease-out forwards; }
  @keyframes zmd-agent-commit { 30% { background-color: color-mix(in srgb, var(--zmd-accent, #7398ff) 22%, transparent); } to { background-color: transparent; } }
  .zmd-agent-draft { animation: zmd-agent-arrive 180ms ease-out; }
  .zmd-agent-draft-change { animation: zmd-agent-ink 650ms ease-out; }
  @keyframes zmd-agent-ink {
    from { background-color: color-mix(in srgb, var(--draft-ink) 25%, transparent); }
    to { background-color: transparent; }
  }
  @keyframes zmd-agent-arrive { from { opacity: .35; } to { opacity: 1; } }
}
`;
