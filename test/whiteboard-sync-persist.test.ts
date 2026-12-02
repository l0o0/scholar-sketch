import {
  acquireDeletedCanvasAssets,
  readWhiteboardAsset,
} from "../src/modules/whiteboard/asset-files.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  parseStoredCanvas,
  serializeCanvasDocument,
} from "../packages/whiteboard/src/model/canvas-file.ts";
import { readFileVersions } from "../src/modules/file-safety.ts";
import { importWhiteboardFiles } from "../packages/whiteboard/src/whiteboard/file-import.ts";
import { importWhiteboardBinaryFiles } from "../src/modules/whiteboard/binary-file-import.ts";
import { MAX_ATTACHMENT_BYTES } from "../packages/whiteboard/src/model/file-attachment.ts";
import { readCanvasForOpen } from "../src/modules/whiteboard/asset-open.ts";
import { persistCanvasAttachment } from "../src/modules/whiteboard/persist.ts";
import { WhiteboardSaveCoordinator } from "../src/modules/whiteboard/save-coordinator.ts";
import type { CanvasDocument } from "../src/modules/whiteboard/snapshot.ts";

const TO_UPLOAD = 0;
const TO_DOWNLOAD = 1;
const IN_SYNC = 2;
const FORCE_UPLOAD = 3;
const FORCE_DOWNLOAD = 4;
const IN_CONFLICT = 5;
const ORIGINAL_FILE_DATA = "data:application/pdf;base64,JVBERi0=";
const EDITED_FILE_DATA = "data:application/pdf;base64,JVBERi0xLjc=";

function document(edited = false): CanvasDocument {
  return {
    version: 2,
    nodes: [
      {
        id: "text",
        kind: "text",
        position: { x: edited ? 64 : 24, y: 40 },
        width: 240,
        height: 96,
        data: { title: edited ? "Edited ideas" : "Original ideas" },
      },
      {
        id: "attachment",
        kind: "attachment",
        position: { x: 340, y: 40 },
        width: 240,
        height: 160,
        data: {
          title: "paper.pdf",
          contentType: "application/pdf",
          fileData: edited ? EDITED_FILE_DATA : ORIGINAL_FILE_DATA,
          size: edited ? 8 : 5,
        },
      },
    ],
    connections: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    metadata: { title: "Research board", createdAt: "2026-10-08T00:00:00Z" },
  };
}

function assertCanvasContent(source: string, expected: CanvasDocument) {
  const parsed = parseStoredCanvas(source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.document.nodes, expected.nodes);
  assert.deepEqual(parsed.document.connections, expected.connections);
  assert.deepEqual(parsed.document.viewport, expected.viewport);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

type WriteOptions = { tmpPath?: string; flush?: boolean; mode?: string };

async function setup(context: TestContext, state = IN_SYNC) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "whiteboard-sync-"));
  const storage = path.join(root, "storage", "ABCDEFGH");
  await fs.mkdir(storage, { recursive: true });
  const target = path.join(storage, "board.canvas");
  const initialDocument = document();
  const initial = serializeCanvasDocument(initialDocument);
  await fs.writeFile(target, initial);
  const baselineMtime = (await fs.stat(target)).mtimeMs;
  const baselineHash = createHash("md5").update(initial).digest("hex");
  let currentPath = target;
  let busy = false;
  let heldDelays = 0;
  let releases = 0;
  let syncState = state;
  let delay: (ms: number) => Promise<void> = async () => {
    throw new Error("Unexpected sync wait");
  };
  const writes: Array<{
    target: string;
    options: WriteOptions;
    heldDelays: number;
  }> = [];
  const saveOptions: Record<string, unknown>[] = [];
  const io = {
    exists: (target: string) =>
      fs.access(target).then(
        () => true,
        () => false,
      ),
    getChildren: async (target: string) =>
      (await fs.readdir(target)).map((name) => path.join(target, name)),
    readUTF8: (target: string) => fs.readFile(target, "utf8"),
    makeDirectory: (target: string, _options?: unknown) =>
      fs.mkdir(target, { recursive: true }),
    writeUTF8: async (
      target: string,
      value: string,
      options: WriteOptions = {},
    ) => {
      writes.push({ target, options, heldDelays });
      await fs.writeFile(options.tmpPath ?? target, value, {
        flag: options.mode === "create" ? "wx" : "w",
      });
      if (options.tmpPath) await fs.rename(options.tmpPath, target);
    },
    remove: (target: string) => fs.unlink(target),
  };
  const item = {
    id: 42,
    libraryID: 1,
    key: "ABCDEFGH",
    attachmentLinkMode: 0,
    attachmentContentType: "application/json",
    isStoredFileAttachment: () => true,
    getFilePathAsync: async () => currentPath,
    get attachmentSyncState() {
      return syncState;
    },
    set attachmentSyncState(value: string | number) {
      const normalized =
        typeof value === "string"
          ? {
              to_upload: TO_UPLOAD,
              to_download: TO_DOWNLOAD,
              in_sync: IN_SYNC,
              force_upload: FORCE_UPLOAD,
              force_download: FORCE_DOWNLOAD,
              in_conflict: IN_CONFLICT,
            }[value]
          : value;
      assert.equal(typeof normalized, "number");
      syncState = normalized!;
    },
    attachmentSyncedModificationTime: baselineMtime,
    attachmentSyncedHash: baselineHash,
    saveTx: async (options: Record<string, unknown>) => {
      saveOptions.push(options);
    },
  } as unknown as Zotero.Item;
  const globals = globalThis as unknown as Record<string, unknown>;
  const names = ["Zotero", "IOUtils", "PathUtils", "ztoolkit"];
  const previous = names.map((name) => [name, globals[name]] as const);
  Object.assign(globals, {
    IOUtils: io,
    PathUtils: {
      join: path.join,
      parent: path.dirname,
      filename: path.basename,
    },
    ztoolkit: { log() {} },
    Zotero: {
      DataDirectory: { dir: root },
      Attachments: { LINK_MODE_IMPORTED_FILE: 0 },
      File: { getContentsAsync: io.readUTF8 },
      Promise: { delay: (ms: number) => delay(ms) },
      Sync: {
        Runner: {
          get syncInProgress() {
            return busy;
          },
          delayIndefinite() {
            heldDelays += 1;
            return () => {
              heldDelays -= 1;
              releases += 1;
            };
          },
        },
      },
    },
  });
  context.after(async () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete globals[name];
      else globals[name] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    root,
    storage,
    target,
    item,
    io,
    initial,
    initialDocument,
    baselineHash,
    baselineMtime,
    revision: { content: initial },
    writes,
    saveOptions,
    setPath(value: string) {
      currentPath = value;
    },
    setBusy(value: boolean) {
      busy = value;
    },
    setDelay(callback: (ms: number) => Promise<void>) {
      delay = callback;
    },
    get heldDelays() {
      return heldDelays;
    },
    get releases() {
      return releases;
    },
  };
}

