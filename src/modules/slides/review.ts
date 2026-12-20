import {
  feedbackResolutionGuard,
  humanReviewReceipts,
} from "../mcp/feedback-receipts";
import { withAttachmentWrite } from "../attachment-sync";
import { slideBlockLabel } from "./block-text";
import { itemRef, randomID } from "../research-package/repository";
import {
  ArtifactError,
  array,
  hashId,
  id,
  invalid,
  parseSource,
  record,
  text,
  unique,
  type ArtifactIdentifier,
  type ArtifactRef,
  type ArtifactSource,
} from "../research-package/schema";
import {
  assertReviewAuthor,
  currentReviewAuthor,
  ownsReviewMessage,
} from "../markdown/review-identity";
import {
  MAX_REVIEW_MESSAGE_LENGTH,
  MAX_REVIEW_MESSAGES,
  MAX_REVIEW_QUOTE_LENGTH,
  MAX_REVIEW_THREADS,
  REVIEW_SCHEMA_VERSION,
  type ReviewAuthor,
  type ReviewMessage,
} from "../markdown/review-model";
import {
  createReviewStorage,
  parseReviewMessage,
} from "../markdown/review-storage";
import { readSlidesItem, readSlidesSnapshot } from "./service";

import { parseSlidePoint, type SlidePoint } from "./schema";

export interface SlideReviewLocation {
  pin?: SlidePoint;
  slideId: string;
  blockId?: string;
}

export interface SlideReviewAnchor extends SlideReviewLocation {
  snapshot: { slideIndex: number; text: string };
}

export type SlideReviewMessage = ReviewMessage;

export interface SlideReviewThread {
  id: string;
  kind: "comment" | "question";
  anchor: SlideReviewAnchor;
  baseRevision: string;
  resolved: boolean;
  messages: SlideReviewMessage[];
}

export interface SlideReviewBundle {
  target: ArtifactRef & { type: "slides" };
  revision: string;
  threads: SlideReviewThread[];
}

export type SaveSlideReviewDraft = {
  expectedRevision: string;
  body: string;
  allowPrevious?: boolean;
} & ({ anchor: SlideReviewLocation } | { threadId: string; messageId: string });

export interface PostSlideReviewQuestion {
  expectedRevision: string;
  anchor: SlideReviewLocation;
  body: string;
  source: ArtifactSource;
}

export interface ReplySlideReviewThread {
  expectedRevision: string;
  threadId: string;
  messageId: string;
  body: string;
  source: ArtifactSource;
}

function parseLocation(value: unknown): SlideReviewLocation {
  const input = record(
    value,
    ["slideId", "blockId", "pin"],
    "slide review anchor",
  );
  return {
    slideId: id(input.slideId, "review slide ID"),
    ...(input.pin === undefined ? {} : { pin: parseSlidePoint(input.pin) }),
    ...(input.blockId === undefined
      ? {}
      : { blockId: id(input.blockId, "review block ID") }),
  };
}

function parseThreads(value: unknown, state: ReviewMessage["state"]) {
  const input = record(value, ["schemaVersion", "threads"], "slide review");
  if (input.schemaVersion !== REVIEW_SCHEMA_VERSION)
    invalid("slide review schema version");
  const threads = array(
    input.threads,
    "slide review threads",
    MAX_REVIEW_THREADS,
  ).map((entry): SlideReviewThread => {
    const thread = record(
      entry,
      ["id", "anchor", "baseRevision", "kind", "resolved", "messages"],
      "slide review thread",
    );
    if (
      (thread.kind !== "comment" && thread.kind !== "question") ||
      typeof thread.resolved !== "boolean"
    )
      invalid("slide review thread state");
    const { snapshot, ...location } = record(
      thread.anchor,
      ["slideId", "blockId", "pin", "snapshot"],
      "slide review anchor",
    );
    const { slideIndex, text: savedText } = record(
      snapshot,
      ["slideIndex", "text"],
      "slide review snapshot",
    );
    if (
      typeof slideIndex !== "number" ||
      !Number.isSafeInteger(slideIndex) ||
      slideIndex < 0
    )
      invalid("slide review page index");
    const messages = unique(
      array(thread.messages, "slide review messages", MAX_REVIEW_MESSAGES).map(
        (entry) => parseReviewMessage(entry, state),
      ),
      (message) => message.id,
      "slide review message IDs",
    );
    if (!messages.length) invalid("empty slide review thread");
    return {
      id: id(thread.id, "slide review thread ID"),
      anchor: {
        ...parseLocation(location),
        snapshot: {
          slideIndex,
          text: text(
            savedText,
            "slide review snapshot",
            MAX_REVIEW_QUOTE_LENGTH,
            true,
          ),
        },
      },
      baseRevision: hashId(thread.baseRevision, "slide review base revision"),
      kind: thread.kind,
      resolved: thread.resolved,
      messages,
    };
  });
  unique(
    threads.flatMap(({ messages }) => messages),
    (message) => message.id,
    "slide review message IDs",
  );
  return unique(threads, (thread) => thread.id, "slide review thread IDs");
}

