import {
  feedbackResolutionGuard,
  humanReviewReceipts,
} from "../mcp/feedback-receipts";
import {
  markAttachmentForUpload,
  withAttachmentWrite,
} from "../attachment-sync";
import { itemRef, randomID } from "../artifacts/repository";
import {
  ArtifactError,
  hashId,
  id,
  invalid,
  parseSource,
  positiveID,
  record,
  text,
  type ArtifactSource,
} from "../artifacts/schema";
import {
  assertReviewAuthor,
  currentReviewAuthor,
  isReviewAttachment,
  ownsReviewMessage,
} from "./review-identity";
import {
  createReviewAnchor,
  MAX_REVIEW_MESSAGE_LENGTH,
  reviewRevision,
  type PostReviewQuestion,
  type ReplyReviewThread,
  type ReviewAnchor,
  type ReviewAuthor,
  type ReviewBundle,
  type ReviewMessage,
  type ReviewThread,
} from "./review-model";
import {
  parseReviewAnchor,
  readPublishedReview,
  readReviewDrafts,
  readReviewHistory,
  writePublishedReview,
  writeReviewDrafts,
} from "./review-storage";

type AssertCleanEditors = (
  item: Zotero.Item,
  content: string,
  refresh?: boolean,
) => Promise<void>;
const queued = new Map<number, Promise<unknown>>();
const listeners = new Map<number, Set<() => void>>();

async function getItem(itemID: number) {
  const item = await Zotero.Items.getAsync(
    positiveID(itemID, "Markdown item ID"),
  );
  if (!item || item.deleted)
    throw new ArtifactError(
      "ITEM_NOT_FOUND",
      "Markdown attachment is unavailable",
    );
  if (!isReviewAttachment(item))
    throw new ArtifactError(
      "UNSUPPORTED_ATTACHMENT",
      "Review requires a stored Markdown attachment",
    );
  return item;
}

function assertEditable(item: Zotero.Item) {
  const library = Zotero.Libraries.get(item.libraryID);
  if (!library || !library.editable || !library.filesEditable)
    throw new ArtifactError(
      "READ_ONLY",
      "The library does not allow Markdown review writes",
    );
}

function notify(itemID: number) {
  for (const listener of listeners.get(itemID) ?? []) {
    try {
      listener();
    } catch (error) {
      ztoolkit.log("Markdown review listener failed", error);
    }
  }
}

function subscribe(itemID: number, listener: () => void) {
  let current = listeners.get(itemID);
  if (!current) listeners.set(itemID, (current = new Set()));
  current.add(listener);
  return () => {
    current.delete(listener);
    if (!current.size && listeners.get(itemID) === current)
      listeners.delete(itemID);
  };
}

async function run<T>(
  itemID: number,
  action: (item: Zotero.Item, author: ReviewAuthor) => Promise<T>,
) {
  const author = currentReviewAuthor();
  const operation = (queued.get(itemID) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const item = await getItem(itemID);
      assertReviewAuthor(author);
      return action(item, author);
    });
  queued.set(itemID, operation);
  try {
    return await operation;
  } catch (error) {
    if (error instanceof ArtifactError) throw error;
    const code = (error as { code?: string })?.code;
    if (
      code === "WRITE_CONFLICT" ||
      code === "ATTACHMENT_SYNC_CONFLICT" ||
      code === "ATTACHMENT_SYNC_BUSY"
    ) {
      throw new ArtifactError(
        "WRITE_CONFLICT",
        "The attachment changed during review. Reload and try again.",
        true,
      );
    }
    ztoolkit.log("Markdown review operation failed", error);
    throw new ArtifactError(
      "OPERATION_FAILED",
      "Markdown review operation could not be completed",
      true,
    );
  } finally {
    if (queued.get(itemID) === operation) queued.delete(itemID);
  }
}

function threadById(threads: ReviewThread[], threadId: string) {
  const thread = threads.find(({ id }) => id === threadId);
  if (!thread)
    throw new ArtifactError(
      "FEEDBACK_NOT_FOUND",
      "Review thread is unavailable",
    );
  return thread;
}

function setThread(threads: ReviewThread[], thread: ReviewThread) {
  const index = threads.findIndex(({ id }) => id === thread.id);
  if (index < 0) return [...threads, thread];
  return threads.flatMap((existing, i) =>
    i === index ? (thread.messages.length ? [thread] : []) : [existing],
  );
}