async function holdSync(mock: Awaited<ReturnType<typeof setup>>) {
  const waiting = deferred();
  const finished = deferred();
  mock.setBusy(true);
  mock.setDelay(async (ms) => {
    assert.equal(ms, 100);
    waiting.resolve();
    await finished.promise;
  });
  return {
    waiting: waiting.promise,
    finish() {
      mock.setBusy(false);
      finished.resolve();
    },
  };
}

test("a running sync keeps Canvas bytes and embedded fileData stable while its draft is recoverable outside storage", async (context) => {
  const mock = await setup(context);
  const sync = await holdSync(mock);
  const edited = document(true);
  const save = persistCanvasAttachment(mock.item, edited, {
    revision: mock.revision,
  });
  await sync.waiting;
  assert.equal(await fs.readFile(mock.target, "utf8"), mock.initial);
  assertCanvasContent(
    await fs.readFile(mock.target, "utf8"),
    mock.initialDocument,
  );
  assert.equal(mock.heldDelays, 0);
  assert.deepEqual(await fs.readdir(mock.storage), ["board.canvas"]);
  const drafts = (await readFileVersions(mock.item)).filter(
    (v) => v.kind === "draft",
  );
  assert.equal(drafts.length, 1);
  assertCanvasContent(drafts[0].content, edited);
  const history = path.join(
    mock.root,
    "scholar-sketch",
    "history",
    "1",
    mock.item.key,
  );
  assert.equal(history.startsWith(mock.storage + path.sep), false);
  assert.equal((await fs.readdir(history)).length, 1);

  sync.finish();
  assert.equal(await save, mock.target);
  assertCanvasContent(await fs.readFile(mock.target, "utf8"), edited);
  assert.equal(mock.revision.content, await fs.readFile(mock.target, "utf8"));
  assert.equal(mock.item.attachmentSyncState, TO_UPLOAD);
  assert.equal(mock.heldDelays, 0);
});

test("a remote Canvas rewrite during sync preserves remote fileData and archives the conflicting local draft", async (context) => {
  const mock = await setup(context);
  const sync = await holdSync(mock);
  const edited = document(true);
  const save = persistCanvasAttachment(mock.item, edited, {
    revision: mock.revision,
  });
  await sync.waiting;
  const remote = serializeCanvasDocument({
    ...mock.initialDocument,
    viewport: { x: 240, y: 120, zoom: 0.8 },
  });
  await fs.writeFile(mock.target, remote);
  sync.finish();
  await assert.rejects(save, { code: "WRITE_CONFLICT" });
  assert.equal(await fs.readFile(mock.target, "utf8"), remote);
  assert.equal(mock.revision.content, mock.initial);
  assert.equal(mock.item.attachmentSyncState, IN_SYNC);
  assert.deepEqual(mock.saveOptions, []);
  const conflict = (await readFileVersions(mock.item)).find(
    (v) => v.kind === "conflict",
  );
  assert.ok(conflict);
  assertCanvasContent(conflict.content, edited);
  assert.equal(mock.heldDelays, 0);
});

