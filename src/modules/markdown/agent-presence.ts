import type { AgentActivityStatus } from "../agent-edit-activity";
import { agentPointerFor } from "../agent-pointer-settings";
import { getString } from "../../utils/locale";
import { updateAgentPointer } from "./agent-draft-display";

export function formatAgentStatus(status: AgentActivityStatus) {
  const phase = getString(
    status.state === "blocked" && status.kind
      ? `markdown-agent-blocked-${status.kind}`
      : `markdown-agent-${status.state}`,
  );
  return (
    [status.agent, phase, status.title, status.message]
      .filter(Boolean)
      .join(" · ") +
    (status.progress !== undefined ? ` (${status.progress}%)` : "")
  );
}

export function mountAgentPresence(
  before: HTMLElement,
  actions: {
    follow(): void;
    pause(): void;
    question(): void;
    dismiss(): void;
  },
) {
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
    before.ownerDocument.createElementNS(
      "http://www.w3.org/1999/xhtml",
      tag,
    ) as HTMLElementTagNameMap[K];
  const bar = element("div");
  bar.className = "zmd-agent-presence";
  bar.hidden = true;
  before.before(bar);
  const icon = element("span");
  icon.className = "zmd-agent-phase-icon";
  icon.setAttribute("aria-hidden", "true");
  const text = element("span");
  text.className = "zmd-agent-phase-text";
  text.setAttribute("role", "status");
  const progress = element("progress");
  progress.max = 100;
  progress.setAttribute("aria-hidden", "true");
  bar.append(icon, text, progress);
  function control(action: keyof typeof actions) {
    const button = element("button");
    button.type = "button";
    button.dataset.action = action;
    button.addEventListener("click", actions[action]);
    bar.append(button);
    return button;
  }
  const follow = control("follow"),
    pause = control("pause"),
    question = control("question"),
    dismiss = control("dismiss");
  question.textContent = getString("markdown-agent-view-question");
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", getString("markdown-agent-dismiss"));
  dismiss.title = getString("markdown-agent-dismiss");

  function render(
    status: AgentActivityStatus | null,
    hasDraft: boolean,
    following: boolean,
    paused: boolean,
    protectedInput: boolean,
  ) {
    bar.hidden = !status;
    if (!status) {
      icon.replaceChildren();
      return;
    }
    const { state } = status;
    bar.dataset.state = state;
    const terminal = state === "error" || state === "done";
    const summary = formatAgentStatus(status);
    if (text.textContent !== summary) text.textContent = summary;
    text.title = summary;
    if (state === "working")
      updateAgentPointer(icon, agentPointerFor(status.agent));
    else icon.textContent = state === "done" ? "✓" : "!";
    progress.hidden = status.progress === undefined;
    if (status.progress !== undefined) progress.value = status.progress;
    follow.hidden = state !== "working";
    follow.disabled = protectedInput;
    follow.setAttribute("aria-pressed", String(following));
    follow.textContent = getString(
      following ? "markdown-agent-stop-follow" : "markdown-agent-follow",
    );
    pause.hidden = state !== "working" || !hasDraft;
    pause.disabled = protectedInput;
    pause.textContent = getString(
      paused ? "markdown-agent-resume" : "markdown-agent-pause",
    );
    question.hidden = state !== "blocked" || status.kind !== "question";
    dismiss.hidden = !terminal;
  }
  return { render, dispose: () => bar.remove() };
}
