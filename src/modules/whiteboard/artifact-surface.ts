import {
  canvasArtifactIdentity,
  readCanvasArtifact,
  readCanvasArtifactExcerpt,
  type CanvasArtifactAction,
} from "../../../packages/whiteboard/src/model/artifact";
import { withArtifactPinGuard } from "./artifact-revision-pins";
import { getString } from "../../utils/locale";
import { pickZoteroItems } from "../item-picker";
import {
  canvasAllowsArtifactRef,
  canvasAllowsArtifactWrites,
  placeCanvasArtifacts,
  previewFromArtifact,
} from "./api";
import {
  liveCanvasSession,
  whiteboardRegistry,
  type WhiteboardSession,
} from "./session-registry";

export async function bindCanvasArtifactPreviews(session: WhiteboardSession) {
  const { artifactService } = await import("../artifacts/service");
  const editor = session.editor;
  if (!editor || !liveCanvasSession(session)) return;
  const canvas = Zotero.Items.get(session.itemID);
  if (!canvas) return;
  const current = () => session.editor === editor && liveCanvasSession(session);
  const changes = new Map<string, number>();
  const refresh = async () => {
    if (!current()) return;
    const shot = await editor.requestSnapshot();
    if (!shot.artifactState || !current()) return;
    const { generation } = shot.artifactState;
    const refs = new Map(
      shot.snapshot.nodes.flatMap((node) => {
        const card = readCanvasArtifact(node);
        return card && canvasAllowsArtifactRef(canvas.libraryID, card.ref)
          ? [[canvasArtifactIdentity(card.ref), card.ref] as const]
          : [];
      }),
    );
    for (const [key, ref] of refs) {
      if (!current()) return;
      const serial = changes.get(key);
      const summary = await artifactService.get(ref).catch(() => undefined);
      if (summary && current() && serial === changes.get(key)) {
        editor.updateArtifactPreview({
          generation,
          ref,
          preview: previewFromArtifact(summary),
        });
      }
    }
  };
  const reportRefresh = () => {
    void refresh().catch((error) => {
      if (current())
        ztoolkit.log("Canvas artifact preview refresh failed", error);
    });
  };
  const unsubscribe = artifactService.subscribe((summary) => {
    if (!current() || !canvasAllowsArtifactRef(canvas.libraryID, summary.ref))
      return;
    const key = canvasArtifactIdentity(summary.ref);
    const serial = (changes.get(key) ?? 0) + 1;
    changes.set(key, serial);
    void editor
      .requestSnapshot()
      .then((shot) => {
        if (!shot.artifactState || !current() || changes.get(key) !== serial)
          return;
        if (
          !shot.snapshot.nodes.some((node) => {
            const card = readCanvasArtifact(node);
            return card && canvasArtifactIdentity(card.ref) === key;
          })
        )
          return;
        editor.updateArtifactPreview({
          generation: shot.artifactState.generation,
          ref: summary.ref,
          preview: previewFromArtifact(summary),
        });
      })
      .catch((error) => {
        if (current())
          ztoolkit.log("Canvas artifact preview update failed", error);
      });
  });
  session.win.addEventListener("focus", reportRefresh);
  session.unsubscribeArtifacts = () => {
    unsubscribe();
    session.win.removeEventListener("focus", reportRefresh);
  };
  reportRefresh();
}

