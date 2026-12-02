import { getString } from "../utils/locale";
import type { ArtifactSource } from "./artifacts/schema";
import { button, element } from "./artifacts/ui-content";

export interface SourceHistoryEntry {
  source: ArtifactSource;
  revision?: string;
  createdAt?: string;
  review?: string;
  locate?: () => void;
}

export function mountSourceHistory(parent: HTMLElement, status: HTMLElement) {
  const doc = parent.ownerDocument;
  const details = element(doc, "details");
  const list = element(doc, "div");
  details.append(
    element(doc, "summary", getString("markdown-review-sessions")),
    list,
  );
  details.hidden = true;
  parent.append(details);

  return {
    details,
    render(entries: SourceHistoryEntry[]) {
      const open = new Set(
        [...list.querySelectorAll("details[open]")].map((node) =>
          node.getAttribute("data-source-session"),
        ),
      );
      const groups = new Map<string, HTMLDetailsElement>();
      for (const { source, revision, createdAt, review, locate } of entries) {
        if (source.agent.trim().toLowerCase() === "human") continue;
        const key = JSON.stringify([source.agent, source.sessionId]);
        let group = groups.get(key);
        if (!group) {
          group = element(doc, "details");
          group.dataset.sourceSession = key;
          group.open = open.has(key);
          const summary = element(doc, "summary", source.agent + " · ");
          summary.append(element(doc, "code", source.sessionId));
          group.append(
            summary,
            button(doc, getString("markdown-review-copy-session"), () => {
              try {
                new ztoolkit.Clipboard()
                  .addText(source.sessionId, "text/unicode")
                  .copy();
                status.textContent = getString(
                  "markdown-review-session-copied",
                );
              } catch (error) {
                ztoolkit.log("Copy external session identifier", error);
                status.textContent = getString(
                  "markdown-review-session-copy-failed",
                );
              }
            }),
          );
          groups.set(key, group);
        }
        const row = element(doc, "section");
        const at = createdAt ?? source.at;
        const date = element(doc, "time", new Date(at).toLocaleString());
        date.dateTime = at;
        row.append(date);
        if (source.model) row.append(element(doc, "small", source.model));
        if (revision) {
          const note = element(
            doc,
            "p",
            getString("source-history-revision", {
              args: { revision: revision.slice(0, 10) },
            }),
          );
          note.title = revision;
          row.append(note);
        }
        if (review !== undefined) row.append(element(doc, "p", review));
        if (locate)
          row.append(button(doc, getString("markdown-review-locate"), locate));
        group.append(row);
      }
      list.replaceChildren(...groups.values());
      details.hidden = !groups.size;
    },
  };
}

function editableRecordParent(item: Zotero.Item) {
  if (item.deleted) return;
  const parent = item.parentItem;
  if (
    !parent ||
    parent.deleted ||
    !parent.isRegularItem() ||
    !parent.isEditable()
  )
    return;
  const library = Zotero.Libraries.get(parent.libraryID);
  if (library && library.editable && library.filesEditable)
    return { parent, library };
}

/** The researcher selects a file explicitly. Zotero imports it as ordinary bytes. */
export async function attachSessionRecord(
  item: Zotero.Item,
  picker: () => Promise<string | undefined>,
  confirmGroup: () => boolean,
  isCurrent: () => boolean,
) {
  const target = editableRecordParent(item);
  if (!target || !isCurrent()) return false;
  const file = await picker();
  if (!file || !isCurrent()) return false;
  const { parent, library } = target;
  function verifyParent() {
    const latest = editableRecordParent(item);
    if (
      !latest ||
      latest.parent.id !== parent.id ||
      latest.parent.libraryID !== parent.libraryID ||
      latest.library.libraryType !== library.libraryType
    )
      throw new Error(getString("source-history-parent-changed"));
    return latest;
  }
  const latest = verifyParent();
  if (latest.library.libraryType === "group" && !confirmGroup()) return false;
  if (!isCurrent()) return false;
  verifyParent();
  await Zotero.Attachments.importFromFile({ file, parentItemID: parent.id });
  return true;
}

export function createSessionRecordButton(
  doc: Document,
  item: Zotero.Item,
  status: HTMLElement,
  isCurrent: () => boolean,
) {
  if (!editableRecordParent(item)) return;
  const action = button(doc, getString("source-history-attach"), () => {
    const win = doc.defaultView!;
    if (!isCurrent() || action.disabled) return;
    action.disabled = true;
    const picker = async () => {
      const file = await new ztoolkit.FilePicker(
        getString("source-history-attach"),
        "open",
        [],
        undefined,
        win,
      ).open();
      return file || undefined;
    };
    void attachSessionRecord(
      item,
      picker,
      () => win.confirm(getString("source-history-group-confirm")),
      isCurrent,
    )
      .then((attached) => {
        if (attached && isCurrent())
          status.textContent = getString("source-history-attached");
      })
      .catch((error) => {
        ztoolkit.log("Attach external session record", error);
        if (isCurrent())
          status.textContent = getString("source-history-attach-failed");
      })
      .finally(() => {
        if (isCurrent()) action.disabled = false;
      });
  });
  return action;
}
