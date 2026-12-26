import {
  agentPointers,
  createAgentPointer,
  type AgentPointer,
} from "../../agent-pointer";
import { getString } from "../../utils/locale";
import {
  agentKey,
  agentPointerNames,
  resolveAgentPointer,
  type AgentPointers,
} from "../agent-pointer-settings";
import { element, button } from "../research-package/ui-content";

export function createAgentPointerSettings(
  doc: Document,
  initial: AgentPointers,
  change: (value: AgentPointers) => void,
) {
  let saved = initial;
  const root = element(doc, "div");
  root.className = "zmd-pointer-settings";
  const name = element(doc, "input");
  name.name = "agentName";
  name.type = "text";
  name.autocomplete = "off";
  name.maxLength = 160;
  name.placeholder = getString("agent-pointer-name");
  name.setAttribute("aria-label", name.placeholder);
  name.value = agentPointerNames(saved)[0];
  const field = element(doc, "div");
  field.className = "zmd-pointer-field";
  const sample = element(doc, "span");
  const reset = button(doc, getString("agent-pointer-reset"), () =>
    setPointer(null),
  );
  field.append(sample, name, reset);
  const names = element(doc, "div");
  names.className = "zmd-pointer-names";
  const grid = element(doc, "div");
  grid.className = "zmd-pointer-options";
  const choices = agentPointers.map((id) => {
    const label = getString(`agent-pointer-${id}`);
    const option = button(doc, "", () => setPointer(id));
    option.dataset.pointer = id;
    option.append(createAgentPointer(doc, id), element(doc, "span", label));
    grid.append(option);
    return option;
  });

  function setPointer(id: AgentPointer | null) {
    const agent = name.value.trim();
    if (!agent) return;
    const next = Object.entries(saved).filter(
      ([n]) => agentKey(n) !== agentKey(agent),
    );
    if (id) next.push([agent, id]);
    saved = Object.fromEntries(next);
    change(saved);
    showNames();
    refresh();
  }

  function showNames() {
    names.replaceChildren(
      ...agentPointerNames(saved).map((agent) => {
        const chip = button(doc, agent, () => {
          name.value = agent;
          refresh();
        });
        chip.title = agent;
        chip.prepend(
          createAgentPointer(doc, resolveAgentPointer(agent, saved)),
        );
        return chip;
      }),
    );
  }
  function refresh() {
    const key = agentKey(name.value);
    const selected = key ? resolveAgentPointer(key, saved) : undefined;
    reset.disabled = !Object.keys(saved).some((n) => agentKey(n) === key);
    sample.replaceChildren(
      ...(selected ? [createAgentPointer(doc, selected)] : []),
    );
    for (const chip of names.querySelectorAll("button")) {
      chip.setAttribute("aria-pressed", String(agentKey(chip.title) === key));
    }
    for (const choice of choices) {
      choice.disabled = !key;
      choice.setAttribute(
        "aria-pressed",
        String(choice.dataset.pointer === selected),
      );
    }
  }
  name.addEventListener("input", refresh);
  name.addEventListener("focus", () => name.select());
  showNames();
  refresh();
  root.append(
    element(doc, "p", getString("agent-pointer-description")),
    field,
    names,
    grid,
  );
  return root;
}
