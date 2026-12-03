import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { digest } from "../src/modules/artifacts/repository.ts";
import { ArtifactError } from "../src/modules/artifacts/schema.ts";
import { artifactService } from "../src/modules/artifacts/service.ts";
import { writeProtectedFile } from "../src/modules/file-safety.ts";
import { collabService } from "../src/modules/markdown/collab-service.ts";
import { hasPendingCollabCommit } from "../src/modules/markdown/collab-storage.ts";
import {
  createReviewAnchor,
  reviewRevision,
} from "../src/modules/markdown/review-model.ts";
import { reviewService } from "../src/modules/markdown/review.ts";
import type { McpTarget } from "../src/modules/mcp/contract.ts";
import {
  removeGrantReceipts,
  setFeedbackConsumerLookup,
} from "../src/modules/mcp/feedback-receipts.ts";
import { mcpFeedback } from "../src/modules/mcp/feedback.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesReview } from "../src/modules/slides/review.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

function receipt({
  threadId,
  messageId,
  publicationId,
}: {
  threadId: string;
  messageId: string;
  publicationId: string;
}) {
  return { threadId, messageId, publicationId };
}

test("slide feedback is pulled and acknowledged per client and per publication", async (t) => {
  const host = await setupSlides(t);
  const deck = await slidesApi.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const target = { kind: "slides", ref: deck.ref } as const;
  let consumers = ["reader-one", "reader-two"];
  setFeedbackConsumerLookup(() => consumers);
  t.after(() => setFeedbackConsumerLookup(() => []));
  const empty = (await mcpFeedback.list("reader-one", target)).feedbackRevision;
  const draft = await slidesReview.saveDraft(deck.ref, {
    expectedRevision: deck.revision,
    anchor: { slideId: "s-one", blockId: "body" },
    body: "Clarify the sample size.",
  });
  const messageId = draft.messages[0].id;
  assert.deepEqual((await mcpFeedback.list("reader-one", target)).messages, []);
  assert.equal(
    (await mcpFeedback.list("reader-one", target)).feedbackRevision,
    empty,
  );

  await slidesReview.submit(deck.ref, draft.id, messageId);
  const first = await mcpFeedback.list("reader-one", target);
  const [initial] = first.messages;
  assert.equal(first.revision, deck.revision);
  assert.notEqual(first.feedbackRevision, empty);
  assert.equal(initial.acknowledgedAt, null);
  assert.equal(initial.quote, "Twelve samples were processed.");
  assert.deepEqual(initial.context, { slideIndex: 0, text: initial.quote });
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
  assert.ok(!JSON.stringify(first).includes("zotero:42"));
  assert.deepEqual(
    (
      await mcpFeedback.list("reader-one", target, {
        sinceRevision: first.feedbackRevision,
      })
    ).messages,
    [],
  );

  const reply = {
    ...receipt(initial),
    expectedRevision: deck.revision,
    body: "The total is twelve.",
    source: sampleSource,
  };
  await assert.rejects(mcpFeedback.reply("reader-one", target, reply), {
    code: "INVALID_STATE",
  });
  await assert.rejects(slidesReview.resolve(deck.ref, draft.id, true), {
    code: "INVALID_STATE",
  });
  const ack = { receipts: [receipt(initial)] };
  const acknowledged = await mcpFeedback.ack("reader-one", target, ack);
  assert.deepEqual(
    await mcpFeedback.ack("reader-one", target, ack),
    acknowledged,
  );
  assert.equal(
    (await mcpFeedback.list("reader-one", target)).feedbackRevision,
    first.feedbackRevision,
  );
  assert.equal(
    (await mcpFeedback.list("reader-two", target)).messages[0].acknowledgedAt,
    null,
  );

  await slidesReview.withdraw(deck.ref, draft.id, messageId);
  assert.deepEqual((await mcpFeedback.list("reader-one", target)).messages, []);
  await assert.rejects(mcpFeedback.ack("reader-one", target, ack), {
    code: "FEEDBACK_NOT_FOUND",
  });
  await slidesReview.submit(deck.ref, draft.id, messageId);
  const [republished] = (await mcpFeedback.list("reader-one", target)).messages;
  assert.equal(republished.messageId, messageId);
  assert.notEqual(republished.publicationId, initial.publicationId);
  assert.equal(republished.acknowledgedAt, null);
  await assert.rejects(mcpFeedback.reply("reader-one", target, reply), {
    code: "FEEDBACK_NOT_FOUND",
  });

  const appended = await slidesReview.saveDraft(deck.ref, {
    expectedRevision: deck.revision,
    threadId: draft.id,
    messageId,
    body: "Please add the number to the title.",
  });
  const appendId = appended.messages.at(-1)!.id;
  await slidesReview.submit(deck.ref, draft.id, appendId);
  const page = await mcpFeedback.list("reader-one", target, { limit: 1 });
  assert.ok(page.nextCursor);
  await assert.rejects(
    mcpFeedback.list("reader-two", target, { cursor: page.nextCursor }),
    { code: "WRITE_CONFLICT" },
  );
  const next = await mcpFeedback.list("reader-one", target, {
    cursor: page.nextCursor,
  });
  const [followUp] = next.messages;
  assert.equal(followUp.messageId, appendId);
  await mcpFeedback.ack("reader-one", target, {
    receipts: [receipt(republished)],
  });
  await mcpFeedback.reply("reader-one", target, {
    ...reply,
    ...receipt(republished),
  });
  await assert.rejects(slidesReview.resolve(deck.ref, draft.id, true), {
    code: "INVALID_STATE",
  });
  await mcpFeedback.ack("reader-one", target, {
    receipts: [receipt(followUp)],
  });
  await assert.rejects(slidesReview.resolve(deck.ref, draft.id, true), {
    code: "INVALID_STATE",
  });
  consumers = ["reader-one"];
  host.beforeWrite((filename) => {
    if (filename.includes(`${path.sep}history${path.sep}`)) {
      consumers = ["reader-one", "new-client"];
    }
  });
  await assert.rejects(slidesReview.resolve(deck.ref, draft.id, true), {
    code: "INVALID_STATE",
  });
  assert.ok(
    (await mcpFeedback.list("reader-one", target)).messages.every(
      ({ resolved }) => !resolved,
    ),
  );
  consumers = ["reader-one"];
  host.beforeWrite();
  await slidesReview.resolve(deck.ref, draft.id, true);
  const final = await mcpFeedback.list("reader-one", target);
  assert.equal(final.messages.at(-1)?.inReplyTo, messageId);
  assert.ok(final.messages.every(({ resolved }) => resolved));
});

