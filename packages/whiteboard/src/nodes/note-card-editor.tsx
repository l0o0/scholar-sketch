import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWhiteboardLabels } from "../chrome/labels";
import type { AttachmentSource } from "../model/academic";
import {
  MAX_NOTE_EDIT_CHARS,
  type NoteEditStatus,
  type WhiteboardLabels,
} from "../model/protocol";
import {
  NOTE_CHANGED_EVENT,
  noteSourceKey,
  NoteEditorContext,
  NoteEditorPinsContext,
} from "../whiteboard/note-preview";

type State =
  | { phase: "idle"; notice?: Exclude<NoteEditStatus, "ok"> }
  | { phase: "busy" }
  | {
      phase: "editing";
      expected: string;
      draft: string;
      saving?: boolean;
      notice?: Exclude<NoteEditStatus, "ok">;
      latest?: string;
    };

/**
 * Edits a referenced Markdown note from its whiteboard card. Saving only
 * succeeds if the note still has the text that was loaded; otherwise the
 * draft stays and the user can reload the newer text.
 */
export function NoteCardEditor({
  cardId,
  source,
  preview,
}: {
  cardId: string;
  source: AttachmentSource;
  /** Shown while not editing. */
  preview: ReactNode;
}) {
  const edit = useContext(NoteEditorContext);
  const labels = useWhiteboardLabels();
  const [state, setState] = useState<State>({ phase: "idle" });
  const pin = useContext(NoteEditorPinsContext)?.pin;
  const active = state.phase !== "idle";
  useLayoutEffect(() => {
    if (active) return pin?.(cardId);
  }, [active, cardId, pin]);
  const area = useRef<HTMLTextAreaElement>(null);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const editing = state.phase === "editing";
  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);
  if (!edit) return <>{preview}</>;
  const label = (key: keyof WhiteboardLabels, fallback: string) => {
    const value = labels[key];
    return typeof value === "string" && value ? value : fallback;
  };
  const notices: Record<Exclude<NoteEditStatus, "ok">, string> = {
    conflict: label(
      "noteEditConflict",
      "This note changed elsewhere. Copy your text if needed, then reload.",
    ),
    readOnly: label("noteEditReadOnly", "This note is read-only."),
    unavailable: label("noteEditUnavailable", "This note is unavailable."),
    tooLarge: label(
      "noteEditTooLarge",
      "This note is too long to edit here. Open it instead.",
    ),
    failed: label("noteEditFailed", "The note could not be saved."),
  };
  const start = async () => {
    setState({ phase: "busy" });
    const result = await edit({ source, action: "read" });
    if (!live.current) return;
    setState(
      result.status === "ok" && result.markdown !== null
        ? {
            phase: "editing",
            expected: result.markdown,
            draft: result.markdown,
          }
        : {
            phase: "idle",
            notice: result.status === "ok" ? "unavailable" : result.status,
          },
    );
  };
  const save = async () => {
    if (state.phase !== "editing" || state.saving) return;
    const { expected, draft } = state;
    // The host ignores requests over the limit, which would leave the editor
    // waiting; keep the draft editable and say why instead.
    if (draft.length > MAX_NOTE_EDIT_CHARS) {
      setState({ ...state, notice: "tooLarge" });
      return;
    }
    setState({ ...state, saving: true, notice: undefined });
    const result = await edit({
      source,
      action: "write",
      expected,
      markdown: draft,
    });
    if (!live.current) return;
    if (result.status === "ok") {
      setState({ phase: "idle" });
      window.dispatchEvent(
        new window.CustomEvent(NOTE_CHANGED_EVENT, {
          detail: noteSourceKey(source),
        }),
      );
      return;
    }
    setState({
      phase: "editing",
      expected,
      draft,
      notice: result.status,
      latest:
        result.status === "conflict"
          ? (result.markdown ?? undefined)
          : undefined,
    });
  };
  if (state.phase !== "editing" && preview === null) return null;
  if (state.phase !== "editing")
    return (
      <>
        {preview}
        <div className="zmd-board-note-edit-bar nodrag">
          <button
            type="button"
            className="zmd-board-note-edit-start"
            disabled={state.phase === "busy"}
            onClick={(event) => {
              event.stopPropagation();
              void start();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {label("noteEdit", "Edit note")}
          </button>
          {state.phase === "idle" && state.notice ? (
            <span role="status">{notices[state.notice]}</span>
          ) : null}
        </div>
      </>
    );
  const notice = state.notice ?? (preview === null ? "unavailable" : undefined);
  return (
    <div
      className="zmd-board-note-editor nodrag nopan nowheel"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <textarea
        ref={area}
        value={state.draft}
        spellCheck
        aria-label={label("noteEdit", "Edit note")}
        readOnly={state.saving}
        onChange={(event) =>
          setState({
            ...state,
            draft: event.target.value,
            notice:
              event.target.value.length > MAX_NOTE_EDIT_CHARS
                ? "tooLarge"
                : state.notice === "tooLarge"
                  ? undefined
                  : state.notice,
          })
        }
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            setState({ phase: "idle" });
          } else if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey)
          ) {
            event.preventDefault();
            void save();
          }
        }}
      />
      {notice ? <p role="alert">{notices[notice]}</p> : null}
      <div className="zmd-board-note-edit-bar">
        <button
          type="button"
          className="is-primary"
          disabled={
            state.saving ||
            state.draft === state.expected ||
            state.draft.length > MAX_NOTE_EDIT_CHARS
          }
          onClick={() => void save()}
        >
          {labels.save}
        </button>
        <button type="button" onClick={() => setState({ phase: "idle" })}>
          {labels.cancel}
        </button>
        {state.latest !== undefined ? (
          <button
            type="button"
            onClick={() =>
              setState({
                phase: "editing",
                expected: state.latest!,
                draft: state.latest!,
              })
            }
          >
            {label("noteEditReload", "Reload")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
