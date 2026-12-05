import assert from "node:assert/strict";
import test from "node:test";
import {
  beginAgentEditCommit,
  clearAgentEdits,
  currentAgentEdit,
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