for (const state of [TO_DOWNLOAD, FORCE_DOWNLOAD, IN_CONFLICT]) {
  test(`numeric state ${state} blocks Canvas publication and archives the embedded local draft`, async (context) => {
    const mock = await setup(context, state);
    const edited = document(true);
    await assert.rejects(
      persistCanvasAttachment(mock.item, edited, { revision: mock.revision }),
      { code: "ATTACHMENT_SYNC_CONFLICT" },
    );
    assert.equal(await fs.readFile(mock.target, "utf8"), mock.initial);
    assert.equal(mock.revision.content, mock.initial);
    assert.equal(mock.item.attachmentSyncState, state);
    assert.deepEqual(mock.saveOptions, []);
    assert.deepEqual(await fs.readdir(mock.storage), ["board.canvas"]);
    const drafts = await readFileVersions(mock.item);
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].kind, "draft");
    assertCanvasContent(drafts[0].content, edited);
    assert.equal(mock.heldDelays, 0);
  });
}

test("a successful Canvas save marks numeric to-upload and preserves the last-synced baseline", async (context) => {
  const mock = await setup(context);
  const save = new WhiteboardSaveCoordinator({
    initialDocument: mock.initialDocument,
    getSnapshot: () => ({ rev: 1, document: document(true) }),
    write: async ({ document }) => {
      await persistCanvasAttachment(mock.item, document, {
        revision: mock.revision,
      });
    },
  });
  save.markChanged(1);
  await save.request();
  assert.equal(save.dirty, false);
  assert.equal(save.lastError, undefined);
  assert.equal(mock.item.attachmentSyncState, TO_UPLOAD);
  assert.equal(mock.saveOptions.length, 1);
  assert.equal(mock.saveOptions[0].skipSelect, true);
  assert.equal(mock.item.attachmentSyncedModificationTime, mock.baselineMtime);
  assert.equal(mock.item.attachmentSyncedHash, mock.baselineHash);
  assertCanvasContent(await fs.readFile(mock.target, "utf8"), document(true));
});

test("a Canvas save preserves the user's native force-upload choice", async (context) => {
  const mock = await setup(context, FORCE_UPLOAD);
  await persistCanvasAttachment(mock.item, document(true), {
    revision: mock.revision,
  });
  assert.equal(mock.item.attachmentSyncState, FORCE_UPLOAD);
  assert.deepEqual(mock.saveOptions, []);
  assert.equal(mock.item.attachmentSyncedModificationTime, mock.baselineMtime);
  assert.equal(mock.item.attachmentSyncedHash, mock.baselineHash);
  assertCanvasContent(await fs.readFile(mock.target, "utf8"), document(true));
});

test("Canvas persistence resolves the attachment's current path after a sync rename", async (context) => {
  const mock = await setup(context);
  const sync = await holdSync(mock);
  const save = persistCanvasAttachment(mock.item, document(true), {
    revision: mock.revision,
  });
  await sync.waiting;
  const renamed = path.join(mock.storage, "renamed.canvas");
  await fs.rename(mock.target, renamed);
  mock.setPath(renamed);
  sync.finish();
  assert.equal(await save, renamed);
  assert.equal(await mock.io.exists(mock.target), false);
  assertCanvasContent(await fs.readFile(renamed, "utf8"), document(true));
  assert.equal(mock.revision.content, await fs.readFile(renamed, "utf8"));
  assert.equal(
    mock.writes.filter((write) => write.target === renamed).length,
    1,
  );
});

test("Canvas atomic writes use a hidden temporary file and leave no auxiliary synced document", async (context) => {
  const mock = await setup(context);
  await persistCanvasAttachment(mock.item, document(true), {
    revision: mock.revision,
  });
  const writes = mock.writes.filter((write) => write.target === mock.target);
  assert.equal(writes.length, 1);
  const [write] = writes;
  assert.equal(write.heldDelays, 1);
  assert.equal(write.options.flush, true);
  assert.ok(write.options.tmpPath);
  assert.equal(path.dirname(write.options.tmpPath), mock.storage);
  assert.ok(path.basename(write.options.tmpPath).startsWith("."));
  assert.deepEqual(await fs.readdir(mock.storage), ["board.canvas"]);
});