test("two reviewers page through 21 published comments and can resolve separately handled threads after both acknowledge", async (t) => {
  await setupSlides(t);
  const deck = await slidesApi.create({
    deck: sampleDeck,
    source: sampleSource,
  });
  const target = { kind: "slides", ref: deck.ref } as const;
  const reviewers = ["methods-reviewer", "results-reviewer"];
  setFeedbackConsumerLookup(() => reviewers);
  t.after(() => setFeedbackConsumerLookup(() => []));
  const published = new Set<string>();
  for (let i = 0; i < 21; i++) {
    const thread = await slidesReview.saveDraft(deck.ref, {
      expectedRevision: deck.revision,
      anchor: { slideId: "s-one", blockId: "body" },
      body: `Review observation ${i + 1}.`,
    });
    const messageId = thread.messages[0].id;
    await slidesReview.submit(deck.ref, thread.id, messageId);
    published.add(messageId);
  }
  async function readBothPages(reviewer: string) {
    const first = await mcpFeedback.list(reviewer, target);
    assert.equal(first.messages.length, 20);
    assert.ok(first.nextCursor);
    const last = await mcpFeedback.list(reviewer, target, {
      cursor: first.nextCursor,
    });
    assert.equal(last.feedbackRevision, first.feedbackRevision);
    assert.equal(last.messages.length, 1);
    assert.equal(last.nextCursor, undefined);
    const all = [...first.messages, ...last.messages].map(receipt);
    assert.deepEqual(new Set(all.map(({ messageId }) => messageId)), published);
    return all;
  }
  const [methods, results] = await Promise.all(reviewers.map(readBothPages));
  await mcpFeedback.ack(reviewers[0], target, { receipts: methods });
  await mcpFeedback.ack(reviewers[1], target, {
    receipts: results.slice(0, -1),
  });
  const outstanding = results.at(-1)!;
  await assert.rejects(
    slidesReview.resolve(deck.ref, outstanding.threadId, true),
    {
      code: "INVALID_STATE",
    },
  );
  await mcpFeedback.ack(reviewers[1], target, { receipts: [outstanding] });
  for (const [reviewer, comment] of [
    [reviewers[0], methods[0]],
    [reviewers[1], outstanding],
  ] as const) {
    const response = await mcpFeedback.reply(reviewer, target, {
      ...comment,
      source: { ...sampleSource, agent: reviewer },
      expectedRevision: deck.revision,
      body: "Addressed this observation.",
    });
    assert.equal(response.threadId, comment.threadId);
    const closed = await slidesReview.resolve(deck.ref, comment.threadId, true);
    assert.equal(closed.resolved, true);
    assert.equal(closed.messages.at(-1)?.inReplyTo, comment.messageId);
  }
});

