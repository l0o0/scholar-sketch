import { ArtifactError } from "./research-package/schema";
import type { SlidePatch } from "./slides/schema";

interface Session {
  sessionId: string;
  expectedRevision: string;
}

export type AgentEditPreview = Session & {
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
    | { kind: "slides"; patch: SlidePatch }
  );

interface Stream {
  itemID: number;
  owner: string;
  sequence: number;
  preview: AgentEditPreview | null;
  writes: number;
  timer?: ReturnType<typeof setTimeout>;
}

const expiry = 120_000;
const streams = new Map<string, Stream>();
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
const commits = new Map<
  number,
  Set<(revision: string, base: string) => void>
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
  listener: (revision: string, baseRevision: string) => void,
) {
  return listen(commits, itemID, listener);
}

function streamKey(itemID: number, owner: string, session: Session) {
  return JSON.stringify([
    itemID,
    owner,
    session.sessionId,
    session.expectedRevision,
  ]);
}

function expire(key: string, stream: Stream) {
  clearTimeout(stream.timer);
  stream.timer = setTimeout(() => {
    streams.delete(key);
    if (stream.preview) deliver(views.get(stream.itemID), null);
  }, expiry);
}

function update(
  itemID: number,
  session: Session & { sequence: number },
  preview: AgentEditPreview | null,
  owner: string,
) {
  const key = streamKey(itemID, owner, session);
  const previous = streams.get(key);
  const sequence = session.sequence;
  if (previous && (sequence <= previous.sequence || previous.writes))
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Preview sequence is no longer current",
      true,
    );
  if (!previous && streams.size >= 128)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Too many active preview sessions",
      true,
    );
  if (preview) {
    for (const other of streams.values()) {
      if (other === previous || other.itemID !== itemID || !other.preview)
        continue;
      if (other.preview.expectedRevision === session.expectedRevision)
        throw new ArtifactError(
          "WRITE_CONFLICT",
          "Another session is previewing this document",
          true,
        );
      // The caller has validated a newer saved baseline.
      other.preview = null;
    }
  }
  const stream = previous ?? {
    itemID,
    owner,
    sequence,
    preview: null,
    writes: 0,
  };
  const changed = !!(preview || stream.preview);
  stream.sequence = sequence;
  stream.preview = preview;
  streams.set(key, stream);
  expire(key, stream);
  if (changed) deliver(views.get(itemID), preview);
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
export async function withAgentPreviewRead<T>(
  itemID: number,
  owner: string,
  work: (publish: (preview: AgentEditPreview) => void) => Promise<T>,
): Promise<T> {
  const conflict = () =>
    new ArtifactError(
      "WRITE_CONFLICT",
      "The document or its preview changed while this draft was being checked",
      true,
    );
  for (const stream of streams.values()) {
    if (stream.itemID === itemID && stream.writes) throw conflict();
  }
  const read = reads.get(itemID) ?? { pending: 0, started: 0, published: 0 };
  const order = ++read.started;
  reads.set(itemID, read);
  read.pending++;
  try {
    return await work((preview) => {
      if (
        reads.get(itemID) !== read ||
        (order < read.published && preview.expectedRevision !== read.revision)
      )
        throw conflict();
      publishAgentEdit(itemID, preview, owner);
      if (order > read.published) {
        read.published = order;
        read.revision = preview.expectedRevision;
      }
    });
  } finally {
    read.pending--;
    if (read.pending === 0 && reads.get(itemID) === read) reads.delete(itemID);
  }
}

export function beginAgentEditCommit(
  itemID: number,
  session: Session,
  owner: string,
) {
  reads.delete(itemID);
  const key = streamKey(itemID, owner, session);
  const stream = streams.get(key) ?? {
    itemID,
    owner,
    sequence: 0,
    preview: null,
    writes: 0,
  };
  streams.set(key, stream);
  clearTimeout(stream.timer);
  stream.writes++;
  return (revision?: string) => {
    if (streams.get(key) !== stream) return;
    stream.writes--;
    if (stream.preview && (revision || !stream.writes)) {
      stream.preview = null;
      if (revision)
        deliver(commits.get(itemID), revision, session.expectedRevision);
      deliver(views.get(itemID), null);
    }
    if (!stream.writes) {
      // Retain an actual stream's high-water mark so delayed packets cannot revive it.
      if (stream.sequence) expire(key, stream);
      else streams.delete(key);
    }
  };
}

export function clearAgentEdits(owner?: string) {
  for (const [key, stream] of streams) {
    if (owner !== undefined && stream.owner !== owner) continue;
    clearTimeout(stream.timer);
    streams.delete(key);
    if (stream.preview) deliver(views.get(stream.itemID), null);
  }
}
