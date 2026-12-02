import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  parseBody,
  parseSource,
  parseStoredAsset,
  type AssetInput,
} from "../src/modules/artifacts/schema";
import type {
  SubmitEdit,
  PostCollabSummary,
} from "../src/modules/markdown/collab-model";
import { parseSlideDeck } from "../src/modules/slides/schema";

const at = "2026-12-02T00:00:00.000Z";
const revision = "a".repeat(64);
const source = (example: string) =>
  readFileSync(new URL(`../examples/${example}`, import.meta.url), "utf8");

test("artifact example creates a valid portable report and places that reference", async () => {
  const ref = { library: { type: "user" }, key: "REPORT01" };
  const calls: string[] = [];
  const api = {
    artifacts: {
      async create(input: {
        kind: "report";
        content: unknown;
        assets: AssetInput[];
        source: unknown;
        idempotencyKey: string;
      }) {
        assert.equal(input.idempotencyKey, "artifact-workflow:example:save");
        parseSource(input.source);
        const assets = input.assets.map(({ base64, ...asset }) => {
          const bytes = Buffer.from(base64, "base64");
          return parseStoredAsset({
            ...asset,
            size: bytes.length,
            hash: createHash("sha256").update(bytes).digest("hex"),
          });
        });
        const report = parseBody(input.kind, input.content, assets);
        assert.equal(report.kind, "report");
        assert.deepEqual(
          report.content.blocks.map((block) => block.type),
          ["markdown", "table", "image", "mermaid"],
        );
        calls.push("create");
        return { ref };
      },
      async get(target: unknown) {
        assert.equal(target, ref);
        return { ref };
      },
    },
    canvas: {
      async addArtifacts(
        itemID: number,
        entries: Array<{ target: unknown }>,
        options: {
          expectedRevision: string;
          idempotencyKey: string;
          frameId?: string;
        },
      ) {
        assert.equal(itemID, 42);
        assert.equal(entries[0].target, ref);
        assert.equal(options.expectedRevision, "saved Canvas bytes");
        assert.equal(options.idempotencyKey, "artifact-workflow:example:place");
        assert.equal(options.frameId, "results");
        calls.push("place");
        return { status: "placed" };
      },
    },
  };
  const workflow = runInNewContext(
    source("artifacts/workflow.js") + "\nartifactWorkflow",
    {},
  );
  const saved = await workflow(
    { action: "save", runKey: "example", startedAt: at },
    api,
  );
  const result = await workflow(
    {
      action: "place",
      ref: saved.ref,
      runKey: "example",
      canvasItemID: 42,
      frameId: "results",
      canvasRevision: "saved Canvas bytes",
    },
    api,
  );
  assert.equal(result.placement.status, "placed");
  assert.deepEqual(calls, ["create", "place"]);
});

test("slide review example replies to a submitted message in the selected deck revision", async () => {
  const deck = parseSlideDeck({
    schemaVersion: 1,
    title: "Method",
    slides: [
      {
        id: "approach",
        layout: "content",
        blocks: [{ id: "opening", type: "text", text: "Participants" }],
      },
    ],
  });
  let replyCount = 0;
  let currentRevision = revision;
  const Zotero = {
    getActiveZoteroPane: () => ({ getSelectedItems: () => [{ id: 42 }] }),
    ScholarSketch: {
      api: {
        slides: {
          async getReviewBundle(id: number) {
            assert.equal(id, 42);
            return {
              target: { key: "SLIDES01" },
              revision,
              threads: [
                {
                  id: "thread",
                  resolved: false,
                  anchor: { slideId: "approach", blockId: "opening" },
                  messages: [{ id: "feedback", source: { agent: "human" } }],
                },
              ],
            };
          },
          async read(id: number) {
            assert.equal(id, 42);
            return { revision: currentRevision, deck };
          },
          async replyThread(
            id: number,
            input: {
              threadId: string;
              messageId: string;
              expectedRevision: string;
              source: unknown;
            },
          ) {
            assert.equal(id, 42);
            assert.equal(input.expectedRevision, revision);
            assert.equal(input.threadId, "thread");
            assert.equal(input.messageId, "feedback");
            parseSource(input.source);
            replyCount += 1;
          },
        },
      },
    },
  };
  const result = await runInNewContext(source("slides/review-workflow.js"), {
    Zotero,
  });
  assert.equal(result.reviewedRevision, revision);
  assert.equal(result.blockId, "opening");
  assert.equal(result.feedbackId, "feedback");
  currentRevision = "b".repeat(64);
  await assert.rejects(
    runInNewContext(source("slides/review-workflow.js"), { Zotero }),
    /changed deck/,
  );
  assert.equal(replyCount, 1);
});

test("manuscript example proposes alternatives at a valid anchor and checks human edits", async () => {
  const calls: string[] = [];
  let changed = true;
  const Zotero = {
    ScholarSketch: {
      api: {
        markdown: {
          async getReviewBundle(id: number, previous: string) {
            assert.equal(id, 42);
            assert.equal(previous, "previous");
            return {
              revision,
              threads: [
                {
                  id: "thread",
                  resolved: false,
                  anchor: { quote: "body" },
                  messages: [{ id: "feedback" }],
                },
              ],
              context: [{ threadId: "thread", range: { from: 1, to: 5 } }],
              changes: {
                available: true,
                changes: changed ? [{ from: 1, to: 5 }] : [],
                truncated: false,
              },
            };
          },
          async suggest(id: number, edit: SubmitEdit) {
            assert.equal(id, 42);
            assert.equal(edit.expectedRevision, revision);
            assert.deepEqual([edit.from, edit.to, edit.quote], [1, 5, "body"]);
            assert.equal(edit.feedbackIds?.[0], "feedback");
            assert.equal(edit.candidates.length, 2);
            parseSource(edit.source);
            calls.push("suggest");
            return { kind: "suggestion", revision };
          },
          async postSummary(id: number, summary: PostCollabSummary) {
            assert.equal(id, 42);
            assert.equal(summary.expectedRevision, revision);
            assert.ok(summary.body);
            calls.push("summary");
          },
        },
        sync: {
          async finishBatch(ids: number[]) {
            assert.deepEqual([...ids], [42]);
            calls.push("sync");
          },
        },
      },
    },
  };
  const workflow = runInNewContext(
    source("paper-writing/review-workflow.js") + "\nproposeRevision",
    { Zotero },
  );
  const candidates = [
    { replacement: "text", reason: "Use a plain term" },
    { replacement: "passage", reason: "Identify the selected text" },
  ];
  const stale = await workflow(42, "thread", candidates, "previous");
  assert.equal(stale.needsReview, true);
  assert.deepEqual(calls, []);
  changed = false;
  const result = await workflow(42, "thread", candidates, "previous");
  assert.equal(result.revision, revision);
  assert.deepEqual(calls, ["suggest", "summary", "sync"]);
});
