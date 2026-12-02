import { chartPointText } from "../artifacts/chart";
import { itemForRef } from "../artifacts/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  parseSource,
  record,
  text,
  type ArtifactAnchor,
  type ArtifactFeedback,
  type ArtifactRevision,
  type ArtifactSource,
} from "../artifacts/schema";
import { artifactService } from "../artifacts/service";
import { collabService } from "../markdown/collab-service";
import { citationOccurrences } from "../markdown/paper/citations";
import { assertCleanEditors } from "../markdown/live-editors";
import { reviewService } from "../markdown/review";
import { reviewRevision, type ReviewThread } from "../markdown/review-model";
import { slidesReview, type SlideReviewThread } from "../slides/review";
import {
  acknowledgeFeedback,
  artifactReceipt,
  artifactThreadIds,
  assertFeedbackAcknowledged,
  feedbackReceiptTimes,
  humanReviewReceipts,
  receiptKey,
  reviewReceipt,
  type FeedbackReceipt,
} from "./feedback-receipts";
import { targetURI, type McpTarget } from "./contract";

interface ListOptions {
  sinceRevision?: string;
  limit?: number;
  cursor?: string;
}

interface ReplyInput extends FeedbackReceipt {
  suggestedRevision?: string;
  expectedRevision: string;
  body: string;
  source: ArtifactSource;
}

interface PublicMessage extends FeedbackReceipt {
  body: string;
  source: ArtifactSource;
  submittedAt: string;
  baseRevision: string;
  kind: "comment" | "question";
  resolved: boolean;
  anchor: ReviewThread["anchor"] | SlideReviewThread["anchor"] | ArtifactAnchor;
  quote?: string;
  inReplyTo?: string;
  suggestedRevision?: string;
}

function receipt(value: unknown): FeedbackReceipt {
  const input = record(
    value,
    ["threadId", "messageId", "publicationId"],
    "feedback receipt",
  );
  const { messageId } = input;
  return {
    threadId: id(input.threadId, "feedback thread ID"),
    messageId:
      typeof messageId === "string" &&
      /^~[A-Za-z0-9][A-Za-z0-9_-]{0,79}~[0-9]{1,3}$/.test(messageId)
        ? messageId
        : id(messageId, "feedback message ID"),
    publicationId: id(input.publicationId, "feedback publication ID"),
  };
}

function unavailable(): never {
  throw new ArtifactError(
    "FEEDBACK_NOT_FOUND",
    "Feedback publication is unavailable",
  );
}

async function markdownItemID(target: McpTarget) {
  const item = await itemForRef(target.ref);
  if (!item || item.deleted)
    throw new ArtifactError(
      "ITEM_NOT_FOUND",
      "Markdown attachment is unavailable",
    );
  return item.id;
}

function artifactReplyReceipt(
  threadId: string,
  entry: ArtifactFeedback,
  index: number,
): FeedbackReceipt {
  // Artifact replies are append-only and use a distinct ID namespace.
  return {
    ...artifactReceipt(threadId, entry),
    messageId: `~${entry.feedbackId}~${index}`,
  };
}

function publicSource({
  agent,
  sessionId,
  model,
  at,
}: ArtifactSource): ArtifactSource {
  return { agent, sessionId, at, ...(model === undefined ? {} : { model }) };
}

