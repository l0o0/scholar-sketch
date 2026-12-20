const HTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_ROWS = 50;

export interface PaletteItem {
  id: string;
  label: string;
  /** Secondary text such as a note's kind or a shortcut. */
  detail?: string;
}

export interface PaletteOptions {
  title: string;
  placeholder: string;
  empty: string;
  /** Items for a query; called again (debounced) as the query changes. */
  items(query: string): PaletteItem[] | Promise<PaletteItem[]>;
  choose(item: PaletteItem): void;
}

/**
 * Score `query` as a case-insensitive subsequence of `text`; null if it is not
 * one. Contiguous runs and matches at word starts rank higher, so "ex pdf"
 * finds "Export PDF" ahead of looser matches.
 */
export function fuzzyScore(text: string, query: string): number | null {
  const needle = query.toLocaleLowerCase().replace(/\s+/g, "");
  if (!needle) return 0;
  const hay = text.toLocaleLowerCase();
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of needle) {
    const index = hay.indexOf(char, from);
    if (index < 0) return null;
    if (index === previous + 1) score += 3;
    if (index === 0 || /[\s\-_./#›]/.test(hay[index - 1])) score += 2;
    score -= Math.min(index - from, 4) * 0.1;
    previous = index;
    from = index + 1;
  }
  return score - hay.length * 0.01;
}

export function filterPaletteItems(
  items: readonly PaletteItem[],
  query: string,
): PaletteItem[] {
  if (!query.trim()) return items.slice(0, MAX_ROWS);
  return items
    .map((item, order) => ({
      item,
      order,
      score: fuzzyScore(item.label, query),
    }))
    .filter((entry) => entry.score !== null)
    .sort((a, b) => b.score! - a.score! || a.order - b.order)
    .slice(0, MAX_ROWS)
    .map((entry) => entry.item);
}

const openPalettes = new WeakMap<Document, () => void>();

/**
 * A modal picker shared by the quick switcher and command palette. Opening a
 * second palette in the same window replaces the first.
 */
export function showPalette(win: Window, options: PaletteOptions) {
  const doc = win.document;
  openPalettes.get(doc)?.();
  const element = <T extends HTMLElement>(tag: string, className: string) => {
    const node = doc.createElementNS(HTML_NS, tag) as T;
    node.className = className;
    return node;
  };
  const dialog = element<HTMLDialogElement>("dialog", "zmd-palette");
  dialog.setAttribute("aria-label", options.title);
  dialog.style.cssText =
    "width:min(560px,85vw);max-height:70vh;margin-top:12vh;padding:0;display:flex;flex-direction:column;background:Canvas;color:CanvasText;border:1px solid color-mix(in srgb,CanvasText 20%,Canvas);border-radius:10px;box-shadow:0 12px 40px #0004;font:13px/1.5 system-ui,sans-serif;overflow:hidden";
  const input = element<HTMLInputElement>("input", "zmd-palette-input");
  input.type = "search";
  input.placeholder = options.placeholder;
  input.setAttribute("aria-label", options.title);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-autocomplete", "list");
  input.style.cssText =
    "box-sizing:border-box;width:100%;padding:12px 14px;border:0;border-bottom:1px solid color-mix(in srgb,CanvasText 14%,Canvas);background:transparent;color:inherit;font:inherit;font-size:15px;outline:none";
  const list = element<HTMLElement>("div", "zmd-palette-list");
  list.setAttribute("role", "listbox");
  list.id = `zmd-palette-${Date.now().toString(36)}`;
  input.setAttribute("aria-controls", list.id);
  list.style.cssText = "overflow:auto;padding:4px 0";
  dialog.append(input, list);

  let items: PaletteItem[] = [];
  let active = 0;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const paint = () => {
    list.replaceChildren();
    if (!items.length) {
      const empty = element<HTMLElement>("div", "zmd-palette-empty");
      empty.textContent = options.empty;
      empty.style.cssText = "padding:10px 14px;color:GrayText";
      list.append(empty);
      input.removeAttribute("aria-activedescendant");
      return;
    }
    items.forEach((item, index) => {
      const row = element<HTMLElement>("div", "zmd-palette-item");
      row.id = `${list.id}-${index}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      row.dataset.index = String(index);
      row.style.cssText = `display:flex;gap:12px;align-items:baseline;padding:6px 14px;cursor:pointer;${index === active ? "background:SelectedItem;color:SelectedItemText" : ""}`;
      const label = element<HTMLElement>("span", "zmd-palette-label");
      label.textContent = item.label;
      label.style.cssText =
        "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      row.append(label);
      if (item.detail) {
        const detail = element<HTMLElement>("span", "zmd-palette-detail");
        detail.textContent = item.detail;
        detail.style.cssText = "flex:none;opacity:.7;font-size:12px";
        row.append(detail);
      }
      list.append(row);
    });
    input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
    list.children[active]?.scrollIntoView?.({ block: "nearest" });
  };
  const refresh = async () => {
    const token = ++sequence;
    let next: PaletteItem[];
    try {
      next = await options.items(input.value);
    } catch {
      next = [];
    }
    if (closed || token !== sequence) return;
    items = next.slice(0, MAX_ROWS);
    active = 0;
    paint();
  };
  const close = () => {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    openPalettes.delete(doc);
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    close();
    options.choose(item);
  };
  input.addEventListener("input", () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 80);
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!items.length) return;
      active =
        (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
        items.length;
      paint();
    } else if (event.key === "Enter") {
      event.preventDefault();
      // A pending query must settle before Enter picks from stale rows.
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
        void refresh().then(() => choose(active));
      } else choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  list.addEventListener("click", (event) => {
    const row = (event.target as Element).closest?.("[data-index]");
    if (row) choose(Number(row.getAttribute("data-index")));
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  openPalettes.set(doc, close);
  (doc.body ?? doc.documentElement).append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  input.focus();
  void refresh();
  return { close, refresh };
}
