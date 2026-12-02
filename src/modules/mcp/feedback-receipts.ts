import {
  checkDirectory,
  digest,
  makeDirectory,
  tryReadJSON,
  writeJSON,
} from "../artifacts/repository";
import {
  ArtifactError,
  date,
  record,
  type ArtifactFeedback,
} from "../artifacts/schema";
import { pluginDataDirectory } from "../data-directory";
import type { ReviewMessage, ReviewThread } from "../markdown/review-model";
import { targetURI, type McpTarget } from "./contract";

export interface FeedbackReceipt {
  threadId: string;
  messageId: string;
  publicationId: string;
}

type ReceiptTimes = Record<string, string>;
type PublishedHuman = FeedbackReceipt;
let consumers: (target: McpTarget) => readonly string[] = () => [];

export function setFeedbackConsumerLookup(lookup: typeof consumers): void {
  consumers = lookup;
}

export const receiptKey = (receipt: FeedbackReceipt): string =>
  JSON.stringify([receipt.threadId, receipt.messageId, receipt.publicationId]);

export function publicationId(message: {
  submittedAt?: string;
  publicationId?: string;
}): string {
  // Existing shared files predate publication IDs. Their submission timestamp
  // identifies the legacy publication within its message.
  return (
    message.publicationId ??
    `legacy-${message.submittedAt!.replace(/[^0-9]/g, "")}`
  );
}

export function humanReviewReceipts(
  thread: Pick<ReviewThread, "id" | "messages">,
): PublishedHuman[] {
  return thread.messages
    .filter(
      (message) =>
        message.state === "submitted" && message.source.agent === "human",
    )
    .map((message) => reviewReceipt(thread.id, message));
}

export function reviewReceipt(
  threadId: string,
  message: ReviewMessage,
): FeedbackReceipt {
  return {
    threadId,
    messageId: message.id,
    publicationId: publicationId(message),
  };
}

export function artifactThreadIds(entries: readonly ArtifactFeedback[]) {
  const parents = new Map(
    entries.map((candidate) => [
      candidate.feedbackId,
      candidate.parentFeedbackId,
    ]),
  );
  return (entry: ArtifactFeedback): string => {
    let root = entry.feedbackId;
    const visited = new Set<string>();
    while (!visited.has(root)) {
      visited.add(root);
      const parent = parents.get(root);
      if (!parent || !parents.has(parent)) return root;
      root = parent;
    }
    throw new ArtifactError(
      "INCOMPLETE_PACKAGE",
      "Artifact review has a cyclic parent reference",
    );
  };
}

export function artifactReceipt(
  threadId: string,
  entry: ArtifactFeedback,
): FeedbackReceipt {
  return {
    threadId,
    messageId: entry.feedbackId,
    publicationId: publicationId(entry),
  };
}

async function receiptPath(consumerId: string, target: McpTarget) {
  const key = await digest(
    new TextEncoder().encode(JSON.stringify([consumerId, targetURI(target)])),
  );
  return PathUtils.join(pluginDataDirectory(), "mcp-receipts", `${key}.json`);
}

async function readTimes(path: string): Promise<ReceiptTimes> {
  const times: ReceiptTimes = Object.create(null);
  const directory = PathUtils.parent(path)!;
  if (!(await IOUtils.exists(directory))) return times;
  await checkDirectory(directory);
  const data = await tryReadJSON(path);
  if (data) {
    const stored = record(
      data.value,
      ["version", "times"],
      "feedback receipts",
    );
    if (
      stored.version !== 1 ||
      !stored.times ||
      typeof stored.times !== "object" ||
      Array.isArray(stored.times)
    )
      throw new ArtifactError(
        "INCOMPLETE_PACKAGE",
        "Feedback receipts are invalid",
      );
    for (const [key, value] of Object.entries(stored.times))
      times[key] = date(value, "feedback acknowledgment timestamp");
  }
  return times;
}

export async function feedbackReceiptTimes(
  consumerId: string,
  target: McpTarget,
): Promise<ReceiptTimes> {
  return readTimes(await receiptPath(consumerId, target));
}

const receiptWrites = new Map<string, Promise<string[]>>();

export async function acknowledgeFeedback(
  consumerId: string,
  target: McpTarget,
  readKeys: () => Promise<ReadonlySet<string>>,
  receipts: FeedbackReceipt[],
  guard?: () => void,
): Promise<string[]> {
  const path = await receiptPath(consumerId, target);
  const operation = (receiptWrites.get(path) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const existing = await readTimes(path);
      await makeDirectory(PathUtils.parent(path)!);
      const keys = await readKeys();
      const requested = receipts.map(receiptKey);
      if (requested.some((key) => !keys.has(key)))
        throw new ArtifactError(
          "FEEDBACK_NOT_FOUND",
          "Feedback publication is unavailable",
        );
      const next: ReceiptTimes = Object.fromEntries(
        Object.entries(existing).filter(([key]) => keys.has(key)),
      );
      const at = new Date().toISOString();
      const result = requested.map((key) => (next[key] ??= at));
      guard?.();
      if (requested.some((key) => !existing[key]))
        await writeJSON(path, { version: 1, times: next });
      return result;
    });
  receiptWrites.set(path, operation);
  try {
    return await operation;
  } finally {
    if (receiptWrites.get(path) === operation) receiptWrites.delete(path);
  }
}

export async function assertFeedbackAcknowledged(
  consumerId: string,
  target: McpTarget,
  receipt: FeedbackReceipt,
) {
  if (!(await feedbackReceiptTimes(consumerId, target))[receiptKey(receipt)])
    throw new ArtifactError(
      "INVALID_STATE",
      "Acknowledge the feedback publication before replying",
    );
}

export class FeedbackAwaitingAcknowledgment extends ArtifactError {
  constructor() {
    super(
      "INVALID_STATE",
      "Authorized review clients still need to acknowledge this feedback",
      true,
    );
  }
}

/** Capture the reviewers whose receipts cover the current published messages. */
export async function feedbackResolutionGuard(
  target: McpTarget,
  messages: PublishedHuman[],
) {
  if (!messages.length) return;
  const checked = new Set<string>();
  const outstanding = () =>
    consumers(target).filter((consumer) => !checked.has(consumer));
  let pending = outstanding();
  while (pending.length) {
    const results = await Promise.all(
      pending.map(async (consumer) => {
        const receipts = await feedbackReceiptTimes(consumer, target);
        return [
          consumer,
          messages.every((receipt) => !!receipts[receiptKey(receipt)]),
        ] as const;
      }),
    );
    const current = consumers(target);
    for (const [consumer, acknowledged] of results) {
      if (acknowledged) checked.add(consumer);
      else if (current.includes(consumer))
        throw new FeedbackAwaitingAcknowledgment();
    }
    pending = outstanding();
  }
  return () => {
    if (outstanding().length) throw new FeedbackAwaitingAcknowledgment();
  };
}