const storage = createReviewStorage({
  namespace: "slides-review",
  historyName: "slides-review",
  parseThreads,
});

export async function readPublishedSlideFeedbackIds(
  item: Zotero.Item,
): Promise<ReadonlySet<string>> {
  const { threads } = await storage.readPublishedReview(item);
  return new Set(
    threads.flatMap(({ messages }) => messages.map(({ id }) => id)),
  );
}

/**
 * Submitted threads and this account's private drafts both keep their base
 * revision readable for export and for external tools that load the context.
 */
export async function slideReviewBaseRevisions(
  item: Zotero.Item,
): Promise<Set<string>> {
  const { threads } = await storage.readPublishedReview(item);
  const drafts = await storage.readReviewDrafts(item, currentReviewAuthor());
  return new Set(
    [...threads, ...drafts].map(({ baseRevision }) => baseRevision),
  );
}

export async function slideRevisionHasReview(
  item: Zotero.Item,
  revision: string,
): Promise<boolean> {
  return (await slideReviewBaseRevisions(item)).has(revision);
}

/** The revision writer already owns the attachment lock. */
export async function assertPublishedSlideFeedback(
  item: Zotero.Item,
  feedbackIds: string[],
) {
  if (!feedbackIds.length) return;
  const ids = await readPublishedSlideFeedbackIds(item);
  if (feedbackIds.some((feedback) => !ids.has(feedback)))
    throw new ArtifactError(
      "FEEDBACK_NOT_FOUND",
      "Linked slide feedback has not been submitted",
    );
}

const queued = new Map<number, Promise<unknown>>();
const listeners = new Map<number, Set<() => void>>();

function notify(itemID: number) {
  for (const listener of listeners.get(itemID) ?? []) {
    try {
      listener();
    } catch (error) {
      ztoolkit.log("Slide review listener failed", error);
    }
  }
}

function subscribe(itemID: number, listener: () => void) {
  const callbacks = listeners.get(itemID) ?? new Set();
  listeners.set(itemID, callbacks);
  callbacks.add(listener);
  return () => {
    callbacks.delete(listener);
    if (!callbacks.size && listeners.get(itemID) === callbacks)
      listeners.delete(itemID);
  };
}

function assertEditable(item: Zotero.Item) {
  const library = Zotero.Libraries.get(item.libraryID);
  if (item.deleted || !library || !library.editable || !library.filesEditable)
    throw new ArtifactError(
      "READ_ONLY",
      "The library does not allow slide review writes",
    );
}

async function run<T>(
  target: ArtifactIdentifier,
  action: (item: Zotero.Item, author: ReviewAuthor) => Promise<T>,
): Promise<T> {
  const author = currentReviewAuthor();
  try {
    const item = await readSlidesItem(target);
    const operation = (queued.get(item.id) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        assertReviewAuthor(author);
        return action(item, author);
      });
    queued.set(item.id, operation);
    try {
      return await operation;
    } finally {
      if (queued.get(item.id) === operation) queued.delete(item.id);
    }
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    const code = (error as { code?: string })?.code;
    if (
      code === "WRITE_CONFLICT" ||
      code === "ATTACHMENT_SYNC_CONFLICT" ||
      code === "ATTACHMENT_SYNC_BUSY"
    )
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "The slide attachment changed during review. Reload and try again.",
        true,
      );
    ztoolkit.log("Slide review failed", error);
    throw new ArtifactError(
      "OPERATION_FAILED",
      "Slide review could not be completed",
      true,
    );
  }
}

function publish<T>(item: Zotero.Item, work: () => Promise<T>) {
  return withAttachmentWrite(
    item,
    () => {
      assertEditable(item);
      return work();
    },
    undefined,
    { waitForSync: false },
  );
}

async function writeShared(
  item: Zotero.Item,
  threads: SlideReviewThread[],
  expected: string | undefined,
  author: ReviewAuthor,
  expectedRevision?: string,
  assertAtCommit?: () => void,
) {
  const validate = async () => {
    assertEditable(item);
    if (expectedRevision !== undefined)
      await checkRevision(item, expectedRevision);
    assertReviewAuthor(author);
  };
  await storage.writePublishedReview(
    item,
    threads,
    expected,
    validate,
    author,
    assertAtCommit,
  );
  notify(item.id);
}

