import type { CanvasCardAction } from "../../../packages/whiteboard/src/model/questions";
import type { ZoteroLibraryRef } from "../../../packages/whiteboard/src/model/academic";
import {
  cardNoteText,
  noteTitleFromText,
} from "../../../packages/whiteboard/src/model/card-note";
import { getString } from "../../utils/locale";
import { createMarkdownAttachment } from "../markdown/create";
import {
  liveCanvasSession,
  whiteboardRegistry,
  type WhiteboardSession,
} from "./session-registry";
export async function handleCanvasCardAction(
  session: WhiteboardSession,
  action: CanvasCardAction,
  notify: (message: string) => void,
) {
  const editor = session.editor;
  const canvas = Zotero.Items.get(session.itemID);
  if (!canvas) return;
  const current = () => editor === session.editor && liveCanvasSession(session);
  if (!editor || !current()) return;
  try {
    const shot = await editor.requestSnapshot();
    if (!current() || shot.selectionState?.generation !== action.generation)
      return;
    if (action.action === "create-slides") {
      const { createSlidesFromCanvas } = await import("../slides/menu");
      if (current())
        await createSlidesFromCanvas(
          canvas,
          shot.snapshot,
          session.win,
          current,
        );
      return;
    }
    const library = Zotero.Libraries.get(canvas.libraryID);
    if (
      !library ||
      !library.editable ||
      !library.filesEditable ||
      !canvas.isEditable()
    )
      return;
    if (action.action === "save-as-note") {
      await saveCardAsNote(
        session,
        canvas,
        action,
        shot.snapshot,
        current,
        notify,
      );
      return;
    }
    const { prompt } = ztoolkit.getGlobal("Services") as {
      prompt: {
        prompt(
          parent: Window,
          title: string,
          message: string,
          value: { value: string },
          checkMsg: null,
          checked: { value: boolean },
        ): boolean;
      };
    };
    const value = { value: "" };
    if (
      !prompt.prompt(
        session.win,
        getString("whiteboard-ask-cards"),
        getString("whiteboard-ask-cards-prompt"),
        value,
        null,
        { value: false },
      ) ||
      !current()
    )
      return;
    const question = value.value.trim();
    if (!question) return;
    if (question.length > 2000) {
      notify(getString("whiteboard-ask-cards-too-long"));
      return;
    }
    await whiteboardRegistry.withItemLock(session.itemID, async () => {
      if (!current()) return;
      const result = await editor.requestCardCommand(action.generation, {
        command: "ask",
        question,
        nodeIds: action.nodeIds,
      });
      if (result.status === "failed") {
        notify(getString("whiteboard-ask-cards-failed"));
        return;
      }
      try {
        await session.saveCoordinator?.request({ force: true });
      } catch (error) {
        ztoolkit.log("Canvas question save failed", error);
        notify(getString("whiteboard-question-save-pending"));
      }
    });
  } catch (error) {
    ztoolkit.log("Canvas action failed", error);
    notify(
      getString(
        action.action === "ask"
          ? "whiteboard-ask-cards-failed"
          : "whiteboard-open-failed",
      ),
    );
  }
}

function libraryRef(libraryID: number): ZoteroLibraryRef | undefined {
  if (libraryID === Zotero.Libraries.userLibraryID) return { type: "user" };
  const library = Zotero.Libraries.get(libraryID);
  const groupID =
    library && library.libraryType === "group"
      ? (library as unknown as { groupID?: number }).groupID
      : undefined;
  return typeof groupID === "number" ? { type: "group", groupID } : undefined;
}

/**
 * Writes a note or text card to a new Markdown attachment beside the
 * whiteboard (same parent item, or the whiteboard's first collection), then
 * turns the card into a preview card for that note.
 */
async function saveCardAsNote(
  session: WhiteboardSession,
  canvas: Zotero.Item,
  action: Extract<CanvasCardAction, { action: "save-as-note" }>,
  snapshot: { nodes: unknown[] },
  current: () => boolean,
  notify: (message: string) => void,
) {
  const node = (snapshot.nodes as Parameters<typeof cardNoteText>[0][]).find(
    (candidate) => candidate.id === action.nodeId,
  );
  const text = node && cardNoteText(node);
  const library = libraryRef(canvas.libraryID);
  if (!text || !library) return;
  const title = noteTitleFromText(
    text,
    canvas.getField("title") || getString("whiteboard-save-as-note"),
  );
  await whiteboardRegistry.withItemLock(session.itemID, async () => {
    if (!current() || !session.editor) return;
    const parent = canvas.parentItem;
    const note = await createMarkdownAttachment(parent ?? null, {
      open: false,
      silent: true,
      libraryID: canvas.libraryID,
      collectionID: parent ? undefined : (canvas.getCollections()[0] ?? null),
      initialContent: `${text}\n`,
      title,
      win: session.win as _ZoteroTypes.MainWindow,
      shouldContinue: current,
    });
    if (!note) return;
    const result = current()
      ? await session.editor.requestCardCommand(action.generation, {
          command: "linkNote",
          nodeId: action.nodeId,
          text,
          source: { library, attachmentKey: note.key },
          title,
        })
      : undefined;
    if (result?.status !== "placed") {
      notify(getString("whiteboard-save-as-note-stale"));
      return;
    }
    try {
      await session.saveCoordinator?.request({ force: true });
    } catch (error) {
      ztoolkit.log("Canvas save after linking a note failed", error);
    }
    notify(getString("whiteboard-save-as-note-done"));
  });
}
