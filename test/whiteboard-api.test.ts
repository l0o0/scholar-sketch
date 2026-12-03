import assert from "node:assert/strict";
import test from "node:test";
import { posix } from "node:path";
import {
  ARTIFACT_MIME_TYPE,
  digestJSON,
} from "../src/modules/artifacts/repository.ts";
import {
  readArtifactPins,
  withArtifactPinGuard,
} from "../src/modules/whiteboard/artifact-revision-pins.ts";
import { readCanvasArtifactExcerpt } from "../packages/whiteboard/src/model/artifact.ts";
import { canvasFileToDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import { parseBody } from "../src/modules/artifacts/schema.ts";
import { canvasFileToDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import { canvasApi } from "../src/modules/whiteboard/api.ts";
import { whiteboardRegistry } from "../src/modules/whiteboard/session-registry.ts";
import { openWhiteboardTab } from "../src/modules/whiteboard/tab.ts";

const file = (text: string) => ({
  nodes: [{ id: "n", type: "text", x: 0, y: 0, width: 280, height: 180, text }],
  edges: [],
});

test("public canvas API validates, creates, reads and protects replacement writes", async (t) => {
  const globals = globalThis as Record<string, unknown>;
  const names = ["Zotero", "IOUtils", "PathUtils", "ztoolkit", "addon"];
  const previous = names.map((name) => globals[name]);
  const disk = new Map<string, string>([
    ["/board.canvas", JSON.stringify(file("Original"))],
  ]);
  let editable = true;
  let itemEditable = true;
  let saves = 0;
  const board = {
    id: 1,
    key: "BOARD001",
    libraryID: 1,
    attachmentFilename: "board.canvas",
    attachmentLinkMode: 0,
    attachmentContentType: "application/json",
    attachmentSyncState: "",
    getField: () => "Board",
    isEditable: () => itemEditable,
    isAttachment: () => true,
    getFilePathAsync: async () => "/board.canvas",
    saveTx: async () => {
      saves++;
    },
  };
  const paper = {
    id: 2,
    key: "PAPER001",
    libraryID: 1,
    itemType: "journalArticle",
    isRegularItem: () => true,
    isAttachment: () => false,
    isFileAttachment: () => false,
    isNote: () => false,
    isAnnotation: () => false,
    getField: (key: string) => (key === "title" ? "Paper" : ""),
    getAttachments: () => [],
    getTags: () => [],
  };
  const attachment = {
    ...paper,
    id: 3,
    key: "PDF00001",
    parentItem: paper,
    isRegularItem: () => false,
    isAttachment: () => true,
    isFileAttachment: () => true,
    getAnnotations: () => [quote],
    attachmentFilename: "paper.pdf",
    attachmentContentType: "application/pdf",
  };
  const note = {
    ...paper,
    id: 4,
    key: "NOTE0001",
    parentItem: paper,
    isRegularItem: () => false,
    isNote: () => true,
    getNote: () => "<p>Note</p>",
    getNoteTitle: () => "Note",
  };
  const quote = {
    ...paper,
    id: 5,
    key: "QUOTE001",
    parentItem: attachment,
    isRegularItem: () => false,
    isAnnotation: () => true,
    annotationType: "highlight",
    annotationText: "Evidence",
    annotationPageLabel: "3",
  };
  const items = new Map<number, { id: number; key: string; libraryID: number }>(
    [
      [1, board],
      [2, paper],
      [3, attachment],
      [4, note],
      [5, quote],
    ],
  );
  const findItemByKey = (libraryID: number, key: string) =>
    [...items.values()].find(
      (item) => item.libraryID === libraryID && item.key === key,
    );
  Object.assign(globals, {
    Zotero: {
      logError: (error: Error) => {
        throw error;
      },
      Utilities: {
        cleanTags: (html: string) => html.replace(/<[^>]+>/g, ""),
        unescapeHTML: (text: string) => text,
      },
      Items: {
        get: (id: number) => items.get(id),
        getAsync: async (id: number) => items.get(id),
        getByLibraryAndKey: findItemByKey,
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) =>
          findItemByKey(libraryID, key),
        getAll: async () => [board],
      },
      Libraries: {
        userLibraryID: 1,
        get: () => ({ editable, filesEditable: editable }),
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        LINK_MODE_LINKED_URL: 3,
        importFromFile: async (options: {
          file: string;
          collections?: number[];
          parentItemID?: number;
          libraryID?: number;
        }) => {
          if (options.parentItemID !== undefined) {
            assert.equal(options.parentItemID, paper.id);
            assert.equal(options.collections, undefined);
            assert.equal(options.libraryID, undefined);
          } else {
            assert.deepEqual(options.collections, []);
          }
          disk.set("/board.canvas", disk.get(options.file)!);
          return board;
        },
      },
      File: {
        getContentsAsync: async (path: string) => disk.get(path),
        getValidFileName: (name: string) => name,
        putContentsAsync: async (path: string, content: string) =>
          disk.set(path, content),
      },
      getActiveZoteroPane: () => ({ getSelectedItems: () => [paper] }),
      getTempDirectory: () => ({ path: "/tmp" }),
      DataDirectory: { dir: "/data" },
    },
    IOUtils: {
      writeUTF8: async (path: string, content: string) => {
        disk.set(path, content);
      },
      exists: async () => false,
      makeDirectory: async () => {},
      remove: async () => {},
    },
    PathUtils: { join: (...parts: string[]) => parts.join("/") },
    ztoolkit: { log: () => {} },
    addon: {
      data: {
        locale: {
          current: { formatMessagesSync: () => [{ value: "Conflict" }] },
        },
      },
    },
  });
  try {
    assert.equal((await canvasApi.validate(file("Text"))).nodes.length, 1);
    await assert.rejects(canvasApi.validate({ nodes: [{ id: "bad" }] }), {
      code: "INVALID_ARGUMENT",
    });
    await assert.rejects(
      canvasApi.validate({
        ...file("Text"),
        edges: [{ id: "dangling", fromNode: "n", toNode: "missing" }],
      }),
      { code: "INVALID_ARGUMENT" },
    );
    assert.equal((await canvasApi.list()).length, 1);
    assert.equal((await canvasApi.getSelection())[0].itemID, 2);
    assert.deepEqual((await canvasApi.listAnnotations(2)).candidates, []);
    const annotations = await canvasApi.listAnnotations(3);
    assert.equal(annotations.candidates.length, 1);
    assert.equal(
      annotations.candidates[0].acquisition.source.annotationKey,
      quote.key,
    );
    assert.deepEqual(annotations.failures, []);
    await assert.rejects(canvasApi.listAnnotations(4), {
      code: "INVALID_ARGUMENT",
    });
    const sources = await canvasApi.fromItems([2, 2]);
    assert.equal(sources.nodes.length, 1);
    assert.equal(
      (sources.nodes[0].bamboo?.node?.source as { itemKey: string }).itemKey,
      "PAPER001",
    );
    const mixed = await canvasApi.validate(
      await canvasApi.fromItems([2, 3, 4, 5]),
    );
    assert.deepEqual(
      mixed.nodes.map((n) => n.bamboo?.node?.kind),
      ["literature", "attachment", "note", "quote"],
    );
    assert.equal(
      (
        mixed.nodes[1].bamboo?.node?.data as {
          source: { attachmentKey: string };
        }
      ).source.attachmentKey,
      "PDF00001",
    );
    await assert.rejects(canvasApi.fromItems([999]), {
      code: "ITEM_NOT_FOUND",
    });
    await assert.rejects(canvasApi.create({ filename: "../bad.canvas" }), {
      code: "INVALID_ARGUMENT",
    });
    const original = await canvasApi.read(1);
    itemEditable = false;
    try {
      await assert.rejects(
        canvasApi.update(1, file("Protected"), {
          expectedRevision: original.revision,
        }),
        { code: "READ_ONLY" },
      );
      await assert.rejects(
        canvasApi.addArtifacts(
          1,
          [
            {
              target: { library: { type: "user" }, key: "REPORT01" },
            },
          ],
          {
            idempotencyKey: "read-only-item",
            expectedRevision: original.revision,
          },
        ),
        {
          code: "READ_ONLY",
        },
      );
      assert.equal((await canvasApi.read(1)).revision, original.revision);
      assert.equal(
        [...disk.keys()].some((path) => path.includes("/canvas-placements/")),
        false,
      );
    } finally {
      itemEditable = true;
    }

    await canvasApi.update(1, file("Changed"), {
      expectedRevision: original.revision,
    });
    assert.equal((await canvasApi.read(1)).canvas.nodes[0].text, "Changed");
    assert.equal(board.attachmentSyncState, "to_upload");
    assert.equal(saves, 1);
    for (const state of ["to_download", "force_download", "in_conflict"]) {
      await t.test(
        `update reports ${state} as WRITE_CONFLICT without replacing the saved Canvas`,
        async () => {
          const saved = await canvasApi.read(1);
          const previousState = board.attachmentSyncState;
          const previousSaves = saves;
          const text = `Blocked draft during ${state}`;
          board.attachmentSyncState = state;
          try {
            await assert.rejects(
              canvasApi.update(1, file(text), {
                expectedRevision: saved.revision,
              }),
              { code: "WRITE_CONFLICT" },
            );
            assert.equal(disk.get("/board.canvas"), saved.revision);
            assert.equal(board.attachmentSyncState, state);
            assert.equal(saves, previousSaves);
            assert.ok(
              [...disk.entries()].some(([path, content]) => {
                if (
                  !path.startsWith("/data/scholar-sketch/history/1/BOARD001/")
                )
                  return false;
                const version = JSON.parse(content);
                return (
                  version.kind === "draft" &&
                  JSON.parse(version.content).nodes[0].text === text
                );
              }),
              "the rejected API draft remains recoverable outside attachment storage",
            );
          } finally {
            board.attachmentSyncState = previousState;
          }
        },
      );
    }
    await assert.rejects(
      canvasApi.update(1, file("Stale"), {
        expectedRevision: original.revision,
      }),
      { code: "WRITE_CONFLICT" },
    );
    assert.equal((await canvasApi.read(1)).canvas.nodes[0].text, "Changed");
    await t.test(
      "update preserves the native force-upload choice after replacing the Canvas",
      async () => {
        const saved = await canvasApi.read(1);
        const previousState = board.attachmentSyncState;
        const previousSaves = saves;
        board.attachmentSyncState = "force_upload";
        try {
          await canvasApi.update(1, file("Chosen local version"), {
            expectedRevision: saved.revision,
          });
          assert.equal(
            (await canvasApi.read(1)).canvas.nodes[0].text,
            "Chosen local version",
          );
          assert.equal(board.attachmentSyncState, "force_upload");
          assert.equal(saves, previousSaves);
        } finally {
          board.attachmentSyncState = previousState;
        }
      },
    );
    editable = false;
    await assert.rejects(canvasApi.create(), { code: "READ_ONLY" });
    editable = true;
    whiteboardRegistry.register({
      tabID: "test",
      canvasId: "test",
      itemID: 1,
      win: {} as Window,
      path: "/board.canvas",
      title: "Board",
    });
    await assert.rejects(
      canvasApi.update(1, file("Unsafe"), {
        expectedRevision: (await canvasApi.read(1)).revision,
      }),
      { code: "CANVAS_OPEN" },
    );
    whiteboardRegistry.unregister("test");
    await canvasApi.create({ canvas: sources, parentItemID: 2 });
    assert.equal(
      (await canvasApi.read(1)).canvas.nodes[0].bamboo?.node?.kind,
      "literature",
    );
    await t.test("update waits for an opening canvas to register", async () => {
      const saved = await canvasApi.read(1);
      let finishOpening!: () => void;
      const ready = new Promise<void>((resolve) => {
        finishOpening = resolve;
      });
      const opening = whiteboardRegistry.withItemLock(1, async () => {
        await ready;
        whiteboardRegistry.register({
          tabID: "test",
          canvasId: "test",
          itemID: 1,
          win: {} as Window,
          path: "/board.canvas",
          title: "Board",
        });
      });
      const writing = assert.rejects(
        canvasApi.update(1, file("Must not overwrite the loading editor"), {
          expectedRevision: saved.revision,
        }),
        { code: "CANVAS_OPEN" },
      );
      try {
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(disk.get("/board.canvas"), saved.revision);
      } finally {
        finishOpening();
        await opening;
        await writing;
        whiteboardRegistry.unregister("test");
      }
      assert.equal(disk.get("/board.canvas"), saved.revision);
    });
    await t.test(
      "opening waits for an API write before reading the file",
      async () => {
        const saved = await canvasApi.read(1);
        const zotero = globals.Zotero as any;
        const io = globals.IOUtils as any;
        const originalWrite = io.writeUTF8;
        const originalRead = zotero.File.getContentsAsync;
        const originalMainWindow = zotero.getMainWindow;
        let finishWrite!: () => void;
        let markWriteStarted!: () => void;
        const pendingWrite = new Promise<void>((resolve) => {
          finishWrite = resolve;
        });
        const writeStarted = new Promise<void>((resolve) => {
          markWriteStarted = resolve;
        });
        let openingRequested = false;
        let openingRead: string | undefined;
        io.writeUTF8 = async (path: string, content: string) => {
          if (path === "/board.canvas") {
            markWriteStarted();
            await pendingWrite;
          }
          return originalWrite(path, content);
        };
        zotero.File.getContentsAsync = async (path: string) => {
          const content = await originalRead(path);
          if (openingRequested && path === "/board.canvas")
            openingRead = content;
          return content;
        };
        // Stop after the real open path reads/parses disk, before mounting its iframe.
        zotero.getMainWindow = () => ({
          Zotero_Tabs: {
            add: () => {
              throw new Error("Test stopped before iframe mount");
            },
          },
        });
        const writing = canvasApi.update(1, file("Written before opening"), {
          expectedRevision: saved.revision,
        });
        let opening: Promise<void> | undefined;
        try {
          await writeStarted;
          openingRequested = true;
          opening = assert.rejects(
            openWhiteboardTab(board as unknown as Zotero.Item),
            /Test stopped before iframe mount/,
          );
          await new Promise((resolve) => setImmediate(resolve));
          assert.equal(openingRead, undefined);
          finishWrite();
          await writing;
          await opening;
          assert.equal(
            JSON.parse(openingRead!).nodes[0].text,
            "Written before opening",
          );
        } finally {
          finishWrite();
          await writing;
          await opening;
          io.writeUTF8 = originalWrite;
          zotero.File.getContentsAsync = originalRead;
          zotero.getMainWindow = originalMainWindow;
        }
      },
    );
    await t.test(
      "artifact placement guards linked canvases and shared-library boundaries",
      async () => {
        const before = disk.get("/board.canvas");
        const personal = {
          target: { library: { type: "user" as const }, key: "REPORT01" },
        };
        const otherGroup = {
          target: {
            library: { type: "group" as const, groupID: 7 },
            key: "REPORT02",
          },
        };
        const zotero = globals.Zotero as typeof Zotero;
        const savedGroups = zotero.Groups;
        try {
          board.attachmentLinkMode = 2;
          await assert.rejects(
            canvasApi.addArtifacts(1, [personal], { idempotencyKey: "linked" }),
            {
              code: "UNSUPPORTED_ATTACHMENT",
            },
          );
          assert.deepEqual(await canvasApi.listTargets(), []);
          board.attachmentLinkMode = 0;
          board.libraryID = 2;
          zotero.Groups = {
            get: () => ({ libraryID: 7 }),
          } as unknown as typeof Zotero.Groups;
          for (const input of [personal, otherGroup]) {
            await assert.rejects(
              canvasApi.addArtifacts(1, [input], {
                idempotencyKey: "different-library",
              }),
              {
                code: "ARTIFACT_SCOPE",
              },
            );
          }
          assert.equal(disk.get("/board.canvas"), before);
        } finally {
          board.attachmentLinkMode = 0;
          board.libraryID = 1;
          zotero.Groups = savedGroups;
        }
      },
    );

    await t.test(
      "artifact placement repairs a pending local receipt without duplicating or exporting it",
      async () => {
        const directory = "/storage/REPORT01";
        const artifact = {
          ...board,
          id: 6,
          key: "REPORT01",
          loadDataType: async () => {},
          getField: () => "Research Report",
          attachmentFilename: "artifact.json",
          attachmentContentType: ARTIFACT_MIME_TYPE,
          getFilePathAsync: async () => `${directory}/artifact.json`,
        };
        items.set(artifact.id, artifact);
        const zotero = globals.Zotero as typeof Zotero;
        const originalGlobals = {
          io: globals.IOUtils,
          path: globals.PathUtils,
        };
        const originalFile = zotero.File;
        const originalAttachments = zotero.Attachments;
        const io = globals.IOUtils as typeof IOUtils;
        const directories = new Set([directory, `${directory}/revisions`]);
        let failReceipt = true;
        let beforeCanvasWrite: (() => Promise<void>) | undefined;
        globals.IOUtils = {
          ...io,
          exists: async (path: string) =>
            disk.has(path) || directories.has(path),
          stat: async (path: string) => ({
            type: directories.has(path) ? "directory" : "regular",
            size: Buffer.byteLength(disk.get(path) ?? ""),
          }),
          read: async (path: string) =>
            new TextEncoder().encode(disk.get(path)),
          readUTF8: async (path: string) => disk.get(path),
          getChildren: async (dir: string) =>
            [...disk.keys()].filter((path) => posix.dirname(path) === dir),
          makeDirectory: async (path: string) => directories.add(path),
          writeUTF8: async (path: string, content: string) => {
            if (
              failReceipt &&
              path.includes("/canvas-placements/") &&
              JSON.parse(content).state === "done"
            ) {
              throw new Error(
                "Injected local receipt write failure /private/scratch",
              );
            }
            if (path === "/board.canvas") await beforeCanvasWrite?.();
            disk.set(path, content);
          },
        };
        globals.PathUtils = {
          join: posix.join,
          parent: posix.dirname,
          filename: posix.basename,
        };
        zotero.File = {
          ...originalFile,
          pathToFile: () => ({ isSymlink: () => false }),
        } as unknown as typeof Zotero.File;
        zotero.Attachments = {
          ...originalAttachments,
          getStorageDirectory: () => ({ path: directory }),
        } as unknown as typeof Zotero.Attachments;
        try {
          const now = "2026-12-01T00:00:00.000Z";
          const revision = {
            ...parseBody(
              "report",
              {
                blocks: [
                  {
                    id: "intro",
                    type: "markdown",
                    markdown: "Filter results by cohort.",
                  },
                  {
                    id: "results",
                    type: "chart",
                    chartType: "bar",
                    points: [{ id: "cohortA", y: 41 }],
                  },
                ],
              },
              [],
            ),
            createdAt: now,
            source: { agent: "human", sessionId: "test-session", at: now },
            assets: [],
          };
          const revisionId = await digestJSON(revision);
          disk.set(
            `${directory}/revisions/${revisionId}.json`,
            JSON.stringify({ ...revision, revisionId }),
          );
          disk.set(
            `${directory}/artifact.json`,
            JSON.stringify({
              schemaVersion: 1,
              title: "Research Report",
              kind: "report",
              currentRevision: revisionId,
              revisions: [revisionId],
            }),
          );
          const { artifactService } =
            await import("../src/modules/artifacts/service.ts");
          assert.equal(
            (await artifactService.get(artifact.id)).currentRevision,
            revisionId,
          );
          const before = await canvasApi.read(1);
          const entries = [{ target: artifact.id }];
          const options = {
            idempotencyKey: "unshared-caller-key",
            expectedRevision: before.revision,
          };
          await assert.rejects(
            canvasApi.addArtifacts(1, entries, {
              ...options,
              frameId: "missing-frame",
            }),
            { code: "FRAME_NOT_FOUND" },
          );
          assert.equal(
            [...disk.keys()].some((path) =>
              path.includes("/canvas-placements/"),
            ),
            false,
          );
          await assert.rejects(
            canvasApi.addArtifacts(1, entries, options),
            (error: unknown) => {
              assert.match(String(error), /local placement receipt is pending/);
              assert.doesNotMatch(String(error), /private\/scratch/);
              return true;
            },
          );
          const after = await canvasApi.read(1);
          assert.equal(
            after.canvas.nodes.length,
            before.canvas.nodes.length + 1,
          );
          assert.equal(after.canvas.nodes.at(-1)?.bamboo?.node?.kind, "text");
          assert.match(
            after.canvas.nodes.at(-1)!.text!,
            /Filter results by cohort/,
          );
          assert.doesNotMatch(
            after.revision,
            /unshared-caller-key|artifactPlacements/,
          );
          const [receiptPath] = [...disk.keys()].filter((path) =>
            path.includes("/canvas-placements/"),
          );
          assert.match(
            receiptPath,
            /^\/data\/scholar-sketch\/artifacts\/canvas-placements\//,
          );
          assert.equal(JSON.parse(disk.get(receiptPath)!).state, "pending");

          failReceipt = false;
          board.attachmentSyncState = "in_sync";
          const snapshot = canvasFileToDocument(after.canvas).document;
          const live = {
            tabID: "placement-retry",
            canvasId: "placement-retry",
            itemID: 1,
            win: {},
            path: "/board.canvas",
            title: "Board",
            editor: {
              requestSnapshot: async () => ({
                snapshot,
                rev: 0,
                artifactState: { generation: 1, selectedNodeIds: [] },
              }),
            },
            saveCoordinator: { request: async () => {} },
          } as unknown as Parameters<typeof whiteboardRegistry.register>[0];
          whiteboardRegistry.register(live);
          try {
            assert.deepEqual(
              await canvasApi.addArtifacts(1, entries, options),
              {
                status: "reused",
                nodeIds: [after.canvas.nodes.at(-1)!.id],
              },
            );
            assert.equal(board.attachmentSyncState, "to_upload");
          } finally {
            whiteboardRegistry.unregister(live.tabID);
          }
          assert.equal(JSON.parse(disk.get(receiptPath)!).state, "done");
          await assert.rejects(
            canvasApi.addArtifacts(1, entries, {
              ...options,
              position: { x: 10, y: 20 },
            }),
            { code: "IDEMPOTENCY_CONFLICT" },
          );
          await canvasApi.update(1, before.canvas, {
            expectedRevision: after.revision,
          });
          const afterRemoval = await canvasApi.read(1);
          assert.equal(
            afterRemoval.canvas.nodes.length,
            before.canvas.nodes.length,
          );
          assert.equal(
            (await canvasApi.addArtifacts(1, entries, options)).status,
            "reused",
          );
          assert.equal(
            (await canvasApi.read(1)).revision,
            afterRemoval.revision,
          );
          assert.equal((await canvasApi.listTargets())[0].available, true);
          const ref = { library: { type: "user" as const }, key: artifact.key };
          let signalWriting!: () => void;
          const writing = new Promise<void>((resolve) => {
            signalWriting = resolve;
          });
          let releaseWrite!: () => void;
          const writeReleased = new Promise<void>((resolve) => {
            releaseWrite = resolve;
          });
          beforeCanvasWrite = async () => {
            signalWriting();
            await writeReleased;
          };
          const placement = canvasApi.addArtifacts(
            1,
            [{ target: ref, revisionId }],
            {
              idempotencyKey: "explicit-pin",
              expectedRevision: afterRemoval.revision,
            },
          );
          await Promise.race([writing, placement]);
          const scan = withArtifactPinGuard(ref, () => readArtifactPins(ref));
          // While writing is suspended, the scanner would finish against the
          // previous saved bytes if placement failed to take the artifact lock.
          await new Promise<void>((resolve) => setImmediate(resolve));
          releaseWrite();
          assert.equal((await placement).status, "placed");
          assert.deepEqual((await scan).revisionIds, [revisionId]);
          const previous = await canvasApi.read(1);
          const extract = {
            noteType: "evidence" as const,
            anchor: { type: "block" as const, blockId: "intro" },
            quote: "Filter results by cohort.",
            title: "Independent Note",
          };
          const extractOptions = {
            idempotencyKey: "extract-note",
            expectedRevision: previous.revision,
          };
          await assert.rejects(
            canvasApi.addArtifacts(
              1,
              [
                {
                  target: ref,
                  revisionId,
                  extract: {
                    ...extract,
                    anchor: { type: "block", blockId: "missing" },
                  },
                },
              ],
              extractOptions,
            ),
            { code: "INVALID_ARGUMENT" },
          );
          const readBeforeChange = zotero.File.getContentsAsync;
          let canvasReads = 0;
          zotero.File.getContentsAsync = async (...args) => {
            const value = await readBeforeChange(...args);
            if (args[0] === "/board.canvas" && ++canvasReads === 2)
              editable = false;
            return value;
          };
          try {
            await assert.rejects(
              canvasApi.addArtifacts(
                1,
                [{ target: ref, revisionId, extract }],
                extractOptions,
              ),
              { code: "READ_ONLY" },
            );
            assert.equal(disk.get("/board.canvas"), previous.revision);
          } finally {
            zotero.File.getContentsAsync = readBeforeChange;
            editable = true;
          }
          const originalSave = board.saveTx;
          board.attachmentSyncState = "in_sync";
          board.saveTx = async () => {
            throw new Error("Could not queue upload");
          };
          try {
            await assert.rejects(
              canvasApi.addArtifacts(
                1,
                [{ target: ref, revisionId, extract }],
                extractOptions,
              ),
              { code: "OPERATION_FAILED" },
            );
            assert.equal(board.attachmentSyncState, "in_sync");
          } finally {
            board.saveTx = originalSave;
          }
          const writtenBeforeRetry = disk.get("/board.canvas");
          const excerpt = await canvasApi.addArtifacts(
            1,
            [{ target: ref, revisionId, extract }],
            extractOptions,
          );
          assert.equal(excerpt.status, "reused");
          assert.equal(disk.get("/board.canvas"), writtenBeforeRetry);
          assert.equal(board.attachmentSyncState, "to_upload");
          const extractedFile = await canvasApi.read(1);
          const extracted = canvasFileToDocument(
            extractedFile.canvas,
          ).document.nodes.at(-1)!;
          assert.ok(extracted.kind === "note");
          assert.equal(extracted.noteType, "evidence");
          assert.equal(extracted.badge, "Independent Note");
          assert.equal(extracted.content, "Filter results by cohort.");
          assert.deepEqual(readCanvasArtifactExcerpt(extracted), {
            ref,
            revisionId,
            anchor: extract.anchor,
            quote: extract.quote,
            title: "Research Report",
          });
          assert.deepEqual(
            await canvasApi.addArtifacts(
              1,
              [{ target: ref, revisionId, extract }],
              extractOptions,
            ),
            { status: "reused", nodeIds: excerpt.nodeIds },
          );
          const point = {
            ...extract,
            anchor: {
              type: "point" as const,
              blockId: "results",
              pointId: "cohortA",
            },
            quote: "Cohort A: 41",
          };
          await canvasApi.addArtifacts(
            1,
            [{ target: ref, revisionId, extract: point }],
            {
              expectedRevision: extractedFile.revision,
              idempotencyKey: "extract-chart-point",
            },
          );
          const chartFile = await canvasApi.read(1);
          const chartNote = canvasFileToDocument(
            chartFile.canvas,
          ).document.nodes.at(-1)!;
          assert.deepEqual(
            readCanvasArtifactExcerpt(chartNote)?.anchor,
            point.anchor,
          );

          await canvasApi.update(
            1,
            {
              ...chartFile.canvas,
              nodes: chartFile.canvas.nodes.filter(
                (node) => node.id === chartNote.id,
              ),
            },
            { expectedRevision: chartFile.revision },
          );
          assert.deepEqual((await readArtifactPins(ref)).revisionIds, [
            revisionId,
          ]);
        } finally {
          items.delete(artifact.id);
          globals.IOUtils = originalGlobals.io;
          globals.PathUtils = originalGlobals.path;
          zotero.File = originalFile;
          zotero.Attachments = originalAttachments;
        }
      },
    );
  } finally {
    whiteboardRegistry.unregister("test");
    names.forEach((name, index) => {
      if (previous[index] === undefined) delete globals[name];
      else globals[name] = previous[index];
    });
  }
});