function artifactMessages(feedback: ArtifactFeedback[]): PublicMessage[] {
  const rootId = artifactThreadIds(feedback);
  const ids = new Set(feedback.map(({ feedbackId }) => feedbackId));
  return feedback.flatMap((entry) => {
    const threadId = rootId(entry);
    const key = artifactReceipt(threadId, entry);
    const { anchor } = entry;
    const shared = {
      threadId,
      baseRevision: entry.baseRevision,
      kind: entry.kind,
      resolved: entry.state === "resolved",
      anchor:
        anchor.type === "region" && anchor.blockId === undefined
          ? {
              type: anchor.type,
              x: anchor.x,
              y: anchor.y,
              width: anchor.width,
              height: anchor.height,
            }
          : anchor,
      ...(entry.quote === undefined ? {} : { quote: entry.quote }),
    };
    return [
      {
        ...shared,
        ...key,
        body: entry.message,
        source: publicSource(entry.source),
        submittedAt: entry.submittedAt!,
        ...(entry.parentFeedbackId && ids.has(entry.parentFeedbackId)
          ? { inReplyTo: entry.parentFeedbackId }
          : {}),
      },
      ...entry.replies.map((reply, index) => ({
        ...shared,
        ...artifactReplyReceipt(threadId, entry, index),
        body: reply.message,
        source: publicSource(reply.source),
        submittedAt: reply.at,
        inReplyTo: entry.feedbackId,
        ...(reply.suggestedRevision === undefined
          ? {}
          : { suggestedRevision: reply.suggestedRevision }),
      })),
    ];
  });
}

function documentMessages(
  threads: (ReviewThread | SlideReviewThread)[],
): PublicMessage[] {
  return threads.flatMap((thread) => {
    const ids = new Set(thread.messages.map(({ id }) => id));
    return thread.messages.map((message) => ({
      ...reviewReceipt(thread.id, message),
      body: message.body,
      source: publicSource(message.source),
      submittedAt: message.submittedAt!,
      baseRevision: thread.baseRevision,
      resolved: thread.resolved,
      kind: thread.kind,
      anchor: thread.anchor,
      quote:
        "quote" in thread.anchor
          ? thread.anchor.quote
          : thread.anchor.snapshot.text,
      ...(message.inReplyTo && ids.has(message.inReplyTo)
        ? { inReplyTo: message.inReplyTo }
        : {}),
    }));
  });
}

async function publicMessages(target: McpTarget): Promise<PublicMessage[]> {
  switch (target.kind) {
    case "markdown":
      return documentMessages(
        await reviewService.listPublished(await markdownItemID(target)),
      );
    case "slides":
      return documentMessages(await slidesReview.listPublished(target.ref));
    case "artifact":
      return artifactMessages(
        await artifactService.listSubmittedFeedback(target.ref),
      );
    default:
      return invalid("feedback target kind");
  }
}

function artifactContext(revision: ArtifactRevision, anchor: ArtifactAnchor) {
  const limit = 2048;
  if (anchor.type === "artifact") return;
  if (revision.kind !== "report")
    return anchor.type === "point"
      ? { available: false }
      : { text: revision.content.caption?.slice(0, limit) ?? "" };
  const block = revision.content.blocks.find(({ id }) => id === anchor.blockId);
  if (!block) return { available: false };
  if (anchor.type === "point") {
    const point =
      block.type === "chart" &&
      block.points.find(({ id }) => id === anchor.pointId);
    return point && block.type === "chart"
      ? {
          blockType: block.type,
          chartType: block.chartType,
          point,
          text: chartPointText(block, point),
        }
      : { available: false };
  }
  if (block.type === "chart")
    return {
      blockType: block.type,
      chartType: block.chartType,
      text: block.caption?.slice(0, limit) ?? "",
    };
  if (block.type === "markdown")
    return { blockType: block.type, text: block.markdown.slice(0, limit) };
  if (block.type === "image")
    return {
      blockType: block.type,
      text: block.caption?.slice(0, limit) ?? "",
    };
  if (block.type === "mermaid")
    return {
      blockType: block.type,
      text: (block.caption ?? block.text).slice(0, limit),
    };
  const row =
    anchor.type === "row"
      ? block.rows.find(({ id }) => id === anchor.rowId)
      : undefined;
  if (anchor.type === "row" && !row) return { available: false };
  const text = block.columns
    .map(({ id, label }) => (row ? `${label}: ${row.cells[id] ?? ""}` : label))
    .join("\n");
  return { blockType: block.type, text: text.slice(0, limit) };
}