async function checkRevision(
  item: Zotero.Item,
  expected: string,
  allowPrevious = false,
) {
  const revision = hashId(expected, "expected slide revision");
  const current = await readSlidesSnapshot(item);
  if (current.revision === revision) return current;
  if (allowPrevious) return readSlidesSnapshot(item, revision);
  throw new ArtifactError(
    "WRITE_CONFLICT",
    "Slide review uses an outdated revision",
    true,
    current.revision,
  );
}

function makeAnchor(
  deck: Awaited<ReturnType<typeof readSlidesSnapshot>>["deck"],
  value: SlideReviewLocation,
): SlideReviewAnchor {
  const location = parseLocation(value);
  const slideIndex = deck.slides.findIndex(({ id }) => id === location.slideId);
  const slide = deck.slides[slideIndex];
  if (!slide) invalid("review slide ID");
  const block =
    location.blockId === undefined
      ? undefined
      : slide.blocks.find(({ id }) => id === location.blockId);
  if (location.blockId !== undefined && !block) invalid("review block ID");
  const summary = (block ? [block] : slide.blocks)
    .map((entry) => slideBlockLabel(slide, entry))
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_REVIEW_QUOTE_LENGTH);
  return { ...location, snapshot: { slideIndex, text: summary } };
}

function findThread(threads: SlideReviewThread[], threadId: string) {
  const key = id(threadId, "slide review thread ID");
  const thread = threads.find(({ id }) => id === key);
  if (!thread)
    throw new ArtifactError(
      "FEEDBACK_NOT_FOUND",
      "Slide review thread is unavailable",
    );
  return thread;
}

function submittedParent(thread: SlideReviewThread, messageId: string) {
  const key = id(messageId, "reply target message ID");
  if (
    !thread.messages.some(
      ({ id, state }) => id === key && state === "submitted",
    )
  )
    throw new ArtifactError(
      "FEEDBACK_NOT_FOUND",
      "Reply target is not submitted",
    );
  return key;
}

function setThread(
  threads: SlideReviewThread[],
  replacement: SlideReviewThread,
) {
  if (!threads.some(({ id }) => id === replacement.id))
    return replacement.messages.length ? [...threads, replacement] : threads;
  return threads.flatMap((thread) =>
    thread.id === replacement.id
      ? replacement.messages.length
        ? [replacement]
        : []
      : [thread],
  );
}

function merge(published: SlideReviewThread[], drafts: SlideReviewThread[]) {
  const pending = new Map(drafts.map((thread) => [thread.id, thread]));
  const shared = published.map((thread) => {
    const draft = pending.get(thread.id);
    if (!draft) return thread;
    pending.delete(thread.id);
    const known = new Set(thread.messages.map(({ id }) => id));
    return {
      ...thread,
      messages: [
        ...thread.messages,
        ...draft.messages.filter(({ id }) => !known.has(id)),
      ],
    };
  });
  return [...shared, ...pending.values()];
}

async function reviewDrafts(item: Zotero.Item, author: ReviewAuthor) {
  const drafts = await storage.readReviewDrafts(item, author);
  return drafts.flatMap((thread) => {
    const messages = thread.messages.filter((message) =>
      ownsReviewMessage(message, author),
    );
    return messages.length ? [{ ...thread, messages }] : [];
  });
}

function privateDraft(
  body: string,
  author: ReviewAuthor,
  inReplyTo?: string,
): SlideReviewMessage {
  return {
    id: randomID(),
    body: text(body, "slide review message", MAX_REVIEW_MESSAGE_LENGTH),
    author,
    state: "draft",
    source: {
      agent: "human",
      sessionId: "local-review",
      at: new Date().toISOString(),
    },
    ...(inReplyTo ? { inReplyTo } : {}),
  };
}

function externalMessage(
  body: string,
  source: ArtifactSource,
  inReplyTo?: string,
): SlideReviewMessage {
  const validated = parseSource(source);
  if (validated.agent.trim().toLowerCase() === "human")
    invalid("slide review agent");
  return {
    id: randomID(),
    body: text(body, "slide review message", MAX_REVIEW_MESSAGE_LENGTH),
    source: validated,
    submittedAt: new Date().toISOString(),
    state: "submitted",
    ...(inReplyTo ? { inReplyTo } : {}),
  };
}

function ensureOpen(thread: SlideReviewThread) {
  if (thread.resolved)
    throw new ArtifactError(
      "INVALID_STATE",
      "Reopen the slide review thread before replying",
    );
}

