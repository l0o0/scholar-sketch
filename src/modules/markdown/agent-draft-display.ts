import type { EditorAgentDraft } from "./editor-protocol";

export function createAgentDraftCard(doc: Document, draft: EditorAgentDraft) {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", "aside");
  node.className = "zmd-agent-draft";
  const label = doc.createElementNS(node.namespaceURI!, "span");
  label.className = "zmd-agent-draft-label";
  const text = doc.createElementNS(node.namespaceURI!, "span");
  text.className = "zmd-agent-draft-text";
  node.append(label, text);
  updateAgentDraftCard(node, draft);
  return node as HTMLElement;
}

export function updateAgentDraftCard(node: Element, draft: EditorAgentDraft) {
  node.setAttribute("aria-label", draft.label);
  const label = node.firstElementChild!;
  if (label.textContent !== draft.label) label.textContent = draft.label;
  const text = node.lastElementChild!;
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
.zmd-agent-draft-text::after {
  content: "";
  display: inline-block;
  width: 2px;
  height: .95em;
  margin-inline-start: 2px;
  vertical-align: -.1em;
  background: var(--draft-ink);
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