test("a failed Canvas disk write retains its dirty revision and recoverable embedded draft", async (context) => {
  const mock = await setup(context);
  const diskError = new Error("disk full");
  const states: string[] = [];
  const save = new WhiteboardSaveCoordinator({
    initialDocument: mock.initialDocument,
    getSnapshot: () => ({ rev: 1, document: document(true) }),
    write: async ({ document }) => {
      await persistCanvasAttachment(mock.item, document, {
        revision: mock.revision,
        writeUTF8: async () => {
          throw diskError;
        },
      });
    },
    onStateChange: (state) => states.push(state),
  });
  save.markChanged(1);
  await assert.rejects(save.request(), (error) => error === diskError);
  assert.equal(save.dirty, true);
  assert.equal(save.lastError, diskError);
  assert.equal(save.savedRev, 0);
  assert.equal(states.at(-1), "error");
  assert.equal(states.includes("saved"), false);
  assert.equal(await fs.readFile(mock.target, "utf8"), mock.initial);
  assert.equal(mock.revision.content, mock.initial);
  assert.deepEqual(mock.saveOptions, []);
  const conflict = (await readFileVersions(mock.item)).find(
    (v) => v.kind === "conflict",
  );
  assert.ok(conflict);
  assertCanvasContent(conflict.content, document(true));
  assert.equal(mock.heldDelays, 0);
});

test("a failed Canvas upload marker cannot report a saved coordinator even after the document reached disk", async (context) => {
  const mock = await setup(context);
  const markError = new Error("attachment metadata transaction failed");
  mock.item.saveTx = async () => {
    throw markError;
  };
  const states: string[] = [];
  const save = new WhiteboardSaveCoordinator({
    initialDocument: mock.initialDocument,
    getSnapshot: () => ({ rev: 1, document: document(true) }),
    write: async ({ document }) => {
      await persistCanvasAttachment(mock.item, document, {
        revision: mock.revision,
      });
    },
    onStateChange: (state) => states.push(state),
  });
  save.markChanged(1);
  await assert.rejects(save.request(), (error) => error === markError);
  assertCanvasContent(await fs.readFile(mock.target, "utf8"), document(true));
  assert.equal(mock.revision.content, await fs.readFile(mock.target, "utf8"));
  assert.equal(save.dirty, true);
  assert.equal(save.lastError, markError);
  assert.equal(save.savedRev, 0);
  assert.equal(states.at(-1), "error");
  assert.equal(states.includes("saved"), false);
  assert.equal(mock.item.attachmentSyncedHash, mock.baselineHash);
  assert.equal(mock.item.attachmentSyncedModificationTime, mock.baselineMtime);
  assert.equal(mock.heldDelays, 0);
});

/** Real files, with Zotero's directory and attachment APIs scoped to this board. */
async function assetStorage(context: TestContext) {
  const mock = await setup(context);
  const parent = { id: 17, isRegularItem: () => true, isEditable: () => true };
  Object.assign(mock.item, { parentItem: parent, isEditable: () => true });
  Object.assign(Zotero, {
    Libraries: {
      userLibraryID: 1,
      get: () => ({ editable: true, filesEditable: true }),
    },
    getTempDirectory: () => ({ path: mock.root }),
  });
  Object.assign(PathUtils, { tempDir: mock.root });
  Object.assign(Zotero, { getMainWindow: () => ({ File }) });
  const imported = new Map<string, string>();
  let count = 0;
  Object.assign(Zotero.Attachments, {
    getStorageDirectory: () => ({ path: mock.storage }),
    importFromFile: async (options: { file: string; parentItemID: number }) => {
      assert.equal(options.parentItemID, parent.id);
      const id = ++count;
      const key = "PAPER" + id.toString().padStart(3, "0");
      const dir = path.join(mock.root, key);
      const file = path.join(dir, path.basename(options.file));
      await fs.mkdir(dir);
      await fs.copyFile(options.file, file);
      imported.set(key, file);
      return {
        id,
        key,
        getFilePathAsync: async () => file,
        eraseTx: async () => {
          await fs.rm(dir, { recursive: true });
          imported.delete(key);
        },
      };
    },
  });
  const { lstatSync } = await import("node:fs");
  Object.assign(Zotero.File, {
    pathToFile: (file: string) => ({
      // nsIFile.isSymlink() throws when the path does not exist.
      isSymlink: () => lstatSync(file).isSymbolicLink(),
      isDirectory: () => lstatSync(file).isDirectory(),
    }),
  });
  Object.assign(mock.io, {
    stat: async (file: string) => {
      const s = await fs.lstat(file);
      return {
        size: s.size,
        type: s.isFile() ? "regular" : "directory",
        lastModified: s.mtimeMs,
      };
    },
    setModificationTime: async (file: string, time: number) =>
      fs.utimes(file, time / 1000, time / 1000),
    computeHexDigest: async (file: string, alg: string) =>
      createHash(alg)
        .update(await fs.readFile(file))
        .digest("hex"),
    write: async (file: string, bytes: Uint8Array, opts: { mode: string }) =>
      fs.writeFile(file, bytes, {
        flag:
          opts.mode === "create" ? "wx" : opts.mode === "append" ? "a" : "w",
      }),
    move: async (from: string, to: string) => {
      if ((await fs.lstat(from)).isDirectory()) {
        if (await mock.io.exists(to)) throw new Error("destination exists");
        await fs.rename(from, to);
        return;
      }
      await fs.link(from, to);
      await fs.unlink(from);
    },
    createUniqueDirectory: (dir: string, label: string) =>
      fs.mkdtemp(path.join(dir, label)),
    createUniqueFile: async (dir: string, label: string) => {
      const f = path.join(dir, label + Math.random());
      await fs.writeFile(f, "", { flag: "wx" });
      return f;
    },
    copy: async (from: string, to: string, opts?: { noOverwrite?: boolean }) =>
      fs.copyFile(from, to, opts?.noOverwrite ? 1 : 0),
    read: async (file: string) => new Uint8Array(await fs.readFile(file)),
    remove: async (
      file: string,
      opts: { recursive?: boolean; ignoreAbsent?: boolean } = {},
    ) => {
      const stat = await fs.lstat(file).catch(() => undefined);
      if (stat?.isDirectory() && !opts.recursive) await fs.rmdir(file);
      else
        await fs.rm(file, {
          recursive: opts.recursive ?? false,
          force: opts.ignoreAbsent ?? false,
        });
    },
  });
  return { ...mock, imported };
}