async function setupMarkdown(t: TestContext) {
  const host = await setupSlides(t);
  const item = new Zotero.Item("attachment");
  item.attachmentFilename = "review.md";
  item.attachmentContentType = "text/markdown";
  await Zotero.DB.executeTransaction(async () => {
    await item.save();
  });
  const filename = path.join(host.storage, item.key, item.attachmentFilename);
  const document = "# Methods\n\nTwelve samples were processed.\n";
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, document);
  const target: McpTarget = {
    kind: "markdown",
    ref: { library: { type: "user" }, key: item.key },
  };
  const revision = await reviewRevision(document);
  return { host, item, filename, document, target, revision };
}

test("Markdown agent replies target the acknowledged human message and recheck access before publishing", async (t) => {
  const { item, filename, document, target, revision } = await setupMarkdown(t);
  const draft = await reviewService.createDraft(item.id, {
    anchor: createReviewAnchor(document, 11, 17)!,
    baseRevision: revision,
    body: "Add units.",
  });
  await reviewService.submit(item.id, draft.id, draft.messages[0].id);
  const [message] = (await mcpFeedback.list("markdown-agent", target)).messages;
  assert.equal(message.quote, "Twelve");
  assert.deepEqual(message.context, {
    heading: "Methods",
    adjacent: document,
    range: { from: 11, to: 17 },
    citationIds: [],
  });
  const keys = receipt(message);
  const ack = { receipts: [keys] };
  await assert.rejects(
    mcpFeedback.ack("markdown-agent", target, ack, () => {
      throw new Error("revoked");
    }),
    /revoked/,
  );
  assert.equal(
    (await mcpFeedback.list("markdown-agent", target)).messages[0]
      .acknowledgedAt,
    null,
  );
  await mcpFeedback.ack("markdown-agent", target, ack);
  let calls = 0;
  const reply = {
    ...keys,
    expectedRevision: revision,
    body: "Units clarified.",
    source: sampleSource,
  };
  await assert.rejects(
    mcpFeedback.reply("markdown-agent", target, reply, () => {
      if (++calls === 2) throw new Error("revoked at commit");
    }),
  );
  assert.equal(calls, 2);
  assert.equal(
    (await mcpFeedback.list("markdown-agent", target)).messages.length,
    1,
  );
  const replied = await mcpFeedback.reply("markdown-agent", target, reply);
  const [, answer] = (await mcpFeedback.list("markdown-agent", target))
    .messages;
  assert.deepEqual(receipt(replied), receipt(answer));
  assert.equal(answer.inReplyTo, message.messageId);
  assert.equal(answer.body, reply.body);
  const stamp = (await mcpFeedback.list("markdown-agent", target))
    .feedbackRevision;
  const revised = document.replace("processed", "sequenced");
  await writeProtectedFile(
    filename,
    revised,
    { content: document },
    item,
    (content) => fs.writeFile(filename, content),
  );
  const next = await mcpFeedback.list("markdown-agent", target, {
    sinceRevision: revision,
  });
  assert.equal(next.revision, await reviewRevision(revised));
  assert.equal(next.changes?.available, true);
  const reconstructed = [...(next.changes?.changes ?? [])]
    .reverse()
    .reduce(
      (doc, change) =>
        doc.slice(0, change.from) + change.inserted + doc.slice(change.to),
      document,
    );
  assert.equal(reconstructed, revised);
  assert.equal(
    (await mcpFeedback.list("markdown-agent", target)).feedbackRevision,
    stamp,
  );
});

