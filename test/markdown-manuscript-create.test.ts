import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { markdownApi } from "../src/modules/markdown/api.ts";

test("manuscript creation publishes the Zotero parent and Markdown together and rolls back an attachment failure", async (t) => {
  const storage = await fs.mkdtemp(
    path.join(os.tmpdir(), "sketch-manuscript-"),
  );
  t.after(() => fs.rm(storage, { recursive: true, force: true }));
  const committed = new Map<number, Item>();
  let transaction: Item[] | undefined;
  let failAttachment = false;
  let nextKey = 0;
  let nextID = 0;
  class Item {
    libraryID = 0;
    id = 0;
    parentID = 0;
    attachmentFilename = "";
    key = "";
    collections: number[] = [];
    title = "";
    constructor(readonly type: string) {}
    get parentItem() {
      return committed.get(this.parentID);
    }
    setCollections(collections: number[]) {
      this.collections = collections;
    }
    setField(field: string, value: string) {
      assert.equal(field, "title");
      this.title = value;
    }
    getField(field: string) {
      return field === "title" ? this.title : "";
    }
    async loadPrimaryData() {
      this.id = itemIDForKey(this.libraryID, this.key) || 0;
    }
    async save() {
      assert.ok(
        transaction,
        "container and attachment use the native transaction",
      );
      if (this.type === "attachment" && failAttachment)
        throw new Error("simulated attachment database failure");
      this.id = ++nextID;
      transaction.push(this);
      return this.id;
    }
    async getFilePathAsync() {
      return path.join(storage, this.key, this.attachmentFilename);
    }
  }
  function itemIDForKey(libraryID: number, key: string) {
    return [...committed.values()].find(
      (item) => item.libraryID === libraryID && item.key === key,
    )?.id;
  }
  const env = {
    PathUtils: {
      parent: path.dirname,
      join: path.join,
      filename: path.basename,
    },
    IOUtils: {
      exists: async (file: string) =>
        fs.stat(file).then(
          () => true,
          () => false,
        ),
      stat: async (file: string) => ({
        type: (await fs.stat(file)).isDirectory() ? "directory" : "regular",
      }),
      makeDirectory: (directory: string) =>
        fs.mkdir(directory, { recursive: true }),
      createUniqueDirectory: (directory: string, prefix: string) =>
        fs.mkdtemp(path.join(directory, prefix)),
      writeUTF8: (file: string, content: string) =>
        fs.writeFile(file, content, "utf8"),
      move: (from: string, to: string) => fs.rename(from, to),
      remove: (file: string, { recursive }: { recursive: boolean }) =>
        fs.rm(file, { recursive, force: true }),
    },
    Zotero: {
      Item,
      File: { pathToFile: () => ({ isSymlink: () => false }) },
      Libraries: {
        userLibraryID: 1,
        get: (id: number) =>
          id === 2 && { editable: true, filesEditable: true },
      },
      Collections: { get: (id: number) => id === 11 && { libraryID: 2 } },
      Items: { getIDFromLibraryAndKey: itemIDForKey },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        getStorageDirectoryByLibraryAndKey: (
          _libraryID: number,
          key: string,
        ) => ({ path: path.join(storage, key) }),
      },
      Utilities: {
        generateObjectKey: () => String(++nextKey).padStart(8, "A"),
      },
      DB: {
        async executeTransaction(action: () => Promise<void>) {
          transaction = [];
          try {
            await action();
            for (const item of transaction) committed.set(item.id, item);
          } finally {
            transaction = undefined;
          }
        },
      },
    },
    ztoolkit: { log() {} },
  };
  const prior = Object.keys(env).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  Object.assign(globalThis, env);
  t.after(() => {
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  const options = {
    title: "Field notes",
    content: "# Field notes\n\nDraft text.",
    libraryID: 2,
    collectionID: 11,
    source: {
      agent: "Drafting Agent",
      sessionId: "manuscript-1",
      at: "2026-12-01T14:30:00.000Z",
    },
  };
  const result = await markdownApi.createManuscript(options);
  assert.equal(result.title, options.title);
  assert.equal(result.filename, "paper.md");
  assert.ok(result.parentItemID && result.path);
  const parent = committed.get(result.parentItemID)!;
  assert.equal(parent.type, "manuscript");
  assert.equal(parent.title, options.title);
  assert.deepEqual(parent.collections, [11]);
  assert.equal(await fs.readFile(result.path, "utf8"), options.content);

  const collaboration = JSON.parse(
    await fs.readFile(
      path.join(
        path.dirname(result.path),
        "review",
        "markdown-collaboration.json",
      ),
      "utf8",
    ),
  );
  assert.equal(collaboration.mode, "auto");
  assert.deepEqual(collaboration.origin, options.source);
  failAttachment = true;
  await assert.rejects(
    markdownApi.createManuscript({ ...options, title: "Failed draft" }),
    { code: "WRITE_FAILED" },
  );
  assert.deepEqual(
    [...committed.values()].map(({ title }) => title),
    ["Field notes", "Field notes"],
  );
  assert.deepEqual(await fs.readdir(storage), [result.key]);
  assert.equal(await fs.readFile(result.path, "utf8"), options.content);
});
