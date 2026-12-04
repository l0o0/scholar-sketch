import { getString } from "../../utils/locale";
import { mountBacklinksSidebar } from "./backlinks";
import { iconLink, iconReview } from "./icons";

/** One panel and one selected tab per open Markdown surface. */
export function mountDocumentSidebar(
  root: HTMLElement,
  sidebar: HTMLElement,
  toggle: HTMLButtonElement,
  onLayoutChange: () => void,
  onReviewShown: () => void,
) {
  const doc = sidebar.ownerDocument;
  const html = "http://www.w3.org/1999/xhtml";
  const tabs = doc.createElementNS(html, "div") as HTMLElement;
  tabs.className = "zmd-document-sidebar-tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", getString("markdown-document-sidebar"));
  sidebar.append(tabs);

  function createTab(name: string, label: string, icon: string) {
    const tab = doc.createElementNS(html, "button") as HTMLButtonElement;
    const panel = doc.createElementNS(html, "section") as HTMLElement;
    tab.type = "button";
    tab.className = `zmd-${name}-tab`;
    tab.id = `${sidebar.id}-${name}-tab`;
    panel.id = `${sidebar.id}-${name}-panel`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    tab.innerHTML = icon;
    tab.append(doc.createTextNode(label));
    panel.className = `zmd-${name}-sidebar`;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    panel.hidden = true;
    tabs.append(tab);
    sidebar.append(panel);
    return { tab, panel };
  }

  const references = createTab(
    "references",
    getString("note-references-title"),
    iconLink(),
  );
  const review = createTab(
    "review",
    getString("markdown-review-title"),
    iconReview(),
  );
  const pages = [references, review];
  let selected = references;
  let visible = false;

  function select(next: typeof references) {
    const changed = selected !== next;
    selected = next;
    for (const page of pages) {
      const active = page === selected;
      page.tab.setAttribute("aria-selected", String(active));
      page.tab.tabIndex = active ? 0 : -1;
      page.panel.hidden = !active;
    }
    if (changed && visible && selected === review) onReviewShown();
  }
  select(references);

  const layout = mountBacklinksSidebar(
    root,
    sidebar,
    toggle,
    onLayoutChange,
    (shown) => {
      visible = shown;
      if (shown && selected === review) onReviewShown();
    },
  );

  for (const page of pages) {
    page.tab.onclick = () => select(page);
    page.tab.onkeydown = (event) => {
      let target;
      switch (event.key) {
        case "Home":
          target = references;
          break;
        case "End":
          target = review;
          break;
        case "ArrowLeft":
        case "ArrowRight":
          target = page === references ? review : references;
          break;
        default:
          return;
      }
      event.preventDefault();
      select(target);
      target.tab.focus();
    };
  }
  return {
    referencesPanel: references.panel,
    reviewTab: review.tab,
    reviewPanel: review.panel,
    openReview() {
      select(review);
      if (!visible) layout.open();
    },
    dispose() {
      layout.dispose();
      for (const { tab, panel } of pages) {
        tab.onclick = null;
        tab.onkeydown = null;
        panel.remove();
      }
      tabs.remove();
    },
  };
}
