import {
  checkDirectory,
  digest,
  itemForRef,
  serialized,
  tryReadJSON,
} from "../artifacts/repository";
import {
  ArtifactError,
  date,
  record,
  type ArtifactFeedback,
} from "../artifacts/schema";
import { pluginDataDirectory } from "../data-directory";
import type { ReviewMessage, ReviewThread } from "../markdown/review-model";
import {
  mcpTargetForItem,
  targetURI,
  type McpGrant,
  type McpTarget,
} from "./contract";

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

const hashText = (text: string) => digest(new TextEncoder().encode(text));
const receiptDirectory = () =>
  PathUtils.join(pluginDataDirectory(), "mcp-receipts");

async function receiptPaths(consumerId: string, target: McpTarget) {
  const [owner, key] = await Promise.all([
    hashText(consumerId),
    hashText(JSON.stringify([consumerId, targetURI(target)])),
  ]);
  const root = receiptDirectory();
  return {
    path: PathUtils.join(root, `${owner}.${key}.json`),
    legacy: PathUtils.join(root, `${key}.json`),
  };
}

/** Old candidates keyed receipts by both grant and target, without an owner prefix. */
export async function removeGrantReceipts(grant: McpGrant) {
  const root = receiptDirectory();
  if (!(await IOUtils.exists(root))) return;
  await checkDirectory(root);
  const names = await IOUtils.getChildren(root);
  const owner = await hashText(grant.id);
  const owned = names.filter((path) =>
    PathUtils.filename(path).startsWith(owner + "."),
  );
  const legacy = new Set(
    names.filter((path) =>
      /^[a-f0-9]{64}\.json$/.test(PathUtils.filename(path)),
    ),
  );
  if (legacy.size) {
    const targets = [...grant.targets];
    for (const target of grant.targets) {
      if (target.kind !== "container") continue;
      const container = await itemForRef(target.ref);
      if (!container || !container.isRegularItem()) continue;
      for (const id of container.getAttachments(true)) {
        const child = Zotero.Items.get(id);
        const ref = child && mcpTargetForItem(child);
        if (ref) targets.push(ref);
      }
    }
    for (const target of targets) {
      const { legacy: path } = await receiptPaths(grant.id, target);
      if (legacy.has(path)) owned.push(path);
    }
  }
  await Promise.all(
    owned.map((path) => IOUtils.remove(path, { ignoreAbsent: true })),
  );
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
  const { path, legacy } = await receiptPaths(consumerId, target);
  return readTimes((await IOUtils.exists(path)) ? path : legacy);
}

const receiptWrites = new Map<string, Promise<string[]>>();

export async function acknowledgeFeedback(
  consumerId: string,
  target: McpTarget,
  readKeys: () => Promise<ReadonlySet<string>>,
  receipts: FeedbackReceipt[],
  guard?: () => void,
): Promise<string[]> {
  const { path, legacy } = await receiptPaths(consumerId, target);
  const operation = (receiptWrites.get(path) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const migrate =
        !(await IOUtils.exists(path)) && (await IOUtils.exists(legacy));
      const existing = await readTimes(migrate ? legacy : path);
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
      if (migrate || requested.some((key) => !existing[key])) {
        const directory = receiptDirectory();
        await IOUtils.makeDirectory(directory, {
          permissions: 0o700,
          createAncestors: true,
          ignoreExisting: true,
        });
        await checkDirectory(directory);
        const bytes = new TextEncoder().encode(
          serialized({ version: 1, times: next }),
        );
        const temporary = await IOUtils.createUniqueFile(
          directory,
          ".receipt",
          0o600,
        );
        try {
          await IOUtils.write(temporary, bytes, { flush: true });
          guard?.();
          await IOUtils.move(temporary, path, { noOverwrite: false });
          if (migrate) await IOUtils.remove(legacy, { ignoreAbsent: true });
        } finally {
          await IOUtils.remove(temporary, { ignoreAbsent: true });
        }
      }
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
