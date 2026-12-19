const HTML_NS = "http://www.w3.org/1999/xhtml";
/** Typing pauses this long before the side preview renders again. */
export const SPLIT_PREVIEW_DELAY = 300;

export interface SplitPreviewDependencies {
  read(): string;
  /** Renders `source` into the pane. */
  render(host: HTMLElement, source: string): Promise<void>;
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
    const source = deps.read();
    if (source === rendered) return;
    const current = ++generation;
    const scroll = element.scrollTop;
    await deps.render(element, source);
    if (disposed || current !== generation) return;
    rendered = source;
    element.scrollTop = scroll;
  };
  return {
    element,
    schedule() {
      if (disposed) return;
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
