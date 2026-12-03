import assert from "node:assert/strict";
import test from "node:test";
import { getCapabilities, syncApi } from "../src/modules/collaboration-api";
import { MCP_MAX_REQUEST_BYTES } from "../src/modules/mcp/contract";
import { MAX_ARTIFACT_EXCERPT_CHARS } from "../packages/whiteboard/src/model/artifact";
import { ARTIFACT_MIME_TYPE } from "../src/modules/artifacts/repository";
import { SLIDES_MIME_TYPE } from "../src/modules/slides/detect";

test("capabilities advertise the current artifact, Canvas, review, slides and local MCP contracts", () => {
  const capabilities = getCapabilities();
  assert.deepEqual(capabilities.canvas.extract, ["block", "row", "point"]);
  assert.equal(
    capabilities.canvas.limits.excerptChars,
    MAX_ARTIFACT_EXCERPT_CHARS,
  );
  assert.deepEqual(
    capabilities.artifacts.formats.map((format) => format.kind),
    ["report", "image", "file"],
  );
  const report = capabilities.artifacts.formats.find(
    ({ kind }) => kind === "report",
  );
  assert.ok(report?.annotate.includes("row"));
  assert.ok(report?.annotate.includes("point"));
  assert.deepEqual(capabilities.slides.annotate, ["slide", "block"]);
  assert.deepEqual(capabilities.markdown.collaboration.modes, [
    "human",
    "auto",
  ]);
  assert.deepEqual(capabilities.markdown.review.anchors, ["text-range"]);
  assert.equal(capabilities.mcp.transport, "http");
  assert.deepEqual(capabilities.mcp.protocolVersions, ["2026-07-28"]);
  assert.equal(capabilities.mcp.reviewNotifications, false);
  assert.equal(capabilities.mcp.limits.requestBytes, MCP_MAX_REQUEST_BYTES);
});

test("finishBatch expedites native sync only for a valid batch of managed attachments", async (t) => {
  const requested: number[] = [];
  const fetched: number[] = [];
  const attachment = (
    id: number,
    mime: string,
    filename: string,
    syncState: number,
  ) => ({
    id,
    attachmentContentType: mime,
    attachmentFilename: filename,
    attachmentLinkMode: 0,
    attachmentSyncState: syncState,
    isStoredFileAttachment: () => true,
    isAttachment: () => true,
  });
  const items = new Map([
    [1, attachment(1, SLIDES_MIME_TYPE, "deck.slides.json", 2)],
    [2, attachment(2, ARTIFACT_MIME_TYPE, "artifact.json", 0)],
    [3, attachment(3, "application/pdf", "article.pdf", 0)],
  ]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: {
      Attachments: { LINK_MODE_IMPORTED_FILE: 0 },
      Items: {
        getAsync: async (id: number) => {
          fetched.push(id);
          return items.get(id);
        },
      },
      Prefs: { get: () => true },
      Sync: {
        Runner: {
          enabled: true,
          setSyncTimeout: (seconds: number) => requested.push(seconds),
        },
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Zotero", previous);
    else Reflect.deleteProperty(globalThis, "Zotero");
  });
  assert.deepEqual(await syncApi.finishBatch([1]), { requested: false });
  assert.deepEqual(await syncApi.finishBatch([1, 2, 2]), { requested: true });
  assert.deepEqual(fetched, [1, 1, 2]);
  assert.deepEqual(requested, [1]);
  await assert.rejects(syncApi.finishBatch([2, 3]), {
    code: "INVALID_ARGUMENT",
  });
  assert.deepEqual(requested, [1]);
});