async function reviewBundle(
  target: ArtifactIdentifier,
  includeDrafts: boolean,
): Promise<SlideReviewBundle> {
  return run(target, async (item, author) => {
    const snapshot = await readSlidesSnapshot(item);
    const { threads } = await storage.readPublishedReview(item);
    const visible = includeDrafts
      ? merge(threads, await reviewDrafts(item, author))
      : threads;
    if ((await readSlidesSnapshot(item)).revision !== snapshot.revision)
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "Slide revision changed while loading review",
        true,
      );
    assertReviewAuthor(author);
    return {
      target: { ...snapshot.ref, type: "slides" },
      revision: snapshot.revision,
      threads: visible,
    };
  });
}

export const slidesReview = {
  subscribe,
  listPublished(target: ArtifactIdentifier) {
    return run(
      target,
      async (item) => (await storage.readPublishedReview(item)).threads,
    );
  },
  exportSubmitted(target: ArtifactIdentifier, revision: string) {
    return run(target, async (item, author): Promise<SlideReviewBundle> => {
      const snapshot = await readSlidesSnapshot(
        item,
        hashId(revision, "slide review export revision"),
      );
      const { threads } = await storage.readPublishedReview(item);
      assertReviewAuthor(author);
      return {
        target: { ...snapshot.ref, type: "slides" },
        revision: snapshot.revision,
        threads: threads.filter(
          ({ baseRevision }) => baseRevision === revision,
        ),
      };
    });
  },
  getReviewBundle(target: ArtifactIdentifier) {
    return reviewBundle(target, false);
  },
  list(target: ArtifactIdentifier) {
    return reviewBundle(target, true);
  },
  saveDraft(target: ArtifactIdentifier, input: SaveSlideReviewDraft) {
    return run(target, async (item, author) => {
      const reply = "threadId" in input;
      record(
        input,
        [
          "expectedRevision",
          "body",
          "allowPrevious",
          ...(reply ? ["threadId", "messageId"] : ["anchor"]),
        ],
        "slide review draft",
      );
      if (
        input.allowPrevious !== undefined &&
        typeof input.allowPrevious !== "boolean"
      )
        invalid("draft historical revision option");
      assertEditable(item);
      const { revision, deck } = await checkRevision(
        item,
        input.expectedRevision,
        input.allowPrevious,
      );
      const drafts = await reviewDrafts(item, author);
      let thread: SlideReviewThread;
      if (reply) {
        const shared = findThread(
          (await storage.readPublishedReview(item)).threads,
          input.threadId,
        );
        ensureOpen(shared);
        const inReplyTo = submittedParent(shared, input.messageId);
        thread = {
          ...shared,
          messages: [
            ...(drafts.find(({ id }) => id === shared.id)?.messages ?? []),
            privateDraft(input.body, author, inReplyTo),
          ],
        };
      } else {
        thread = {
          id: randomID(),
          kind: "comment",
          anchor: makeAnchor(deck, input.anchor),
          baseRevision: revision,
          resolved: false,
          messages: [privateDraft(input.body, author)],
        };
      }
      await storage.writeReviewDrafts(item, setThread(drafts, thread), author);
      notify(item.id);
      return thread;
    });
  },
  submit(target: ArtifactIdentifier, threadId: string, messageId: string) {
    return run(target, (item, author) =>
      publish(item, async () => {
        const published = await storage.readPublishedReview(item);
        const drafts = await reviewDrafts(item, author);
        const thread = findThread(merge(published.threads, drafts), threadId);
        const message = thread.messages.find(({ id }) => id === messageId);
        if (!message || !ownsReviewMessage(message, author))
          throw new ArtifactError(
            "INVALID_STATE",
            "Only the author can submit slide feedback",
          );
        if (message.state === "draft") {
          ensureOpen(thread);
          if (message.inReplyTo) submittedParent(thread, message.inReplyTo);
        }
        const shared: SlideReviewThread = {
          ...thread,
          messages: thread.messages.flatMap((entry): SlideReviewMessage[] => {
            if (entry.state === "submitted") return [entry];
            return entry.id === messageId
              ? [
                  {
                    ...entry,
                    author,
                    state: "submitted",
                    submittedAt: new Date().toISOString(),
                    publicationId: randomID(),
                  },
                ]
              : [];
          }),
        };
        if (message.state === "draft")
          await writeShared(
            item,
            setThread(published.threads, shared),
            published.source,
            author,
          );
        const previous = drafts.find(({ id }) => id === thread.id);
        if (previous?.messages.some(({ id }) => id === messageId)) {
          await storage.writeReviewDrafts(
            item,
            setThread(drafts, {
              ...previous,
              messages: previous.messages.filter(({ id }) => id !== messageId),
            }),
            author,
          );
          notify(item.id);
        }
        return shared;
      }),
    );
  },
  withdraw(target: ArtifactIdentifier, threadId: string, messageId: string) {
    return run(target, (item, author) =>
      publish(item, async () => {
        const published = await storage.readPublishedReview(item);
        const drafts = await reviewDrafts(item, author);
        const thread = findThread(merge(published.threads, drafts), threadId);
        const message = thread.messages.find(({ id }) => id === messageId);
        if (!message || !ownsReviewMessage(message, author))
          throw new ArtifactError(
            "INVALID_STATE",
            "Only the author can withdraw slide feedback",
          );
        if (message.state === "draft") return thread;
        const draft: SlideReviewMessage = {
          ...message,
          author,
          state: "draft",
        };
        delete draft.submittedAt;
        delete draft.publicationId;
        const prior = drafts.find(({ id }) => id === thread.id);
        const local = {
          ...thread,
          messages: [
            ...(prior?.messages.filter(({ id }) => id !== messageId) ?? []),
            draft,
          ],
        };
        await storage.writeReviewDrafts(item, setThread(drafts, local), author);
        const shared = {
          ...thread,
          messages: thread.messages.filter(
            ({ id, state }) => id !== messageId && state === "submitted",
          ),
        };
        await writeShared(
          item,
          setThread(published.threads, shared),
          published.source,
          author,
        );
        return { ...thread, messages: [...shared.messages, ...local.messages] };
      }),
    );
  },
  resolve(target: ArtifactIdentifier, threadId: string, resolved: boolean) {
    return run(target, (item, author) =>
      publish(item, async () => {
        if (typeof resolved !== "boolean") invalid("slide review resolution");
        const published = await storage.readPublishedReview(item);
        const shared = published.threads.find(({ id }) => id === threadId);
        if (shared) {
          const next = { ...shared, resolved };
          if (shared.resolved !== resolved) {
            const assertAtCommit = resolved
              ? await feedbackResolutionGuard(
                  { kind: "slides", ref: itemRef(item) },
                  humanReviewReceipts(shared),
                )
              : undefined;
            await writeShared(
              item,
              setThread(published.threads, next),
              published.source,
              author,
              undefined,
              assertAtCommit,
            );
          }
          return next;
        }
        const drafts = await reviewDrafts(item, author);
        const thread = { ...findThread(drafts, threadId), resolved };
        await storage.writeReviewDrafts(
          item,
          setThread(drafts, thread),
          author,
        );
        notify(item.id);
        return thread;
      }),
    );
  },
  postQuestion(
    target: ArtifactIdentifier,
    input: PostSlideReviewQuestion,
    assertAtCommit?: () => void,
  ) {
    return run(target, (item, author) =>
      publish(item, async () => {
        record(
          input,
          ["expectedRevision", "anchor", "body", "source"],
          "slide review question",
        );
        const snapshot = await checkRevision(item, input.expectedRevision);
        const published = await storage.readPublishedReview(item);
        const thread: SlideReviewThread = {
          id: randomID(),
          kind: "question",
          anchor: makeAnchor(snapshot.deck, input.anchor),
          baseRevision: snapshot.revision,
          resolved: false,
          messages: [externalMessage(input.body, input.source)],
        };
        await writeShared(
          item,
          [...published.threads, thread],
          published.source,
          author,
          snapshot.revision,
          assertAtCommit,
        );
        return thread;
      }),
    );
  },
  replyThread(
    target: ArtifactIdentifier,
    input: ReplySlideReviewThread,
    receipt?: {
      verify(thread: SlideReviewThread): Promise<void>;
      assertAtCommit?: () => void;
    },
  ) {
    return run(target, (item, author) =>
      publish(item, async () => {
        record(
          input,
          ["expectedRevision", "threadId", "messageId", "body", "source"],
          "slide review reply",
        );
        const { revision } = await checkRevision(item, input.expectedRevision);
        const published = await storage.readPublishedReview(item);
        const thread = findThread(published.threads, input.threadId);
        ensureOpen(thread);
        const inReplyTo = submittedParent(thread, input.messageId);
        await receipt?.verify(thread);
        const next = {
          ...thread,
          messages: [
            ...thread.messages,
            externalMessage(input.body, input.source, inReplyTo),
          ],
        };
        await writeShared(
          item,
          setThread(published.threads, next),
          published.source,
          author,
          revision,
          receipt?.assertAtCommit,
        );
        return next;
      }),
    );
  },
};
