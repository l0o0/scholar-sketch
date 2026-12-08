import type { CanvasAgentPreview } from "../../packages/whiteboard/src/model/agent-operations";
import { ArtifactError } from "./research-package/schema";
import type { SlidePatch } from "./slides/schema";

interface Session {
  sessionId: string;
  expectedRevision: string;
}

export type AgentRunState = "working" | "blocked" | "done" | "error" | "clear";
export type AgentBlockedKind = "permission" | "question" | "auth";
export interface AgentActivityTarget {
  slideId?: string;
  blockId?: string;
  from?: number;
  to?: number;
  frameId?: string;
  nodeIds?: string[];
}
export interface AgentActivityStatus {
  agent: string;
  sessionId: string;
  expectedRevision?: string;
  sequence: number;
  state: Exclude<AgentRunState, "clear">;
  kind?: AgentBlockedKind;
  progress?: number;
  title?: string;
  message?: string;
  target?: AgentActivityTarget;
  updatedAt: number;
}
export type AgentStatusInput = Omit<
  AgentActivityStatus,
  "state" | "updatedAt"
> & { state: AgentRunState };
interface Step {
  progress?: number;
  stepTitle?: string;
}

export type AgentEditPreview = Session &
  Step & {
    agent: string;
    sequence: number;
  } & (
    | {
        kind: "markdown";
        from: number;
        to: number;
        quote: string;
        text: string;
      }
    | CanvasAgentPreview
    | { kind: "slides"; patch: SlidePatch }
  );

interface Stream {
  itemID: number;
  owner: string;
  sequence: number;
  base?: string;
  explicit: boolean;
  advisory: boolean;
  status: AgentActivityStatus | null;
  preview: AgentEditPreview | null;
  writes: number;
  timer?: ReturnType<typeof setTimeout>;
}

const expiry = 120_000;
const terminalExpiry = 15_000;
const streams = new Map<string, Stream>();
// Admission for a real save must remain independent of the bounded presence cache.
const uncachedWrites = new Map<string, Stream>();
interface PreviewReads {
  pending: number;
  started: number;
  published: number;
  revision?: string;
}
const reads = new Map<number, PreviewReads>();
const views = new Map<
  number,
  Set<(preview: AgentEditPreview | null) => void>
>();
const statuses = new Map<
  number,
  Set<(status: AgentActivityStatus | null) => void>
>();
const commits = new Map<
  number,
  Set<(revision: string, base: string, target?: AgentActivityTarget) => void>
>();

function listen<T>(map: Map<number, Set<T>>, itemID: number, listener: T) {
  let group = map.get(itemID);
  if (!group) map.set(itemID, (group = new Set()));
  group.add(listener);
  return () => {
    group.delete(listener);
    if (!group.size && map.get(itemID) === group) map.delete(itemID);
  };
}

