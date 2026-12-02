import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { canvasAssetReferences } from "../packages/whiteboard/src/model/asset-references";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file";
import type { CanvasDocument } from "../packages/whiteboard/src/model/document";
import { embedCanvasExportAssets } from "../packages/whiteboard/src/whiteboard/export-assets";
import { buildCanvasMarkdown } from "../packages/whiteboard/src/whiteboard/export";
import {
  readSelection,
  serializeSelection,
} from "../packages/whiteboard/src/whiteboard/selection";
import {
  exportCanvasPackage,
  importCanvasPackage,
} from "../src/modules/whiteboard/canvas-package";
import {
  copySelectionAssets,
  rememberCopiedCanvasAssets,
} from "../src/modules/whiteboard/clipboard-assets";
import { acquireDeletedImageAssets } from "../src/modules/markdown/images/deleted-assets";
import { FileConflictError } from "../src/modules/file-safety";
import { withExternalizedCanvasAssets } from "../src/modules/whiteboard/asset-migration";
import { persistCanvasAttachment } from "../src/modules/whiteboard/persist";
import { readCanvasFile } from "../src/modules/whiteboard/file-io";

const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const image = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
const text = new TextEncoder().encode("raw text attachment");
const imageRef = "assets/f-" + hash(image) + ".png";
const textRef = "assets/f-" + hash(text) + ".txt";
const exampleRef = "assets/f-" + "0".repeat(64) + ".png";
const noteText = [
  "An inline image",
  "![photo](<" + imageRef + ">)",
  "```",
  "![sample](" + exampleRef + ")",
  "```",
].join("\n");
const bounds = { position: { x: 20, y: 40 }, width: 200, height: 120 };
const document: CanvasDocument = {
  version: 2,
  connections: [],
  nodes: [
    {
      kind: "note",
      id: "n",
      ...bounds,
      content: noteText,
      attachments: [
        {
          id: "a",
          title: "file.txt",
          contentType: "text/plain",
          size: text.length,
          fileAsset: textRef,
        },
        {
          id: "b",
          title: "book.pdf",
          contentType: "application/pdf",
          size: 100,
          source: { library: { type: "user" }, attachmentKey: "PDF12345" },
        },
      ],
    },
    {
      kind: "attachment",
      id: "pic",
      ...bounds,
      data: {
        title: "File",
        contentType: "text/plain",
        fileAsset: textRef,
        thumbnailAsset: imageRef,
      },
    },
  ],
};

