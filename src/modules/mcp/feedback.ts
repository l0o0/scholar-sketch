import { itemForRef } from "../research-package/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  parseSource,
  record,
  text,
  type ArtifactSource,
} from "../research-package/schema";
import { collabService } from "../markdown/collab-service";
import { citationOccurrences } from "../markdown/paper/citations";
import { assertCleanEditors } from "../markdown/live-editors";
import { reviewService } from "../markdown/review";
import { reviewRevision, type ReviewThread } from "../markdown/review-model";
import { slidesReview, type SlideReviewThread } from "../slides/review";
import {
  acknowledgeFeedback,
  assertFeedbackAcknowledged,
  feedbackReceiptTimes,
  humanReviewReceipts,
  receiptKey,
  reviewReceipt,
  type FeedbackReceipt,
} from "./feedback-receipts";
import { targetURI, type ArtifactTarget } from "../research-package/target";

interface ListOptions {
  sinceRevision?: string;
  limit?: number;
  cursor?: string;
}

interface ReplyInput extends FeedbackReceipt {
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
  anchor: ReviewThread["anchor"] | SlideReviewThread["anchor"];
  quote?: string;
  inReplyTo?: string;
}

function receipt(value: unknown): FeedbackReceipt {
  const input = record(
    value,
    ["threadId", "messageId", "publicationId"],
    "feedback receipt",
  );
  return {
    threadId: id(input.threadId, "feedback thread ID"),
    messageId: id(input.messageId, "feedback message ID"),
    publicationId: id(input.publicationId, "feedback publication ID"),
  };
}

function unavailable(): never {
  throw new ArtifactError(
    "FEEDBACK_NOT_FOUND",
    "Feedback publication is unavailable",
  );
}

async function markdownItemID(target: ArtifactTarget) {
  const item = await itemForRef(target.ref);
  if (!item || item.deleted)
    throw new ArtifactError(
      "ITEM_NOT_FOUND",
      "Markdown attachment is unavailable",
    );
  return item.id;
}

function publicSource({
  agent,
  sessionId,
  model,
  at,
}: ArtifactSource): ArtifactSource {
  return { agent, sessionId, at, ...(model === undefined ? {} : { model }) };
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

async function publicMessages(
  target: ArtifactTarget,
): Promise<PublicMessage[]> {
  switch (target.kind) {
    case "markdown":
      return documentMessages(
        await reviewService.listPublished(await markdownItemID(target)),
      );
    case "slides":
      return documentMessages(await slidesReview.listPublished(target.ref));
    default:
      return invalid("feedback target kind");
  }
}

async function readListSnapshot(
  target: ArtifactTarget,
  sinceRevision?: string,
) {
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
  async list(
    consumerId: string,
    target: ArtifactTarget,
    options: ListOptions = {},
  ) {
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
    target: ArtifactTarget,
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
    target: ArtifactTarget,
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
        "body",
        "source",
      ],
      "feedback reply",
    );
    const { body, expectedRevision, source: submittedSource, ...keys } = input;
    const expected = receipt(keys);
    const source = parseSource(submittedSource);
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
    } else {
      invalid("feedback target kind");
    }
    return {
      ...response,
      revision: expectedRevision,
      inReplyTo: expected.messageId,
    };
  },
};
