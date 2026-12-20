import type { RenderedMarkdown } from "./async-render";

const HTML_NS = "http://www.w3.org/1999/xhtml";
/** Typing pauses this long before the side preview renders again. */
export const SPLIT_PREVIEW_DELAY = 300;

export interface SplitPreviewDependencies {
  read(): string;
  render(source: string): Promise<RenderedMarkdown>;
  mount(host: HTMLElement, rendered: RenderedMarkdown, source: string): void;
  showError(host: HTMLElement, error: unknown): void;
  /** Handles clicks inside the pane, like read-only preview. */
  click(host: HTMLElement, event: MouseEvent): void;
  label: string;
}

export interface SplitPreview {
  element: HTMLElement;
  /** Re-renders after typing pauses. */
  schedule(): void;
  /** Renders now. */
  refresh(): Promise<void>;
  dispose(): void;
}

/**
 * A rendered preview beside the editor. It lives inside the editor host, so
 * it is hidden with the editor in reading mode, and re-renders after edits
 * while keeping its scroll position.
 */
export function createSplitPreview(
  host: HTMLElement,
  deps: SplitPreviewDependencies,
): SplitPreview {
  const win = host.ownerDocument.defaultView!;
  const element = host.ownerDocument.createElementNS(
    HTML_NS,
    "div",
  ) as HTMLElement;
  element.className = "zotero-markdown-split-preview";
  element.setAttribute("role", "region");
  element.setAttribute("aria-label", deps.label);
  element.tabIndex = 0;
  host.classList.add("is-split");
  host.append(element);
  const onClick = (event: Event) => deps.click(element, event as MouseEvent);
  element.addEventListener("click", onClick);

  let timer: number | undefined;
  let generation = 0;
  let disposed = false;
  let rendered: string | undefined;
  const refresh = async () => {
    if (disposed || !element.isConnected) return;
    win.clearTimeout(timer);
    // Undo can restore the mounted source while a newer request is pending.
    const current = ++generation;
    const source = deps.read();
    if (source === rendered) return;
    const isCurrent = () =>
      !disposed &&
      current === generation &&
      element.isConnected &&
      deps.read() === source;
    try {
      const result = await deps.render(source);
      if (!isCurrent()) return;
      const scroll = element.scrollTop;
      deps.mount(element, result, source);
      rendered = source;
      element.scrollTop = scroll;
    } catch (error) {
      if (!isCurrent()) return;
      rendered = undefined;
      deps.showError(element, error);
    }
  };
  return {
    element,
    schedule() {
      if (disposed) return;
      generation++;
      win.clearTimeout(timer);
      timer = win.setTimeout(() => void refresh(), SPLIT_PREVIEW_DELAY);
    },
    refresh,
    dispose() {
      disposed = true;
      win.clearTimeout(timer);
      element.removeEventListener("click", onClick);
      element.remove();
      host.classList.remove("is-split");
    },
  };
}
