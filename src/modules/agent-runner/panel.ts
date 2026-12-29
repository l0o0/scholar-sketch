import { createAgentPointer } from "../../agent-pointer";
import { getString } from "../../utils/locale";
import { agentPointerFor } from "../agent-pointer-settings";
import { button, element } from "../research-package/ui-content";
import { taskIcon } from "./panel-icons";
import { taskAnswer } from "./panel-answer";
import { panelStyle } from "./panel-style";
import type { AgentChoice, AgentPanelController, AgentState } from "./types";

type Task = Exclude<AgentState, { phase: "idle" }>;

function progress({ phase, tool }: Task) {
  switch (phase) {
    case "starting":
      return getString("agent-task-starting");
    case "stopping":
      return getString("agent-task-stopping");
    case "stopped":
      return getString("agent-task-stopped");
    case "failed":
      return getString("agent-task-failed");
    case "completed":
      return getString("markdown-agent-done");
    case "running":
      if (tool?.endsWith("_preview")) return getString("agent-task-preview");
      if (tool && /_(edit|update|create)$/.test(tool))
        return getString("agent-task-submit");
      if (tool && /_(read|list|selection|questions)$/.test(tool))
        return getString("agent-task-read");
      return getString("agent-task-running");
  }
}

function documentName(choice: AgentChoice) {
  return `${choice.title} · ${choice.grantName}`;
}