const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";
const csv = "data:text/csv;base64,YSxiCg==";
function legacyBoard(): CanvasDocument {
  const base = document();
  const place = { position: { x: 0, y: 0 }, width: 80, height: 60 };
  return {
    ...base,
    nodes: [
      {
        kind: "attachment",
        id: "image",
        ...place,
        data: {
          title: "chart.png",
          contentType: "image/png",
          fileData: pixel,
          image: pixel,
        },
      },
      {
        kind: "note",
        id: "note",
        ...place,
        content: `![plot \\[draft\\]](${pixel})\n\n\`![example](${pixel})\``,
        attachments: [
          {
            id: "data",
            title: "records.csv",
            contentType: "text/csv",
            size: 4,
            fileData: csv,
            preview: "a,b",
          },
          {
            id: "paper",
            title: "paper.pdf",
            contentType: "application/pdf",
            size: 5,
            fileData: ORIGINAL_FILE_DATA,
          },
        ],
      },
      base.nodes[1]!,
    ],
  };
}

test("an offline tutorial-style SVG preview with a charset migrates without touching its content", async (t) => {
  const mock = await assetStorage(t);
  const board = legacyBoard();
  const card = board.nodes[0];
  assert.ok(card.kind === "attachment");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="10"><rect width="10" height="10" /></svg>';
  card.data = {
    title: "Tutorial figure",
    image: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
  };
  const source = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, source);
  const opened = await readCanvasForOpen(mock.item, mock.target, (error) => {
    throw error;
  });
  const migrated = opened.document.nodes[0];
  assert.ok(
    migrated.kind === "attachment" &&
      migrated.data.thumbnailAsset?.endsWith(".svg"),
  );
  assert.equal(
    new TextDecoder().decode(
      await readWhiteboardAsset(mock.item, migrated.data.thumbnailAsset!),
    ),
    svg,
  );
});

test("legacy HTML, Wiki and labeled note images migrate in place without changing adjacent code or unused definitions", async (t) => {
  const mock = await assetStorage(t);
  const legacy = legacyBoard();
  const note = legacy.nodes.find((node) => node.kind === "note")!;
  const text = (url: string) =>
    [
      `<img width="125" src='${url}' alt="Plot">`,
      `![[${url}|240]]`,
      "![Illustration][p]",
      `[P]: <${url}> "caption"`,
      `[unused]: ${pixel}`,
      "```markdown",
      `<img src="${pixel}">`,
      "```",
    ].join("\n\n");
  note.content = text(pixel);
  const old = serializeCanvasDocument(legacy);
  await fs.writeFile(mock.target, old);
  const opened = await readCanvasForOpen(mock.item, mock.target, (error) => {
    throw error;
  });
  const migrated = opened.document.nodes.find((node) => node.kind === "note")!;
  const ref = /assets\/f-[0-9a-f]{64}\.png/.exec(migrated.content)?.[0];
  assert.ok(ref);
  assert.equal(migrated.content, text(ref));
  assert.deepEqual(
    [...(await readWhiteboardAsset(mock.item, ref))],
    [...Buffer.from(pixel.split(",")[1], "base64")],
  );
});