async function disk(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "canvas-transfer-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const items = new Map<number, Zotero.Item>();
  const store = (id: number) => join(directory, "item-" + id);
  async function makeItem() {
    const id = items.size + 1;
    await mkdir(store(id));
    const file = join(store(id), "Board.canvas");
    const item = {
      id,
      libraryID: 1,
      key: "board-" + id,
      attachmentLinkMode: 0,
      attachmentSyncState: 0,
      attachmentFilename: "Board.canvas",
      isEditable: () => true,
      isAttachment: () => true,
      isStoredFileAttachment: () => true,
      getFilePathAsync: async () => file,
      saveTx: async () => {},
      eraseTx: async () => {
        items.delete(id);
        await rm(store(id), { recursive: true });
      },
    } as unknown as Zotero.Item;
    items.set(id, item);
    return item;
  }
  const nativeImport = t.mock.fn(async ({ file }: { file: string }) => {
    const item = await makeItem();
    await cp(dirname(file), store(item.id), { recursive: true });
    return item;
  });
  const globals = globalThis as Record<string, unknown>;
  for (const [name, value] of Object.entries({
    ztoolkit: { log: () => {} },
    Zotero: {
      DataDirectory: { dir: directory },
      Libraries: { get: () => ({ editable: true, filesEditable: true }) },
      Items: { getAsync: async (id: number) => items.get(id) },
      Utilities: { randomString: randomUUID },
      getTempDirectory: () => ({ path: directory }),
      File: {
        getContentsAsync: (p: string) => readFile(p, "utf8"),
        pathToFile: (p: string) => ({
          isSymlink: () => existsSync(p) && lstatSync(p).isSymbolicLink(),
          isDirectory: () => lstatSync(p).isDirectory(),
        }),
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        LINK_MODE_LINKED_URL: 3,
        getStorageDirectory: ({ id }: { id: number }) => ({ path: store(id) }),
        importSnapshotFromFile: nativeImport,
      },
    },
    PathUtils: {
      join,
      parent: dirname,
      filename: basename,
      tempDir: directory,
    },
    IOUtils: {
      exists: async (p: string) => existsSync(p),
      stat: async (p: string) => {
        const s = await lstat(p);
        return {
          type: s.isFile() ? "regular" : "directory",
          size: s.size,
          lastModified: s.mtimeMs,
        };
      },
      read: async (p: string, opt: { maxBytes: number }) =>
        new Uint8Array((await readFile(p)).subarray(0, opt.maxBytes)),
      write: (p: string, b: Uint8Array, o: { mode: string }) =>
        writeFile(p, b, { flag: o.mode === "create" ? "wx" : "w" }),
      writeUTF8: (p: string, b: string) => writeFile(p, b, { flag: "wx" }),
      makeDirectory: (
        p: string,
        options?: { createAncestors?: boolean; ignoreExisting?: boolean },
      ) =>
        mkdir(p, {
          recursive: !!(options?.createAncestors || options?.ignoreExisting),
        }),
      copy: cp,
      createUniqueDirectory: (p: string, n: string) => mkdtemp(join(p, n)),
      createUniqueFile: async (p: string, n: string) => {
        const path = join(p, n + randomUUID());
        await writeFile(path, "", { flag: "wx" });
        return path;
      },
      move: async (a: string, b: string) => {
        if (existsSync(b)) throw Error("destination exists");
        await rename(a, b);
      },
      computeHexDigest: async (p: string) => hash(await readFile(p)),
      getChildren: readdir,
      remove: (p: string) => rm(p, { force: true, recursive: true }),
      setModificationTime: async () => {},
    },
  })) {
    const prior = Object.getOwnPropertyDescriptor(globals, name);
    Object.defineProperty(globals, name, { value, configurable: true });
    t.after(() => {
      if (prior) Object.defineProperty(globals, name, prior);
      else delete globals[name];
    });
  }
  const source = await makeItem();
  const manifest = serializeCanvasDocument(document);
  await writeFile(join(store(source.id), "Board.canvas"), manifest);
  await mkdir(join(store(source.id), "assets"));
  await writeFile(join(store(source.id), textRef), text);
  await writeFile(join(store(source.id), imageRef), image);
  await writeFile(
    join(store(source.id), "assets", "private.txt"),
    "not referenced",
  );
  return { directory, source, store, makeItem, manifest, nativeImport };
}

test("canvas export and native import preserve referenced file, thumbnail, note image and source without copying neighbors", async (t) => {
  const { directory, source, store, manifest, nativeImport } = await disk(t);
  const out = join(directory, "export");
  await mkdir(out);
  const first = await exportCanvasPackage(source, out);
  const second = await exportCanvasPackage(source, out);
  assert.notEqual(first, second);
  assert.equal(await readFile(join(first, "Board.canvas"), "utf8"), manifest);
  assert.deepEqual(
    (await readdir(join(first, "assets"))).sort(),
    [basename(imageRef), basename(textRef)].sort(),
  );
  const imported = await importCanvasPackage(join(first, "Board.canvas"), {
    libraryID: 1,
  });
  assert.deepEqual(
    new Uint8Array(await readFile(join(store(imported.id), imageRef))),
    image,
  );
  assert.deepEqual(
    new Uint8Array(await readFile(join(store(imported.id), textRef))),
    text,
  );
  assert.equal(
    (await readCanvasFile(join(store(imported.id), "Board.canvas"))).source,
    manifest,
  );
  await writeFile(join(first, textRef), "changed");
  await assert.rejects(
    importCanvasPackage(join(first, "Board.canvas"), { libraryID: 1 }),
    /digest/,
  );
  assert.equal(nativeImport.mock.callCount(), 1);
  await rename(join(store(source.id), "assets"), join(directory, "outside"));
  await symlink(join(directory, "outside"), join(store(source.id), "assets"));
  await assert.rejects(exportCanvasPackage(source, out), /symbolic link/);
  assert.deepEqual(
    (await readdir(out)).sort(),
    [basename(first), basename(second)].sort(),
  );
});

