import { getString } from "../../../utils/locale";
import type { ManuscriptCitation } from "./citations";

export function citedReferences(doc: Document, reveal: (href: string) => void) {
  const element = <K extends keyof HTMLElementTagNameMap>(name: K) =>
    doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      name,
    ) as HTMLElementTagNameMap[K];
  const details = element("details");
  const summary = element("summary");
  summary.textContent = getString("markdown-citations-heading");
  const list = element("ul");
  details.append(summary, list);
  details.hidden = true;
  function update(references: ManuscriptCitation[]) {
    details.hidden = !references.length;
    list.replaceChildren(
      ...references.map((c) => {
        const row = element("li");
        if (c.href) {
          const button = element("button");
          button.type = "button";
          button.textContent = [c.title, c.creators, c.year]
            .filter(Boolean)
            .join(" · ");
          const href = c.href;
          button.addEventListener("click", () => reveal(href));
          row.append(button);
        } else {
          row.className = "zmd-paper-reference-missing";
          row.textContent =
            getString("markdown-citations-missing") + " · " + c.id;
        }
        return row;
      }),
    );
  }
  return { details, update };
}