function deliver<A extends unknown[]>(
  listeners: Set<(...args: A) => void> | undefined,
  ...args: A
) {
  for (const listener of listeners ?? []) {
    try {
      listener(...args);
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
}

export function currentAgentEdit(itemID: number): AgentEditPreview | null {
  for (const stream of streams.values()) {
    if (stream.itemID === itemID && stream.preview) return stream.preview;
  }
  return null;
}

export function subscribeAgentEdit(
  itemID: number,
  listener: (preview: AgentEditPreview | null) => void,
) {
  const stop = listen(views, itemID, listener);
  listener(currentAgentEdit(itemID));
  return stop;
}

export function subscribeAgentEditCommit(
  itemID: number,
  listener: (
    revision: string,
    baseRevision: string,
    target?: AgentActivityTarget,
  ) => void,
) {
  return listen(commits, itemID, listener);
}

export function currentAgentStatus(itemID: number): AgentActivityStatus | null {
  for (const stream of streams.values()) {
    if (stream.itemID === itemID && stream.status) return stream.status;
  }
  return null;
}

export function subscribeAgentStatus(
  itemID: number,
  listener: (status: AgentActivityStatus | null) => void,
) {
  const stop = listen(statuses, itemID, listener);
  listener(currentAgentStatus(itemID));
  return stop;
}

function terminal(status: Pick<AgentStatusInput, "state"> | null) {
  return status?.state === "done" || status?.state === "error";
}

function streamKey(
  itemID: number,
  owner: string,
  sessionId: string,
  advisory: boolean,
) {
  return JSON.stringify([itemID, owner, sessionId, advisory]);
}

function getStream(
  itemID: number,
  owner: string,
  key: string,
  advisory = false,
  saving = false,
) {
  const store =
    uncachedWrites.has(key) ||
    (saving && !streams.has(key) && streams.size >= 128)
      ? uncachedWrites
      : streams;
  let stream = store.get(key);
  if (!stream) {
    if (!saving && streams.size >= 128)
      throw new ArtifactError(
        "LIMIT_EXCEEDED",
        "Too many active agent sessions",
        true,
      );
    stream = {
      itemID,
      owner,
      sequence: 0,
      preview: null,
      status: null,
      explicit: false,
      advisory,
      writes: 0,
    };
    store.set(key, stream);
  }
  return { store, stream };
}

function hide(stream: Stream) {
  const { preview, status } = stream;
  stream.preview = null;
  stream.status = null;
  if (preview) deliver(views.get(stream.itemID), null);
  if (status) deliver(statuses.get(stream.itemID), null);
}

function expire(key: string, stream: Stream, delay = expiry) {
  clearTimeout(stream.timer);
  if (stream.writes) return;
  const showTerminal = terminal(stream.status);
  stream.timer = setTimeout(
    () => {
      hide(stream);
      if (showTerminal && stream.sequence)
        expire(key, stream, expiry - terminalExpiry);
      else streams.delete(key);
    },
    showTerminal ? terminalExpiry : delay,
  );
}

function* entries() {
  yield* streams;
  yield* uncachedWrites;
}

// Only a checked disk revision may supersede an abandoned draft. A live write
// always retains its document until the persistence boundary resolves.
function canClaim(
  itemID: number,
  key: string,
  owner: string,
  verifiedRevision?: string,
  advisory?: AgentStatusInput,
) {
  for (const [otherKey, other] of entries()) {
    if (otherKey === key || other.itemID !== itemID) continue;
    if (
      advisory &&
      !other.advisory &&
      other.owner === owner &&
      (other.writes ||
        (other.status && (!terminal(other.status) || terminal(advisory))))
    )
      return false;
    // The sequence watermark may refer to a draft that has already been saved.
    const activeRevision =
      other.preview?.expectedRevision ?? other.status?.expectedRevision;
    if (
      !other.writes &&
      ((!other.preview && (!other.status || terminal(other.status))) ||
        (other.advisory && other.owner === owner && !advisory) ||
        (!advisory &&
          verifiedRevision &&
          activeRevision &&
          activeRevision !== verifiedRevision))
    )
      continue;
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Another agent session is active on this document",
      true,
    );
  }
  return true;
}

function replaceOthers(stream: Stream, publishingPreview = false) {
  let removedPreview = false;
  for (const other of streams.values()) {
    if (other === stream || other.itemID !== stream.itemID) continue;
    removedPreview ||= !!other.preview;
    other.preview = null;
    other.status = null;
  }
  if (removedPreview && !publishingPreview)
    deliver(views.get(stream.itemID), null);
}

function assertSequence(stream: Stream, sequence: number, base?: string) {
  // Existing preview-only clients can start at one on a different saved revision.
  const newBase =
    !stream.explicit && base && stream.base && base !== stream.base;
  if (stream.writes || (!newBase && sequence <= stream.sequence))
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Agent sequence is no longer current",
      true,
    );
}

export function publishAgentStatus(
  itemID: number,
  input: AgentStatusInput,
  owner: string,
  advisory = false,
) {
  const key = streamKey(itemID, owner, input.sessionId, advisory);
  const visible =
    input.state === "clear" ||
    canClaim(
      itemID,
      key,
      owner,
      input.expectedRevision,
      advisory ? input : undefined,
    );
  const { stream } = getStream(itemID, owner, key, advisory);
  assertSequence(stream, input.sequence);
  stream.sequence = input.sequence;
  stream.explicit = true;
  if (!visible || input.state === "clear") {
    hide(stream);
  } else {
    replaceOthers(stream);
    if (input.expectedRevision) stream.base = input.expectedRevision;
    if (
      (input.state !== "working" ||
        (stream.preview && stream.preview.expectedRevision !== stream.base)) &&
      stream.preview
    ) {
      stream.preview = null;
      deliver(views.get(itemID), null);
    }
    stream.status = { ...input, state: input.state, updatedAt: Date.now() };
    deliver(statuses.get(itemID), stream.status);
  }
  expire(key, stream);
}

