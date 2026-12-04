import { ArtifactError } from "../research-package/schema";
import { sessionRegistry } from "./session-registry";
import { findSidebarSessions } from "./sidebar";
import type { MarkdownEditorHandle } from "./editor";
import type { SaveCoordinator } from "./save-coordinator";

/** All live editor sessions (tabs across windows + sidebar editors) for an item. */
export function liveEditorSessions(
  item: Zotero.Item,
): Array<{ editor: MarkdownEditorHandle; save: SaveCoordinator }> {
  const sessions: Array<{
    editor: MarkdownEditorHandle;
    save: SaveCoordinator;
  }> = [];
  for (const tab of sessionRegistry.all()) {
    if (tab.itemID === item.id && tab.editor) {
      sessions.push({ editor: tab.editor, save: tab.save });
    }
  }
  for (const sidebar of findSidebarSessions(item.id)) {
    sessions.push(sidebar);
  }
  return sessions;
}

export async function assertCleanEditors(
  item: Zotero.Item,
  content: string,
  refresh = false,
) {
  function conflict() {
    return new ArtifactError(
      "WRITE_CONFLICT",
      "Save or reload the open Markdown editors before changing review",
      true,
    );
  }
  if (refresh) {
    await Promise.all(
      liveEditorSessions(item).map(async ({ editor, save }) => {
        if (save.dirty || editor.isComposing()) throw conflict();
        const snapshot = await editor.requestSnapshot();
        if (snapshot.replace(/\r\n?/g, "\n") !== content) throw conflict();
      }),
    );
  }
  for (const { editor, save } of liveEditorSessions(item)) {
    if (
      save.dirty ||
      editor.isComposing() ||
      editor.getValue().replace(/\r\n?/g, "\n") !== content
    )
      throw conflict();
  }
}
