export interface AgentTool {
  name: string;
  description: string;
  inputSchema: object;
}

export interface AgentExecution {
  prompt: string;
  tools: readonly AgentTool[];
  signal: AbortSignal;
  invoke(name: string, args: unknown): Promise<unknown>;
  onText(text: string): void;
  onReady(steer?: (message: string) => Promise<void>): void;
}

/** An executor receives tools bound to one task, never a grant, token or Zotero handle. */
export interface AgentExecutor {
  name: string;
  executable?(): Promise<string>;
  execute(run: AgentExecution, path?: string): Promise<string>;
  describeError(code: unknown): string | undefined;
}

export interface AgentChoice {
  grantId: string;
  grantName: string;
  title: string;
  uri: string;
  writable: boolean;
}

export interface AgentRequest {
  executorName: string;
  path?: string;
  target: AgentChoice;
  prompt: string;
  write: boolean;
}

export interface TaskReceipt {
  saved?: boolean;
  suggestion?: boolean;
  syncPending?: boolean;
  viewNeedsReopen?: boolean;
}

export type AgentState =
  | { phase: "idle" }
  | {
      phase:
        | "starting"
        | "running"
        | "stopping"
        | "stopped"
        | "completed"
        | "failed";
      request: AgentRequest;
      text: string;
      /** User instructions acknowledged by this task's executor. */
      followups?: readonly string[];
      tool?: string;
      canSteer: boolean;
      receipt?: TaskReceipt;
      error?: string;
    };

export interface AgentPanelController {
  executorName: string;
  executorNames: readonly string[];
  options(
    executorName: string,
  ): Promise<{ path?: string; targets: AgentChoice[] }>;
  subscribe(listener: (state: AgentState) => void): () => void;
  start(input: AgentRequest): void;
  stop(): void;
  steer(message: string): Promise<void>;
}
