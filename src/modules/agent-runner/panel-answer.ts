import MarkdownIt from "markdown-it";
import { mountRenderedMarkdown } from "../markdown/preview-dom";

// Model output is untrusted. Keep links and image syntax as visible text,
// without creating navigation targets or fetching any resources in chrome.
const markdown = new MarkdownIt({ html: false, breaks: true }).disable([
  "link",
  "image",
  "autolink",
  "reference",
]);

/** Batch streaming snapshots. Completion and cancellation always render immediately. */
export function taskAnswer(output: HTMLElement, thread: HTMLElement) {
  const win = output.ownerDocument.defaultView!;
  let timer: number | undefined;
  let rendered = "";
  let latest = "";
  function cancel() {
    if (timer !== undefined) win.clearTimeout(timer);
    timer = undefined;
  }
  function paint() {
    timer = undefined;
    if (rendered === latest) return;
    // A short progress update may be replaced by a full answer in one frame.
    // Only follow the tail once the reader has actually scrolled to it.
    const follow =
      thread.scrollTop > 0 &&
      thread.scrollHeight - thread.clientHeight - thread.scrollTop < 12 &&
      latest.startsWith(rendered);
    if (latest) mountRenderedMarkdown(output, markdown.render(latest));
    else output.replaceChildren();
    rendered = latest;
    if (follow) thread.scrollTop = thread.scrollHeight;
  }
  return {
    update(value: string, streaming: boolean) {
      latest = value;
      if (!streaming || !value || !rendered) {
        cancel();
        paint();
      } else if (rendered !== latest && timer === undefined)
        timer = win.setTimeout(paint, 80);
    },
    dispose: cancel,
  };
}