async function readListSnapshot(target: McpTarget, sinceRevision?: string) {
  if (target.kind === "artifact") {
    const { revision, feedback } = await artifactService.readFeedbackSnapshot(
      target.ref,
    );
    const revisions = new Map<string, Promise<ArtifactRevision>>();
    return {
      revision,
      messages: artifactMessages(feedback),
      changes: undefined,
      async context({ anchor, baseRevision }: PublicMessage) {
        if (!("type" in anchor) || anchor.type === "artifact") return;
        let historical = revisions.get(baseRevision);
        if (!historical) {
          historical = artifactService.getRevision(target.ref, baseRevision);
          revisions.set(baseRevision, historical);
        }
        try {
          return artifactContext(await historical, anchor);
        } catch (error) {
          if (
            error instanceof ArtifactError &&
            (error.code === "INCOMPLETE_PACKAGE" ||
              error.code === "REVISION_NOT_FOUND")
          )
            return { available: false };
          throw error;
        }
      },
    };
  }
  if (target.kind === "slides") {
    const bundle = await slidesReview.getReviewBundle(target.ref);
    return {
      revision: bundle.revision,
      messages: documentMessages(bundle.threads),
      changes: undefined,
      context({ anchor }: PublicMessage) {
        return "snapshot" in anchor ? anchor.snapshot : undefined;
      },
    };
  }
  if (target.kind !== "markdown") return invalid("feedback target kind");
  const bundle = await collabService.getPublishedReviewBundle(
    await markdownItemID(target),
    sinceRevision,
  );
  const contexts = new Map(
    bundle.context.map(({ threadId, heading, adjacent, range }) => [
      threadId,
      {
        heading,
        adjacent,
        ...(range ? { range } : {}),
        citationIds: [
          ...new Set(citationOccurrences(adjacent).map(({ id }) => id)),
        ],
      },
    ]),
  );
  return {
    revision: bundle.revision,
    messages: documentMessages(bundle.threads),
    changes: bundle.changes,
    context({ threadId }: PublicMessage) {
      return contexts.get(threadId);
    },
  };
}

function feedbackRevision(messages: PublicMessage[]) {
  return reviewRevision(JSON.stringify(messages));
}