test("a guarded Markdown no-op cannot become a committed contribution through recovery", async (t) => {
  const { host, item, filename, document } = await setupMarkdown(t);
  const base64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=";
  const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
  const assetName = `${await digest(bytes)}.png`;
  const asset = path.join(path.dirname(filename), "assets", assetName);
  await fs.mkdir(path.dirname(asset));
  await fs.writeFile(asset, bytes);
  const quote = `![Figure](assets/${assetName})`;
  const before = document + quote;
  await fs.writeFile(filename, before);
  const revision = await reviewRevision(before);
  await collabService.setMode(item.id, "auto");
  let allowed = true;
  host.beforeWrite((pathname) => {
    if (path.basename(pathname) === "transaction.json") allowed = false;
  });
  await assert.rejects(
    collabService.submitEdit(
      item.id,
      {
        expectedRevision: revision,
        from: document.length,
        to: before.length,
        quote,
        assets: [{ id: "figure", mimeType: "image/png", base64 }],
        candidates: [
          {
            replacement: "![Figure](review/figure)",
            reason: "Confirmed image",
          },
        ],
        source: sampleSource,
        summary: "Denied provenance",
      },
      false,
      () => {
        if (!allowed)
          throw new ArtifactError("READ_ONLY", "The item left the grant");
      },
    ),
    { code: "READ_ONLY" },
  );
  assert.equal(allowed, false);
  assert.equal(await hasPendingCollabCommit(item), false);
  assert.equal(await fs.readFile(filename, "utf8"), before);
  assert.deepEqual(await fs.readFile(asset), Buffer.from(bytes));
  await assert.rejects(
    fs.access(path.join(path.dirname(filename), "review", assetName)),
    { code: "ENOENT" },
  );
  const state = await collabService.getState(item.id);
  assert.deepEqual(state.contributions, []);
  assert.deepEqual(state.summaries, []);
});