test("cross-canvas paste writes the selected assets once and refuses unrelated references", async (t) => {
  const { source, store, makeItem } = await disk(t);
  const target = await makeItem();
  await writeFile(
    join(store(target.id), "Board.canvas"),
    serializeCanvasDocument({ version: 2, nodes: [], connections: [] }),
  );
  const token = randomUUID();
  const clipboard = readSelection(serializeSelection(document, token))!;
  const paths = canvasAssetReferences(clipboard.document);
  assert.deepEqual(paths.sort(), [imageRef, textRef].sort());
  rememberCopiedCanvasAssets(source.id, token, paths);
  assert.equal(
    await copySelectionAssets(
      target.id,
      clipboard.assetToken!,
      [exampleRef],
      () => true,
    ),
    false,
  );
  assert.equal(
    await copySelectionAssets(target.id, token, paths, () => false),
    false,
  );
  assert.equal(
    await copySelectionAssets(
      target.id,
      token,
      paths,
      () => true,
      async () => false,
    ),
    false,
  );
  await assert.rejects(readdir(join(store(target.id), "assets")), {
    code: "ENOENT",
  });
  assert.equal(
    await copySelectionAssets(target.id, token, paths, () => true),
    true,
  );
  assert.equal(
    await copySelectionAssets(target.id, token, paths, () => true),
    true,
  );
  assert.deepEqual(
    (await readdir(join(store(target.id), "assets"))).sort(),
    [basename(imageRef), basename(textRef)].sort(),
  );
  assert.deepEqual(
    new Uint8Array(await readFile(join(store(target.id), textRef))),
    text,
  );
  await writeFile(join(store(target.id), textRef), "existing content");
  await assert.rejects(
    copySelectionAssets(target.id, token, paths, () => true),
    /original bytes/,
  );
  assert.equal(
    await readFile(join(store(target.id), textRef), "utf8"),
    "existing content",
  );
  await rm(join(store(source.id), textRef));
  await assert.rejects(
    copySelectionAssets(source.id, token, paths, () => true),
  );
});

test("removing a file card reclaims only its unreferenced asset beside an artifact card", async (t) => {
  const { source, manifest, store } = await disk(t);
  const deleted = acquireDeletedImageAssets(source);
  try {
    deleted.record([textRef, imageRef]);
    const saved: CanvasDocument = {
      ...document,
      nodes: [
        {
          ...bounds,
          kind: "text",
          id: "research-report",
          data: { title: "Report" },
          extensions: {
            bamboo: {
              artifact: {
                ref: { library: { type: "user" }, key: "REPORT01" },
                snapshot: {
                  revisionId: "a".repeat(64),
                  title: "Report",
                  preview: "",
                  sourceCount: 0,
                  unresolvedCount: 0,
                },
              },
            },
            external: { preview: imageRef },
          },
        },
      ],
    };
    await persistCanvasAttachment(source, saved, {
      revision: { content: manifest },
      writeUTF8: (path, value) => writeFile(path, value),
      deletedAssets: deleted,
      canDeleteAssets: () => true,
    });
    const root = store(source.id);
    assert.deepEqual(
      (await readCanvasFile(join(root, "Board.canvas"))).document.nodes.map(
        ({ id }) => id,
      ),
      ["research-report"],
    );
    await assert.rejects(readFile(join(root, textRef)), { code: "ENOENT" });
    assert.deepEqual(
      new Uint8Array(await readFile(join(root, imageRef))),
      image,
    );
    assert.equal(
      await readFile(join(root, "assets/private.txt"), "utf8"),
      "not referenced",
    );
  } finally {
    await deleted.release();
  }
});