function update(
  itemID: number,
  session: Session & { sequence: number },
  preview: AgentEditPreview | null,
  owner: string,
) {
  const key = streamKey(itemID, owner, session.sessionId, false);
  if (preview) canClaim(itemID, key, owner, session.expectedRevision);
  const { stream } = getStream(itemID, owner, key);
  if (!preview && stream.base && session.expectedRevision !== stream.base)
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "The withdrawal belongs to a different revision",
      true,
    );
  assertSequence(
    stream,
    session.sequence,
    preview ? session.expectedRevision : undefined,
  );
  stream.sequence = session.sequence;
  stream.base = session.expectedRevision;
  const previous = stream.preview;
  const previousStatus = stream.status;
  stream.preview = preview;
  if (preview) {
    replaceOthers(stream, true);
    const preceding = stream.status?.state === "working" ? stream.status : null;
    const target =
      preview.kind === "markdown"
        ? { from: preview.from, to: preview.to }
        : preview.kind === "canvas"
          ? { nodeIds: preview.affectedNodeIds }
          : { slideId: preview.patch.slideId, blockId: preview.patch.blockId };
    stream.status = {
      agent: preview.agent,
      sessionId: preview.sessionId,
      expectedRevision: preview.expectedRevision,
      sequence: preview.sequence,
      state: "working",
      target,
      title: preview.stepTitle ?? preceding?.title,
      progress: preview.progress ?? preceding?.progress,
      message: preceding?.message,
      updatedAt: Date.now(),
    };
  } else if (!stream.explicit) stream.status = null;
  if (preview || previous) deliver(views.get(itemID), preview);
  if (stream.status !== previousStatus)
    deliver(statuses.get(itemID), stream.status);
  expire(key, stream);
}

export function publishAgentEdit(
  itemID: number,
  preview: AgentEditPreview,
  owner: string,
) {
  update(itemID, preview, preview, owner);
}

export function withdrawAgentEdit(
  itemID: number,
  session: Session & { sequence: number },
  owner: string,
) {
  update(itemID, session, null, owner);
}

// A human-mode suggestion can finish without changing the document hash. A
// preview whose disk read straddles that submit must not revive the old draft.
export function withAgentPreviewRead<T>(
  itemID: number,
  owner: string,
  work: (publish: (preview: AgentEditPreview) => void) => Promise<T>,
): Promise<T> {
  return withAgentActivityRead(itemID, (checked) =>
    work((preview) =>
      checked(preview.expectedRevision, () =>
        publishAgentEdit(itemID, preview, owner),
      ),
    ),
  );
}

export async function withAgentActivityRead<T>(
  itemID: number,
  work: (
    checked: (revision: string, publish: () => void) => void,
  ) => Promise<T>,
): Promise<T> {
  const conflict = () =>
    new ArtifactError(
      "WRITE_CONFLICT",
      "The document or its preview changed while this draft was being checked",
      true,
    );
  for (const [, stream] of entries()) {
    if (stream.itemID === itemID && stream.writes) throw conflict();
  }
  const read = reads.get(itemID) ?? { pending: 0, started: 0, published: 0 };
  const order = ++read.started;
  reads.set(itemID, read);
  read.pending++;
  try {
    return await work((revision, publish) => {
      if (
        reads.get(itemID) !== read ||
        (order < read.published && revision !== read.revision)
      )
        throw conflict();
      publish();
      if (order > read.published) {
        read.published = order;
        read.revision = revision;
      }
    });
  } finally {
    read.pending--;
    if (read.pending === 0 && reads.get(itemID) === read) reads.delete(itemID);
  }
}

