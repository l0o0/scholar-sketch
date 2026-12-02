import {
  ArtifactError,
  array,
  date,
  hashId,
  id,
  invalid,
  parseSource,
  record,
  text,
  unique,
} from "../artifacts/schema";
import {
  makeDirectory,
  serialized,
  tryReadJSON,
  writeExclusive,
  writeJSON,
} from "../artifacts/repository";
import { pluginDataDirectory } from "../data-directory";
import {
  preserveFileDraft,
  readFileVersions,
  writeProtectedFile,
} from "../file-safety";
import {
  MAX_REVIEW_HEADING_LENGTH,
  MAX_REVIEW_JSON_BYTES,
  MAX_REVIEW_MESSAGE_LENGTH,
  MAX_REVIEW_MESSAGES,
  MAX_REVIEW_QUOTE_LENGTH,
  MAX_REVIEW_THREADS,
  REVIEW_CONTEXT_LENGTH,
  REVIEW_SCHEMA_VERSION,
  type ReviewAnchor,
  type ReviewAuthor,
  type ReviewMessage,
  type ReviewThread,
} from "./review-model";

import { assertReviewAuthor, matchesReviewAuthor } from "./review-identity";

const FILE_NAME = "markdown-review.json";

export function parseReviewAnchor(
  value: unknown,
  allowEmpty = false,
): ReviewAnchor {
  const input = record(
    value,
    ["from", "to", "quote", "prefix", "suffix", "heading"],
    "review anchor",
  );
  const { from, to } = input;
  const quote = text(
    input.quote,
    "review quote",
    MAX_REVIEW_QUOTE_LENGTH,
    allowEmpty,
  );
  if (
    typeof from !== "number" ||
    typeof to !== "number" ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to - from !== quote.length
  )
    invalid("review anchor range");
  return {
    from,
    to,
    quote,
    prefix: text(input.prefix, "review prefix", REVIEW_CONTEXT_LENGTH, true),
    suffix: text(input.suffix, "review suffix", REVIEW_CONTEXT_LENGTH, true),
    heading: text(
      input.heading,
      "review heading",
      MAX_REVIEW_HEADING_LENGTH,
      true,
    ),
  };
}

function parseMessage(
  value: unknown,
  state: ReviewMessage["state"],
): ReviewMessage {
  const input = record(
    value,
    ["id", "body", "source", "author", "state", "submittedAt"],
    "review message",
  );
  const source = parseSource(input.source);
  const author = input.author;
  if (
    author !== undefined &&
    (source.agent !== "human" ||
      typeof author !== "string" ||
      !/^(?:zotero:[1-9]\d*|local:[A-Za-z0-9_-]{1,64})$/.test(author))
  )
    invalid("review message author");
  if (
    input.state !== state ||
    (state === "draft" &&
      (input.submittedAt !== undefined || source.agent !== "human"))
  )
    invalid("review message state");
  return {
    id: id(input.id, "review message ID"),
    body: text(input.body, "review message", MAX_REVIEW_MESSAGE_LENGTH),
    source,
    ...(author === undefined ? {} : { author: author as ReviewAuthor }),
    state,
    ...(state === "submitted"
      ? { submittedAt: date(input.submittedAt, "review submission timestamp") }
      : {}),
  };
}

function parseThreads(
  value: unknown,
  state: ReviewMessage["state"],
): ReviewThread[] {
  const input = record(value, ["schemaVersion", "threads"], "review document");
  if (input.schemaVersion !== REVIEW_SCHEMA_VERSION)
    invalid("review schema version");
  return unique(
    array(input.threads, "review threads", MAX_REVIEW_THREADS).map((entry) => {
      const thread = record(
        entry,
        ["id", "anchor", "baseRevision", "kind", "resolved", "messages"],
        "review thread",
      );
      if (
        (thread.kind !== "comment" && thread.kind !== "question") ||
        typeof thread.resolved !== "boolean"
      )
        invalid("review thread state");
      const messages = unique(
        array(thread.messages, "review messages", MAX_REVIEW_MESSAGES).map(
          (message) => parseMessage(message, state),
        ),
        (message) => message.id,
        "review message IDs",
      );
      if (!messages.length) invalid("empty review thread");
      return {
        id: id(thread.id, "review thread ID"),
        anchor: parseReviewAnchor(thread.anchor),
        baseRevision: hashId(thread.baseRevision, "review base revision"),
        kind: thread.kind,
        resolved: thread.resolved,
        messages,
      };
    }),
    (thread) => thread.id,
    "review thread IDs",
  );
}

function packageDirectory(item: Zotero.Item) {
  return PathUtils.join(
    Zotero.Attachments.getStorageDirectory(item).path,
    "review",
  );
}

