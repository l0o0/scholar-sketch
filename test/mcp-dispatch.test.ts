import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import { artifactService } from "../src/modules/artifacts/service.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { targetURI, type McpGrant } from "../src/modules/mcp/contract.ts";
import { setupSlides, sampleSource } from "./helpers/slides-fixture.ts";

test("an artifact grant can read and retain only published revision assets", async (t) => {
  const fixture = await setupSlides(t);
  await fs.mkdir(fixture.storage);
  const content = {
    blocks: [{ id: "intro", type: "markdown", markdown: "Saved report." }],
  };
  const doc = await artifactService.create({
    title: "Research",
    source: sampleSource,
    kind: "report",
    content,
  });
  const tmp = await artifactService.putAsset(doc.ref, {
    mimeType: "text/csv",
    base64: Buffer.from("one,two\n").toString("base64"),
  });
  const target = { kind: "artifact", ref: doc.ref } as const;
  const grant: McpGrant = {
    id: "reader1",
    name: "Review",
    targets: [target],
    scopes: ["read", "write"],
  };
  const call = (name: string, options: Record<string, unknown>) =>
    dispatchMcp(
      grant,
      {
        operation: "tool",
        name,
        arguments: { uri: targetURI(target), ...options },
      },
      () => {},
    );
  await assert.rejects(call("asset_read", { asset: tmp.id }), {
    code: "ASSET_NOT_FOUND",
  });
  await assert.rejects(
    call("artifact_revise", {
      source: sampleSource,
      expectedRevision: doc.currentRevision,
      content,
      assetIds: [tmp.id],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.equal(
    (await artifactService.get(doc.ref)).currentRevision,
    doc.currentRevision,
  );
  assert.equal(
    (await artifactService.getAsset(doc.ref, tmp.id)).mimeType,
    "text/csv",
  );
});