test("legacy cards, note files and note images migrate together, retain history and reuse exact bytes", async (t) => {
  const mock = await assetStorage(t);
  const board = legacyBoard();
  const old = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, old);
  const opened = await readCanvasForOpen(mock.item, mock.target, (error) => {
    throw error;
  });
  const disk = await fs.readFile(mock.target, "utf8");
  assert.equal(opened.source, disk);
  const { document: reopened, issues } = parseStoredCanvas(disk);
  assert.deepEqual(issues, []);
  const [image, note, pdf] = reopened.nodes;
  assert.ok(
    image?.kind === "attachment" &&
      note?.kind === "note" &&
      pdf?.kind === "attachment",
  );
  assert.equal(image.data.fileAsset, image.data.thumbnailAsset);
  const png = Buffer.from(pixel.split(",")[1]!, "base64");
  const ref =
    "assets/f-" + createHash("sha256").update(png).digest("hex") + ".png";
  assert.equal(image.data.fileAsset, ref);
  assert.deepEqual(await fs.readFile(path.join(mock.storage, ref)), png);
  assert.ok(!image.data.fileData && !image.data.image);
  assert.equal(
    note.content,
    `![plot \\[draft\\]](${ref})\n\n\`![example](${pixel})\``,
  );
  const [data, paper] = note.attachments!;
  assert.equal(data!.preview, "a,b");
  assert.equal(
    await fs.readFile(path.join(mock.storage, data!.fileAsset!), "utf8"),
    "a,b\n",
  );
  assert.equal(paper!.source!.attachmentKey, pdf.data.source!.attachmentKey);
  assert.equal(paper!.source!.library.type, "user");
  assert.equal(pdf.data.source!.library.type, "user");
  assert.equal(mock.imported.size, 1);
  assert.equal(
    await fs.readFile(mock.imported.get(paper!.source!.attachmentKey)!, "utf8"),
    "%PDF-",
  );
  assert.equal(
    (await readFileVersions(mock.item)).find((v) => v.kind === "saved")
      ?.content,
    old,
  );
  const before = mock.writes.length;
  const again = await readCanvasForOpen(mock.item, mock.target, (error) => {
    throw error;
  });
  assert.equal(again.source, disk);
  assert.equal(mock.writes.length, before);
  assert.equal(mock.imported.size, 1);
});

test("failed protected canvas replacement removes only newly acquired files and native attachments", async (t) => {
  const mock = await assetStorage(t);
  const board = legacyBoard();
  const old = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, old);
  const dir = path.join(mock.storage, "assets");
  await fs.mkdir(dir);
  const png = Buffer.from(pixel.split(",")[1]!, "base64");
  const name = "f-" + createHash("sha256").update(png).digest("hex") + ".png";
  await fs.writeFile(path.join(dir, name), png);
  await fs.writeFile(path.join(dir, "mine.txt"), "keep");
  await assert.rejects(
    persistCanvasAttachment(mock.item, board, {
      revision: { content: old },
      mustMigrate: true,
      writeUTF8: async () => {
        throw new Error("disk is full");
      },
    }),
    /disk is full/,
  );
  assert.equal(await fs.readFile(mock.target, "utf8"), old);
  const recovered = (await readFileVersions(mock.item)).find(
    (v) => v.kind === "conflict",
  );
  assert.ok(recovered);
  assertCanvasContent(recovered.content, board);
  assert.deepEqual((await fs.readdir(dir)).sort(), [name, "mine.txt"].sort());
  assert.deepEqual(await fs.readFile(path.join(dir, name)), png);
  assert.equal(mock.imported.size, 0);
});

test("a reported write failure after replacement keeps all bytes referenced by the visible canvas", async (t) => {
  const mock = await assetStorage(t);
  const board = legacyBoard();
  const old = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, old);
  await assert.rejects(
    persistCanvasAttachment(mock.item, board, {
      revision: { content: old },
      mustMigrate: true,
      writeUTF8: async (file, value) => {
        await fs.writeFile(file, value);
        throw new Error("write completion uncertain");
      },
    }),
    /write completion uncertain/,
  );
  const disk = parseStoredCanvas(await fs.readFile(mock.target, "utf8"));
  assert.deepEqual(disk.issues, []);
  const [image, note, pdf] = disk.document.nodes;
  assert.ok(
    image?.kind === "attachment" &&
      note?.kind === "note" &&
      pdf?.kind === "attachment",
  );
  assert.deepEqual(
    await fs.readFile(path.join(mock.storage, image.data.fileAsset!)),
    Buffer.from(pixel.split(",")[1]!, "base64"),
  );
  assert.equal(
    await fs.readFile(
      path.join(mock.storage, note.attachments![0]!.fileAsset!),
      "utf8",
    ),
    "a,b\n",
  );
  assert.equal(
    await fs.readFile(
      mock.imported.get(pdf.data.source!.attachmentKey)!,
      "utf8",
    ),
    "%PDF-",
  );
});