function draftPath(item: Zotero.Item, author: ReviewAuthor) {
  return PathUtils.join(
    pluginDataDirectory(),
    "markdown-review",
    author.startsWith("zotero:") ? author.slice("zotero:".length) : "local",
    String(item.libraryID),
    id(item.key, "attachment key"),
    FILE_NAME,
  );
}

function historyIdentity(item: Zotero.Item) {
  return { libraryID: item.libraryID, key: `${item.key}-review` };
}

async function checkDirectory(path: string) {
  if (
    (await IOUtils.exists(path)) &&
    (Zotero.File.pathToFile(path).isSymlink() ||
      (await IOUtils.stat(path)).type !== "directory")
  )
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown review directory is unavailable or invalid",
    );
}

async function read(path: string, state: ReviewMessage["state"]) {
  try {
    const file = await tryReadJSON(path, MAX_REVIEW_JSON_BYTES);
    return file
      ? { threads: parseThreads(file.value, state), source: file.source }
      : { threads: [] };
  } catch (error) {
    ztoolkit.log("Could not read Markdown review data", error);
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown review data is unavailable or invalid",
      true,
    );
  }
}

export async function readPublishedReview(item: Zotero.Item) {
  const dir = packageDirectory(item);
  await checkDirectory(PathUtils.parent(dir)!);
  await checkDirectory(dir);
  return read(PathUtils.join(dir, FILE_NAME), "submitted");
}

export async function readReviewDrafts(
  item: Zotero.Item,
  author: ReviewAuthor,
) {
  const own = await read(draftPath(item, author), "draft");
  let threads = own.threads;
  if (own.source === undefined && author.startsWith("zotero:")) {
    const local: ReviewAuthor = `local:${Zotero.Users.getLocalUserKey()}`;
    const prior = await read(draftPath(item, local), "draft");
    if (prior.threads.length && matchesReviewAuthor(local, author)) {
      // The signed-in file becomes authoritative on the next write, including
      // an empty file when the final private draft is submitted.
      threads = prior.threads.flatMap((thread) => {
        const messages = thread.messages.filter(
          (message) => message.author === local,
        );
        return messages.length ? [{ ...thread, messages }] : [];
      });
    }
  }
  // This account-owned directory is trusted for existing private drafts.
  // Legacy messages loaded from the synced package never receive ownership.
  return threads.map((thread) => ({
    ...thread,
    messages: thread.messages.map((message) =>
      message.author === undefined ? { ...message, author } : message,
    ),
  }));
}

function reviewData(threads: ReviewThread[], state: ReviewMessage["state"]) {
  const value = { schemaVersion: REVIEW_SCHEMA_VERSION, threads };
  parseThreads(value, state);
  return value;
}

export async function writeReviewDrafts(
  item: Zotero.Item,
  drafts: ReviewThread[],
  author: ReviewAuthor,
) {
  const path = draftPath(item, author);
  await makeDirectory(PathUtils.parent(path)!);
  assertReviewAuthor(author);
  await writeJSON(path, reviewData(drafts, "draft"), MAX_REVIEW_JSON_BYTES);
}

export async function writePublishedReview(
  item: Zotero.Item,
  threads: ReviewThread[],
  expected: string | undefined,
  beforeWrite: () => Promise<void>,
  assertCurrentDocument: () => Promise<void>,
  author: ReviewAuthor,
) {
  const dir = packageDirectory(item);
  await checkDirectory(PathUtils.parent(dir)!);
  await makeDirectory(dir);
  const path = PathUtils.join(dir, FILE_NAME);
  if ((await IOUtils.exists(path)) && Zotero.File.pathToFile(path).isSymlink())
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Markdown review cannot use a symbolic link",
    );
  const data = reviewData(threads, "submitted");
  const content = serialized(data, MAX_REVIEW_JSON_BYTES);
  const identity = historyIdentity(item);
  // Preserve the latest local review even if Zotero later replaces the package.
  await preserveFileDraft(identity, content);
  await beforeWrite();
  if (expected === undefined) {
    await writeExclusive(
      path,
      new TextEncoder().encode(content),
      assertCurrentDocument,
    );
  } else {
    await writeProtectedFile(
      path,
      content,
      { content: expected },
      identity,
      () => {
        assertReviewAuthor(author);
        return writeJSON(path, data, MAX_REVIEW_JSON_BYTES);
      },
      undefined,
      assertCurrentDocument,
    );
  }
}

export async function readReviewHistory(item: Zotero.Item) {
  return (await readFileVersions(historyIdentity(item))).map(
    ({ id, created, kind, content }) => ({
      id,
      created,
      kind,
      threads: parseThreads(JSON.parse(content), "submitted"),
    }),
  );
}
