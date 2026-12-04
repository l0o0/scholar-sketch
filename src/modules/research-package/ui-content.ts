export function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  if (text !== undefined) node.textContent = text;
  return node as HTMLElementTagNameMap[K];
}

export function button(doc: Document, text: string, action: () => void) {
  const node = element(doc, "button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
