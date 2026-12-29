import { getPref, setPref } from "../../utils/prefs";

export const piAgent = { name: "Pi", preference: "piExecutable" } as const;
export const ompAgent = { name: "OMP", preference: "ompExecutable" } as const;
export const localAgents = [piAgent, ompAgent];

type PathPreference = (typeof localAgents)[number]["preference"];
export type AgentSetup = Record<"agentTaskExecutor" | PathPreference, string>;

export function selectedAgent() {
  const name = getPref("agentTaskExecutor");
  return localAgents.find((agent) => agent.name === name) ?? piAgent;
}

export function readAgentSetup(): AgentSetup {
  return {
    agentTaskExecutor: selectedAgent().name,
    piExecutable: getPref("piExecutable") || "",
    ompExecutable: getPref("ompExecutable") || "",
  };
}

export function validExecutablePath(path: string) {
  return !!path && !path.includes("\0") && PathUtils.isAbsolute(path);
}

// A task can finish connecting while settings are open. Never overwrite
// the path or executor it remembered unless the user edited that field.
export function writeAgentSetup(changes: Partial<AgentSetup>) {
  if (changes.agentTaskExecutor)
    setPref("agentTaskExecutor", changes.agentTaskExecutor);
  for (const { preference } of localAgents) {
    const path = changes[preference];
    if (path !== undefined) setPref(preference, path.trim());
  }
}