export function beginAgentEditCommit(
  itemID: number,
  session: Session & Step & { agent?: string; notifyRevisionChange?: boolean },
  owner: string,
  verifiedRevision?: string,
) {
  const key = streamKey(itemID, owner, session.sessionId, false);
  canClaim(itemID, key, owner, verifiedRevision);
  const { store, stream } = getStream(itemID, owner, key, false, true);
  reads.delete(itemID);
  clearTimeout(stream.timer);
  stream.writes++;
  const existing = terminal(stream.status) ? null : stream.status;
  const watched = !!stream.preview || !!existing;
  const agent =
    store === streams ? (session.agent ?? existing?.agent) : undefined;
  if (verifiedRevision) stream.base = verifiedRevision;
  replaceOthers(stream);
  if (store === uncachedWrites) deliver(statuses.get(itemID), null);
  if (agent) {
    stream.status = {
      agent,
      sessionId: session.sessionId,
      expectedRevision: session.expectedRevision || undefined,
      state: "working",
      sequence: stream.sequence,
      title: session.stepTitle ?? existing?.title,
      progress: session.progress ?? existing?.progress,
      target: existing?.target,
      updatedAt: Date.now(),
    };
    deliver(statuses.get(itemID), stream.status);
  }
  return (
    revision?: string,
    target?: AgentActivityTarget,
    createdItemID?: number,
  ) => {
    if (store.get(key) !== stream) return;
    stream.writes--;
    if (revision || (!stream.writes && stream.status?.state !== "done")) {
      const preview = stream.preview;
      stream.preview = null;
      if (agent) {
        stream.status = {
          agent,
          sessionId: session.sessionId,
          expectedRevision: revision || session.expectedRevision || undefined,
          sequence: stream.sequence,
          state: revision ? "done" : "error",
          title: session.stepTitle ?? existing?.title,
          target: target ?? existing?.target,
          updatedAt: Date.now(),
        };
        deliver(statuses.get(itemID), stream.status);
      }
      if (
        createdItemID &&
        stream.status &&
        revision &&
        !currentAgentStatus(createdItemID) &&
        streams.size < 128
      ) {
        const childKey = streamKey(
          createdItemID,
          owner,
          session.sessionId,
          false,
        );
        const child = getStream(createdItemID, owner, childKey);
        child.stream.status = { ...stream.status, sequence: 0 };
        deliver(statuses.get(createdItemID), child.stream.status);
        expire(childKey, child.stream);
      }
      if (preview) deliver(views.get(itemID), null);
      if (
        revision &&
        session.expectedRevision &&
        (watched ||
          target ||
          (session.notifyRevisionChange &&
            revision !== session.expectedRevision))
      )
        deliver(
          commits.get(itemID),
          revision,
          session.expectedRevision,
          target,
        );
    }
    if (!stream.writes) {
      if (store === streams && (stream.sequence || stream.status))
        expire(key, stream);
      else store.delete(key);
    }
  };
}

export function clearAgentEdits(owner?: string) {
  for (const [key, stream] of entries()) {
    if (owner !== undefined && stream.owner !== owner) continue;
    clearTimeout(stream.timer);
    streams.delete(key);
    uncachedWrites.delete(key);
    hide(stream);
  }
}

// A validation failure may retire only the activity visible when this write started.
export function captureAgentEditConflict(
  itemID: number,
  session: Session & Step & { agent: string },
  owner: string,
  assertAccess: () => void,
) {
  const key = streamKey(itemID, owner, session.sessionId, false);
  const stream = streams.get(key);
  const status = stream?.status;
  // Withdrawing an explicit working draft advances the sequence but retains its status.
  const sequence = stream?.sequence;
  return (error: unknown) => {
    if (!(error instanceof ArtifactError) || error.code !== "WRITE_CONFLICT")
      return;
    assertAccess();
    if (
      !stream ||
      !status ||
      terminal(status) ||
      streams.get(key) !== stream ||
      stream.status !== status ||
      stream.sequence !== sequence ||
      stream.writes ||
      stream.base !== session.expectedRevision
    )
      return;
    const preview = stream.preview;
    stream.preview = null;
    stream.status = {
      agent: session.agent,
      sessionId: session.sessionId,
      expectedRevision: session.expectedRevision || undefined,
      sequence: stream.sequence,
      state: "error",
      title: session.stepTitle ?? status.title,
      target: status.target,
      updatedAt: Date.now(),
    };
    deliver(statuses.get(itemID), stream.status);
    if (preview) deliver(views.get(itemID), null);
    expire(key, stream);
  };
}