export async function handleCanvasArtifactAction(
  session: WhiteboardSession,
  action: CanvasArtifactAction,
  focusCanvas: (session: WhiteboardSession, selectedNodeIds?: string[]) => void,
  notify: (message: string) => void,
) {
  const editor = session.editor;
  const canvas = Zotero.Items.get(session.itemID);
  if (!canvas) return;
  const current = () => editor === session.editor && liveCanvasSession(session);
  if (!editor || !current()) return;
  let imported = false;
  try {
    const shot = await editor.requestSnapshot();
    if (!current() || shot.artifactState?.generation !== action.generation)
      return;
    if (action.action === "create-slides") {
      const { createSlidesFromCanvas } = await import("../slides/menu");
      if (current()) await createSlidesFromCanvas(canvas, session.win, current);
      return;
    }
    if (action.action === "open" || action.action === "open-excerpt") {
      const node = shot.snapshot.nodes.find(
        (node) => node.id === action.nodeId,
      );
      const card =
        node && action.action === "open" ? readCanvasArtifact(node) : undefined;
      const excerpt =
        node && action.action === "open-excerpt"
          ? readCanvasArtifactExcerpt(node)
          : undefined;
      const ref = card?.ref ?? excerpt?.ref;
      if (!ref) return;
      if (!canvasAllowsArtifactRef(canvas.libraryID, ref)) {
        notify(getString("whiteboard-artifact-scope"));
        return;
      }
      const { openArtifactView } = await import("../artifacts/view");
      const win =
        session.surface === "window"
          ? Zotero.getMainWindow()
          : (session.win as _ZoteroTypes.MainWindow);
      if (!win || !current()) return;
      const previousTab =
        session.surface === "sidebar" ? win.Zotero_Tabs.selectedID : undefined;
      const revisionId =
        excerpt?.revisionId ??
        (card?.pinned ? card.snapshot.revisionId : undefined);
      await openArtifactView(ref, {
        revisionId,
        anchor: excerpt?.anchor,
        win,
        shouldOpen: current,
        returnToCanvas: () => {
          const target = whiteboardRegistry.findByItem(session.itemID);
          if (!target || !liveCanvasSession(target)) return false;
          if (
            target === session &&
            previousTab &&
            win.Zotero_Tabs._getTab(previousTab)?.tab
          )
            win.Zotero_Tabs.select(previousTab);
          focusCanvas(target, shot.artifactState?.selectedNodeIds);
          return true;
        },
      });
      return;
    }
    if (!canvasAllowsArtifactWrites(canvas)) {
      notify(getString("whiteboard-artifact-linked"));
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
    if (action.action === "pin") {
      const node = shot.snapshot.nodes.find(({ id }) => id === action.nodeId);
      const card = node && readCanvasArtifact(node);
      if (
        !card ||
        card.pinned ||
        canvasArtifactIdentity(card.ref) !== canvasArtifactIdentity(action.ref)
      )
        return;
      if (!canvasAllowsArtifactRef(canvas.libraryID, card.ref)) {
        notify(getString("whiteboard-artifact-scope"));
        return;
      }
      const { artifactService } = await import("../artifacts/service");
      await withArtifactPinGuard(card.ref, async () => {
        await artifactService.getRevision(card.ref, action.preview.revisionId);
        if (!current()) return;
        const result = await editor.requestArtifactCommand(action.generation, {
          command: "pin",
          nodeId: action.nodeId,
          ref: card.ref,
          preview: action.preview,
        });
        if (result.status === "failed" && current())
          notify(getString("whiteboard-artifact-pin-failed"));
      });
      return;
    }
    if (action.action === "ask") {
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
          getString("whiteboard-artifact-ask"),
          getString("whiteboard-artifact-question-prompt"),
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
        notify(getString("whiteboard-artifact-question-too-long"));
        return;
      }
      await whiteboardRegistry.withItemLock(session.itemID, async () => {
        if (!current()) return;
        const result = await editor.requestArtifactCommand(action.generation, {
          command: "ask",
          question,
          nodeIds: action.nodeIds,
        });
        if (result.status === "failed") {
          notify(getString("whiteboard-artifact-question-failed"));
          return;
        }
        try {
          await session.saveCoordinator?.request({ force: true });
        } catch (error) {
          ztoolkit.log("Canvas question save failed", error);
          notify(getString("whiteboard-artifact-save-pending"));
        }
      });
      return;
    }

    let itemIDs: number[] | null;
    if (action.action === "import") {
      const { pickArtifactPackage } = await import("../artifacts/menu");
      if (!current()) return;
      const saved = await pickArtifactPackage(
        session.win,
        { libraryID: canvas.libraryID },
        current,
      );
      if (!saved) return;
      imported = true;
      itemIDs = [saved.itemID];
    } else {
      itemIDs = pickZoteroItems(session.win);
      if (!itemIDs?.length) return;
      const { isArtifactAttachment } = await import("../artifacts/repository");
      itemIDs = [
        ...new Set(
          itemIDs.flatMap((id) => {
            const item = Zotero.Items.get(id);
            if (
              !item ||
              item.deleted ||
              !item.isRegularItem() ||
              item.itemType !== "report"
            )
              return [id];
            const attachments = item
              .getAttachments()
              .map((id) => Zotero.Items.get(id))
              .filter(
                (attachment): attachment is Zotero.Item =>
                  !!attachment && isArtifactAttachment(attachment),
              );
            return attachments.length ? attachments.map(({ id }) => id) : [id];
          }),
        ),
      ];
    }
    const { randomID } = await import("../artifacts/repository");
    await placeCanvasArtifacts(
      session.itemID,
      itemIDs.map((target) => ({ target })),
      {
        idempotencyKey: randomID(),
        position: action.position,
      },
      { session, generation: action.generation },
    );
  } catch (error) {
    ztoolkit.log("Canvas artifact action failed", error);
    const code = (error as { code?: unknown }).code;
    notify(
      getString(
        code === "SAVE_FAILED"
          ? "whiteboard-artifact-save-pending"
          : imported
            ? "whiteboard-artifact-import-placed-failed"
            : action.action === "ask"
              ? "whiteboard-artifact-question-failed"
              : action.action === "open" || action.action === "open-excerpt"
                ? "whiteboard-artifact-open-failed"
                : action.action === "pin"
                  ? "whiteboard-artifact-pin-failed"
                  : "whiteboard-artifact-placement-failed",
      ),
    );
  }
}