test("asset migration skips a malformed inline image and rolls back its valid peer on write conflict", async (t) => {
  const { source, store } = await disk(t);
  const root = store(source.id);
  const path = join(root, "Board.canvas");
  const invalid = "data:image/png;base64,a";
  const valid =
    "data:image/png;base64," + Buffer.from([1, 2, 3]).toString("base64");
  const conflict = serializeCanvasDocument({
    version: 2,
    connections: [],
    nodes: [
      {
        ...bounds,
        kind: "text",
        id: "external",
        data: { title: "External edit" },
      },
    ],
  });
  await assert.rejects(
    withExternalizedCanvasAssets(
      source,
      path,
      {
        version: 2,
        connections: [],
        nodes: [
          {
            ...bounds,
            kind: "note",
            id: "migration",
            content: `![bad](${invalid}) ![valid](${valid})`,
          },
        ],
      },
      async (converted) => {
        const [note] = converted.nodes;
        assert.equal(note.kind, "note");
        assert.ok(note.content.includes(invalid));
        assert.ok(!note.content.includes(valid));
        assert.equal(canvasAssetReferences(converted).length, 1);
        await writeFile(path, conflict);
        throw new FileConflictError();
      },
    ),
    { code: "WRITE_CONFLICT" },
  );
  assert.equal(await readFile(path, "utf8"), conflict);
  assert.deepEqual(
    (await readdir(join(root, "assets"))).sort(),
    [basename(textRef), basename(imageRef), "private.txt"].sort(),
  );
});

test("migration retains resources referenced by the winning Canvas and when disk state cannot be parsed", async (t) => {
  const { source, manifest, store } = await disk(t);
  const path = join(store(source.id), "Board.canvas");
  const fixture = new Uint8Array([34, 74, 10]);
  const valid =
    "data:image/png;base64," + Buffer.from(fixture).toString("base64");
  for (const externalIsReadable of [true, false]) {
    await writeFile(path, manifest);
    let reference: string | undefined;
    await assert.rejects(
      withExternalizedCanvasAssets(
        source,
        path,
        {
          version: 2,
          connections: [],
          nodes: [
            {
              ...bounds,
              kind: "note",
              id: "embedded-card",
              content: `![Image](${valid})`,
            },
          ],
        },
        async (converted) => {
          [reference] = canvasAssetReferences(converted);
          assert.ok(reference);
          const [note] = converted.nodes;
          const winning = {
            ...converted,
            nodes: [{ ...note, id: "external-card" }],
          };
          await writeFile(
            path,
            externalIsReadable ? serializeCanvasDocument(winning) : "{",
          );
          throw new FileConflictError();
        },
      ),
      { code: "WRITE_CONFLICT" },
    );
    const prepared = join(store(source.id), reference!);
    assert.deepEqual(new Uint8Array(await readFile(prepared)), fixture);
    if (externalIsReadable)
      assert.deepEqual(
        canvasAssetReferences((await readCanvasFile(path)).document),
        [reference],
      );
    await rm(prepared);
  }
});

test("atomic rollback cannot move a replacement package's file into a vanished staging directory", async (t) => {
  const { source, store } = await disk(t);
  const root = store(source.id);
  const path = join(root, "Board.canvas");
  const bytes = Buffer.from([45, 64, 97]);
  const input = "data:image/png;base64," + bytes.toString("base64");
  const move = IOUtils.move.bind(IOUtils);
  let replaced = false;
  let reference = "";
  t.mock.method(IOUtils, "move", async (from: string, to: string, options) => {
    if (from === join(root, reference) && to.includes(".canvas-rollback-")) {
      replaced = true;
      const previous = root + "-previous";
      await rename(root, previous);
      await mkdir(join(root, "assets"), { recursive: true });
      await writeFile(
        path,
        serializeCanvasDocument({
          version: 2,
          connections: [],
          nodes: [
            {
              ...bounds,
              kind: "note",
              id: "external",
              content: `![Image](${reference})`,
            },
          ],
        }),
      );
      await writeFile(join(root, reference), bytes);
    }
    return move(from, to, options);
  });
  await assert.rejects(
    withExternalizedCanvasAssets(
      source,
      path,
      {
        version: 2,
        connections: [],
        nodes: [
          {
            ...bounds,
            kind: "note",
            id: "migrating",
            content: `![Image](${input})`,
          },
        ],
      },
      async (converted) => {
        [reference] = canvasAssetReferences(converted);
        throw new FileConflictError();
      },
    ),
    { code: "WRITE_CONFLICT" },
  );
  assert.equal(replaced, true);
  assert.deepEqual(
    canvasAssetReferences((await readCanvasFile(path)).document),
    [reference],
  );
  assert.deepEqual(await readFile(join(root, reference)), bytes);
});

