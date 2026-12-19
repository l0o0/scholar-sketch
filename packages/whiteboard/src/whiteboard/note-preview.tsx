import { createContext, useContext, useEffect, useState } from "react";
import type { AttachmentSource } from "../model/academic";
import type { NoteEditRequest, NoteEditResult } from "../model/protocol";

/** Cards showing a note listen for this to reread it after an edit. */
export const NOTE_CHANGED_EVENT = "zmd-board-note-changed";

export type NotePreviewReader = (
  source: AttachmentSource,
) => Promise<string | null>;
export const NotePreviewReaderContext = createContext<NotePreviewReader | null>(
  null,
);

function sourceKey(source: AttachmentSource): string {
  return source.library.type === "group"
    ? `g${source.library.groupID}:${source.attachmentKey}`
    : `u:${source.attachmentKey}`;
}

/** Correlate host replies; concurrent reads of one note share a request. */
export function createNotePreviewClient(
  send: (requestId: string, source: AttachmentSource) => void,
) {
  let next = 0;
  const pending = new Map<string, (value: string | null) => void>();
  const reads = new Map<string, Promise<string | null>>();
  const read: NotePreviewReader = (source) => {
    const key = sourceKey(source);
    const previous = reads.get(key);
    if (previous) return previous;
    const id = `note-preview-${++next}`;
    const response = new Promise<string | null>((resolve) =>
      pending.set(id, resolve),
    );
    reads.set(key, response);
    void response.then(() => {
      if (reads.get(key) === response) reads.delete(key);
    });
    send(id, source);
    return response;
  };
  return {
    read,
    accept(requestId: string, markdown: string | null) {
      pending.get(requestId)?.(markdown);
      pending.delete(requestId);
    },
    clear() {
      for (const resolve of pending.values()) resolve(null);
      pending.clear();
      reads.clear();
    },
  };
}

/**
 * Whether a card might reference a Markdown note. Notes can be stored as
 * plain text under a title without an extension, so this is permissive; the
 * host answers null for anything that is not a Markdown note.
 */
export function isMarkdownCard(
  contentType: string | undefined,
  title: string | undefined,
): boolean {
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  return (
    !type ||
    type === "text/markdown" ||
    type === "text/x-markdown" ||
    type === "text/plain" ||
    /\.(?:md|markdown)$/i.test(title ?? "")
  );
}

/**
 * The current text of a referenced Markdown note. It is read when the card
 * renders fully and again whenever the board window regains focus, so edits
 * made in a note tab show up when the user returns to the board.
 */
export function useNotePreview(
  source: AttachmentSource | undefined,
  enabled: boolean,
): string | null | undefined {
  const read = useContext(NotePreviewReaderContext);
  const key = source ? sourceKey(source) : "";
  const [state, setState] = useState<{ key: string; value: string | null }>();
  useEffect(() => {
    if (!source || !enabled || !read) return;
    let live = true;
    const load = () =>
      void read(source).then((value) => {
        if (live) setState({ key, value });
      });
    load();
    window.addEventListener("focus", load);
    window.addEventListener(NOTE_CHANGED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
      window.removeEventListener(NOTE_CHANGED_EVENT, load);
    };
    // The source object is recreated on each render; its key is stable.
  }, [read, key, enabled]);
  return state?.key === key ? state.value : undefined;
}

type NoteEditInput =
  | { source: AttachmentSource; action: "read" }
  | {
      source: AttachmentSource;
      action: "write";
      expected: string;
      markdown: string;
    };
export type NoteEditor = (
  input: NoteEditInput,
) => Promise<Omit<NoteEditResult, "requestId">>;
export const NoteEditorContext = createContext<NoteEditor | null>(null);

/** Correlates note edit requests with host replies. */
export function createNoteEditClient(send: (request: NoteEditRequest) => void) {
  let next = 0;
  const pending = new Map<
    string,
    (value: Omit<NoteEditResult, "requestId">) => void
  >();
  const edit: NoteEditor = (input) => {
    const requestId = `note-edit-${++next}`;
    const response = new Promise<Omit<NoteEditResult, "requestId">>((resolve) =>
      pending.set(requestId, resolve),
    );
    send({ ...input, requestId } as NoteEditRequest);
    return response;
  };
  return {
    edit,
    accept({ requestId, ...result }: NoteEditResult) {
      pending.get(requestId)?.(result);
      pending.delete(requestId);
    },
    clear() {
      for (const resolve of pending.values())
        resolve({ status: "unavailable", markdown: null });
      pending.clear();
    },
  };
}