function mergeThreads(published: ReviewThread[], drafts: ReviewThread[]) {
  let result = published;
  for (const draft of drafts) {
    const thread = result.find(({ id }) => id === draft.id);
    if (!thread) {
      result = [...result, draft];
      continue;
    }
    const ids = new Set(thread.messages.map(({ id }) => id));
    result = setThread(result, {
      ...thread,
      messages: [
        ...thread.messages,
        ...draft.messages.filter(({ id }) => !ids.has(id)),
      ],
    });
  }
  return result;
}

function reviewMessage(
  body: string,
  source: ArtifactSource,
  submittedAt?: string,
): ReviewMessage {
  return {
    id: randomID(),
    body: text(body, "review message", MAX_REVIEW_MESSAGE_LENGTH),
    source,
    ...(submittedAt ? { state: "submitted", submittedAt } : { state: "draft" }),
  };
}

function newDraft(body: string, author: ReviewAuthor): ReviewMessage {
  return {
    ...reviewMessage(body, {
      agent: "human",
      sessionId: "local-review",
      at: new Date().toISOString(),
    }),
    author,
  };
}

function stateError(message: string): never {
  throw new ArtifactError("INVALID_STATE", message);
}

async function readState(item: Zotero.Item, author: ReviewAuthor) {
  const [published, drafts] = await Promise.all([
    readPublishedReview(item),
    readReviewDrafts(item, author),
  ]);
  return { published, drafts };
}

function publishState<T>(item: Zotero.Item, action: () => Promise<T>) {
  return withAttachmentWrite(
    item,
    () => {
      assertEditable(item);
      return action();
    },
    undefined,
    { waitForSync: false },
  );
}

async function writePublished(
  item: Zotero.Item,
  threads: ReviewThread[],
  expected: string | undefined,
  author: ReviewAuthor,
  assertCurrent?: () => Promise<void>,
  assertAtCommit?: () => void,
) {
  await writePublishedReview(
    item,
    threads,
    expected,
    async () => {
      await assertCurrent?.();
      // Reserve the upload before committing so a failed upload-state save does
      // not turn an apparently failed submission into published feedback.
      await markAttachmentForUpload(item, { packageChanged: true });
    },
    async () => {
      await assertCurrent?.();
      assertReviewAuthor(author);
    },
    author,
    assertAtCommit,
  );
  notify(item.id);
}

async function listLocal(itemID: number) {
  return run(itemID, async (item, author) => {
    const { published, drafts } = await readState(item, author);
    return mergeThreads(published.threads, drafts);
  });
}

async function createDraft(
  itemID: number,
  {
    anchor,
    body,
    baseRevision,
  }: { anchor: ReviewAnchor; body: string; baseRevision: string },
) {
  return run(itemID, async (item, author) => {
    assertEditable(item);
    const thread: ReviewThread = {
      id: randomID(),
      anchor: parseReviewAnchor(anchor),
      baseRevision: hashId(baseRevision, "review base revision"),
      kind: "comment",
      resolved: false,
      messages: [newDraft(body, author)],
    };
    const drafts = await readReviewDrafts(item, author);
    await writeReviewDrafts(item, [...drafts, thread], author);
    notify(itemID);
    return thread;
  });
}

async function addDraft(itemID: number, threadId: string, body: string) {
  return run(itemID, async (item, author) => {
    assertEditable(item);
    const { published, drafts } = await readState(item, author);
    const thread = threadById(
      mergeThreads(published.threads, drafts),
      threadId,
    );
    if (thread.resolved) stateError("Reopen the thread before replying");
    const draft = newDraft(body, author);
    const draftThread = {
      ...thread,
      messages: [
        ...thread.messages.filter(({ state }) => state === "draft"),
        draft,
      ],
    };
    await writeReviewDrafts(item, setThread(drafts, draftThread), author);
    notify(itemID);
    return { ...thread, messages: [...thread.messages, draft] };
  });
}

async function submit(itemID: number, threadId: string, messageId: string) {
  return run(itemID, (item, author) =>
    publishState(item, async () => {
      const { published, drafts } = await readState(item, author);
      const thread = threadById(
        mergeThreads(published.threads, drafts),
        threadId,
      );
      const message = thread.messages.find(({ id }) => id === messageId);
      if (!message || !ownsReviewMessage(message, author))
        stateError("Only the author can submit feedback");
      if (thread.resolved && message.state === "draft")
        stateError("Reopen the thread before submitting a message");
      const publicThread: ReviewThread = {
        ...thread,
        messages: thread.messages.flatMap((entry) => {
          if (entry.id === messageId && entry.state === "draft") {
            return [
              {
                ...entry,
                author,
                state: "submitted",
                submittedAt: new Date().toISOString(),
                publicationId: randomID(),
              },
            ];
          }
          return entry.state === "submitted" ? [entry] : [];
        }),
      };
      if (message.state === "draft") {
        await writePublished(
          item,
          setThread(published.threads, publicThread),
          published.source,
          author,
        );
      }
      const local = drafts.find(({ id }) => id === threadId);
      if (!local?.messages.some(({ id }) => id === messageId)) return thread;
      const remaining = {
        ...local,
        messages: local.messages.filter(({ id }) => id !== messageId),
      };
      await writeReviewDrafts(item, setThread(drafts, remaining), author);
      return {
        ...thread,
        messages: [...publicThread.messages, ...remaining.messages],
      };
    }),
  );
}