test("a preparation error retains files referenced by an external Canvas written before commit", async (t) => {
  const { source, store } = await disk(t);
  const root = store(source.id);
  const path = join(root, "Board.canvas");
  const bytes = Buffer.from([34, 65, 89]);
  const input = "data:image/png;base64," + bytes.toString("base64");
  const reference = "assets/f-" + hash(bytes) + ".png";
  const move = IOUtils.move.bind(IOUtils);
  t.mock.method(IOUtils, "move", async (from: string, to: string, options) => {
    await move(from, to, options);
    if (to === join(root, reference)) {
      await writeFile(
        path,
        serializeCanvasDocument({
          version: 2,
          connections: [],
          nodes: [
            {
              ...bounds,
              kind: "note",
              id: "external",
              content: `![Image](${reference})`,
            },
          ],
        }),
      );
    }
  });
  await assert.rejects(
    withExternalizedCanvasAssets(
      source,
      path,
      {
        version: 2,
        connections: [],
        nodes: [
          {
            ...bounds,
            kind: "note",
            id: "migrating",
            content: `![Image](${input})`,
            attachments: [
              {
                id: "corrupt",
                title: "file.txt",
                contentType: "text/plain",
                fileData: "bad",
                size: 1,
              },
            ],
          },
        ],
      },
      async () =>
        assert.fail("Malformed attachment must interrupt preparation"),
    ),
    /Invalid embedded canvas file/,
  );
  assert.deepEqual(
    canvasAssetReferences((await readCanvasFile(path)).document),
    [reference],
  );
  assert.deepEqual(await readFile(join(root, reference)), bytes);
});

test("rollback restores a replacement empty assets directory without removing it", async (t) => {
  const { makeItem, store } = await disk(t);
  const item = await makeItem();
  const root = store(item.id);
  const path = join(root, "Board.canvas");
  const assets = join(root, "assets");
  await writeFile(
    path,
    serializeCanvasDocument({ version: 2, nodes: [], connections: [] }),
  );
  const move = IOUtils.move.bind(IOUtils);
  let replaced = false;
  t.mock.method(IOUtils, "move", async (from: string, to: string, options) => {
    if (from === assets && basename(to) === "empty-assets") {
      replaced = true;
      await rename(assets, join(root, "previous-assets"));
      await mkdir(assets);
    }
    return move(from, to, options);
  });
  await assert.rejects(
    withExternalizedCanvasAssets(
      item,
      path,
      {
        version: 2,
        connections: [],
        nodes: [
          {
            ...bounds,
            kind: "note",
            id: "migrating",
            content: "![Image](data:image/png;base64,MTIz)",
          },
        ],
      },
      async () => {
        throw new FileConflictError();
      },
    ),
    { code: "WRITE_CONFLICT" },
  );
  assert.equal(replaced, true);
  assert.deepEqual(await readdir(assets), []);
});
test("Markdown export resolves migrated images and files and preserves the Zotero source and fenced examples", async () => {
  const output = await embedCanvasExportAssets(document, async (ref) =>
    ref === textRef ? text : image,
  );
  const markdown = buildCanvasMarkdown(output);
  assert.ok(
    markdown.includes(
      "data:image/png;base64," + Buffer.from(image).toString("base64"),
    ),
  );
  assert.ok(
    markdown.includes(
      "[file.txt](data:text/plain;base64," +
        Buffer.from(text).toString("base64") +
        ")",
    ),
  );
  assert.ok(
    markdown.includes("[book.pdf](zotero://select/library/items/PDF12345)"),
  );
  assert.ok(markdown.includes("![sample](" + exampleRef + ")"));
  assert.ok(!markdown.includes(imageRef));
  assert.ok(
    document.nodes[0].kind === "note" && document.nodes[0].content === noteText,
  );
});