/** The panel only observes runs. The controller owns the task across views. */
export function mountAgentPanel(
  doc: Document,
  controller: AgentPanelController,
  initialURI: string | undefined,
  onClose: () => void,
): () => void {
  const previous = doc.activeElement;
  const root = element(doc, "aside");
  root.className = "ss-agent-task";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", getString("agent-task-title"));
  const header = element(doc, "header");
  const identity = element(doc, "div");
  identity.className = "ss-task-identity";
  const chooser = element(doc, "div");
  chooser.className = "ss-task-chooser";
  const executor = element(doc, "select");
  executor.className = "ss-task-executor";
  executor.setAttribute("aria-label", getString("agent-task-executor"));
  for (const name of controller.executorNames) {
    const option = element(doc, "option", name);
    option.value = name;
    executor.append(option);
  }
  chooser.append(executor, taskIcon(doc, "down"));
  const activeAgent = element(doc, "strong");
  identity.append(chooser, activeAgent);
  const status = element(doc, "span");
  status.setAttribute("role", "status");
  status.tabIndex = -1;
  const close = button(doc, "", onClose);
  close.className = "ss-task-icon-button";
  close.append(taskIcon(doc, "close"));
  close.title = getString("modal-close");
  close.setAttribute("aria-label", close.title);
  header.append(identity, status, close);

  const setup = element(doc, "section");
  setup.className = "ss-task-setup";
  const row = element(doc, "div");
  row.className = "ss-task-row";
  const select = element(doc, "select");
  select.className = "ss-task-target";
  select.setAttribute("aria-label", getString("agent-task-target"));
  const targetField = element(doc, "div");
  targetField.className = "ss-task-field";
  const targetName = element(doc, "span");
  const grantName = element(doc, "small");
  targetField.append(
    taskIcon(doc, "document"),
    targetName,
    grantName,
    taskIcon(doc, "down"),
    select,
  );
  const refresh = button(doc, "", () => void loadTargets());
  refresh.className = "ss-task-icon-button";
  refresh.append(taskIcon(doc, "refresh"));
  refresh.title = getString("agent-task-refresh");
  refresh.setAttribute("aria-label", refresh.title);
  row.append(targetField, refresh);
  const hint = element(doc, "small");
  hint.setAttribute("role", "status");
  const details = element(doc, "details");
  const path = element(doc, "input");
  path.type = "text";
  path.spellcheck = false;
  const pathLabel = element(doc, "summary");
  pathLabel.append(taskIcon(doc, "settings"));
  const pathField = element(doc, "label");
  const pathText = element(doc, "span");
  pathField.append(pathText, path);
  details.append(pathLabel, pathField);
  const prompt = element(doc, "textarea");
  prompt.rows = 3;
  prompt.placeholder = getString("agent-task-prompt");
  prompt.setAttribute("aria-label", prompt.placeholder);
  const notice = element(doc, "small");
  notice.className = "ss-task-notice";
  const composer = element(doc, "div");
  composer.className = "ss-task-composer";
  const actions = element(doc, "footer");
  const permission = element(doc, "label");
  const write = element(doc, "input");
  write.type = "checkbox";
  permission.append(write, getString("agent-task-write"));
  const start = button(doc, getString("agent-task-run"), () => {
    const target = selected();
    if (!start.disabled && target)
      controller.start({
        executorName: executor.value,
        ...(!details.hidden && { path: path.value.trim() }),
        target,
        prompt: prompt.value.trim(),
        write: target.writable && write.checked,
      });
  });
  start.className = "ss-task-primary";
  start.append(taskIcon(doc, "send"));
  actions.append(permission, start);
  composer.append(prompt, actions);
  setup.append(details, row, hint, composer, notice);

  const monitor = element(doc, "section");
  monitor.className = "ss-task-monitor";
  const scope = element(doc, "div");
  scope.className = "ss-task-scope";
  const context = element(doc, "strong");
  const access = element(doc, "small");
  scope.append(taskIcon(doc, "document"), context, access);
  const thread = element(doc, "div");
  thread.className = "ss-task-thread";
  thread.tabIndex = 0;
  const requestCard = element(doc, "div");
  requestCard.className = "ss-task-request";
  const instruction = element(doc, "div");
  const additions = element(doc, "div");
  requestCard.append(instruction, additions);
  const output = element(doc, "div");
  output.className = "ss-task-output";
  const answer = taskAnswer(output, thread);
  const receipt = element(doc, "small");
  receipt.setAttribute("role", "status");
  receipt.className = "ss-task-receipt";
  const error = element(doc, "small");
  error.setAttribute("role", "alert");
  const followup = element(doc, "textarea");
  followup.rows = 1;
  followup.placeholder = getString("agent-task-steer");
  followup.setAttribute("aria-label", followup.placeholder);
  const controls = element(doc, "footer");
  const reply = element(doc, "div");
  reply.className = "ss-task-reply";
  const stop = button(doc, getString("agent-task-stop"), () =>
    controller.stop(),
  );
  const send = button(doc, getString("agent-task-send"), () => void steer());
  const again = button(doc, getString("agent-task-new"), () =>
    compose(current),
  );
  stop.prepend(taskIcon(doc, "stop"));
  stop.className = "ss-task-stop";
  send.className = "ss-task-primary ss-task-icon-button";
  send.title = getString("agent-task-send");
  send.setAttribute("aria-label", send.title);
  send.replaceChildren(taskIcon(doc, "send"));
  again.className = "ss-task-primary";
  again.prepend(taskIcon(doc, "add"));
  const copyLabel = getString("agent-task-copy");
  const copy = button(doc, copyLabel, () => {
    if (current?.phase !== "completed" || !current.text) return;
    try {
      new ztoolkit.Clipboard().addText(current.text, "text/unicode").copy();
      copy.replaceChildren(
        taskIcon(doc, "check"),
        getString("agent-task-copied"),
      );
      error.hidden = true;
    } catch {
      copy.replaceChildren(taskIcon(doc, "copy"), copyLabel);
      error.textContent = getString("mcp-prefs-copy-failed");
      error.hidden = false;
    }
  });
  copy.prepend(taskIcon(doc, "copy"));
  copy.setAttribute("aria-live", "polite");
  reply.append(followup, send);
  controls.append(stop, reply, copy, again);
  thread.append(requestCard, output, receipt);
  monitor.append(scope, thread, error, controls);
  root.append(element(doc, "style", panelStyle), header, setup, monitor);

  let current: Task | undefined;
  let targets: AgentChoice[] = [];
  let preferredTarget: AgentChoice | undefined;
  const pathDrafts = new Map<string, string>();
  let sending = false;
  let disposed = false;
  let generation = 0;

  function showAgent(agent: string, editable: boolean) {
    executor.value = agent;
    executor.hidden = !editable || controller.executorNames.length < 2;
    chooser.hidden = executor.hidden;
    activeAgent.hidden = !executor.hidden;
    activeAgent.textContent = agent;
    identity.querySelector("[data-agent-pointer]")?.remove();
    const pointer = agentPointerFor(agent);
    if (pointer !== "none") identity.prepend(createAgentPointer(doc, pointer));
    const args = { agent };
    pathText.textContent = getString("agent-task-path", { args });
    pathLabel.title = pathText.textContent;
    pathLabel.setAttribute("aria-label", pathText.textContent);
    path.setAttribute("aria-label", pathText.textContent);
    notice.replaceChildren(
      taskIcon(doc, "info"),
      getString("agent-task-notice", { args }),
    );
  }

  function selected() {
    return targets[Number(select.value) - 1];
  }

  function updateStart() {
    start.disabled =
      !selected() ||
      !prompt.value.trim() ||
      (!details.hidden && !path.value.trim());
  }

  function updateSelection() {
    const target = selected();
    if (target) preferredTarget = target;
    select.title = target ? documentName(target) : "";
    targetName.textContent =
      target?.title ??
      select.options[0]?.textContent ??
      getString("agent-task-choose");
    grantName.textContent = target?.grantName ?? "";
    targetField.classList.toggle("has-target", !!target);
    write.disabled = !target?.writable;
    write.checked = false;
    permission.title =
      target && write.disabled ? getString("agent-task-readonly") : "";
    updateStart();
  }

  async function loadTargets() {
    const version = ++generation;
    const name = executor.value;
    details.hidden = true;
    path.value = "";
    targets = [];
    select.replaceChildren(
      element(doc, "option", getString("agent-task-loading")),
    );
    select.disabled = refresh.disabled = true;
    hint.hidden = true;
    updateSelection();
    try {
      const options = await controller.options(name);
      if (disposed || version !== generation) return;
      targets = options.targets;
      details.hidden = options.path === undefined;
      path.value = pathDrafts.get(name) ?? options.path ?? "";
      if (!details.hidden && !path.value) details.open = true;
      const placeholder = element(
        doc,
        "option",
        getString("agent-task-choose"),
      );
      placeholder.value = "";
      placeholder.disabled = true;
      select.replaceChildren(
        placeholder,
        ...targets.map((target, index) => {
          const option = element(doc, "option", documentName(target));
          option.value = String(index + 1);
          return option;
        }),
      );
      const index = targets.findIndex((target) =>
        preferredTarget
          ? target.uri === preferredTarget.uri &&
            target.grantId === preferredTarget.grantId
          : target.uri === initialURI,
      );
      select.value = index === -1 ? "" : String(index + 1);
      select.disabled = targets.length === 0;
      hint.textContent = getString("agent-task-empty");
      hint.hidden = targets.length > 0;
    } catch {
      if (disposed || version !== generation) return;
      select.replaceChildren();
      updateSelection();
      hint.textContent = getString("mcp-prefs-load-failed");
      hint.hidden = false;
    }
    refresh.disabled = false;
    updateSelection();
  }

  function compose(last?: Task) {
    current = undefined;
    root.dataset.phase = "idle";
    status.textContent = getString("agent-task-title");
    setup.hidden = false;
    monitor.hidden = true;
    answer.update("", false);
    additions.replaceChildren();
    instruction.textContent = "";
    close.removeAttribute("aria-description");
    close.title = getString("modal-close");
    close.setAttribute("aria-label", close.title);
    const retry = last?.phase === "failed" ? last.request : undefined;
    prompt.value = retry?.prompt ?? "";
    showAgent(retry?.executorName ?? controller.executorName, true);
    preferredTarget = last?.request.target;
    pathDrafts.clear();
    if (retry?.path) pathDrafts.set(retry.executorName, retry.path);
    details.open = !!retry;
    void loadTargets();
    prompt.focus();
  }

  function sizeFollowup() {
    followup.style.height = "";
    if (followup.value && followup.scrollHeight > followup.clientHeight)
      followup.style.height = followup.scrollHeight + "px";
  }

  function updateSend() {
    send.disabled = !current?.canSteer || sending || !followup.value.trim();
  }

  async function steer() {
    if (!current || send.disabled) return;
    const { request } = current;
    const message = followup.value;
    sending = true;
    updateSend();
    error.hidden = true;
    try {
      await controller.steer(message.trim());
      if (
        !disposed &&
        current?.request === request &&
        message === followup.value
      ) {
        followup.value = "";
        sizeFollowup();
      }
    } catch {
      if (
        !disposed &&
        current?.request === request &&
        current.phase === "running"
      ) {
        error.hidden = false;
        error.textContent = getString("agent-task-send-failed");
      }
    } finally {
      if (!disposed && current?.request === request) {
        sending = false;
        updateSend();
      }
    }
  }

  function render(state: AgentState) {
    if (disposed) return;
    if (state.phase === "idle") return compose();
    const { phase, request } = state;
    const done =
      phase === "completed" || phase === "stopped" || phase === "failed";
    if (!current && done && initialURI && initialURI !== request.target.uri)
      return compose();
    if (current?.request !== request) {
      ++generation;
      showAgent(request.executorName, false);
      sending = false;
      followup.value = "";
      sizeFollowup();
      error.hidden = true;
      context.textContent = documentName(request.target);
      context.title = context.textContent;
      instruction.textContent = request.prompt;
      access.replaceChildren(
        taskIcon(doc, request.write ? "edit" : "eye"),
        getString(
          request.write ? "agent-task-can-edit" : "agent-task-read-mode",
        ),
      );
      access.classList.toggle("can-edit", request.write);
      additions.replaceChildren();
      copy.replaceChildren(taskIcon(doc, "copy"), copyLabel);
      thread.scrollTop = 0;
      setup.hidden = true;
      monitor.hidden = false;
      status.focus();
    }
    if (current?.request !== request || current.receipt !== state.receipt) {
      const result = state.receipt;
      const text = [
        result?.saved &&
          getString(
            result.syncPending
              ? "attachment-sync-saved-pending"
              : "agent-task-saved",
          ),
        result?.suggestion && getString("agent-task-suggestion"),
        result?.viewNeedsReopen && getString("agent-task-reopen"),
      ]
        .filter(Boolean)
        .join(" · ");
      receipt.hidden = !text;
      receipt.replaceChildren(
        taskIcon(doc, result?.suggestion ? "edit" : "check"),
        text,
      );
    }
    if (current?.followups !== state.followups) {
      additions.replaceChildren(
        ...(state.followups ?? []).map((text) => {
          const line = element(doc, "p");
          line.append(
            element(doc, "b", getString("agent-task-followup")),
            text,
          );
          return line;
        }),
      );
    }
    current = state;
    root.dataset.phase = phase;
    const label = progress(state);
    if (status.textContent !== label) status.textContent = label;
    if (done || state.error) {
      error.hidden = !state.error;
      error.textContent = state.error ?? "";
    }
    const closeLabel = getString(done ? "modal-close" : "agent-task-hide");
    close.title = closeLabel;
    if (done) close.removeAttribute("aria-description");
    else close.setAttribute("aria-description", closeLabel);
    answer.update(state.text, !done);
    stop.hidden = done;
    stop.disabled = phase === "stopping";
    again.hidden = !done;
    copy.hidden = phase !== "completed" || !state.text;
    reply.hidden =
      followup.hidden =
      send.hidden =
        phase !== "running" || !state.canSteer;
    updateSend();
  }

  executor.addEventListener("change", () => {
    showAgent(executor.value, true);
    void loadTargets();
  });
  select.addEventListener("change", updateSelection);
  path.addEventListener("input", () => {
    pathDrafts.set(executor.value, path.value);
    updateStart();
  });
  prompt.addEventListener("input", updateStart);
  followup.addEventListener("input", () => {
    sizeFollowup();
    updateSend();
  });
  root.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (
      event.key === "Escape" &&
      event.target !== select &&
      event.target !== executor
    ) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.target === prompt) start.click();
      if (event.target === followup) send.click();
    }
  });
  doc.documentElement.append(root);
  const unsubscribe = controller.subscribe(render);
  return () => {
    disposed = true;
    unsubscribe();
    answer.dispose();
    const restore = root.contains(doc.activeElement);
    root.remove();
    if (
      restore &&
      previous?.isConnected &&
      "focus" in previous &&
      typeof previous.focus === "function"
    )
      previous.focus();
  };
}
