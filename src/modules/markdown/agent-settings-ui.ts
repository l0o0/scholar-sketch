import { getString } from "../../utils/locale";
import { localAgents, type AgentSetup } from "../agent-runner/preferences";
import { element } from "../research-package/ui-content";

export function createAgentSetup(
  doc: Document,
  values: AgentSetup,
  change: (key: keyof AgentSetup, value: string) => void,
) {
  const root = element(doc, "div");
  root.className = "zmd-agent-setup";
  const executor = element(doc, "select");
  executor.name = "agentTaskExecutor";
  executor.className = "zotero-markdown-settings-select";
  for (const { name } of localAgents) {
    const option = element(doc, "option", name);
    option.value = name;
    executor.append(option);
  }
  executor.value = values.agentTaskExecutor;
  executor.addEventListener("change", () =>
    change("agentTaskExecutor", executor.value),
  );
  const row = element(doc, "label", getString("agent-task-executor"));
  const picker = element(doc, "span");
  picker.className = "zmd-agent-executor";
  picker.append(executor);
  row.append(picker);
  root.append(row);
  for (const { name, preference } of localAgents) {
    const label = element(
      doc,
      "label",
      getString("agent-task-path", { args: { agent: name } }),
    );
    const input = element(doc, "input");
    input.type = "text";
    input.className = "zotero-markdown-modal-input";
    input.name = preference;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.placeholder = getString("agent-setup-auto");
    input.value = values[preference];
    input.addEventListener("input", () => change(preference, input.value));
    label.append(input);
    root.append(label);
  }
  root.append(element(doc, "p", getString("agent-setup-remember")));
  return root;
}