async function withdraw(itemID: number, threadId: string, messageId: string) {
  return run(itemID, (item, author) =>
    publishState(item, async () => {
      const { published, drafts } = await readState(item, author);
      const thread = threadById(
        mergeThreads(published.threads, drafts),
        threadId,
      );
      const message = thread.messages.find(({ id }) => id === messageId);
      if (!message || !ownsReviewMessage(message, author))
        stateError("Only the author can withdraw feedback");
      if (message.state === "draft") return thread;
      const draft: ReviewMessage = {
        id: message.id,
        body: message.body,
        source: message.source,
        author,
        state: "draft",
      };
      const privateThread = {
        ...thread,
        messages: [
          ...thread.messages.filter(({ state }) => state === "draft"),
          draft,
        ],
      };
      // Make the private copy durable before removing the synced entry.
      await writeReviewDrafts(item, setThread(drafts, privateThread), author);
      const publicThread = {
        ...thread,
        messages: thread.messages.filter(
          ({ id, state }) => state === "submitted" && id !== messageId,
        ),
      };
      await writePublished(
        item,
        setThread(published.threads, publicThread),
        published.source,
        author,
      );
      return {
        ...thread,
        messages: [...publicThread.messages, ...privateThread.messages],
      };
    }),
  );
}

async function setResolved(
  itemID: number,
  threadId: string,
  resolved: boolean,
) {
  return run(itemID, async (item, author) => {
    assertEditable(item);
    if (typeof resolved !== "boolean") invalid("review resolution");
    const initial = await readPublishedReview(item);
    if (initial.threads.some(({ id }) => id === threadId)) {
      return publishState(item, async () => {
        const { published, drafts } = await readState(item, author);
        const shared = threadById(published.threads, threadId);
        const thread = { ...shared, resolved };
        const updated = setThread(published.threads, thread);
        const assertAtCommit =
          resolved && !shared.resolved
            ? await feedbackResolutionGuard(
                { kind: "markdown", ref: itemRef(item) },
                humanReviewReceipts(shared),
              )
            : undefined;
        await writePublished(
          item,
          updated,
          published.source,
          author,
          undefined,
          assertAtCommit,
        );
        return threadById(mergeThreads(updated, drafts), threadId);
      });
    }
    const drafts = await readReviewDrafts(item, author);
    const thread = { ...threadById(drafts, threadId), resolved };
    await writeReviewDrafts(item, setThread(drafts, thread), author);
    notify(itemID);
    return thread;
  });
}

async function diskContent(item: Zotero.Item) {
  const path = await item.getFilePathAsync();
  if (!path)
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown attachment must be downloaded before review",
      true,
    );
  if (Zotero.File.pathToFile(path).isSymlink()) {
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown review cannot use a symbolic link as its document",
    );
  }
  return IOUtils.readUTF8(path);
}

function externalSource(source: ArtifactSource) {
  const validated = parseSource(source);
  if (validated.agent.trim().toLowerCase() === "human") invalid("review agent");
  return validated;
}

async function readBundle(
  item: Zotero.Item,
  threadIds?: string[],
): Promise<ReviewBundle> {
  const { threads } = await readPublishedReview(item);
  const revision = await reviewRevision(await diskContent(item));
  const selected = threadIds?.map((threadId) => threadById(threads, threadId));
  return {
    target: { type: "markdown", ...itemRef(item) },
    revision,
    threads: selected ?? threads,
  };
}

