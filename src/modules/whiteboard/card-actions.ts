import type { CanvasCardAction } from "../../../packages/whiteboard/src/model/questions";
import { getString } from "../../utils/locale";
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
      if (current()) await createSlidesFromCanvas(canvas, session.win, current);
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
