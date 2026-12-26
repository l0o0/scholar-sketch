import assert from "node:assert/strict";
import test from "node:test";
import {
  targetFromURI,
  targetURI,
  type ArtifactTarget,
} from "../src/modules/research-package/target.ts";

test("the same attachment key in personal and group libraries has distinct portable addresses", () => {
  const personal: ArtifactTarget = {
    kind: "markdown",
    ref: { library: { type: "user" }, key: "NOTE1234" },
  };
  const group: ArtifactTarget = {
    kind: "markdown",
    ref: { library: { type: "group", groupID: 42 }, key: "NOTE1234" },
  };
  assert.equal(targetURI(personal), "scholar-sketch://markdown/user/NOTE1234");
  assert.deepEqual(
    targetFromURI("scholar-sketch://markdown/user/NOTE1234"),
    personal,
  );
  assert.equal(targetURI(group), "scholar-sketch://markdown/group-42/NOTE1234");
  assert.deepEqual(
    targetFromURI("scholar-sketch://markdown/group-42/NOTE1234"),
    group,
  );
});

test("target references reject a local item ID or an unsupported document kind", () => {
  for (const uri of [
    "scholar-sketch://canvas/user/123",
    "scholar-sketch://pdf/user/NOTE1234",
  ]) {
    assert.throws(() => targetFromURI(uri), { code: "INVALID_ARGUMENT" });
  }
});
