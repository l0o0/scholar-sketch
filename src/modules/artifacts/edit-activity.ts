import {
  ArtifactError,
  type ArtifactRef,
  type StoredRevision,
  type ArtifactSource,
} from "./schema";

export const MAX_EDIT_TEXT = 16 * 1024;
const EXPIRY_MS = 120_000;
const MAX_SESSIONS = 128;

export interface ArtifactEditActivity {
  id: string;
  agent: string;
  sessionId: string;
  expectedRevision: string;
  phase: "editing" | "saving";
  text?: string;
  blockId?: string;
}

type Excerpt = Pick<ArtifactEditActivity, "text" | "blockId">;
type Listener = (activities: readonly ArtifactEditActivity[]) => void;

interface Saving {
  state: ArtifactEditActivity;
  excerpt?: () => Excerpt | undefined;
}

interface Session {
  id: string;
  target: string;
  owner?: string;
  base: string;
  sequence: number;
  preview?: ArtifactEditActivity;
  saves: Set<Saving>;
  timer?: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, Session>();
const listeners = new Map<string, Set<Listener>>();
let nextID = 0;
let lifetime = 0;

export function guardArtifactEditLifetime() {
  const started = lifetime;
  return () => {
    if (started !== lifetime)
      throw new ArtifactError("INVALID_STATE", "Artifact editor was closed");
  };
}

function targetKey(ref: ArtifactRef) {
  return (
    (ref.library.type === "user" ? "user" : ref.library.groupID) + "/" + ref.key
  );
}

function sessionFor(
  target: string,
  owner: string | undefined,
  source: ArtifactSource,
  base: string,
) {
  const key = JSON.stringify([target, owner, source.sessionId, base]);
  return { key, session: sessions.get(key) };
}

function newSession(
  target: string,
  owner: string | undefined,
  base: string,
): Session {
  return {
    id: String(++nextID),
    target,
    owner,
    base,
    sequence: 0,
    saves: new Set(),
  };
}

function snapshot(target: string) {
  const edits: ArtifactEditActivity[] = [];
  for (const session of sessions.values()) {
    if (session.target !== target) continue;
    if (session.preview) {
      edits.push({ ...session.preview });
    } else {
      const save = [...session.saves].at(-1);
      if (!save) continue;
      if (save.excerpt) {
        const excerpt = save.excerpt();
        save.state.text = excerpt?.text;
        save.state.blockId = excerpt?.blockId;
        save.excerpt = undefined;
      }
      edits.push({ ...save.state });
    }
  }
  return edits;
}

function notify(target: string) {
  const viewing = listeners.get(target);
  if (!viewing?.size) return;
  const edits = snapshot(target);
  for (const receive of [...viewing]) {
    try {
      receive(edits);
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
}

export function watchArtifactEdits(ref: ArtifactRef, receive: Listener) {
  const target = targetKey(ref);
  const viewing = listeners.get(target) ?? new Set<Listener>();
  viewing.add(receive);
  listeners.set(target, viewing);
  receive(snapshot(target));
  return () => {
    viewing.delete(receive);
    if (!viewing.size && listeners.get(target) === viewing)
      listeners.delete(target);
  };
}

function drop(key: string, session: Session) {
  clearTimeout(session.timer);
  sessions.delete(key);
}

function expire(key: string, session: Session) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (sessions.get(key) !== session) return;
    session.preview = undefined;
    session.sequence = 0;
    if (!session.saves.size) drop(key, session);
    notify(session.target);
  }, EXPIRY_MS);
}

export function updateArtifactEdit(
  ref: ArtifactRef,
  owner: string | undefined,
  source: ArtifactSource,
  base: string,
  sequence: number,
  text: string | null,
  blockId?: string,
) {
  const target = targetKey(ref);
  const { key, session: existing } = sessionFor(target, owner, source, base);
  if (
    (!existing && sequence !== 1) ||
    (existing && sequence <= existing.sequence)
  )
    throw new ArtifactError(
      "WRITE_CONFLICT",
      "Edit preview sequence is no longer current",
      true,
    );
  if (!existing && sessions.size >= MAX_SESSIONS)
    throw new ArtifactError(
      "LIMIT_EXCEEDED",
      "Too many active artifact edits",
      true,
    );
  const session = existing ?? newSession(target, owner, base);
  session.sequence = sequence;
  session.preview =
    text === null
      ? undefined
      : {
          id: session.id,
          sessionId: source.sessionId,
          agent: source.agent,
          expectedRevision: base,
          phase: "editing",
          text,
          ...(blockId && { blockId }),
        };
  sessions.set(key, session);
  expire(key, session);
  notify(target);
  return { sequence };
}

