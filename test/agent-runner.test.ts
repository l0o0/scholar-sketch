import assert from "node:assert/strict";
import test from "node:test";
import {
  createAgentRunner,
  type AgentProgress,
} from "../src/modules/agent-runner/runner.ts";
import type {
  AgentRequest,
  AgentState,
} from "../src/modules/agent-runner/types.ts";

function windowRunner(acknowledge?: () => Promise<void>) {
  const request: AgentRequest = {
    executorName: "Test",
    target: {
      grantId: "local",
      grantName: "Grant",
      title: "Note",
      writable: true,
      uri: "scholar-sketch://markdown/user/NOTE1234",
    },
    prompt: "Read",
    write: true,
  };
  const runs: (AgentProgress & PromiseWithResolvers<string>)[] = [];
  const messages: string[] = [];
  const started = Promise.withResolvers<void>();
  const runner = createAgentRunner({
    executorNames: ["Test"],
    executorName: "Test",
    controller: () => new AbortController(),
    options: async () => ({ targets: [request.target] }),
    describeError: () => "Failure",
    reportError: assert.fail,
    execute(_input, events) {
      const done = Promise.withResolvers<string>();
      runs.push({ ...events, ...done });
      events.onReady(async (message) => {
        messages.push(message);
        await acknowledge?.();
      });
      started.resolve();
      return done.promise;
    },
  });
  const states: AgentState[] = [];
  const detach = runner.subscribe((s) => states.push(s));
  return {
    runner,
    request,
    states,
    runs,
    messages,
    started: started.promise,
    detach,
  };
}

test("closing a panel keeps its task, request and streamed text; stopping one window waits for exit and leaves the other window alone", async () => {
  const a = windowRunner(),
    b = windowRunner();
  a.runner.start(a.request);
  b.runner.start(b.request);
  a.request.target.title = "A different tab";
  a.runner.start(a.request);
  await Promise.all([a.started, b.started]);
  assert.equal(a.runs.length, 1);
  a.detach();
  a.runs[0].onText("Reading");
  const updates: AgentState[] = [];
  const stopped = Promise.withResolvers<void>();
  a.runner.subscribe((s) => {
    updates.push(s);
    if (s.phase === "stopped") stopped.resolve();
  });
  const snapshot = updates[0];
  assert.ok(snapshot.phase === "running");
  assert.equal(snapshot.request.target.title, "Note");
  assert.equal(snapshot.text, "Reading");
  await a.runner.steer("Use bullets");
  assert.deepEqual(a.messages, ["Use bullets"]);
  a.runner.stop();
  assert.ok(a.runs[0].controller.signal.aborted);
  assert.equal(b.runs[0].controller.signal.aborted, false);
  await assert.rejects(a.runner.steer("Too late"));
  a.runs[0].onCommit({ saved: true });
  a.runs[0].onText("Late");
  assert.equal(updates.at(-1)?.phase, "stopping");
  a.runs[0].resolve("Completed anyway");
  await stopped.promise;
  const last = updates.at(-1);
  assert.ok(last?.phase === "stopped");
  assert.equal(last.receipt?.saved, true);
  assert.deepEqual(last.followups, ["Use bullets"]);
  assert.equal(last.text, "");
  a.runs[0].onText("Late again");
  assert.equal(updates.at(-1), last);
  const closing = b.runner.dispose();
  assert.ok(b.runs[0].controller.signal.aborted);
  b.runs[0].resolve("Done");
  await closing;
  await a.runner.dispose();
});

test("only acknowledged followups appear, survive panel reopening and stay with the task on failure", async () => {
  let ack = Promise.withResolvers<void>();
  const { runner, request, runs, started, states, messages, detach } =
    windowRunner(() => ack.promise);
  runner.start(request);
  await started;
  const pending = runner.steer("  Clarify the evidence\n");
  const before = states.at(-1);
  assert.ok(before?.phase === "running");
  assert.equal(before.followups, undefined);
  assert.deepEqual(messages, ["Clarify the evidence"]);
  detach();
  ack.resolve();
  await pending;
  const reopened: AgentState[] = [];
  const failed = Promise.withResolvers<void>();
  runner.subscribe((state) => {
    reopened.push(state);
    if (state.phase === "failed") failed.resolve();
  });
  const first = reopened[0];
  assert.ok(first.phase === "running");
  assert.deepEqual(first.followups, ["Clarify the evidence"]);
  ack = Promise.withResolvers<void>();
  const refused = runner.steer("Not accepted");
  ack.reject(new Error("Rejected"));
  await assert.rejects(refused, /Rejected/);
  ack = Promise.withResolvers<void>();
  ack.resolve();
  await runner.steer(" Check the citations ");
  assert.deepEqual(first.followups, ["Clarify the evidence"]);
  runs[0].onText("Partial output");
  runs[0].onCommit({ suggestion: true });
  runs[0].reject(new Error("Interrupted"));
  await failed.promise;
  const last = reopened.at(-1);
  assert.ok(last?.phase === "failed");
  assert.deepEqual(last.followups, [
    "Clarify the evidence",
    "Check the citations",
  ]);
  assert.equal(last.text, "");
  assert.equal(last.receipt?.suggestion, true);
  await runner.dispose();
});

test("a delayed acknowledgement cannot append to a stopped run or a new run", async () => {
  let ack = Promise.withResolvers<void>();
  const { runner, request, runs, started, states } = windowRunner(
    () => ack.promise,
  );
  const completed = Promise.withResolvers<void>();
  const next = Promise.withResolvers<void>();
  const halted = Promise.withResolvers<void>();
  runner.subscribe((state) => {
    if (state.phase === "completed") completed.resolve();
    if (state.phase === "stopped") halted.resolve();
    if (state.phase === "running" && runs.length === 2) next.resolve();
  });
  runner.start(request);
  await started;
  ack.resolve();
  await runner.steer("First");
  ack = Promise.withResolvers<void>();
  const old = runner.steer("Too late");
  runs[0].resolve("Answer");
  await completed.promise;
  const last = states.at(-1);
  assert.ok(last?.phase === "completed");
  assert.deepEqual(last.followups, ["First"]);
  runner.start(request);
  await next.promise;
  ack.resolve();
  await old;
  const fresh = states.at(-1);
  assert.ok(fresh?.phase === "running");
  assert.equal(fresh.followups, undefined);
  ack = Promise.withResolvers<void>();
  const aborted = runner.steer("Aborted");
  runner.stop();
  ack.resolve();
  await aborted;
  runs[1].resolve("Stopped");
  await halted.promise;
  const stopped = states.at(-1);
  assert.ok(stopped?.phase === "stopped");
  assert.equal(stopped.followups, undefined);
  await runner.dispose();
});

test("a window closed immediately after Start never spawns an executor", async () => {
  const { runner, request, runs } = windowRunner();
  runner.start(request);
  await runner.dispose();
  runner.start(request);
  assert.equal(runs.length, 0);
});