test("artifact append keeps a separate receipt and does not expose private entries", async (t) => {
  const host = await setupSlides(t);
  await fs.mkdir(host.storage);
  const artifact = await artifactService.create({
    title: "Sample sizes",
    kind: "report",
    content: {
      blocks: [
        { type: "markdown", id: "summary", markdown: "Twelve samples." },
        {
          type: "table",
          id: "samples",
          columns: [
            { id: "name", label: "Sample" },
            { id: "total", label: "Total" },
          ],
          rows: [
            { id: "one", cells: { name: "Control", total: 12 } },
            { id: "two", cells: { name: "Other row", total: 18 } },
          ],
        },
      ],
    },
    source: sampleSource,
  });
  const target = { kind: "artifact", ref: artifact.ref } as const;
  setFeedbackConsumerLookup(() => ["artifact-agent"]);
  t.after(() => setFeedbackConsumerLookup(() => []));
  const input = {
    baseRevision: artifact.currentRevision,
    anchor: { type: "block", blockId: "summary" } as const,
    kind: "comment" as const,
    message: "Clarify the number.",
  };
  const original = await artifactService.saveDraft(artifact.ref, input);
  assert.equal(
    (await mcpFeedback.list("artifact-agent", target)).messages.length,
    0,
  );
  await artifactService.submitFeedback(artifact.ref, original.feedbackId);
  const [before] = (await mcpFeedback.list("artifact-agent", target)).messages;
  assert.deepEqual(before.context, {
    blockType: "markdown",
    text: "Twelve samples.",
  });
  await mcpFeedback.ack("artifact-agent", target, {
    receipts: [receipt(before)],
  });

  const followUp = await artifactService.saveDraft(artifact.ref, {
    ...input,
    message: "Add the selection criteria.",
    parentFeedbackId: original.feedbackId,
  });
  await artifactService.submitFeedback(artifact.ref, followUp.feedbackId);
  const [, append] = (await mcpFeedback.list("artifact-agent", target))
    .messages;
  assert.equal(append.threadId, before.threadId);
  assert.equal(append.inReplyTo, before.messageId);
  assert.equal(append.acknowledgedAt, null);
  await assert.rejects(
    artifactService.resolveFeedback(artifact.ref, original.feedbackId),
    { code: "INVALID_STATE" },
  );
  await mcpFeedback.ack("artifact-agent", target, {
    receipts: [receipt(append)],
  });
  const replied = await mcpFeedback.reply("artifact-agent", target, {
    ...receipt(append),
    expectedRevision: artifact.currentRevision,
    body: "The criteria are now shown.",
    suggestedRevision: artifact.currentRevision,
    source: sampleSource,
  });
  await artifactService.resolveFeedback(artifact.ref, original.feedbackId);
  const answer = (await mcpFeedback.list("artifact-agent", target)).messages.at(
    -1,
  );
  assert.ok(answer);
  assert.deepEqual(receipt(replied), receipt(answer));
  await mcpFeedback.ack("artifact-agent", target, {
    receipts: [receipt(answer)],
  });
  assert.equal(answer.suggestedRevision, artifact.currentRevision);
  const receiptDir = path.join(host.root, "scholar-sketch", "mcp-receipts");
  const [receiptFile] = await fs.readdir(receiptDir);
  assert.equal(
    (await fs.stat(path.join(receiptDir, receiptFile))).mode & 0o777,
    0o600,
  );
  // Older development builds used only the target digest as the filename.
  const legacyFile = receiptFile.slice(receiptFile.indexOf(".") + 1);
  await fs.rename(
    path.join(receiptDir, receiptFile),
    path.join(receiptDir, legacyFile),
  );
  const [legacyMessage] = (await mcpFeedback.list("artifact-agent", target))
    .messages;
  assert.ok(legacyMessage.acknowledgedAt);
  await mcpFeedback.ack("artifact-agent", target, {
    receipts: [receipt(answer)],
  });
  assert.deepEqual(await fs.readdir(receiptDir), [receiptFile]);
  assert.equal(
    (await fs.stat(path.join(receiptDir, receiptFile))).mode & 0o777,
    0o600,
  );
  await mcpFeedback.ack("other-reader", target, {
    receipts: [receipt(answer)],
  });
  await removeGrantReceipts({
    id: "artifact-agent",
    name: "Reviewer",
    scopes: ["read", "review"],
    targets: [target],
  });
  assert.equal((await fs.readdir(receiptDir)).length, 1);
  assert.ok(
    (await mcpFeedback.list("other-reader", target)).messages.at(-1)
      ?.acknowledgedAt,
  );
  assert.equal(
    (await mcpFeedback.list("artifact-agent", target)).messages.at(-1)
      ?.acknowledgedAt,
    null,
  );
  assert.equal(answer.inReplyTo, append.messageId);
  assert.equal(answer.threadId, before.threadId);

  const row = await artifactService.saveDraft(artifact.ref, {
    ...input,
    anchor: { type: "row", blockId: "samples", rowId: "one" },
    message: "Confirm the control count.",
  });
  await artifactService.submitFeedback(artifact.ref, row.feedbackId);
  const projected = (
    await mcpFeedback.list("artifact-agent", target)
  ).messages.find(({ messageId }) => messageId === row.feedbackId);
  assert.deepEqual(projected?.context, {
    blockType: "table",
    text: "Sample: Control\nTotal: 12",
  });
});
