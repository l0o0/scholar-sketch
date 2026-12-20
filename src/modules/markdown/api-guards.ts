import { toEditorText } from "./editor-protocol";

/** Return true when an editor buffer drifted from the content observed by an API call. */
export function editorSnapshotChanged(
  observed: string,
  current: string,
): boolean {
  // An unfocused editor may still hold the file's CRLF before its first snapshot.
  return (
    observed !== current && toEditorText(observed) !== toEditorText(current)
  );
}