test("a pre-existing content-addressed file with damaged bytes leaves the original board and file untouched", async (t) => {
  const mock = await assetStorage(t);
  const board = legacyBoard();
  const old = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, old);
  const bytes = Buffer.from(pixel.split(",")[1]!, "base64");
  const dir = path.join(mock.storage, "assets");
  const target = path.join(
    dir,
    "f-" + createHash("sha256").update(bytes).digest("hex") + ".png",
  );
  await fs.mkdir(dir);
  const damaged = Buffer.alloc(bytes.length, 0);
  await fs.writeFile(target, damaged);
  await assert.rejects(
    persistCanvasAttachment(mock.item, board, {
      revision: { content: old },
      mustMigrate: true,
    }),
    /original bytes/,
  );
  assert.equal(await fs.readFile(mock.target, "utf8"), old);
  assert.deepEqual(await fs.readFile(target), damaged);
  assert.equal(mock.imported.size, 0);
});

test("a root canvas that needs a document attachment keeps its complete legacy contents", async (t) => {
  const mock = await assetStorage(t);
  Object.assign(mock.item, { parentItem: false });
  const board = legacyBoard();
  const old = serializeCanvasDocument(board);
  await fs.writeFile(mock.target, old);
  await assert.rejects(
    persistCanvasAttachment(mock.item, board, {
      revision: { content: old },
      mustMigrate: true,
    }),
    { code: "CANVAS_ASSET_PARENT_REQUIRED" },
  );
  assert.equal(await fs.readFile(mock.target, "utf8"), old);
  assert.deepEqual(await fs.readdir(mock.storage), ["board.canvas"]);
  assert.equal(mock.imported.size, 0);
});

test("a rejected live drop rolls back sibling attachments and sidecars before a retry", async (t) => {
  const mock = await assetStorage(t);
  const inputs = [
    { file: new File(["%PDF-1.4"], "report.pdf", { type: "application/pdf" }) },
    { file: new File(["small"], "note.txt", { type: "text/plain" }) },
  ];
  await importWhiteboardBinaryFiles(
    mock.item,
    inputs,
    () => true,
    async (results) => {
      assert.ok("source" in results[0] && "fileAsset" in results[1]);
      assert.equal(mock.imported.size, 1);
      return false;
    },
  );
  assert.equal(mock.imported.size, 0);
  assert.deepEqual(await fs.readdir(mock.storage), ["board.canvas"]);
  await importWhiteboardBinaryFiles(
    mock.item,
    inputs,
    () => true,
    async () => true,
  );
  const retained = await fs.readdir(path.join(mock.storage, "assets"));
  assert.equal(retained.length, 1);
  assert.equal(mock.imported.size, 1);
  await importWhiteboardBinaryFiles(
    mock.item,
    inputs,
    () => true,
    async () => false,
  );
  assert.deepEqual(
    await fs.readdir(path.join(mock.storage, "assets")),
    retained,
  );
  assert.equal(mock.imported.size, 1);
});

test("pasted file bytes pass through the iframe importer and can be read back from the board", async (t) => {
  const mock = await assetStorage(t);
  const pasted = new File(["a,b\n".repeat(700)], "table.csv", {
    type: "text/csv",
  });
  const files = await importWhiteboardFiles([pasted], (files, accept) =>
    importWhiteboardBinaryFiles(
      mock.item,
      files,
      () => true,
      async (results) => accept(results),
    ),
  );
  assert.deepEqual(files.failures, []);
  const entry = files.files[0]!;
  assert.ok("fileAsset" in entry && entry.fileAsset);
  assert.equal("fileData" in entry, false);
  assert.equal(entry.preview?.length, 2000);
  assert.equal(
    await fs.readFile(path.join(mock.storage, entry.fileAsset), "utf8"),
    await pasted.text(),
  );
  Object.assign(mock.item, { parentItem: false });
  const pdf = new File(["%PDF-"], "sample.pdf", { type: "application/pdf" });
  const rejected = await importWhiteboardFiles([pdf], (files, accept) =>
    importWhiteboardBinaryFiles(
      mock.item,
      files,
      () => true,
      async (results) => accept(results),
    ),
  );
  assert.deepEqual(
    rejected.failures.map((f) => f.reason),
    ["parent-required"],
  );
  assert.equal(rejected.files.length, 0);
  assert.equal(mock.imported.size, 0);
});

