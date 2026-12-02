import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { SlideDeck } from "../../src/modules/slides/schema.ts";

export const sampleDeck: SlideDeck = {
  schemaVersion: 1,
  title: "Methods and results",
  slides: [
    {
      id: "s-one",
      layout: "content",
      notes: "Review the sample size.",
      blocks: [
        { id: "heading", type: "heading", text: "Methods" },
        { id: "body", type: "text", text: "Twelve samples were processed." },
      ],
    },
  ],
};

export const sampleSource = {
  agent: "Research Agent",
  sessionId: "slides-test",
  at: "2026-12-01T12:00:00.000Z",
};

export async function setupSlides(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sketch-slides-"));
  const storage = path.join(root, "storage");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const items = new Map<number, Item>();
  let transaction: Item[] | undefined;
  const prefs = new Map<string, unknown>();
  let next = 0;
  let nextKey = 0;
  let nextTemporary = 0;
  let userID = 42;
  let rejectAttachment = false;
  let onWrite: ((target: string) => void | Promise<void>) | undefined;
  const library = { editable: true, filesEditable: true, libraryType: "user" };
  const group = { editable: true, filesEditable: true, libraryType: "group" };
  const exists = (target: string) =>
    fs.access(target).then(
      () => true,
      () => false,
    );
  function getIDFromLibraryAndKey(libraryID: number, key: string) {
    return [...items.values()].find(
      (item) => item.libraryID === libraryID && item.key === key,
    )?.id;
  }

  class Item {
    id = 0;
    key = "";
    libraryID = 1;
    parentID = 0;
    deleted = false;
    attachmentFilename = "";
    attachmentContentType = "";
    attachmentLinkMode = 0;
    attachmentCharset = "";
    attachmentSyncState: number | string = 2;
    dateModified = "2026-12-01 12:00:00";
    title = "";
    constructor(readonly itemTypeID: string) {}
    isAttachment() {
      return this.itemTypeID === "attachment";
    }
    isStoredFileAttachment() {
      return this.isAttachment() && this.attachmentLinkMode === 0;
    }
    isRegularItem() {
      return !this.isAttachment();
    }
    isEditable() {
      return this.libraryID === 1 ? library.editable : group.editable;
    }
    getField() {
      return this.title;
    }
    setField(_field: string, value: string) {
      this.title = value;
    }
    get parentItem() {
      return items.get(this.parentID);
    }
    async getFilePathAsync() {
      return path.join(storage, this.key, this.attachmentFilename);
    }
    async loadDataType() {}
    async loadPrimaryData() {
      this.id = getIDFromLibraryAndKey(this.libraryID, this.key) ?? 0;
    }
    async save() {
      if (!transaction)
        throw new Error("Native item insert must be transactional");
      if (rejectAttachment && this.isAttachment())
        throw new Error("Simulated attachment insert failure");
      this.id = ++next;
      if (!this.key) this.key = String(++nextKey).padStart(8, "K");
      transaction.push(this);
      return this.id;
    }
    async saveTx() {}
  }

  const write = async (
    target: string,
    content: string | Uint8Array,
    options?: { tmpPath?: string },
  ) => {
    await onWrite?.(target);
    await fs.writeFile(options?.tmpPath ?? target, content);
    if (options?.tmpPath) await fs.rename(options.tmpPath, target);
  };
  const env = {
    PathUtils: {
      parent: path.dirname,
      join: path.join,
      filename: path.basename,
    },
    IOUtils: {
      exists,
      stat: async (target: string) => {
        const info = await fs.stat(target);
        return {
          size: info.size,
          lastModified: info.mtimeMs,
          type: info.isDirectory() ? "directory" : "regular",
        };
      },
      makeDirectory: (target: string, options?: { permissions?: number }) =>
        fs.mkdir(target, { recursive: true, mode: options?.permissions }),
      getChildren: async (target: string) =>
        (await fs.readdir(target)).map((name) => path.join(target, name)),
      createUniqueDirectory: (target: string, prefix: string) =>
        fs.mkdtemp(path.join(target, prefix)),
      createUniqueFile: async (
        target: string,
        prefix: string,
        mode?: number,
      ) => {
        const file = path.join(target, `${prefix}-${nextTemporary++}`);
        await fs.writeFile(file, "", { flag: "wx", mode });
        return file;
      },
      read: (target: string) => fs.readFile(target),
      readUTF8: (target: string) => fs.readFile(target, "utf8"),
      write,
      writeUTF8: write,
      move: async (
        source: string,
        target: string,
        options?: { noOverwrite?: boolean },
      ) => {
        if (options?.noOverwrite && (await exists(target)))
          throw new Error("Destination exists");
        await fs.rename(source, target);
      },
      remove: (target: string, options?: { recursive?: boolean }) =>
        fs.rm(target, { force: true, recursive: options?.recursive ?? false }),
      setModificationTime: (target: string, value: number) =>
        fs.utimes(target, new Date(), new Date(value)),
    },
    Zotero: {
      Item,
      logError: () => {},
      ItemTypes: { getName: (name: string) => name },
      DataDirectory: { dir: root },
      Prefs: {
        get: (key: string) => prefs.get(key),
        set: (key: string, value: unknown) => prefs.set(key, value),
        clear: (key: string) => prefs.delete(key),
      },
      Users: {
        getCurrentUserID: () => userID,
        getLocalUserKey: () => "LOCALKEY",
      },
      Libraries: {
        userLibraryID: 1,
        get: (id: number) => (id === 1 ? library : id === 5 ? group : false),
      },
      Groups: {
        getGroupIDFromLibraryID: (id: number) => (id === 5 ? 17 : undefined),
        get: (id: number) => (id === 17 ? { libraryID: 5 } : false),
      },
      Items: {
        getAsync: async (id: number) => items.get(id) ?? false,
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) =>
          items.get(getIDFromLibraryAndKey(libraryID, key) ?? 0) ?? false,
        getIDFromLibraryAndKey,
        getAll: async (libraryID: number) =>
          [...items.values()].filter((item) => item.libraryID === libraryID),
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        LINK_MODE_LINKED_FILE: 2,
        LINK_MODE_LINKED_URL: 3,
        getStorageDirectory: (item: Item) => ({
          path: path.join(storage, item.key),
        }),
        getStorageDirectoryByLibraryAndKey: (
          _libraryID: number,
          key: string,
        ) => ({ path: path.join(storage, key) }),
      },
      Utilities: {
        generateObjectKey: () => String(++nextKey).padStart(8, "K"),
      },
      File: {
        getContentsAsync: (target: string) => fs.readFile(target, "utf8"),
        pathToFile: (target: string) => ({
          isSymlink: () =>
            lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ??
            false,
        }),
      },
      DB: {
        async executeTransaction(action: () => Promise<void>) {
          transaction = [];
          try {
            await action();
            for (const item of transaction) items.set(item.id, item);
          } finally {
            transaction = undefined;
          }
        },
      },
    },
    ztoolkit: { log: () => {} },
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return {
    root,
    storage,
    library,
    group,
    items,
    item: (id: number) => items.get(id)!,
    setUser: (id: number) => {
      userID = id;
    },
    setAttachmentFailure: (fail: boolean) => {
      rejectAttachment = fail;
    },
    beforeWrite: (hook?: typeof onWrite) => {
      onWrite = hook;
    },
  };
}