export interface ArtifactSaveActivity {
  update(excerpt: () => Excerpt | undefined): void;
  finish(): void;
}

// Commit requests keep their own handle, so finishing an older write cannot
// erase a later preview or another write for the same agent session.
export function beginArtifactSave(
  ref: ArtifactRef,
  base: string,
  source: ArtifactSource,
  owner?: string,
): ArtifactSaveActivity {
  const target = targetKey(ref);
  const { key, session: existing } = sessionFor(target, owner, source, base);
  // Optional status must never prevent an existing client's durable write.
  if (!existing && sessions.size >= MAX_SESSIONS)
    return { update() {}, finish() {} };
  const session = existing ?? newSession(target, owner, base);
  const save: Saving = {
    state: {
      ...session.preview,
      id: session.id,
      sessionId: source.sessionId,
      agent: source.agent,
      expectedRevision: base,
      phase: "saving",
    },
  };
  session.preview = undefined;
  session.saves.add(save);
  sessions.set(key, session);
  notify(target);
  return {
    update(excerpt) {
      if (sessions.get(key) !== session || !session.saves.has(save)) return;
      save.excerpt = excerpt;
      notify(target);
    },
    finish() {
      if (sessions.get(key) !== session || !session.saves.delete(save)) return;
      if (!session.saves.size && !session.sequence) drop(key, session);
      notify(target);
    },
  };
}

function discard(matches: (session: Session) => boolean) {
  const changed = new Set<string>();
  for (const [key, session] of sessions) {
    if (!matches(session)) continue;
    drop(key, session);
    changed.add(session.target);
  }
  for (const target of changed) notify(target);
}

export function discardOldArtifactEdits(
  ref: ArtifactRef,
  currentRevision: string,
) {
  const target = targetKey(ref);
  discard((s) => s.target === target && s.base !== currentRevision);
}

export function discardArtifactEditsAtRevision(ref: ArtifactRef, base: string) {
  const target = targetKey(ref);
  discard((s) => s.target === target && s.base === base);
}

export function clearMcpArtifactEdits(owner?: string) {
  discard(
    (s) => s.owner !== undefined && (owner === undefined || owner === s.owner),
  );
}

export function clearArtifactEdits() {
  lifetime++;
  discard(() => true);
  listeners.clear();
}

// Only send material from the validated new revision. For a partial edit in
// a long Markdown block, center the excerpt on the first changed text.
export function changedExcerpt(previous: StoredRevision, next: StoredRevision) {
  if (next.kind !== "report") {
    const text = next.content.caption ?? next.content.assetId;
    return { text: text.slice(0, MAX_EDIT_TEXT) };
  }
  const oldBlocks = new Map(
    (previous.kind === "report" ? previous.content.blocks : []).map((block) => [
      block.id,
      block,
    ]),
  );
  for (const block of next.content.blocks) {
    const before = oldBlocks.get(block.id);
    if (before && JSON.stringify(block) === JSON.stringify(before)) continue;
    let text: string;
    switch (block.type) {
      case "markdown": {
        let offset = 0;
        const old = before?.type === "markdown" ? before.markdown : "";
        while (
          offset < old.length &&
          offset < block.markdown.length &&
          old[offset] === block.markdown[offset]
        )
          offset++;
        text = block.markdown.slice(Math.max(0, offset - 120));
        break;
      }
      case "table": {
        const oldRows =
          before?.type === "table"
            ? new Map(before.rows.map((r) => [r.id, r]))
            : undefined;
        const row = block.rows.find(
          (r) => JSON.stringify(r) !== JSON.stringify(oldRows?.get(r.id)),
        );
        text = block.columns
          .map((c) => (row ? String(row.cells[c.id] ?? "") : c.label))
          .join(" · ");
        break;
      }
      case "mermaid":
        text = block.text;
        break;
      case "image":
        text = block.caption ?? block.assetId;
        break;
      case "chart": {
        const oldPoints =
          before?.type === "chart"
            ? new Map(before.points.map((p) => [p.id, p]))
            : undefined;
        const point = block.points.find(
          (p) => JSON.stringify(p) !== JSON.stringify(oldPoints?.get(p.id)),
        );
        text = point
          ? [point.label ?? point.id, point.x, point.y]
              .filter((v) => v !== undefined)
              .join(" · ")
          : (block.caption ?? block.id);
        break;
      }
    }
    return { blockId: block.id, text: text.slice(0, MAX_EDIT_TEXT) };
  }
}
