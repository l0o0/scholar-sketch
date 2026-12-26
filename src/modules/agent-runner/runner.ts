import type {
  AgentExecution,
  AgentPanelController,
  AgentRequest,
  AgentState,
  TaskReceipt,
} from "./types";

export type AgentProgress = Pick<AgentExecution, "onText" | "onReady"> & {
  onTool(name: string): void;
  onCommit(result: TaskReceipt): void;
  controller: AbortController;
};
type RunState = Exclude<AgentState, { phase: "idle" }>;

interface RunnerOptions extends Pick<
  AgentPanelController,
  "executorName" | "executorNames" | "options"
> {
  controller(): AbortController;
  execute(request: AgentRequest, events: AgentProgress): Promise<string>;
  describeError(error: unknown, request: AgentRequest): string;
  reportError(error: unknown): void;
}

/** One foreground run per host window. A view may detach without owning the job. */
export function createAgentRunner(options: RunnerOptions) {
  const listeners = new Set<(state: AgentState) => void>();
  let state: AgentState = { phase: "idle" };
  type Run = {
    controller: AbortController;
    steer?: (message: string) => Promise<void>;
    finished: Promise<void>;
  };
  let active: Run | undefined;
  let disposed = false;

  function publish(next: RunState) {
    state = next;
    for (const listener of listeners) {
      try {
        listener(state);
      } catch (error) {
        options.reportError(error);
      }
    }
  }
  function stop() {
    if (!active || state.phase === "idle" || active.controller.signal.aborted)
      return;
    const { controller } = active;
    publish({ ...state, phase: "stopping", canSteer: false });
    controller.abort();
  }
  async function execute(run: Run, request: AgentRequest) {
    const { controller } = run;
    const update = (patch: Partial<RunState>) => {
      if (run !== active || controller.signal.aborted || state.phase === "idle")
        return;
      publish({ ...state, ...patch });
    };
    let text = "";
    let receipt: TaskReceipt | undefined;
    let error: string | undefined;
    try {
      controller.signal.throwIfAborted();
      text = await options.execute(request, {
        controller,
        onReady(steer) {
          run.steer = steer;
          update({ phase: "running", canSteer: !!steer });
        },
        onText(value) {
          update({ text: value, tool: undefined });
        },
        onTool(tool) {
          update({ tool });
        },
        onCommit(result) {
          // A save may have already reached disk when cancellation arrives.
          receipt = { ...receipt, ...result };
          update({ receipt });
        },
      });
    } catch (problem) {
      if (!controller.signal.aborted)
        error = options.describeError(problem, request);
    } finally {
      active = undefined;
      const phase = controller.signal.aborted
        ? "stopped"
        : error
          ? "failed"
          : "completed";
      publish({
        request,
        phase,
        receipt,
        followups: state.phase === "idle" ? undefined : state.followups,
        text: phase === "completed" ? text : "",
        canSteer: false,
        error,
      });
    }
  }

  return {
    get executorName() {
      return options.executorName;
    },
    executorNames: options.executorNames,
    options: options.options,
    subscribe(listener: (state: AgentState) => void) {
      if (disposed) throw new Error("Closed agent runner");
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },
    start(input: AgentRequest) {
      if (active || disposed) return;
      const request = { ...input, target: { ...input.target } };
      const run: Run = {
        controller: options.controller(),
        finished: Promise.resolve(),
      };
      active = run;
      run.finished = Promise.resolve().then(() => execute(run, request));
      publish({ phase: "starting", request, canSteer: false, text: "" });
    },
    stop,
    async steer(message: string) {
      const run = active;
      const instruction = message.trim();
      if (
        !run?.steer ||
        run.controller.signal.aborted ||
        state.phase !== "running" ||
        !instruction
      )
        throw new Error("No active task");
      await run.steer(instruction);
      if (
        active !== run ||
        run.controller.signal.aborted ||
        state.phase !== "running"
      )
        return;
      publish({
        ...state,
        followups: [...(state.followups ?? []), instruction],
      });
    },
    async dispose() {
      disposed = true;
      listeners.clear();
      stop();
      await active?.finished;
      state = { phase: "idle" };
    },
  } satisfies AgentPanelController & { dispose(): Promise<void> };
}