export const mcpFeedback = {
  async list(consumerId: string, target: McpTarget, options: ListOptions = {}) {
    const input = record(
      options,
      ["sinceRevision", "limit", "cursor"],
      "feedback page options",
    );
    const sinceRevision =
      input.sinceRevision === undefined
        ? undefined
        : hashId(input.sinceRevision, "feedback baseline");
    const limit = input.limit === undefined ? 20 : input.limit;
    if (
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      invalid("feedback page limit");
    const { revision, messages, changes, context } = await readListSnapshot(
      target,
      sinceRevision,
    );
    const fingerprint = await feedbackRevision(messages);
    const pageId = await reviewRevision(
      JSON.stringify([
        consumerId,
        targetURI(target),
        fingerprint,
        revision,
        sinceRevision ?? null,
      ]),
    );
    let offset = 0;
    if (input.cursor !== undefined) {
      const value = text(input.cursor, "feedback cursor", 90);
      const parts = /^([a-f0-9]{64})\.([1-9][0-9]{0,6})$/.exec(value);
      if (!parts) invalid("feedback cursor");
      if (parts[1] !== pageId)
        throw new ArtifactError(
          "WRITE_CONFLICT",
          "Feedback page changed. Start a new pull.",
          true,
        );
      offset = Number(parts[2]);
      if (offset >= messages.length) invalid("feedback cursor");
    }
    const changed = sinceRevision === fingerprint ? [] : messages;
    const times = await feedbackReceiptTimes(consumerId, target);
    return {
      revision,
      feedbackRevision: fingerprint,
      messages: await Promise.all(
        changed.slice(offset, offset + limit).map(async (message) => {
          const nearby = await context(message);
          return {
            ...message,
            acknowledgedAt: times[receiptKey(message)] ?? null,
            ...(nearby === undefined ? {} : { context: nearby }),
          };
        }),
      ),
      ...(changes && sinceRevision !== fingerprint ? { changes } : {}),
      ...(offset + limit < changed.length
        ? { nextCursor: `${pageId}.${offset + limit}` }
        : {}),
    };
  },

  async ack(
    consumerId: string,
    target: McpTarget,
    input: { receipts: FeedbackReceipt[] },
    guard?: () => void,
  ) {
    const value = record(input, ["receipts"], "feedback acknowledgment");
    const receipts = array(value.receipts, "feedback receipts", 100).map(
      receipt,
    );
    if (!receipts.length) invalid("feedback receipts");
    const times = await acknowledgeFeedback(
      consumerId,
      target,
      async () => new Set((await publicMessages(target)).map(receiptKey)),
      receipts,
      guard,
    );
    return {
      receipts: receipts.map((entry, i) => ({
        ...entry,
        acknowledgedAt: times[i],
      })),
    };
  },

  async reply(
    consumerId: string,
    target: McpTarget,
    input: ReplyInput,
    guard?: () => void,
  ) {
    record(
      input,
      [
        "threadId",
        "messageId",
        "publicationId",
        "expectedRevision",
        "suggestedRevision",
        "body",
        "source",
      ],
      "feedback reply",
    );
    const {
      body,
      expectedRevision,
      suggestedRevision,
      source: submittedSource,
      ...keys
    } = input;
    if (suggestedRevision !== undefined && target.kind !== "artifact")
      invalid("suggested report revision");
    const expected = receipt(keys);
    const source = parseSource(submittedSource);
    if (expected.messageId.startsWith("~")) unavailable();
    if (source.agent.trim().toLowerCase() === "human")
      invalid("feedback reply agent");
    const verify = async (published: FeedbackReceipt[]) => {
      if (
        !published.some((entry) => receiptKey(entry) === receiptKey(expected))
      )
        unavailable();
      await assertFeedbackAcknowledged(consumerId, target, expected);
      guard?.();
    };
    let response: FeedbackReceipt;
    if (target.kind === "markdown") {
      const thread = await reviewService.replyThread(
        await markdownItemID(target),
        { threadId: expected.threadId, expectedRevision, body, source },
        assertCleanEditors,
        {
          messageId: expected.messageId,
          verify: (thread) => verify(humanReviewReceipts(thread)),
          assertAtCommit: guard,
        },
      );
      response = reviewReceipt(thread.id, thread.messages.at(-1)!);
    } else if (target.kind === "slides") {
      const thread = await slidesReview.replyThread(
        target.ref,
        {
          threadId: expected.threadId,
          messageId: expected.messageId,
          expectedRevision,
          body,
          source,
        },
        {
          verify: (thread) => verify(humanReviewReceipts(thread)),
          assertAtCommit: guard,
        },
      );
      response = reviewReceipt(thread.id, thread.messages.at(-1)!);
    } else if (target.kind === "artifact") {
      const entry = await artifactService.replyToAcknowledgedFeedback(
        target.ref,
        expected.messageId,
        { expectedRevision, message: body, source, suggestedRevision },
        {
          verify: (entry, threadId) =>
            verify(
              entry.source.agent === "human"
                ? [artifactReceipt(threadId, entry)]
                : [],
            ),
          assertAtCommit: guard,
        },
      );
      response = artifactReplyReceipt(
        expected.threadId,
        entry,
        entry.replies.length - 1,
      );
    } else {
      invalid("feedback target kind");
    }
    return {
      ...response,
      revision: expectedRevision,
      inReplyTo: expected.messageId,
    };
  },

  async stamp(_consumerId: string, target: McpTarget): Promise<string> {
    return feedbackRevision(await publicMessages(target));
  },
};
