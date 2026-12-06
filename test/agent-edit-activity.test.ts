import assert from "node:assert/strict";
import test from "node:test";
import {
  beginAgentEditCommit,
  clearAgentEdits,
  currentAgentEdit,
  currentAgentStatus,
  publishAgentStatus,
  subscribeAgentStatus,
  publishAgentEdit,
  subscribeAgentEdit,
  subscribeAgentEditCommit,
  withdrawAgentEdit,
  type AgentEditPreview,
} from "../src/modules/agent-edit-activity.ts";

const preview: AgentEditPreview = {
  kind: "markdown",
  agent: "Editor",
  sessionId: "draft",
  expectedRevision: "base",
  sequence: 1,
  from: 0,
  to: 4,
  quote: "Text",
  text: "Draft",
};

test("opening a document replays its current draft, a late packet cannot revive withdrawn text", (t) => {
  t.after(() => clearAgentEdits());
  publishAgentEdit(1, preview, "a");
  const events: (AgentEditPreview | null)[] = [];
  t.after(subscribeAgentEdit(1, (draft) => events.push(draft)));
  assert.deepEqual(events, [preview]);
  const second = { ...preview, text: "Draft 2", sequence: 2 };
  publishAgentEdit(1, second, "a");
  assert.equal(currentAgentEdit(2), null);
  withdrawAgentEdit(1, { ...preview, sequence: 3 }, "a");
  assert.throws(() => publishAgentEdit(1, second, "a"), {
    code: "WRITE_CONFLICT",
  });
  assert.deepEqual(events, [preview, second, null]);
});

test("only a successful submission of the visible draft triggers following its revision", (t) => {
  t.after(() => clearAgentEdits());
  const committed: string[] = [];
  t.after(
    subscribeAgentEditCommit(7, (revision, base) =>
      committed.push(base + "/" + revision),
    ),
  );
  publishAgentEdit(7, preview, "a");
  const finish = beginAgentEditCommit(7, preview, "a");
  assert.throws(() => publishAgentEdit(7, { ...preview, sequence: 2 }, "a"), {
    code: "WRITE_CONFLICT",
  });
  assert.equal(currentAgentEdit(7), preview);
  finish();
  assert.equal(currentAgentEdit(7), null);
  assert.deepEqual(committed, []);
  publishAgentEdit(7, { ...preview, sequence: 3 }, "a");
  beginAgentEditCommit(7, preview, "a")("next");
  assert.deepEqual(committed, ["base/next"]);
  assert.equal(currentAgentEdit(7), null);
  beginAgentEditCommit(7, preview, "b")("other");
  assert.deepEqual(committed, ["base/next"]);
});

test("an abandoned preview expires, and a different connection cannot replace or withdraw it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => clearAgentEdits());
  publishAgentEdit(1, preview, "a");
  withdrawAgentEdit(1, { ...preview, sequence: 2 }, "b");
  assert.equal(currentAgentEdit(1), preview);
  assert.throws(() => publishAgentEdit(1, { ...preview, sequence: 3 }, "b"), {
    code: "WRITE_CONFLICT",
  });
  t.mock.timers.tick(119_000);
  publishAgentEdit(1, { ...preview, sequence: 2 }, "a");
  t.mock.timers.tick(1_000);
  assert.equal(currentAgentEdit(1)?.sequence, 2);
  t.mock.timers.tick(120_000);
  assert.equal(currentAgentEdit(1), null);
  publishAgentEdit(1, preview, "a");
  clearAgentEdits("b");
  assert.equal(currentAgentEdit(1), preview);
  clearAgentEdits("a");
  assert.equal(currentAgentEdit(1), null);
});

test("planning, drafts and commits share a sequence and keep a replayable terminal for 15 seconds", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => clearAgentEdits());
  const step = {
    agent: "Editor",
    sessionId: "draft",
    sequence: 1,
    state: "working" as const,
    title: "Plan slides",
    progress: 25,
  };
  publishAgentStatus(8, step, "a");
  assert.equal(currentAgentEdit(8), null);
  const seen: string[] = [];
  t.after(
    subscribeAgentStatus(8, (status) => seen.push(status?.state ?? "clear")),
  );
  assert.throws(() => publishAgentEdit(8, preview, "a"), {
    code: "WRITE_CONFLICT",
  });
  assert.throws(() => publishAgentStatus(8, step, "b"), {
    code: "WRITE_CONFLICT",
  });
  publishAgentEdit(
    8,
    { ...preview, sequence: 2, stepTitle: "Writing", progress: 75 },
    "a",
  );
  assert.equal(currentAgentStatus(8)?.title, "Writing");
  assert.equal(currentAgentStatus(8)?.progress, 75);
  const finish = beginAgentEditCommit(8, preview, "a");
  t.after(
    subscribeAgentEditCommit(8, (_rev, _base, target) => {
      assert.equal(currentAgentStatus(8)?.state, "done");
      assert.equal(currentAgentEdit(8), null);
      assert.deepEqual(target, { from: 0, to: 9 });
    }),
  );
  finish("new", { from: 0, to: 9 });
  t.mock.timers.tick(14999);
  assert.equal(currentAgentStatus(8)?.state, "done");
  t.mock.timers.tick(1);
  assert.equal(currentAgentStatus(8), null);
  assert.throws(() => publishAgentStatus(8, step, "a"), {
    code: "WRITE_CONFLICT",
  });
  assert.deepEqual(seen, ["working", "working", "working", "done", "clear"]);
});

test("blocked, failed, revoked and created documents have independent lifetimes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => clearAgentEdits());
  const step = {
    agent: "Editor",
    sessionId: "draft",
    sequence: 1,
    state: "blocked" as const,
    kind: "question" as const,
  };
  publishAgentStatus(3, step, "a");
  t.mock.timers.tick(120000);
  assert.equal(currentAgentStatus(3), null);
  publishAgentEdit(3, preview, "a");
  beginAgentEditCommit(3, preview, "a")();
  assert.equal(currentAgentEdit(3), null);
  assert.equal(currentAgentStatus(3)?.state, "error");
  beginAgentEditCommit(3, { ...preview, expectedRevision: "" }, "b")(
    "new",
    undefined,
    4,
  );
  assert.equal(currentAgentStatus(4)?.expectedRevision, "new");
  publishAgentStatus(4, step, "b");
  clearAgentEdits("a");
  assert.equal(currentAgentStatus(4)?.state, "blocked");
  clearAgentEdits("b");
  assert.equal(currentAgentStatus(4), null);
  assert.equal(currentAgentStatus(3), null);
});
