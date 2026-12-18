import { getString } from "../../utils/locale";
import { createMarkdownAttachment } from "./create";
import { stripFrontmatter } from "./frontmatter";
import { noteIndex } from "./note-index";
import { iconChevronDown, iconInsert } from "./icons";
import {
  downloadNoteAttachment,
  listReaderNotes,
  noteMetadata,
  readSavedNote,
  subscribeNoteLibrary,
} from "./note-library";

type NoteRow = Awaited<ReturnType<typeof listReaderNotes>>[number];
type Group = "item" | "all";
const pageSize = 40;
const markdownIcon = "bamboo-attachment-markdown";

function snippet(row: NoteRow) {
  if (!row.preview) return "";
  const { body } = stripFrontmatter(row.preview);
  for (const line of body.split(/\r?\n/)) {
    const text = line.replace(/^#{1,6}\s+/, "").trim();
    if (text && text !== row.title) return text.slice(0, 160);
  }
  return "";
}

/** The PDF owns the list scope. An editor opened from All Notes can have a different parent. */
export class ReaderNotes {
  private readonly visibility: IntersectionObserver;
  private readonly list;
  private readonly search;
  private readonly groups;
  private readonly header;
  private readonly status;
  private readonly title;
  private readonly date = new Intl.DateTimeFormat(undefined, {
    dateStyle: "short",
  });
  private pdf?: Zotero.Item;
  private editable = false;
  private rows?: NoteRow[];
  private generation = 0;
  private busy = false;
  private disposed = false;
  private unsubscribe?: () => void;
  private scroll = 0;

  constructor(
    private readonly win: _ZoteroTypes.MainWindow,
    root: HTMLElement,
    private readonly open: (
      note: Zotero.Item,
      file: { path: string; content: string },
    ) => Promise<void>,
    private readonly close: () => Promise<void>,
  ) {
    const doc = win.document;
    this.list = doc.createElement("div");
    this.list.className = "zmd-reader-list";
    const heading = doc.createElement("h2");
    heading.className = "zmd-reader-list-title";
    heading.append(
      this.itemIcon(markdownIcon),
      getString("reader-notes-title"),
    );
    this.search = doc.createElement("input");
    this.search.type = "search";
    this.search.placeholder = getString("reader-notes-search");
    this.search.setAttribute("aria-label", this.search.placeholder);
    this.search.oninput = () => {
      for (const group of this.groups) group.limit = pageSize;
      this.list.scrollTop = 0;
      this.paint();
    };
    this.status = doc.createElement("div");
    this.status.className = "zmd-reader-message";
    this.status.setAttribute("role", "status");
    this.list.append(heading, this.search, this.status);
    this.groups = (["item", "all"] as const).map((kind) => {
      const bar = doc.createElement("div");
      bar.className = "zmd-reader-group";
      const label = doc.createElement("button");
      label.type = "button";
      label.textContent = getString(
        kind === "item" ? "reader-notes-item" : "reader-notes-all",
      );
      const add = this.button(
        getString(
          kind === "item"
            ? "reader-notes-new-child"
            : "reader-notes-new-standalone",
        ),
        iconInsert(),
      );
      const toggle = this.button(label.textContent, iconChevronDown());
      const cards = doc.createElement("div");
      cards.className = "zmd-reader-cards";
      const expand = (expanded: boolean) => {
        label.setAttribute("aria-expanded", String(expanded));
        toggle.setAttribute("aria-expanded", String(expanded));
        cards.hidden = !expanded;
      };
      expand(true);
      label.onclick = toggle.onclick = () => expand(!!cards.hidden);
      add.onclick = () => void this.choose(kind);
      bar.append(label, add, toggle);
      this.list.append(bar, cards);
      return { kind, add, cards, limit: pageSize };
    });
    this.header = doc.createElement("div");
    this.header.className = "zmd-reader-header";
    this.header.hidden = true;
    const back = this.button(getString("reader-notes-back"), iconChevronDown());
    back.onclick = () => void this.back();
    this.title = doc.createElement("strong");
    this.header.append(back, this.itemIcon(markdownIcon), this.title);
    root.prepend(this.list, this.header);
    // Zotero keeps the previous item-details mounted when the user switches PDF tabs.
    this.visibility = new win.IntersectionObserver(
      (entries: IntersectionObserverEntry[]) => {
        if (entries[entries.length - 1].isIntersecting) this.show();
        else this.pause();
      },
    );
    this.visibility.observe(this.list);
  }

  private button(label: string, icon: string) {
    const button = this.win.document.createElement("button");
    button.type = "button";
    button.className = "zmd-sidebar-toolbar-button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = icon;
    return button;
  }

  setContext(pdf: Zotero.Item, editable: boolean) {
    if (this.pdf && this.pdf.id !== pdf.id) {
      this.pause();
      this.rows = undefined;
      this.search.value = "";
      for (const group of this.groups) group.cards.replaceChildren();
    }
    this.pdf = pdf;
    this.editable = editable;
    this.permissions();
  }

  canEdit(note: Zotero.Item) {
    return (
      this.canCreate("all") &&
      note.libraryID === this.pdf?.libraryID &&
      note.isEditable() &&
      !note.deleted &&
      !note.parentItem?.deleted
    );
  }

  private canCreate(kind: Group) {
    const pdf = this.pdf;
    if (!pdf || !this.editable || pdf.deleted) return false;
    const library = Zotero.Libraries.get(pdf.libraryID);
    return (
      !!library &&
      library.editable &&
      library.filesEditable &&
      (kind === "all" || !!pdf.parentItem?.isEditable())
    );
  }

  private permissions() {
    for (const group of this.groups)
      group.add.disabled = this.busy || !this.canCreate(group.kind);
  }

  show() {
    if (this.disposed || this.unsubscribe || this.list.hidden || !this.pdf)
      return;
    this.unsubscribe = subscribeNoteLibrary((id) => {
      if (this.pdf?.libraryID === id) void this.refresh();
    });
    void this.refresh();
  }

  pause() {
    this.generation++;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private async refresh() {
    const pdf = this.pdf;
    if (!pdf) return;
    const gen = ++this.generation;
    const current = () => this.generation === gen;
    if (!this.rows)
      this.status.textContent = getString("note-backlinks-loading");
    try {
      const rows = await listReaderNotes(pdf.libraryID, current);
      if (!current()) return;
      this.rows = rows;
      if (!this.busy) this.status.replaceChildren();
      this.paint();
    } catch (error) {
      if (!current()) return;
      ztoolkit.log("Reader note list failed", error);
      this.message(
        getString("reader-notes-load-error"),
        getString("markdown-review-retry"),
        () => void this.refresh(),
      );
    }
  }

  private message(text: string, action: string, run: () => void) {
    const button = this.win.document.createElement("button");
    button.type = "button";
    button.className = "zmd-sidebar-action";
    button.textContent = action;
    button.onclick = run;
    this.status.replaceChildren(text, button);
  }

  private paint() {
    if (!this.rows) return;
    const query = this.search.value.trim().toLocaleLowerCase();
    const matches = query
      ? this.rows.filter((row) =>
          [row.title, row.filename, row.parentTitle].some((text) =>
            text.toLocaleLowerCase().includes(query),
          ),
        )
      : this.rows;
    const missing = new Map<string, NoteRow>();
    for (const group of this.groups) {
      const parentID = this.pdf?.parentItemID;
      const rows =
        group.kind === "all"
          ? matches
          : matches.filter((row) => parentID && row.parentID === parentID);
      const { cards } = group;
      cards.replaceChildren();
      if (!rows.length) {
        const empty = this.win.document.createElement("div");
        empty.className = "zmd-reader-message";
        empty.textContent = getString(
          group.kind === "item" && !parentID
            ? "reader-notes-no-parent"
            : query
              ? "reader-notes-no-match"
              : group.kind === "item"
                ? "sidebar-empty"
                : "reader-notes-empty",
        );
        cards.append(empty);
      }
      for (const row of rows.slice(0, group.limit)) {
        if (row.preview === undefined) missing.set(row.key, row);
        cards.append(this.card(row));
      }
      if (rows.length > group.limit) {
        const more = this.win.document.createElement("button");
        more.type = "button";
        more.className = "zmd-sidebar-action";
        more.textContent = getString("markdown-annotation-load-more");
        more.onclick = () => {
          group.limit += pageSize;
          this.paint();
        };
        cards.append(more);
      }
    }
    if (missing.size && this.pdf) {
      const gen = this.generation;
      const groupID = this.rows[0].groupID;
      void noteIndex()
        .previews(this.pdf.libraryID, groupID, [...missing.keys()])
        .then((previews) => {
          if (gen !== this.generation) return;
          for (const [key, row] of missing)
            row.preview = previews.get(key) ?? "";
          if (previews.size) this.paint();
        });
    }
  }

  private itemIcon(type: string) {
    const icon = this.win.document.createElement("span");
    icon.className = "icon icon-css icon-item-type";
    icon.dataset.itemType = type;
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }

  private card(row: NoteRow) {
    const doc = this.win.document;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "zmd-reader-note";
    if (row.parentTitle) {
      const parent = doc.createElement("span");
      parent.className = "zmd-reader-parent";
      parent.append(
        this.itemIcon(row.parentType || "document"),
        row.parentTitle,
      );
      parent.title = row.parentTitle;
      button.append(parent);
    }
    const line = doc.createElement("span");
    line.className = "zmd-reader-note-title";
    const title = doc.createElement("strong");
    title.textContent = row.title;
    line.append(this.itemIcon(markdownIcon), title);
    button.append(line);
    const preview = snippet(row);
    if (preview) {
      const text = doc.createElement("span");
      text.className = "zmd-reader-excerpt";
      text.textContent = preview;
      button.append(text);
    }
    const modified = new Date(row.modified.replace(" ", "T") + "Z");
    if (Number.isFinite(modified.getTime())) {
      const date = doc.createElement("time");
      date.textContent = this.date.format(modified);
      button.append(date);
    }
    button.onclick = () => void this.choose(row.id);
    return button;
  }

  private async choose(target: Group | number, download = false) {
    const pdf = this.pdf;
    if (this.disposed || !pdf || this.busy || this.list.hidden) return;
    this.show();
    const subscription = this.unsubscribe;
    const current = () => this.pdf === pdf && this.unsubscribe === subscription;
    const creating = typeof target !== "number";
    if (creating && !this.canCreate(target)) return;
    this.busy = true;
    this.permissions();
    this.status.textContent = getString(
      download ? "note-backlinks-downloading" : "note-backlinks-loading",
    );
    try {
      const note = creating
        ? await createMarkdownAttachment(
            target === "item" ? pdf.parentItem || null : null,
            {
              win: this.win,
              open: false,
              silent: true,
              requireParent: target === "item",
              libraryID: pdf.libraryID,
              collectionID: null,
              shouldContinue: () => current() && this.canCreate(target),
            },
          )
        : Zotero.Items.get(target);
      if (!current()) return;
      if (!note || note.libraryID !== pdf.libraryID || !noteMetadata(note)) {
        this.status.textContent = getString(
          creating ? "toolbar-create-failed" : "sidebar-attachment-gone",
        );
        return;
      }
      if (download) {
        const result = await downloadNoteAttachment(note.libraryID, note.key);
        if (!current()) return;
        if (result !== "available") {
          this.status.textContent = getString("note-backlinks-download-failed");
          return;
        }
      }
      const file = await readSavedNote(note, { includeLinks: false });
      if (!current()) return;
      const meta = noteMetadata(note);
      if (!meta || !file?.path || file.readFailure) {
        if (file?.readFailure?.canDownload) {
          this.message(
            getString("note-backlinks-not-downloaded"),
            getString("note-backlinks-download"),
            () => void this.choose(note.id, true),
          );
        } else this.status.textContent = getString("note-backlinks-read-error");
        return;
      }
      this.scroll = this.list.scrollTop;
      await this.open(note, { path: file.path, content: file.content });
      if (!current()) return;
      this.pause();
      this.status.replaceChildren();
      this.list.hidden = true;
      this.title.title = this.title.textContent = meta.title;
      this.header.hidden = false;
    } catch (error) {
      ztoolkit.log("Reader note open failed", error);
      if (current())
        this.status.textContent = getString(
          creating ? "toolbar-create-failed" : "note-backlinks-read-error",
        );
    } finally {
      this.busy = false;
      this.permissions();
    }
  }

  private async back() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.close();
      this.returnToList();
    } catch (error) {
      ztoolkit.log("Reader note remains open after save failure", error);
      this.title.textContent = getString("sidebar-save-failed");
      this.title.title = getString("sidebar-switch-save-failed");
    } finally {
      this.busy = false;
      this.permissions();
    }
  }

  returnToList() {
    if (this.disposed) return;
    this.header.hidden = true;
    this.list.hidden = false;
    this.list.scrollTop = this.scroll;
    this.show();
  }

  destroy() {
    this.visibility.disconnect();
    this.pause();
    this.disposed = true;
  }
}
