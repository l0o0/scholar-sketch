import { isAgentPointer, type AgentPointer } from "../agent-pointer";
import { getPref, setPref } from "../utils/prefs";

const presets = new Map<string, AgentPointer>([
  ["Codex", "cat"],
  ["Pi", "fox"],
  ["OMP", "robot"],
  ["Claude Code", "rabbit"],
  ["Gemini", "owl"],
  ["agy", "panda"],
]);
const recent = new Map<string, string>();
const listeners = new Set<() => void>();
export type AgentPointers = Record<string, AgentPointer>;

export const agentKey = (name: string) => name.trim().toLowerCase();

export function readAgentPointers(): AgentPointers {
  if (typeof Zotero === "undefined" || !Zotero.Prefs?.get) return {};
  const raw = getPref("agentPointers");
  if (typeof raw !== "string" || !raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([name, icon]) =>
        name.trim() && name.length <= 160 && isAgentPointer(icon),
    ),
  );
}

export function agentPointerNames(saved: AgentPointers) {
  const names = new Map<string, string>();
  for (const name of [
    ...presets.keys(),
    ...Object.keys(saved),
    ...recent.values(),
  ]) {
    if (!names.has(agentKey(name))) names.set(agentKey(name), name);
  }
  return [...names.values()];
}

export function resolveAgentPointer(
  name: string,
  assignments: AgentPointers,
): AgentPointer {
  const key = agentKey(name);
  for (const [agent, id] of Object.entries(assignments))
    if (agentKey(agent) === key) return id;
  for (const [agent, id] of presets) if (agentKey(agent) === key) return id;
  // Keep unknown clients recognizable across restarts without saving
  // names supplied by tools to the local preference.
  const choices = ["robot", "cat", "rabbit", "fox", "owl", "panda"] as const;
  let index = 0;
  for (const ch of key)
    index = (index * 31 + ch.codePointAt(0)!) % choices.length;
  return choices[index];
}

export function agentPointerFor(agent: string): AgentPointer {
  const key = agentKey(agent);
  if (key && recent.get(key) !== agent.trim()) {
    recent.set(key, agent.trim());
    if (recent.size > 10) recent.delete(recent.keys().next().value!);
  }
  return resolveAgentPointer(agent, readAgentPointers());
}

export function subscribeAgentPointers(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function writeAgentPointers(assignments: AgentPointers) {
  setPref("agentPointers", JSON.stringify(assignments));
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
}