test("real File paths use the native document importer; pathless large pastes use bounded temporary chunks", async (t) => {
  const mock = await assetStorage(t);
  const data = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 78);
  const pathFile = new File([data], "sample.dat");
  const source = path.join(mock.root, "sample.dat");
  await fs.writeFile(source, data);
  const locations = new WeakMap<File, string>([[pathFile, source]]);
  class HostFile extends File {}
  Object.defineProperty(
    HostFile.prototype,
    "name",
    Object.getOwnPropertyDescriptor(File.prototype, "name")!,
  );
  Object.defineProperty(HostFile.prototype, "mozFullPath", {
    get(this: File) {
      return locations.get(this) ?? "";
    },
  });
  Object.assign(Zotero, { getMainWindow: () => ({ File: HostFile }) });
  const forged = {
    [Symbol.toStringTag]: "File",
    name: "sample.dat",
    size: data.length,
    mozFullPath: source,
  } as File;
  await importWhiteboardBinaryFiles(
    mock.item,
    [{ file: forged }],
    () => true,
    async (results) => {
      assert.deepEqual(results, [{ error: "failed" }]);
      return false;
    },
  );
  assert.equal(mock.imported.size, 0);
  const forbidden = t.mock.method(pathFile, "arrayBuffer", async () => {
    throw new Error("Native file must be imported by path");
  });
  const bytes = new File([data], "paste.dat");
  const rootContents = await fs.readdir(mock.root);
  const result = await importWhiteboardFiles(
    [pathFile, bytes],
    (files, accept) =>
      importWhiteboardBinaryFiles(
        mock.item,
        files,
        () => true,
        async (results) => accept(results),
      ),
  );
  assert.deepEqual(result.failures, []);
  assert.equal(result.files.length, 2);
  assert.equal(forbidden.mock.callCount(), 0);
  for (const entry of result.files) {
    assert.ok("source" in entry && entry.source);
    const original = mock.imported.get(entry.source.attachmentKey)!;
    assert.deepEqual(await fs.readFile(original), data);
    assert.ok(!("fileData" in entry) && !("fileAsset" in entry));
  }
  const created = (await fs.readdir(mock.root)).filter(
    (name) => !rootContents.includes(name),
  );
  assert.deepEqual(created.sort(), [...mock.imported.keys()].sort());
});

test("explicit Canvas deletion keeps shared and unknown assets and supports read-before-save undo and redo", async (t) => {
  const mock = await assetStorage(t);
  const bytes = new TextEncoder().encode("owned attachment");
  const reference =
    "assets/f-" + createHash("sha256").update(bytes).digest("hex") + ".txt";
  const target = path.join(mock.storage, reference);
  const unknown = path.join(mock.storage, "assets", "user.txt");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  await fs.writeFile(unknown, "leave");
  const original = document(true);
  const card = {
    ...original.nodes[1],
    kind: "attachment" as const,
    data: {
      title: "A",
      fileAsset: reference,
      contentType: "text/plain",
      size: bytes.length,
    },
  };
  const one = { ...original, nodes: [card] };
  const empty = { ...original, nodes: [] };
  const deletedAssets = acquireDeletedCanvasAssets(mock.item);
  const save = (board: CanvasDocument) =>
    persistCanvasAttachment(mock.item, board, {
      revision: mock.revision,
      deletedAssets,
      canDeleteAssets: () => true,
      migrateAssets: false,
    });
  try {
    await save({ ...one, nodes: [card, { ...card, id: "duplicate" }] });
    deletedAssets.record([reference]);
    await save(one);
    assert.deepEqual(
      [...(await readWhiteboardAsset(mock.item, reference))],
      [...bytes],
    );
    for (const content of [
      `<img src="${reference}" width="128">`,
      `![[${reference.slice(7)}|128]]`,
    ]) {
      await save({
        ...empty,
        nodes: [
          {
            id: "annotated",
            kind: "note",
            width: 100,
            height: 100,
            position: { x: 0, y: 0 },
            content,
          },
        ],
      });
      assert.equal(await mock.io.exists(target), true);
    }
    await save({ ...empty, extensions: { future: { pointsTo: reference } } });
    assert.equal(await mock.io.exists(target), true);
    await save(empty);
    assert.equal(await mock.io.exists(target), false);
    assert.deepEqual(
      [...(await readWhiteboardAsset(mock.item, reference))],
      [...bytes],
    );
    await save(one);
    assert.deepEqual(await fs.readFile(target), Buffer.from(bytes));
    // Backup paths already exist on redo (IOUtils.copy defaults to replacement).
    await save(empty);
    assert.equal(await mock.io.exists(target), false);
    assert.equal(await fs.readFile(unknown, "utf8"), "leave");
    // File sync can remove the now-empty assets directory before the next undo.
    await fs.rename(path.dirname(target), path.join(mock.root, "held-assets"));
    assert.deepEqual(
      [...(await readWhiteboardAsset(mock.item, reference))],
      [...bytes],
    );
    await save(one);
    assert.deepEqual(await fs.readFile(target), Buffer.from(bytes));
    assert.deepEqual(
      parseStoredCanvas(await fs.readFile(mock.target, "utf8")).document.nodes,
      one.nodes,
    );
    await save(empty);
  } finally {
    await deletedAssets.release();
  }
  await assert.rejects(readWhiteboardAsset(mock.item, reference));
});
