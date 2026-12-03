import {
  NOTE_TYPES,
  isNoteType,
} from "../../../packages/whiteboard/src/model/academic";
import { getString } from "../../utils/locale";
import {
  canvasApi,
  canvasAllowsArtifactRef,
  canvasAllowsArtifactWrites,
} from "../whiteboard/api";
import { artifactString as label } from "./i18n";
import type { ArtifactRef, ArtifactAnchor } from "./schema";
import { button, element } from "./ui-content";

export type ExtractAnchor = Extract<
  ArtifactAnchor,
  { type: "block" | "row" | "point" }
>;
interface Input {
  target: ArtifactRef;
  revisionId: string;
  anchor: ExtractAnchor;
  quote: string;
  title: string;
  libraryID: number;
}

export function chooseExcerptTarget(
  host: HTMLElement,
  input: Input,
  onSaved: () => void,
) {
  const doc = host.ownerDocument;
  const dialog = element(doc, "dialog");
  dialog.className = "sketch-artifact-extract";
  dialog.setAttribute("aria-label", label("extract-note"));
  const boards = element(doc, "select"),
    roles = element(doc, "select");
  const boardLabel = element(
    doc,
    "label",
    getString("settings-page-whiteboard"),
  );
  boardLabel.append(boards);
  const roleLabel = element(doc, "label", getString("whiteboard-note-type"));
  roleLabel.append(roles);
  for (const role of NOTE_TYPES) {
    const option = element(doc, "option", getString(`whiteboard-add-${role}`));
    option.value = role;
    roles.append(option);
  }
  roles.value = "evidence";
  const status = element(doc, "p");
  status.setAttribute("role", "status");
  const footer = element(doc, "div");
  footer.className = "sketch-artifact-controls";
  const cancel = button(doc, label("reclaim-close"), () => dialog.close());
  const add = button(doc, label("extract-note"), () => void save());
  add.disabled = true;
  footer.append(cancel, add);
  dialog.append(
    element(doc, "h2", label("extract-note")),
    element(doc, "blockquote", input.quote),
    boardLabel,
    roleLabel,
    status,
    footer,
  );
  host.append(dialog);
  dialog.showModal();
  const requestId = doc.defaultView!.crypto.randomUUID();
  let saving = false;
  async function save() {
    const role = roles.value,
      boardID = Number(boards.value);
    if (saving || !boardID || !isNoteType(role)) return;
    saving = true;
    boards.disabled = roles.disabled = cancel.disabled = add.disabled = true;
    status.textContent = "";
    try {
      const { revision: expectedRevision } = await canvasApi.read(boardID);
      await canvasApi.addArtifacts(
        boardID,
        [
          {
            target: input.target,
            revisionId: input.revisionId,
            extract: {
              noteType: role,
              anchor: input.anchor,
              quote: input.quote,
              title: input.title.slice(0, 512),
            },
          },
        ],
        { expectedRevision, idempotencyKey: `${requestId}-${boardID}-${role}` },
      );
      if (dialog.isConnected) {
        dialog.close();
        onSaved();
      }
    } catch (error) {
      if (dialog.isConnected) {
        status.textContent = label("extract-failed");
        ztoolkit.log("Canvas excerpt could not be placed", error);
      }
    } finally {
      saving = false;
      boards.disabled = roles.disabled = cancel.disabled = add.disabled = false;
    }
  }
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  async function loadBoards() {
    const libraries = [
      ...new Set([input.libraryID, Zotero.Libraries.userLibraryID]),
    ].filter((id) => {
      const library = Zotero.Libraries.get(id);
      return (
        !!library &&
        library.editable &&
        library.filesEditable &&
        canvasAllowsArtifactRef(id, input.target)
      );
    });
    const groups = await Promise.allSettled(
      libraries.map(async (libraryID) => ({
        libraryID,
        entries: await canvasApi.list({ libraryID }),
      })),
    );
    if (!dialog.isConnected || !dialog.open) return;
    let failed = false;
    for (const result of groups) {
      if (result.status === "rejected") {
        failed = true;
        ztoolkit.log("Loading excerpt destination canvases", result.reason);
        continue;
      }
      const { libraryID, entries } = result.value;
      const group = element(doc, "optgroup");
      const library = Zotero.Libraries.get(libraryID);
      if (!library) continue;
      group.label = library.name;
      for (const entry of entries) {
        const item = Zotero.Items.get(entry.itemID);
        if (!item || !item.isEditable() || !canvasAllowsArtifactWrites(item))
          continue;
        const option = element(doc, "option", entry.title || entry.filename);
        option.value = String(entry.itemID);
        group.append(option);
      }
      if (group.childElementCount) boards.append(group);
    }
    add.disabled = !boards.options.length;
    if (failed) status.textContent = label("extract-failed");
    else if (add.disabled) status.textContent = label("extract-empty");
    if (!add.disabled) boards.focus();
  }
  void loadBoards().catch((error) => {
    if (dialog.isConnected) status.textContent = label("extract-failed");
    ztoolkit.log("Loading excerpt destination canvases", error);
  });
}