async function writeExternal(
  item: Zotero.Item,
  expectedRevision: string,
  author: ReviewAuthor,
  assertCleanEditors: AssertCleanEditors,
  update: (
    doc: string,
    threads: ReviewThread[],
  ) => ReviewThread | Promise<ReviewThread>,
  assertAtCommit?: () => void,
) {
  return publishState(item, async () => {
    const doc = (await diskContent(item)).replace(/\r\n?/g, "\n");
    const revision = await reviewRevision(doc);
    function conflict() {
      return new ArtifactError(
        "WRITE_CONFLICT",
        "Markdown review is based on an outdated document revision",
        true,
        revision,
      );
    }
    if (revision !== hashId(expectedRevision, "expected Markdown revision"))
      throw conflict();
    await assertCleanEditors(item, doc, true);
    const { threads, source } = await readPublishedReview(item);
    const next = await update(doc, threads);
    await writePublished(
      item,
      setThread(threads, next),
      source,
      author,
      async () => {
        if ((await diskContent(item)).replace(/\r\n?/g, "\n") !== doc)
          throw conflict();
        await assertCleanEditors(item, doc);
      },
      assertAtCommit,
    );
    return next;
  });
}

async function restoreHistory(itemID: number, versionId: string) {
  return run(itemID, async (item, author) => {
    assertEditable(item);
    const version = (await readReviewHistory(item)).find(
      ({ id }) => id === versionId,
    );
    if (!version)
      throw new ArtifactError(
        "REVISION_NOT_FOUND",
        "Review history version is unavailable",
      );
    const { published, drafts } = await readState(item, author);
    const existing = new Map(
      mergeThreads(published.threads, drafts).map((thread) => [
        thread.id,
        thread,
      ]),
    );
    let restored = drafts;
    for (const thread of version.threads) {
      const prior = existing.get(thread.id);
      const known = new Set(prior?.messages.map(({ id }) => id));
      const recovered = thread.messages.flatMap((message) => {
        const { id, body, source } = message;
        return ownsReviewMessage(message, author) && !known.has(id)
          ? [{ id, body, source, author, state: "draft" as const }]
          : [];
      });
      if (!recovered.length) continue;
      restored = setThread(restored, {
        ...(prior ?? thread),
        messages: [
          ...(prior?.messages.filter(({ state }) => state === "draft") ?? []),
          ...recovered,
        ],
      });
    }
    if (restored !== drafts) {
      await writeReviewDrafts(item, restored, author);
      notify(itemID);
    }
    return mergeThreads(published.threads, restored);
  });
}

export const reviewService = {
  subscribe,
  listLocal,
  createDraft,
  addDraft,
  submit,
  withdraw,
  setResolved,
  restoreHistory,
  listHistory(itemID: number) {
    return run(itemID, readReviewHistory);
  },
  exportSubmitted(itemID: number, threadIds: string[]) {
    return run(itemID, (item) => readBundle(item, [...new Set(threadIds)]));
  },
  listPublished(itemID: number) {
    return run(
      itemID,
      async (item) => (await readPublishedReview(item)).threads,
    );
  },
  getReviewBundle(itemID: number) {
    return run(itemID, (item) => readBundle(item));
  },
  postQuestion(
    itemID: number,
    input: PostReviewQuestion,
    assertCleanEditors: AssertCleanEditors,
    assertAtCommit?: () => void,
  ) {
    return run(itemID, (item, author) => {
      record(
        input,
        ["expectedRevision", "from", "to", "body", "source"],
        "review question",
      );
      const source = externalSource(input.source);
      return writeExternal(
        item,
        input.expectedRevision,
        author,
        assertCleanEditors,
        (doc) => {
          const anchor = createReviewAnchor(doc, input.from, input.to);
          if (!anchor) invalid("review question range");
          return {
            id: randomID(),
            anchor,
            baseRevision: input.expectedRevision,
            kind: "question",
            resolved: false,
            messages: [
              reviewMessage(input.body, source, new Date().toISOString()),
            ],
          };
        },
        assertAtCommit,
      );
    });
  },
  replyThread(
    itemID: number,
    input: ReplyReviewThread,
    assertCleanEditors: AssertCleanEditors,
    receipt?: {
      messageId: string;
      verify(thread: ReviewThread): Promise<void>;
      assertAtCommit?: () => void;
    },
  ) {
    return run(itemID, (item, author) => {
      record(
        input,
        ["expectedRevision", "threadId", "body", "source"],
        "review reply",
      );
      const source = externalSource(input.source);
      return writeExternal(
        item,
        input.expectedRevision,
        author,
        assertCleanEditors,
        async (_doc, threads) => {
          const thread = threadById(
            threads,
            id(input.threadId, "review thread ID"),
          );
          if (thread.resolved) stateError("Review thread is resolved");
          await receipt?.verify(thread);
          return {
            ...thread,
            messages: [
              ...thread.messages,
              {
                ...reviewMessage(input.body, source, new Date().toISOString()),
                ...(receipt ? { inReplyTo: receipt.messageId } : {}),
              },
            ],
          };
        },
        receipt?.assertAtCommit,
      );
    });
  },
};
