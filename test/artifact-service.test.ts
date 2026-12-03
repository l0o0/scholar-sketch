import assert from "node:assert/strict";
import { existsSync, lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyCanvasArtifactPlacement,
  readCanvasArtifact,
} from "../packages/whiteboard/src/model/artifact.ts";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import type { CanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { CanvasDocumentHistory } from "../packages/whiteboard/src/whiteboard/document.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";
import { canvasApi } from "../src/modules/whiteboard/api.ts";
import { chartGeometry } from "../src/modules/artifacts/chart.ts";
import {
  exportArtifactPackage,
  importArtifactPackage,
} from "../src/modules/artifacts/package.ts";
import { mcpFeedback } from "../src/modules/mcp/feedback.ts";
import { targetURI } from "../src/modules/mcp/contract.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { artifactApi } from "../src/modules/artifacts/api.ts";
import { artifactService } from "../src/modules/artifacts/service.ts";
import {
  clearArtifactEdits,
  clearMcpArtifactEdits,
  watchArtifactEdits,
  type ArtifactEditActivity,
} from "../src/modules/artifacts/edit-activity.ts";
import {
  ArtifactError,
  type ChartBlock,
} from "../src/modules/artifacts/schema.ts";
import { ARTIFACT_MIME_TYPE } from "../src/modules/artifacts/repository.ts";

const png = {
  id: "figure",
  filename: "plot.png",
  mimeType: "image/png" as const,
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwqdgDAAJMAWn6UJqOAAAAAElFTkSuQmCC",
};
const source = {
  agent: "example-agent",
  sessionId: "test-study",
  at: "2026-12-01T08:00:00.000Z",
};
function report(title = "Evidence table") {
  return {
    title,
    kind: "report" as const,
    source,
    assets: [png, { ...png, id: "duplicate-figure" }],
    content: {
      blocks: [
        { type: "markdown", id: "summary", markdown: "**Study findings**" },
        {
          type: "table",
          id: "reports",
          columns: [{ id: "outcome", label: "Outcome" }],
          rows: [{ id: "study1", cells: { outcome: "Control" } }],
        },
        { type: "image", id: "figure", assetId: "figure" },
      ],
    },
  };
}

async function setup(context: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "artifact-service-"));
  const storage = path.join(root, "storage");
  await fs.mkdir(storage);
  const items = new Map<number, Item>();
  const coldItems = new Set<number>();
  let nativeRecords: Item[] | undefined;
  let sequence = 0;
  let keySequence = 0;
  let temporarySequence = 0;
  let partialOutputDirectory = "";
  let uploadError = false;
  let storageWriteError = "";
  let failLedgerCompletion = false;
  let failDraftCleanup = false;
  let currentUserID = 42;
  let groupEditable = true;
  const errors: Error[] = [];
  const prefs = new Map<string, unknown>();

  const exists = (target: string) =>
    fs.access(target).then(
      () => true,
      () => false,
    );
  const stat = async (target: string) => {
    const info = await fs.stat(target);
    return {
      size: info.size,
      type: info.isDirectory() ? "directory" : "regular",
      lastModified: info.mtimeMs,
    };
  };
  const write = async (
    target: string,
    bytes: Uint8Array | string,
    options?: { mode?: string; tmpPath?: string },
  ) => {
    if (
      partialOutputDirectory === path.dirname(target) &&
      typeof bytes !== "string"
    ) {
      await fs.writeFile(target, bytes.subarray(0, 8));
      throw new Error("simulated partial disk write");
    }
    if (storageWriteError && target.endsWith(storageWriteError))
      throw new Error("simulated file failure");
    if (
      failLedgerCompletion &&
      typeof bytes === "string" &&
      target.includes(`${path.sep}create${path.sep}`) &&
      bytes.includes('"state":"done"')
    )
      throw new Error("simulated crash after native transaction");
    if (
      failDraftCleanup &&
      typeof bytes === "string" &&
      target.includes(`${path.sep}drafts${path.sep}`) &&
      bytes.includes('"feedback":[]')
    )
      throw new Error("simulated cleanup failure after submission");
    await fs.writeFile(options?.tmpPath ?? target, bytes, {
      flag: options?.mode === "create" ? "wx" : "w",
    });
    if (options?.tmpPath) await fs.rename(options.tmpPath, target);
  };
  const directory = (item: Item) => path.join(storage, item.key);
  const getByKey = (libraryID: number, key: string) =>
    [...items.values(), ...(nativeRecords ?? [])].find(
      (item) => item.key === key && item.libraryID === libraryID,
    );
  function loaded(item: Item | undefined) {
    if (item && coldItems.has(item.id)) throw new Error("Item not yet loaded");
    return item;
  }
  function load(item: Item | undefined) {
    if (item) coldItems.delete(item.id);
    return item;
  }
  class Item {
    constructor(readonly type: string) {}
    libraryID = 1;
    id = 0;
    key = "";
    title = "";
    private loaded = false;
    titleLoaded = false;
    deleted = false;
    parentID = 0;
    attachmentFilename = "";
    attachmentContentType = "";
    attachmentCharset = "";
    attachmentLinkMode = 0;
    attachmentSyncState: number | string = 0;
    attachmentSyncedModificationTime = 0;
    get parentItemID() {
      return this.parentID;
    }
    isAttachment() {
      return this.type === "attachment";
    }
    isRegularItem() {
      return this.type === "report";
    }
    isEditable() {
      return true;
    }
    isStoredFileAttachment() {
      return this.isAttachment() && this.attachmentLinkMode === 0;
    }
    getField(field: string) {
      assert.ok(this.titleLoaded, "native title metadata must be loaded");
      return field === "title" ? this.title : "";
    }
    async loadPrimaryData() {
      assert.ok(this.libraryID && this.key && nativeRecords);
      this.loaded = true;
      this.id = getByKey(this.libraryID, this.key)?.id ?? 0;
    }
    async loadDataType(type: string) {
      assert.equal(type, "itemData");
      this.titleLoaded = true;
    }
    setField(field: string, value: string) {
      assert.ok(
        !this.key || this.loaded,
        "explicit native key must load primary data",
      );
      assert.equal(field, "title");
      this.title = value;
      this.titleLoaded = true;
    }
    async getFilePathAsync() {
      const target = path.join(directory(this), this.attachmentFilename);
      return (await exists(target)) ? target : false;
    }
    async save() {
      assert.ok(nativeRecords);
      this.id = ++sequence;
      nativeRecords.push(this);
      return this.id;
    }
    async saveTx() {}
  }
  const globals = {
    IOUtils: {
      exists,
      stat,
      read: async (target: string, { maxBytes }: { maxBytes?: number } = {}) =>
        new Uint8Array((await fs.readFile(target)).subarray(0, maxBytes)),
      readUTF8: (target: string) => fs.readFile(target, "utf8"),
      makeDirectory: (target: string) => fs.mkdir(target, { recursive: true }),
      getChildren: async (target: string) =>
        (await fs.readdir(target)).map((name) => path.join(target, name)),
      createUniqueFile: async (parent: string, prefix: string) => {
        const target = path.join(parent, `${prefix}-${++temporarySequence}`);
        await fs.writeFile(target, "", { flag: "wx" });
        return target;
      },
      createUniqueDirectory: (target: string, prefix: string) =>
        fs.mkdtemp(path.join(target, prefix)),
      move: async (
        from: string,
        to: string,
        options?: { noOverwrite?: boolean },
      ) => {
        if (options?.noOverwrite && (await exists(to)))
          throw new Error("Target exists");
        await fs.rename(from, to);
      },
      write,
      writeUTF8: write,
      remove: (
        target: string,
        options?: { ignoreAbsent?: boolean; recursive?: boolean },
      ) =>
        fs.rm(target, {
          force: options?.ignoreAbsent,
          recursive: options?.recursive,
        }),
      setModificationTime: async (target: string, time: number) => {
        if (uploadError)
          throw new Error("simulated Zotero upload marking failure");
        await fs.utimes(target, new Date(), new Date(time));
      },
    },
    PathUtils: {
      join: path.join,
      parent: path.dirname,
      filename: path.basename,
    },
    Zotero: {
      Item,
      Users: { getCurrentUserID: () => currentUserID },
      DataDirectory: { dir: root },
      Libraries: {
        userLibraryID: 1,
        get: (id: number) =>
          id === 1
            ? { editable: true, filesEditable: true }
            : id === 2
              ? {
                  libraryType: "group",
                  editable: groupEditable,
                  filesEditable: groupEditable,
                }
              : false,
      },
      Groups: {
        get: (id: number) => (id === 23 ? { libraryID: 2 } : false),
        getGroupIDFromLibraryID: (id: number) => (id === 2 ? 23 : null),
      },
      Items: {
        get: (id: number) => loaded(items.get(id)),
        getAsync: async (id: number) => load(items.get(id)),
        getByLibraryAndKey: (libraryID: number, key: string) =>
          loaded(getByKey(libraryID, key)),
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) =>
          load(getByKey(libraryID, key)),
        getIDFromLibraryAndKey: (libraryID: number, key: string) =>
          getByKey(libraryID, key)?.id ?? false,
        getAll: (libraryID: number) =>
          [...items.values()].filter((item) => item.libraryID === libraryID),
      },
      DB: {
        async executeTransaction<T>(perform: () => Promise<T>) {
          nativeRecords = [];
          try {
            const result = await perform();
            nativeRecords.forEach((item) => items.set(item.id, item));
            return result;
          } finally {
            nativeRecords = undefined;
          }
        },
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        getStorageDirectory: (item: Item) => ({ path: directory(item) }),
        getStorageDirectoryByLibraryAndKey: (
          _libraryID: number,
          key: string,
        ) => ({ path: path.join(storage, key) }),
      },
      Utilities: {
        generateObjectKey: () => String(++keySequence).padStart(8, "A"),
      },
      Sync: { Runner: {} },
      Prefs: {
        get: (key: string) => prefs.get(key),
        set: (key: string, value: unknown) => prefs.set(key, value),
        clear: (key: string) => prefs.delete(key),
      },
      File: {
        getContentsAsync: (target: string) => fs.readFile(target, "utf8"),
        pathToFile: (target: string) => ({
          exists: () => existsSync(target),
          isSymlink: () => lstatSync(target).isSymbolicLink(),
        }),
      },
      logError: (error: Error) => errors.push(error),
    },
    ztoolkit: { log() {} },
  };
  const bindings = globalThis as unknown as Record<string, unknown>;
  const previous = Object.fromEntries(
    Object.keys(globals).map((key) => [key, bindings[key]]),
  );
  Object.assign(bindings, globals);
  context.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete bindings[key];
      else bindings[key] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    errors,
    items,
    directory,
    root,
    storage,
    failUpload: (value: boolean) => {
      uploadError = value;
    },
    failPartialOutput: (directory: string) => {
      partialOutputDirectory = directory;
    },
    failFile: (suffix: string) => {
      storageWriteError = suffix;
    },
    failCreationLedger: (value: boolean) => {
      failLedgerCompletion = value;
    },
    failDraftCleanup: (value: boolean) => {
      failDraftCleanup = value;
    },
    unload: (itemID: number) => {
      coldItems.add(itemID);
      items.get(itemID)!.titleLoaded = false;
    },
    setCurrentUser: (value: number) => {
      currentUserID = value;
    },
    setGroupEditable: (value: boolean) => {
      groupEditable = value;
    },
  };
}

test("creates one portable imported attachment and native report, with deduplicated resources", async (t) => {
  const host = await setup(t);
  const input = { ...report(), idempotencyKey: "report-create" };
  const [created, retried] = await Promise.all([
    artifactApi.create(input),
    artifactApi.create(input),
  ]);
  assert.deepEqual(created, retried);
  assert.equal(host.items.size, 2);
  const attachment = host.items.get(created.itemID)!;
  assert.equal(attachment.attachmentContentType, ARTIFACT_MIME_TYPE);
  assert.equal(host.items.get(attachment.parentID)?.type, "report");
  const directory = host.directory(attachment);
  assert.equal((await fs.readdir(path.join(directory, "assets"))).length, 1);
  assert.equal(
    (await artifactApi.getAsset(created.ref, "figure")).base64,
    png.base64,
  );
  assert.equal(
    (await artifactApi.getRevision(created.ref)).revisionId,
    created.currentRevision,
  );

  attachment.setField("title", "Renamed in Zotero");
  await fs.rename(
    path.join(directory, "artifact.json"),
    path.join(directory, "new-name.json"),
  );
  attachment.attachmentFilename = "new-name.json";
  host.unload(created.itemID); // Portable reads work before the library view loads it.
  assert.equal((await artifactApi.get(created.ref)).title, "Renamed in Zotero");
  host.unload(created.itemID);
  assert.equal(
    (await artifactApi.get(created.itemID)).title,
    "Renamed in Zotero",
  );
  assert.deepEqual(await artifactApi.list(), [
    await artifactApi.get(created.ref),
  ]);
  host.unload(created.itemID);
  assert.equal((await artifactApi.create(input)).itemID, created.itemID);
  await assert.rejects(
    artifactApi.create({ ...input, title: "Different title" }),
    {
      code: "IDEMPOTENCY_CONFLICT",
    },
  );
  assert.equal(host.items.size, 2);
  host.unload(attachment.parentID);
  const sibling = await artifactApi.create({
    ...report("Another report"),
    parentItemID: attachment.parentID,
  });
  assert.equal(host.items.get(sibling.itemID)?.parentID, attachment.parentID);
  assert.equal(host.items.size, 3);
});

test("a retry recovers a committed artifact when local idempotency completion was interrupted", async (t) => {
  const host = await setup(t);
  const input = {
    ...report(),
    idempotencyKey: "recover-after-commit",
    libraryID: 2,
  };
  host.failCreationLedger(true);
  await assert.rejects(artifactApi.create(input), {
    code: "OPERATION_FAILED",
    retryable: true,
  });
  assert.equal(host.items.size, 2);
  host.failCreationLedger(false);
  const recovered = await artifactApi.create(input);
  assert.deepEqual(recovered.ref.library, { type: "group", groupID: 23 });
  assert.equal((await artifactApi.get(recovered.ref)).itemID, recovered.itemID);
  assert.equal(host.items.size, 2);
});

test("rejects unsafe package inputs before creating Zotero items or attachment files", async (t) => {
  const host = await setup(t);
  const input = report();
  await assert.rejects(
    artifactApi.create({
      ...input,
      assets: [{ ...png, filename: "../notes.md" }],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  await assert.rejects(
    artifactApi.create({
      ...input,
      assets: [{ ...png, base64: btoa("<svg><script>bad()</script></svg>") }],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  await assert.rejects(
    artifactApi.create({
      ...input,
      assets: [{ ...png, mimeType: "image/svg+xml" }],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  await assert.rejects(
    artifactApi.create({
      ...input,
      content: {
        blocks: [
          { type: "html", id: "script", html: "<script>bad()</script>" },
        ],
      },
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.deepEqual(await fs.readdir(host.storage), []);
  assert.equal(host.items.size, 0);

  const archival = await artifactApi.create({
    title: "Raw script",
    kind: "file",
    source,
    content: { assetId: "original" },
    assets: [
      {
        id: "original",
        mimeType: "text/html",
        filename: "index.html",
        base64: btoa("<script>bad()</script>"),
      },
    ],
  });
  const exported = path.join(host.root, "exported.html");
  await artifactService.exportAsset(archival.ref, "original", exported);
  assert.equal(await fs.readFile(exported, "utf8"), "<script>bad()</script>");
  await fs.writeFile(exported, "Existing destination");
  await assert.rejects(
    artifactService.exportAsset(archival.ref, "original", exported),
    {
      code: "OPERATION_FAILED",
    },
  );
  assert.equal(await fs.readFile(exported, "utf8"), "Existing destination");
  await artifactService.exportAsset(
    archival.ref,
    "original",
    exported,
    undefined,
    true,
  );
  assert.equal(await fs.readFile(exported, "utf8"), "<script>bad()</script>");
});

const portableExample = fileURLToPath(
  new URL("../examples/artifacts/study-comparison", import.meta.url),
);

test("a portable package round-trips its image, dataset, report and source", async (t) => {
  const host = await setup(t);
  const originalManifest = path.join(portableExample, "artifact.json");
  const fixture = JSON.parse(await fs.readFile(originalManifest, "utf8"));
  const first = await importArtifactPackage(originalManifest);
  const pathToPackage = await exportArtifactPackage(first.ref, host.root);
  const manifest = path.join(pathToPackage, "artifact.json");
  const portable = JSON.parse(await fs.readFile(manifest, "utf8"));
  assert.deepEqual(Object.keys(portable).sort(), Object.keys(fixture).sort());
  assert.deepEqual(portable.source, {
    ...fixture.source,
    at: new Date(fixture.source.at).toISOString(),
  });
  assert.deepEqual(portable.content, fixture.content);
  const imported = await importArtifactPackage(manifest);
  assert.notDeepEqual(imported.ref, first.ref);
  for (const asset of fixture.assets) {
    const exported = portable.assets.find(
      (entry: { id: string }) => entry.id === asset.id,
    );
    const original = await fs.readFile(path.join(portableExample, asset.path));
    assert.deepEqual(
      await fs.readFile(path.join(pathToPackage, exported.path)),
      original,
    );
    assert.equal(
      (await artifactApi.getAsset(imported.ref, asset.id)).base64,
      original.toString("base64"),
    );
  }

  const failDirectory = path.join(host.root, "unpublished");
  await fs.mkdir(failDirectory);
  const write = IOUtils.write;
  t.mock.method(IOUtils, "write", async (filename, bytes, options) => {
    await write(filename, bytes.subarray(0, 8), options);
    throw new Error("disk full");
  });
  await assert.rejects(
    exportArtifactPackage(first.ref, failDirectory),
    /disk full/,
  );
  assert.deepEqual(await fs.readdir(failDirectory), []);
});

test("damaged, absent or escaping package resources are rejected before creating native items", async (t) => {
  const host = await setup(t);
  const input = path.join(host.root, "input");
  await fs.cp(portableExample, input, { recursive: true });
  const manifest = path.join(input, "artifact.json");
  const source = JSON.parse(await fs.readFile(manifest, "utf8"));
  const alter = async (
    assetPath: string,
    sha256: string,
    expectedCode: string,
  ) => {
    await fs.writeFile(
      manifest,
      JSON.stringify({
        ...source,
        assets: [{ ...source.assets[0], path: assetPath, sha256 }],
      }),
    );
    await assert.rejects(importArtifactPackage(manifest), {
      code: expectedCode,
    });
    assert.equal(host.items.size, 0);
  };
  const { path: image, sha256 } = source.assets[0];
  await alter("../outside.dat", sha256, "INVALID_ARGUMENT");
  await alter("assets/../../outside.dat", sha256, "INVALID_ARGUMENT");
  await alter(image, "0".repeat(64), "INCOMPLETE_PACKAGE");
  await alter("assets/missing.png", sha256, "INCOMPLETE_PACKAGE");
  const external = path.join(host.root, "original-assets");
  await fs.rename(path.join(input, "assets"), external);
  await fs.symlink(external, path.join(input, "assets"));
  await alter(image, sha256, "INVALID_ARGUMENT");
});

test("rejects a competing update, preserves anchored drafts and isolates each feedback submission", async (t) => {
  await setup(t);
  const input = report();
  const created = await artifactApi.create(input);
  const { ref, currentRevision } = created;
  const anchor = { type: "row" as const, blockId: "reports", rowId: "study1" };
  const draft = await artifactService.saveDraft(ref, {
    baseRevision: currentRevision,
    anchor,
    kind: "question",
    message: "Clarify the comparison.",
    quote: "Control",
  });
  assert.deepEqual(await artifactApi.feedback.list(ref), []);
  await assert.rejects(
    artifactApi.feedback.reply(ref, draft.feedbackId, {
      expectedRevision: currentRevision,
      source,
      message: "Reply",
    }),
    { code: "FEEDBACK_NOT_FOUND" },
  );
  await artifactService.submitFeedback(ref, draft.feedbackId);
  const child = await artifactService.saveDraft(ref, {
    baseRevision: currentRevision,
    anchor,
    kind: "comment",
    message: "Private follow-up.",
    parentFeedbackId: draft.feedbackId,
  });
  assert.deepEqual(
    (await artifactApi.feedback.list(ref)).map((entry) => entry.feedbackId),
    [draft.feedbackId],
  );

  const staged = await artifactApi.putAsset(ref, {
    mimeType: "text/csv",
    filename: "observations.csv",
    base64: btoa("outcome,value\ncontrol,4"),
  });
  const revisions = await Promise.allSettled([
    artifactApi.addRevision(ref, {
      expectedRevision: currentRevision,
      source,
      content: {
        blocks: [{ type: "markdown", id: "summary", markdown: "Second pass" }],
      },
      assetIds: [staged.id],
    }),
    artifactApi.addRevision(ref, {
      expectedRevision: currentRevision,
      source,
      content: {
        blocks: [
          { type: "markdown", id: "summary", markdown: "Concurrent edit" },
        ],
      },
    }),
  ]);
  const [next, conflicting] = revisions;
  assert.equal(next.status, "fulfilled");
  assert.equal(conflicting.status, "rejected");
  assert.equal(conflicting.reason.code, "WRITE_CONFLICT");
  assert.equal(conflicting.reason.currentRevision, next.value.currentRevision);
  assert.equal(
    (await artifactApi.getAsset(ref, staged.id)).base64,
    btoa("outcome,value\ncontrol,4"),
  );
  assert.equal(
    (await artifactApi.getAsset(ref, "figure", currentRevision)).base64,
    png.base64,
  );
  assert.deepEqual(
    (await artifactApi.listRevisions(ref)).map((rev) => rev.revisionId),
    [next.value.currentRevision, currentRevision],
  );
  assert.equal(
    (await artifactService.listFeedback(ref)).find(
      (entry) => entry.feedbackId === child.feedbackId,
    )?.state,
    "draft",
  );
  await assert.rejects(
    artifactApi.feedback.reply(ref, draft.feedbackId, {
      expectedRevision: currentRevision,
      source,
      message: "Stale",
    }),
    { code: "WRITE_CONFLICT" },
  );
  const response = await artifactApi.feedback.reply(ref, draft.feedbackId, {
    expectedRevision: next.value.currentRevision,
    suggestedRevision: next.value.currentRevision,
    message: "Addressed in the new revision.",
    source,
  });
  assert.equal(response.state, "replied");
  assert.equal(response.baseRevision, currentRevision);
  assert.equal(response.quote, "Control");
  assert.equal((await artifactApi.get(ref)).unresolvedCount, 1);
  const resolved = await artifactService.resolveFeedback(ref, draft.feedbackId);
  assert.equal(resolved.state, "resolved");
  assert.equal((await artifactApi.get(ref)).unresolvedCount, 0);
});

test("unsubmitted group drafts stay private on disk and submission survives cleanup failure", async (t) => {
  const host = await setup(t);
  const created = await artifactApi.create({ ...report(), libraryID: 2 });
  const { ref, currentRevision } = created;
  const folder = host.directory(host.items.get(created.itemID)!);
  const anchor = { type: "artifact" as const };
  const draft = await artifactService.saveDraft(ref, {
    baseRevision: currentRevision,
    anchor,
    kind: "comment",
    message: "Private first draft",
  });
  assert.equal((await fs.readdir(folder)).includes("review"), false);
  assert.equal(
    (await artifactService.listFeedback(ref))[0].message,
    "Private first draft",
  );
  host.setCurrentUser(43);
  assert.deepEqual(await artifactService.listFeedback(ref), []);
  host.setCurrentUser(42);
  host.failDraftCleanup(true);
  const saved = await artifactService.submitFeedback(ref, draft.feedbackId);
  assert.equal(saved.state, "submitted");
  assert.deepEqual(await artifactService.listFeedback(ref), [saved]);
  host.failDraftCleanup(false);
  assert.deepEqual(
    await artifactService.submitFeedback(ref, draft.feedbackId),
    saved,
  );

  await artifactService.saveDraft(ref, {
    parentFeedbackId: draft.feedbackId,
    baseRevision: currentRevision,
    anchor,
    kind: "comment",
    message: "Private follow-up",
  });
  const review = await fs.readFile(
    path.join(folder, "review", "feedback.json"),
    "utf8",
  );
  assert.match(review, /Private first draft/);
  assert.doesNotMatch(review, /Private follow-up/);
  host.setCurrentUser(43);
  assert.deepEqual(await artifactService.listFeedback(ref), [saved]);
});

test("private drafts remain available while a read-only group attachment has a pending download", async (t) => {
  const host = await setup(t);
  const created = await artifactApi.create({ ...report(), libraryID: 2 });
  const item = host.items.get(created.itemID)!;
  item.attachmentSyncState = "to_download";
  host.setGroupEditable(false);
  const draft = await artifactService.saveDraft(created.ref, {
    baseRevision: created.currentRevision,
    anchor: { type: "artifact" },
    kind: "comment",
    message: "Notes during a pending download.",
  });
  await assert.rejects(
    artifactService.submitFeedback(created.ref, draft.feedbackId),
    { code: "READ_ONLY" },
  );
  const [saved] = await artifactService.listFeedback(created.ref);
  assert.equal(saved.feedbackId, draft.feedbackId);
  assert.equal(saved.message, draft.message);
  assert.equal(saved.state, "draft");
  assert.deepEqual(await artifactApi.feedback.list(created.ref), []);
  assert.equal(item.attachmentSyncState, "to_download");
});

test("a group report preserves personal citation metadata without opening the viewer's private item", async (t) => {
  const host = await setup(t);
  const personal = await artifactApi.create(report());
  const cite = {
    id: "personal",
    ref: personal.ref,
    title: "Original evidence",
  };
  const linked = await artifactApi.create({
    ...report(),
    libraryID: 2,
    content: { blocks: [], sources: [cite] },
  });
  assert.equal(host.items.size, 4);
  host.unload(personal.itemID);
  assert.equal(await artifactService.resolveCitation(cite, personal.ref), true);
  assert.equal(await artifactService.resolveCitation(cite, linked.ref), false);
  await assert.rejects(artifactService.openCitation(cite, linked.ref), {
    code: "ITEM_NOT_FOUND",
  });
  const revision = await artifactApi.getRevision(linked.ref);
  assert.equal(revision.kind, "report");
  assert.equal(revision.content.sources[0].title, "Original evidence");
});

test("a partial feedback export write leaves no destination or temporary data", async (t) => {
  const host = await setup(t);
  const created = await artifactApi.create(report());
  const draft = await artifactService.saveDraft(created.ref, {
    baseRevision: created.currentRevision,
    anchor: { type: "artifact" },
    kind: "comment",
    message: "Published evaluation",
  });
  await artifactService.submitFeedback(created.ref, draft.feedbackId);
  const output = path.join(host.root, "exports");
  const destination = path.join(output, "feedback.json");
  await fs.mkdir(output);
  host.failPartialOutput(output);
  await assert.rejects(
    artifactService.exportFeedback(
      created.ref,
      created.currentRevision,
      destination,
    ),
    { code: "OPERATION_FAILED" },
  );
  assert.deepEqual(await fs.readdir(output), []);
  host.failPartialOutput("");
  await artifactService.exportFeedback(
    created.ref,
    created.currentRevision,
    destination,
  );
  assert.deepEqual(await fs.readdir(output), ["feedback.json"]);
  const exported = JSON.parse(await fs.readFile(destination, "utf8"));
  assert.equal(exported.feedback[0].message, "Published evaluation");
});

test("manifest write failure preserves the original and a post-commit upload failure leaves the new revision usable", async (t) => {
  const host = await setup(t);
  const input = report();
  const created = await artifactApi.create(input);
  const item = host.items.get(created.itemID)!;
  item.attachmentSyncState = 2;
  const folder = host.directory(item);
  const update = {
    expectedRevision: created.currentRevision,
    source,
    assets: [
      {
        id: "data",
        mimeType: "text/plain" as const,
        base64: btoa("fresh resource"),
      },
    ],
    content: {
      blocks: [{ type: "markdown", id: "summary", markdown: "Another pass" }],
    },
  };
  host.failFile("artifact.json");
  await assert.rejects(artifactApi.addRevision(created.ref, update), {
    code: "OPERATION_FAILED",
  });
  host.failFile("");
  assert.equal(
    (await artifactApi.get(created.ref)).currentRevision,
    created.currentRevision,
  );
  assert.deepEqual(await fs.readdir(path.join(folder, "revisions")), [
    `${created.currentRevision}.json`,
  ]);
  assert.deepEqual(await fs.readdir(path.join(folder, "files")), []);
  assert.equal(
    (await artifactApi.getAsset(created.ref, "figure")).base64,
    png.base64,
  );
  host.failUpload(true);
  const next = await artifactApi.addRevision(created.ref, update);
  assert.equal(next.revisionCount, 2);
  assert.equal(
    (await artifactApi.get(created.ref)).currentRevision,
    next.currentRevision,
  );
  assert.equal(
    (await artifactApi.getAsset(created.ref, "data")).base64,
    update.assets[0].base64,
  );
  assert.equal(item.attachmentSyncState, 2);
  host.failUpload(false);
  await artifactApi.addRevision(created.ref, {
    ...update,
    expectedRevision: next.currentRevision,
  });
  assert.equal(item.attachmentSyncState, "to_upload");
});

test("public revision rollback leaves the active files of a downloaded replacement intact", async (t) => {
  const host = await setup(t);
  const first = await artifactApi.create(report());
  const bytes = btoa("shared by local and remote revisions");
  const asset = { id: "data", mimeType: "text/plain" as const, base64: bytes };
  const remote = await artifactApi.create({
    title: "Remote revision",
    kind: "report",
    content: {
      blocks: [{ type: "markdown", id: "remote", markdown: "Remote revision" }],
    },
    source,
    assets: [asset],
  });
  const localDirectory = host.directory(host.items.get(first.itemID)!);
  const remoteDirectory = host.directory(host.items.get(remote.itemID)!);
  const downloaded = path.join(host.root, "downloaded");
  await fs.cp(remoteDirectory, downloaded, { recursive: true });
  const move = IOUtils.move;
  const swapped = t.mock.method(IOUtils, "move", async (from, to, options) => {
    await move(from, to, options);
    if (path.dirname(to) !== path.join(localDirectory, "revisions")) return;
    await fs.rename(localDirectory, path.join(host.root, "replaced"));
    await fs.rename(downloaded, localDirectory);
  });
  await assert.rejects(
    artifactApi.addRevision(first.ref, {
      expectedRevision: first.currentRevision,
      source,
      content: reclaimReport("Local revision"),
      assets: [asset],
    }),
    { code: "WRITE_CONFLICT" },
  );
  assert.ok(swapped.mock.callCount());
  assert.equal(
    (await artifactApi.get(first.ref)).currentRevision,
    remote.currentRevision,
  );
  assert.equal((await artifactApi.getAsset(first.ref, "data")).base64, bytes);
});

test("submission rechecks a thread that was resolved while the researcher drafted an append", async (t) => {
  await setup(t);
  const first = await artifactApi.create(report());
  const draft = {
    baseRevision: first.currentRevision,
    anchor: { type: "artifact" as const },
    message: "This is a question",
    kind: "question" as const,
  };
  const root = await artifactService.saveDraft(first.ref, draft);
  await artifactService.submitFeedback(first.ref, root.feedbackId);
  const followUp = await artifactService.saveDraft(first.ref, {
    ...draft,
    parentFeedbackId: root.feedbackId,
    message: "Follow-up",
  });
  await artifactService.resolveFeedback(first.ref, root.feedbackId);
  await assert.rejects(
    artifactService.submitFeedback(first.ref, followUp.feedbackId),
    { code: "INVALID_STATE" },
  );
  assert.equal((await artifactApi.feedback.list(first.ref)).length, 1);
  assert.equal(
    (await artifactService.listFeedback(first.ref)).find(
      (entry) => entry.feedbackId === followUp.feedbackId,
    )?.state,
    "draft",
  );
});

test("damaged blocks degrade locally, while linked assets cannot expose other files", async (t) => {
  const host = await setup(t);
  const created = await artifactApi.create(report());
  const folder = host.directory(host.items.get(created.itemID)!);
  const revisionPath = path.join(
    folder,
    "revisions",
    `${created.currentRevision}.json`,
  );
  const raw = JSON.parse(await fs.readFile(revisionPath, "utf8"));
  raw.content.blocks[1] = {
    type: "table",
    id: "reports",
    columns: ["broken"],
    rows: [],
  };
  await fs.writeFile(revisionPath, JSON.stringify(raw));
  const revision = await artifactApi.getRevision(created.ref);
  assert.equal(revision.kind, "report");
  assert.deepEqual(
    revision.content.blocks.map((block) => block.id),
    ["summary", "figure"],
  );
  assert.equal(revision.issues[0].blockId, "reports");

  const filesName = (await fs.readdir(path.join(folder, "assets")))[0];
  const filePath = path.join(folder, "assets", filesName);
  const outside = path.join(host.root, "private.png");
  await fs.writeFile(outside, Buffer.from(png.base64, "base64"));
  await fs.unlink(filePath);
  await fs.symlink(outside, filePath);
  await assert.rejects(artifactApi.getAsset(created.ref, "figure"), {
    code: "INCOMPLETE_PACKAGE",
  });
});

function reclaimReport(markdown: string) {
  const blocks = report().content.blocks.slice();
  blocks[0] = { id: "summary", type: "markdown", markdown };
  return { blocks };
}

test("restoring an old report publishes a new current revision and retains newer history, asset bytes and feedback", async (t) => {
  await setup(t);
  const first = await artifactApi.create(report());
  const newImage = {
    ...png,
    base64: Buffer.concat([
      Buffer.from(png.base64, "base64"),
      Buffer.from("newer"),
    ]).toString("base64"),
  };
  const latest = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("The newer report"),
    assetIds: [],
    assets: [newImage],
    source,
  });
  const feedback = [];
  for (const baseRevision of [first.currentRevision, latest.currentRevision]) {
    const entry = await artifactService.saveDraft(first.ref, {
      baseRevision,
      anchor: { type: "artifact" },
      message: "Preserve this revision-specific feedback.",
      kind: "comment",
    });
    feedback.push(
      await artifactService.submitFeedback(first.ref, entry.feedbackId),
    );
  }
  const published = await artifactService.restoreRevision(first.ref, {
    revisionId: first.currentRevision,
    expectedRevision: latest.currentRevision,
  });
  assert.notEqual(published.currentRevision, first.currentRevision);
  assert.notEqual(published.currentRevision, latest.currentRevision);
  assert.equal(
    (await artifactApi.get(first.ref)).currentRevision,
    published.currentRevision,
  );
  const historical = await artifactApi.getRevision(
    first.ref,
    first.currentRevision,
  );
  const current = await artifactApi.getRevision(
    first.ref,
    published.currentRevision,
  );
  assert.deepEqual(current.content, historical.content);
  assert.equal(
    (await artifactApi.getAsset(first.ref, "figure")).base64,
    png.base64,
  );
  assert.equal(
    (await artifactApi.getAsset(first.ref, "figure", latest.currentRevision))
      .base64,
    newImage.base64,
  );
  assert.equal(
    (await artifactApi.getAsset(first.ref, "figure", first.currentRevision))
      .base64,
    png.base64,
  );
  assert.deepEqual(
    (await artifactService.listRevisions(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [published.currentRevision, latest.currentRevision, first.currentRevision],
  );
  assert.deepEqual(
    (await artifactService.listFeedback(first.ref))
      .map(({ feedbackId }) => feedbackId)
      .sort(),
    feedback.map(({ feedbackId }) => feedbackId).sort(),
  );
  await assert.rejects(
    artifactService.restoreRevision(first.ref, {
      revisionId: first.currentRevision,
      expectedRevision: latest.currentRevision,
    }),
    { code: "WRITE_CONFLICT", currentRevision: published.currentRevision },
  );
  assert.equal((await artifactService.listRevisions(first.ref)).length, 3);
});

for (const interruption of [
  "permission",
  "download",
  "download before manifest staging",
] as const) {
  test(`report restore preserves the visible package after ${interruption} interruption`, async (t) => {
    const f = await setup(t);
    const first = await artifactApi.create({ ...report(), libraryID: 2 });
    const latest = await artifactApi.addRevision(first.ref, {
      expectedRevision: first.currentRevision,
      content: {
        blocks: [{ type: "markdown", id: "summary", markdown: "New report" }],
      },
      assetIds: [],
      source,
    });
    const directory = f.directory(f.items.get(first.itemID)!);
    const manifest = path.join(directory, "artifact.json");
    const download = path.join(f.root, "download");
    await fs.cp(directory, download, { recursive: true });
    const packageFiles = async () => {
      const paths = (
        await fs.readdir(directory, { recursive: true, withFileTypes: true })
      )
        .filter((entry) => entry.isFile())
        .map((entry) =>
          path.relative(directory, path.join(entry.parentPath, entry.name)),
        )
        .sort();
      return Promise.all(
        paths.map(async (relative) => [
          relative,
          await fs.readFile(path.join(directory, relative)),
        ]),
      );
    };
    const before = await packageFiles();
    const read = Zotero.File.getContentsAsync;
    let reads = 0;
    let interrupted = false;
    const replacePackage = async () => {
      await fs.rename(directory, path.join(f.root, "displaced"));
      await fs.rename(download, directory);
      interrupted = true;
    };
    if (interruption === "download before manifest staging") {
      const move = IOUtils.move;
      t.mock.method(
        IOUtils,
        "move",
        async (
          from: string,
          to: string,
          options?: { noOverwrite?: boolean },
        ) => {
          await move(from, to, options);
          if (to.startsWith(path.join(directory, "revisions")))
            await replacePackage();
        },
      );
    } else {
      t.mock.method(Zotero.File, "getContentsAsync", async (file: string) => {
        if (file === manifest && ++reads === 2) {
          if (interruption === "permission") {
            f.setGroupEditable(false);
            interrupted = true;
          } else await replacePackage();
        }
        return read(file);
      });
    }
    await assert.rejects(
      artifactService.restoreRevision(first.ref, {
        revisionId: first.currentRevision,
        expectedRevision: latest.currentRevision,
      }),
      { code: interruption === "permission" ? "READ_ONLY" : "WRITE_CONFLICT" },
    );
    assert.ok(interrupted, "the write must reach the injected fault");
    assert.deepEqual(await packageFiles(), before);
    assert.deepEqual(
      (await artifactApi.listRevisions(first.ref)).map(
        ({ revisionId }) => revisionId,
      ),
      [latest.currentRevision, first.currentRevision],
    );
    assert.equal(
      (await artifactApi.getAsset(first.ref, "figure", first.currentRevision))
        .base64,
      png.base64,
    );
  });
}

test("artifact reclamation releases exclusive package bytes and restores the original revision without moving current", async (t) => {
  const f = await setup(t);
  const uniqueImage = {
    ...png,
    id: "forgotten",
    base64: Buffer.concat([
      Buffer.from(png.base64, "base64"),
      Buffer.from("older-only"),
    ]).toString("base64"),
  };
  const first = await artifactApi.create({
    ...report(),
    assets: [png, uniqueImage],
  });
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Kept current manuscript"),
    source,
    assetIds: ["figure"],
  });
  const directory = f.directory(f.items.get(first.itemID)!);
  const firstRevision = path.join(
    directory,
    "revisions",
    first.currentRevision + ".json",
  );
  const raw = JSON.stringify(
    JSON.parse(await fs.readFile(firstRevision, "utf8")),
    null,
    2,
  );
  await fs.writeFile(firstRevision, raw, "utf8");
  const beforeAssets = await fs.readdir(path.join(directory, "assets"));
  assert.equal(beforeAssets.length, 2);
  const request = {
    revisionIds: [first.currentRevision, second.currentRevision],
  };

  const preview = await artifactService.planReclaim(first.ref, request);
  assert.deepEqual(
    preview.revisions.map(({ revisionId }) => revisionId),
    [first.currentRevision],
  );
  assert.deepEqual(preview.blocked, [
    { revisionId: second.currentRevision, reasons: ["current"] },
  ]);
  assert.equal(preview.files, 2);
  assert.equal(
    preview.bytes,
    Buffer.byteLength(raw) + Buffer.from(uniqueImage.base64, "base64").length,
  );
  assert.equal(
    await fs.readFile(firstRevision, "utf8"),
    raw,
    "preview has no filesystem side effects",
  );

  const result = await artifactService.commitReclaim(first.ref, {
    ...request,
    planId: preview.planId,
  });
  assert.deepEqual(result, {
    reclaimedRevisionIds: [first.currentRevision],
    bytes: preview.bytes,
    pendingFiles: 0,
  });
  await assert.rejects(fs.access(firstRevision));
  assert.equal((await fs.readdir(path.join(directory, "assets"))).length, 1);
  assert.equal(
    (await artifactApi.getAsset(first.ref, "figure")).base64,
    png.base64,
  );
  await assert.rejects(
    artifactApi.getRevision(first.ref, first.currentRevision),
    { code: "REVISION_NOT_FOUND" },
  );
  assert.deepEqual(
    (await artifactService.listReclaimed(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [first.currentRevision],
  );

  const third = await artifactApi.addRevision(first.ref, {
    expectedRevision: second.currentRevision,
    content: reclaimReport("New content after reclaim"),
    source,
  });
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.equal(
    (await artifactApi.get(first.ref)).currentRevision,
    third.currentRevision,
  );
  assert.equal(await fs.readFile(firstRevision, "utf8"), raw);
  assert.equal(
    (await artifactApi.getAsset(first.ref, "forgotten", first.currentRevision))
      .base64,
    uniqueImage.base64,
  );
  assert.deepEqual(await artifactService.listReclaimed(first.ref), []);
});

test("a whiteboard Undo after the last pin scan restores a revision that remains available", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Can be reclaimed"),
    source,
  });
  await artifactApi.addRevision(first.ref, {
    expectedRevision: second.currentRevision,
    content: reclaimReport("Current"),
    source,
  });

  const board: CanvasDocument = { version: 2, nodes: [], connections: [] };
  const placed = applyCanvasArtifactPlacement(board, {
    nodeIds: ["fixed-report"],
    items: [
      {
        ref: first.ref,
        snapshot: {
          revisionId: first.currentRevision,
          title: first.title,
          preview: first.preview,
          sourceCount: first.sourceCount,
          unresolvedCount: first.unresolvedCount,
        },
        pinned: true,
      },
    ],
  });
  const history = new CanvasDocumentHistory(() => {});
  history.commit({ ...board, nodes: placed.nodes! });
  let live = board;
  const canvasPath = path.join(f.root, "board.canvas");
  await fs.writeFile(canvasPath, serializeCanvasDocument(board));
  const canvasItem = {
    id: 9901,
    deleted: false,
    isAttachment: () => true,
    attachmentFilename: "board.canvas",
    attachmentLinkMode: Zotero.Attachments.LINK_MODE_IMPORTED_FILE,
    getFilePathAsync: async () => canvasPath,
  } as unknown as Zotero.Item;
  const getAll = Zotero.Items.getAll;
  t.mock.method(Zotero.Items, "getAll", async (libraryID: number) => {
    const items = await getAll(libraryID);
    return libraryID === f.items.get(first.itemID)!.libraryID
      ? [...items, canvasItem]
      : items;
  });
  let pinScans = 0;
  const session: WhiteboardSession = {
    itemID: canvasItem.id,
    tabID: "reclaim-undo",
    canvasId: "reclaim-undo",
    title: "Board",
    path: canvasPath,
    win: { closed: false } as Window,
    editor: {
      requestSnapshot: async (options) => {
        assert.equal(options?.includeHistoryPins, true);
        pinScans++;
        return {
          rev: history.revision,
          snapshot: live,
          artifactState: {
            generation: 1,
            selectedNodeIds: [],
            restorablePins: history.artifactPins(),
          },
        };
      },
    } as WhiteboardSession["editor"],
  };
  whiteboardRegistry.register(session);
  t.after(() => whiteboardRegistry.unregister(session.tabID));

  const request = {
    revisionIds: [first.currentRevision, second.currentRevision],
  };
  const plan = await artifactService.planReclaim(first.ref, request);
  pinScans = 0;
  const manifest = path.join(
    f.directory(f.items.get(first.itemID)!),
    "artifact.json",
  );
  const contents = Zotero.File.getContentsAsync;
  let restored = false;
  t.mock.method(Zotero.File, "getContentsAsync", async (file: string) => {
    if (file === manifest && pinScans >= 2 && !restored) {
      live = history.undo(live)!;
      restored = true;
    }
    return await contents(file);
  });

  const reclaimed = await artifactService.commitReclaim(first.ref, {
    ...request,
    planId: plan.planId,
  });
  assert.ok(restored, "Undo ran after the final pin scan");
  const restoredCard = readCanvasArtifact(live.nodes[0]);
  assert.equal(restoredCard?.snapshot.revisionId, first.currentRevision);
  assert.deepEqual(reclaimed.reclaimedRevisionIds, [second.currentRevision]);
  assert.equal(
    (await artifactApi.getRevision(first.ref, first.currentRevision))
      .revisionId,
    first.currentRevision,
  );
});

test("whole Canvas create and update wait for cleanup before publishing new fixed revisions", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Current"),
    source,
  });
  const empty: CanvasDocument = { version: 2, nodes: [], connections: [] };
  const pinned = (key: string) => {
    const placement = applyCanvasArtifactPlacement(empty, {
      nodeIds: ["pinned"],
      items: [
        {
          ref: { ...first.ref, key },
          snapshot: {
            revisionId: first.currentRevision,
            title: "Pinned version",
            preview: "",
            sourceCount: 0,
            unresolvedCount: 0,
          },
          pinned: true,
        },
      ],
    });
    return serializeCanvasDocument({ ...empty, nodes: placement.nodes! });
  };
  const saved = serializeCanvasDocument(empty);

  let sequence = 100;
  const makeCanvas = async (filename: string, content: string) => {
    const Item = Zotero.Item as unknown as new (
      type: string,
    ) => NonNullable<ReturnType<typeof f.items.get>>;
    const item = new Item("attachment");
    item.id = ++sequence;
    item.key = String(item.id).padStart(8, "Z");
    item.attachmentFilename = filename;
    item.attachmentContentType = "application/json";
    item.titleLoaded = true;
    f.items.set(item.id, item);
    await fs.mkdir(f.directory(item));
    await fs.writeFile(path.join(f.directory(item), filename), content);
    return item as unknown as Zotero.Item;
  };
  const board = await makeCanvas("existing.canvas", saved);
  Object.assign(Zotero, {
    getActiveZoteroPane: () => undefined,
    getTempDirectory: () => ({ path: f.root }),
  });
  Object.assign(Zotero.File, {
    getValidFileName: (name: string) => name,
    putContentsAsync: (file: string, content: string) =>
      fs.writeFile(file, content),
  });
  Object.assign(Zotero.Attachments, {
    importFromFile: async ({ file, title }: { file: string; title: string }) =>
      makeCanvas(title, await fs.readFile(file, "utf8")),
  });

  const request = { revisionIds: [first.currentRevision] };
  const plan = await artifactService.planReclaim(first.ref, request);
  const manifest = path.join(
    f.directory(f.items.get(first.itemID)!),
    "artifact.json",
  );
  const move = IOUtils.move;
  let signalManifestMove!: () => void;
  const moving = new Promise<void>((resolve) => {
    signalManifestMove = resolve;
  });
  let releaseMove!: () => void;
  const moveReleased = new Promise<void>((resolve) => {
    releaseMove = resolve;
  });
  t.mock.method(IOUtils, "move", async (from: string, to: string, options) => {
    if (to === manifest && from.includes(".artifact-reclaim-main")) {
      signalManifestMove();
      await moveReleased;
    }
    return await move(from, to, options);
  });

  const cleanup = artifactService.commitReclaim(first.ref, {
    ...request,
    planId: plan.planId,
  });
  await Promise.race([moving, cleanup]);
  const proposed = pinned(first.ref.key);
  const outcomes = Promise.allSettled([
    canvasApi.create({ canvas: proposed, filename: "new.canvas" }),
    canvasApi.update(board.id, proposed, { expectedRevision: saved }),
  ]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  releaseMove();
  assert.deepEqual((await cleanup).reclaimedRevisionIds, request.revisionIds);
  for (const result of await outcomes) {
    assert.equal(result.status, "rejected");
    if (result.status === "rejected") {
      assert.equal(result.reason.code, "ARTIFACT_UNAVAILABLE");
      assert.match(result.reason.message, /Restore the reclaimed revision/);
    }
  }
  assert.equal((await canvasApi.read(board.id)).revision, saved);
  assert.equal((await canvasApi.list()).length, 1);

  const offline = await canvasApi.create({ canvas: pinned("OFFLINE1") });
  assert.match((await canvasApi.read(offline.itemID)).revision, /OFFLINE1/);
  // A previously saved, disconnected fixed card can still be edited in place.
  const boardPath = await board.getFilePathAsync();
  assert.ok(boardPath);
  await fs.writeFile(boardPath, proposed);
  const changed = JSON.parse(proposed);
  changed.nodes[0].x += 120;
  await canvasApi.update(board.id, changed, { expectedRevision: proposed });
  assert.equal(
    (await canvasApi.read(board.id)).canvas.nodes[0].x,
    changed.nodes[0].x,
  );

  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  const retried = await canvasApi.create({
    canvas: proposed,
    filename: "new.canvas",
  });
  assert.match(
    (await canvasApi.read(retried.itemID)).revision,
    new RegExp(first.currentRevision),
  );
});

test("artifact revision publication rechecks the granted parent after the final file read", async (t) => {
  const f = await setup(t);
  const previous = await artifactApi.create(report());
  const nextParent = await artifactApi.create(report("Unrelated report"));
  const attachment = f.items.get(previous.itemID)!;
  const grantedParent = attachment.parentID;
  const directory = f.directory(attachment);
  const manifest = path.join(directory, "artifact.json");
  const sourceBytes = await fs.readFile(manifest);
  const revisions = await fs.readdir(path.join(directory, "revisions"));
  const read = Zotero.File.getContentsAsync;
  let reads = 0;
  t.mock.method(Zotero.File, "getContentsAsync", async (file: string) => {
    const bytes = await read(file);
    if (file === manifest && ++reads === 2)
      attachment.parentID = f.items.get(nextParent.itemID)!.parentID;
    return bytes;
  });
  await assert.rejects(
    artifactService.addRevision(
      previous.ref,
      {
        expectedRevision: previous.currentRevision,
        source,
        content: reclaimReport("A revision outside the permitted parent"),
      },
      () => {
        if (attachment.parentID !== grantedParent)
          throw new ArtifactError("READ_ONLY", "Parent moved");
      },
    ),
    { code: "READ_ONLY" },
  );
  assert.notEqual(attachment.parentID, grantedParent);
  assert.deepEqual(await fs.readFile(manifest), sourceBytes);
  assert.deepEqual(
    await fs.readdir(path.join(directory, "revisions")),
    revisions,
  );
  assert.equal(
    (await artifactApi.get(previous.ref)).currentRevision,
    previous.currentRevision,
  );
});

test("a new review draft invalidates an old preview and still protects its historical revision after account change", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Current"),
    source,
  });
  const request = { revisionIds: [first.currentRevision] };
  const stale = await artifactService.planReclaim(first.ref, request);
  const draft = await artifactService.saveDraft(first.ref, {
    baseRevision: first.currentRevision,
    anchor: { type: "artifact" },
    kind: "comment",
    message: "Recheck calculations using the baseline.",
  });
  f.setCurrentUser(51);
  await assert.rejects(
    artifactService.commitReclaim(first.ref, {
      ...request,
      planId: stale.planId,
    }),
    { code: "WRITE_CONFLICT", currentRevision: second.currentRevision },
  );
  const fresh = await artifactService.planReclaim(first.ref, request);
  assert.deepEqual(fresh.revisions, []);
  assert.deepEqual(fresh.blocked, [
    { revisionId: first.currentRevision, reasons: ["review"] },
  ]);
  f.setCurrentUser(42);
  await artifactService.submitFeedback(first.ref, draft.feedbackId);
  await artifactService.resolveFeedback(first.ref, draft.feedbackId);
  assert.deepEqual(
    (await artifactService.planReclaim(first.ref, request)).blocked,
    fresh.blocked,
  );
  assert.equal(
    (await artifactApi.getRevision(first.ref, first.currentRevision))
      .revisionId,
    first.currentRevision,
  );
});

test("a physical reclamation failure resumes the confirmed plan after the manifest commits", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Keep current"),
    source,
  });
  const request = { revisionIds: [first.currentRevision] };
  const preview = await artifactService.planReclaim(first.ref, request);
  const move = IOUtils.move;
  const failure = t.mock.method(
    IOUtils,
    "move",
    async (from: string, to: string, options?: { noOverwrite?: boolean }) => {
      if (
        from.endsWith(first.currentRevision + ".json") &&
        to.includes(".artifact-reclaim-")
      )
        throw new Error("Simulated file in use");
      return await move(from, to, options);
    },
  );
  const options = { ...request, planId: preview.planId };
  const partial = await artifactService.commitReclaim(first.ref, options);
  assert.equal(partial.pendingFiles, 1);
  assert.equal(partial.bytes, 0);
  assert.equal(
    (await artifactApi.get(first.ref)).currentRevision,
    second.currentRevision,
  );
  const retired = path.join(
    f.directory(f.items.get(first.itemID)!),
    "revisions",
    first.currentRevision + ".json",
  );
  assert.ok((await fs.stat(retired)).isFile());
  assert.equal(
    (await artifactService.listReclaimed(first.ref))[0].revisionId,
    first.currentRevision,
  );
  failure.mock.restore();
  const done = await artifactService.commitReclaim(first.ref, options);
  assert.equal(done.pendingFiles, 0);
  assert.equal(done.bytes, preview.bytes);
  await assert.rejects(fs.access(retired));
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.equal(
    (await artifactApi.getRevision(first.ref, first.currentRevision))
      .revisionId,
    first.currentRevision,
  );
  assert.deepEqual(
    await artifactService.commitReclaim(first.ref, options),
    done,
  );
  assert.ok(
    (await fs.stat(retired)).isFile(),
    "retry preserves a subsequently restored revision",
  );
});

test("one restored revision does not prevent a partial reclaim from recovering or cleaning up the others", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Second"),
    source,
  });
  await artifactApi.addRevision(first.ref, {
    expectedRevision: second.currentRevision,
    content: reclaimReport("Keep current"),
    source,
  });
  const request = {
    revisionIds: [first.currentRevision, second.currentRevision],
  };
  const preview = await artifactService.planReclaim(first.ref, request);
  const options = { ...request, planId: preview.planId };
  const move = IOUtils.move;
  const failure = t.mock.method(IOUtils, "move", async (from, to, options) => {
    if (
      from.endsWith(second.currentRevision + ".json") &&
      to.includes(".artifact-reclaim-")
    )
      throw new Error("Simulated file in use");
    return move(from, to, options);
  });
  assert.equal(
    (await artifactService.commitReclaim(first.ref, options)).pendingFiles,
    1,
  );
  const corrupt = path.join(
    f.root,
    "scholar-sketch",
    "artifacts",
    "reclaimed",
    "1",
    first.ref.key,
    "e".repeat(64),
  );
  await fs.mkdir(corrupt, { recursive: true });
  await fs.writeFile(path.join(corrupt, "reclaim.json"), "not json");
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.deepEqual(
    (await artifactService.listReclaimed(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [second.currentRevision],
  );
  assert.equal(
    (await artifactService.listPendingReclaims(first.ref))[0].planId,
    preview.planId,
  );
  failure.mock.restore();
  assert.equal(
    (await artifactService.commitReclaim(first.ref, options)).pendingFiles,
    0,
  );
  assert.deepEqual(await artifactService.listPendingReclaims(first.ref), []);
  const revisionFile = path.join(
    f.directory(f.items.get(first.itemID)!),
    "revisions",
    second.currentRevision + ".json",
  );
  await assert.rejects(fs.access(revisionFile));
  await artifactService.restoreReclaimed(first.ref, second.currentRevision);
  assert.equal(
    (await artifactApi.getRevision(first.ref, first.currentRevision))
      .revisionId,
    first.currentRevision,
  );
  assert.equal(
    (await artifactApi.getRevision(first.ref, second.currentRevision))
      .revisionId,
    second.currentRevision,
  );
});

test("cleanup reports only files removed when the revision that failed to move is restored", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Keep after the failed move"),
    source,
  });
  await artifactApi.addRevision(first.ref, {
    expectedRevision: second.currentRevision,
    content: reclaimReport("Latest"),
    source,
  });
  const files = path.join(f.directory(f.items.get(first.itemID)!), "revisions");
  const firstFilename = `${first.currentRevision}.json`;
  const secondFilename = `${second.currentRevision}.json`;
  const firstBytes = await fs.readFile(path.join(files, firstFilename));
  const secondBytes = await fs.readFile(path.join(files, secondFilename));
  const request = {
    revisionIds: [first.currentRevision, second.currentRevision],
  };
  const { planId } = await artifactService.planReclaim(first.ref, request);
  const options = { ...request, planId };
  const move = IOUtils.move;
  const failure = t.mock.method(IOUtils, "move", async (from, to, options) => {
    if (
      from === path.join(files, secondFilename) &&
      to.includes(".artifact-reclaim-")
    )
      throw new Error("Simulated file in use");
    return move(from, to, options);
  });
  const partial = await artifactService.commitReclaim(first.ref, options);
  assert.equal(partial.bytes, firstBytes.length);
  assert.equal(partial.pendingFiles, 1);
  await artifactService.restoreReclaimed(first.ref, second.currentRevision);
  failure.mock.restore();
  const done = await artifactService.commitReclaim(first.ref, options);
  assert.equal(done.pendingFiles, 0);
  assert.equal(done.bytes, firstBytes.length);
  assert.deepEqual(
    await artifactService.commitReclaim(first.ref, options),
    done,
  );
  await assert.rejects(fs.access(path.join(files, firstFilename)));
  assert.deepEqual(
    await fs.readFile(path.join(files, secondFilename)),
    secondBytes,
  );
  const archive = path.join(
    f.root,
    "scholar-sketch",
    "artifacts",
    "reclaimed",
    "1",
    first.ref.key,
    planId,
    "revisions",
  );
  assert.deepEqual(
    await fs.readFile(path.join(archive, firstFilename)),
    firstBytes,
  );
  assert.deepEqual(
    await fs.readFile(path.join(archive, secondFilename)),
    secondBytes,
  );
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.deepEqual(
    await fs.readFile(path.join(files, firstFilename)),
    firstBytes,
  );
});

test("reclaim upload registration can be retried after all files were removed", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Keep current"),
    source,
  });
  const item = f.items.get(first.itemID)!;
  item.attachmentSyncState = 2;
  const request = { revisionIds: [first.currentRevision] };
  const preview = await artifactService.planReclaim(first.ref, request);
  const options = { ...request, planId: preview.planId };
  f.failUpload(true);
  const pending = await artifactService.commitReclaim(first.ref, options);
  assert.equal(pending.pendingFiles, 0);
  assert.equal(pending.syncPending, true);
  assert.equal(item.attachmentSyncState, 2);
  assert.equal(
    (await artifactService.listPendingReclaims(first.ref)).length,
    1,
  );
  assert.deepEqual(
    (await artifactApi.listRevisions(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [second.currentRevision],
  );
  f.failUpload(false);
  assert.equal(
    (await artifactService.commitReclaim(first.ref, options)).syncPending,
    undefined,
  );
  assert.equal(item.attachmentSyncState, "to_upload");
  assert.deepEqual(await artifactService.listPendingReclaims(first.ref), []);
});

test("a corrupt historical revision and absent attachment files cannot hide healthy artifact history", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const second = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Keep current"),
    source,
  });
  const missing = await artifactApi.create({
    ...report(),
    title: "Incomplete Report",
  });
  await fs.rm(f.directory(f.items.get(missing.itemID)!), { recursive: true });
  const old = path.join(
    f.directory(f.items.get(first.itemID)!),
    "revisions",
    first.currentRevision + ".json",
  );
  await fs.writeFile(old, "not json");
  assert.deepEqual(
    (await artifactApi.list()).map(({ itemID }) => itemID),
    [first.itemID],
  );
  assert.deepEqual(
    (await artifactApi.listRevisions(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [second.currentRevision],
  );
  await assert.rejects(
    artifactApi.getRevision(first.ref, first.currentRevision),
    { code: "INCOMPLETE_PACKAGE" },
  );
});

test("a selected revision changing after backup invalidates exact reclamation before any files are removed", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  const current = await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Current"),
    source,
  });
  const directory = f.directory(f.items.get(first.itemID)!);
  const old = path.join(
    directory,
    "revisions",
    first.currentRevision + ".json",
  );
  const original = await fs.readFile(old, "utf8");
  const altered = JSON.stringify(JSON.parse(original), null, 2);
  const patch = { revisionIds: [first.currentRevision] };
  const preview = await artifactService.planReclaim(first.ref, patch);
  const write = IOUtils.writeUTF8;
  t.mock.method(
    IOUtils,
    "writeUTF8",
    async (
      file: string,
      value: string,
      options?: Parameters<typeof write>[2],
    ) => {
      await write(file, value, options);
      if (file.includes(".artifact-reclaim-main"))
        await fs.writeFile(old, altered);
    },
  );
  await assert.rejects(
    artifactService.commitReclaim(first.ref, {
      ...patch,
      planId: preview.planId,
    }),
    {
      code: "WRITE_CONFLICT",
    },
  );
  assert.equal(await fs.readFile(old, "utf8"), altered);
  await assert.rejects(
    fs.access(
      path.join(
        f.root,
        "scholar-sketch",
        "artifacts",
        "reclaimed",
        "1",
        first.ref.key,
        preview.planId,
      ),
    ),
  );
  assert.deepEqual(
    (await artifactService.listRevisions(first.ref)).map(
      ({ revisionId }) => revisionId,
    ),
    [current.currentRevision, first.currentRevision],
  );
});

test("a new confirmed plan can reclaim the same revision again after it was restored", async (t) => {
  const f = await setup(t);
  const first = await artifactApi.create(report());
  await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: reclaimReport("Current"),
    source,
  });
  const request = { revisionIds: [first.currentRevision] };
  const firstPlan = await artifactService.planReclaim(first.ref, request);
  const initial = await artifactService.commitReclaim(first.ref, {
    ...request,
    planId: firstPlan.planId,
  });
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.deepEqual(
    await artifactService.commitReclaim(first.ref, {
      ...request,
      planId: firstPlan.planId,
    }),
    initial,
  );
  assert.ok(await artifactApi.getRevision(first.ref, first.currentRevision));

  const newPlan = await artifactService.planReclaim(first.ref, request);
  assert.notEqual(newPlan.planId, firstPlan.planId);
  assert.deepEqual(
    await artifactService.commitReclaim(first.ref, {
      ...request,
      planId: newPlan.planId,
    }),
    initial,
  );
  await assert.rejects(
    artifactApi.getRevision(first.ref, first.currentRevision),
    { code: "REVISION_NOT_FOUND" },
  );
  const directory = f.directory(f.items.get(first.itemID)!);
  await assert.rejects(
    fs.access(
      path.join(directory, "revisions", first.currentRevision + ".json"),
    ),
  );
});

async function historyWithUniqueImage(t: TestContext) {
  const f = await setup(t);
  const first = await artifactApi.create({ ...report(), libraryID: 2 });
  await artifactApi.addRevision(first.ref, {
    expectedRevision: first.currentRevision,
    content: {
      blocks: [
        {
          id: "summary",
          type: "markdown",
          markdown: "Current without the older figure",
        },
      ],
    },
    source,
    assetIds: [],
  });
  const directory = f.directory(f.items.get(first.itemID)!);
  const revisionFile = path.join(
    directory,
    "revisions",
    first.currentRevision + ".json",
  );
  const assetDir = path.join(directory, "assets");
  const image = (await fs.readdir(assetDir))[0];
  const imageFile = path.join(assetDir, image);
  const oldBytes = await fs.readFile(revisionFile);
  const imageBytes = await fs.readFile(imageFile);
  const request = { revisionIds: [first.currentRevision] };
  const plan = await artifactService.planReclaim(first.ref, request);
  await artifactService.commitReclaim(first.ref, {
    ...request,
    planId: plan.planId,
  });
  return {
    f,
    first,
    directory,
    revisionFile,
    imageFile,
    oldBytes,
    imageBytes,
    plan,
  };
}

test("a denied restore rolls back its own revision and image before exposing them through the package", async (t) => {
  const { f, first, directory, revisionFile, imageFile } =
    await historyWithUniqueImage(t);
  const manifest = path.join(directory, "artifact.json");
  const before = await fs.readFile(manifest, "utf8");
  const contents = Zotero.File.getContentsAsync;
  const guard = t.mock.method(
    Zotero.File,
    "getContentsAsync",
    async (file: string) => {
      if (file === manifest && (await IOUtils.exists(revisionFile)))
        f.setGroupEditable(false);
      return await contents(file);
    },
  );
  await assert.rejects(
    artifactService.restoreReclaimed(first.ref, first.currentRevision),
    { code: "READ_ONLY" },
  );
  assert.equal(await fs.readFile(manifest, "utf8"), before);
  await assert.rejects(fs.access(revisionFile));
  await assert.rejects(fs.access(imageFile));
  await assert.rejects(
    artifactApi.getRevision(first.ref, first.currentRevision),
    { code: "REVISION_NOT_FOUND" },
  );

  guard.mock.restore();
  f.setGroupEditable(true);
  await artifactService.restoreReclaimed(first.ref, first.currentRevision);
  assert.equal(
    (await artifactApi.getAsset(first.ref, "figure", first.currentRevision))
      .base64,
    png.base64,
  );
});

test("a denied restore preserves a downloaded package that owns matching revision and image files", async (t) => {
  const { f, first, directory, revisionFile, imageFile, oldBytes, imageBytes } =
    await historyWithUniqueImage(t);
  const manifest = path.join(directory, "artifact.json");
  const before = await fs.readFile(manifest, "utf8");
  const downloaded = path.join(f.root, "remote");
  await fs.cp(directory, downloaded, { recursive: true });
  const remoteImage = path.join(
    downloaded,
    path.relative(directory, imageFile),
  );
  await fs.mkdir(path.dirname(remoteImage), { recursive: true });
  await fs.writeFile(remoteImage, imageBytes);
  await fs.writeFile(
    path.join(downloaded, path.relative(directory, revisionFile)),
    oldBytes,
  );
  const contents = Zotero.File.getContentsAsync;
  let swapped = false;
  t.mock.method(Zotero.File, "getContentsAsync", async (file: string) => {
    if (!swapped && file === manifest && (await IOUtils.exists(revisionFile))) {
      swapped = true;
      await fs.rename(directory, path.join(f.root, "before-download"));
      await fs.rename(downloaded, directory);
      f.setGroupEditable(false);
    }
    return await contents(file);
  });
  await assert.rejects(
    artifactService.restoreReclaimed(first.ref, first.currentRevision),
    { code: "READ_ONLY" },
  );
  assert.ok(swapped);
  assert.equal(await fs.readFile(manifest, "utf8"), before);
  assert.deepEqual(await fs.readFile(revisionFile), oldBytes);
  assert.deepEqual(await fs.readFile(imageFile), imageBytes);
});

test("restore checks the original archived bytes even when modified JSON is semantically identical", async (t) => {
  const { f, first, directory, revisionFile, plan } =
    await historyWithUniqueImage(t);
  const manifest = path.join(directory, "artifact.json");
  const before = await fs.readFile(manifest, "utf8");
  const archive = path.join(
    f.root,
    "scholar-sketch",
    "artifacts",
    "reclaimed",
    "2",
    first.ref.key,
    plan.planId,
    "revisions",
    first.currentRevision + ".json",
  );
  await fs.appendFile(archive, "\n");
  await assert.rejects(
    artifactService.restoreReclaimed(first.ref, first.currentRevision),
    { code: "INCOMPLETE_PACKAGE" },
  );
  assert.equal(await fs.readFile(manifest, "utf8"), before);
  await assert.rejects(fs.access(revisionFile));
});

test("validated chart points keep their IDs across revisions, feedback export and package import", async (t) => {
  const host = await setup(t);
  const chart: ChartBlock = {
    type: "chart",
    id: "results",
    chartType: "scatter",
    xLabel: "Dose",
    yLabel: "Effect",
    points: [
      { id: "low", label: "Low", x: -Number.MAX_VALUE, y: 4 },
      { id: "high", label: "High", x: Number.MAX_VALUE, y: 8 },
    ],
  };
  const options = { title: "Effect sizes", kind: "report" as const, source };
  const geometry = chartGeometry(chart);
  assert.deepEqual(
    geometry.points.map(({ x, y }) => [x, y]),
    [
      [0, 1],
      [1, 0],
    ],
  );
  assert.equal(geometry.xAt?.(0.5), 0);
  for (const malformed of [
    { ...chart, points: [{ id: "x", x: NaN, y: 1 }] },
    { ...chart, points: [{ id: "x", x: 1, y: Infinity }] },
    {
      ...chart,
      points: [
        { id: "same", x: 1, y: 2 },
        { id: "same", x: 2, y: 3 },
      ],
    },
    { ...chart, chartType: "bar" },
    { ...chart, svg: "<svg/>" },
  ]) {
    await assert.rejects(
      artifactApi.create({ ...options, content: { blocks: [malformed] } }),
      { code: "INVALID_ARGUMENT" },
    );
  }
  assert.equal(host.items.size, 0);
  const artifact = await artifactApi.create({
    ...options,
    content: { blocks: [chart] },
  });
  const anchor = {
    type: "point",
    blockId: "results",
    pointId: "high",
  } as const;
  const draft = {
    baseRevision: artifact.currentRevision,
    kind: "comment" as const,
    message: "Check the high dose.",
    anchor,
  };
  await assert.rejects(
    artifactService.saveDraft(artifact.ref, {
      ...draft,
      anchor: { ...anchor, pointId: "unused" },
    }),
    { code: "INVALID_ARGUMENT" },
  );
  const entry = await artifactService.saveDraft(artifact.ref, draft);
  await artifactService.submitFeedback(artifact.ref, entry.feedbackId);
  const next = await artifactApi.addRevision(artifact.ref, {
    expectedRevision: artifact.currentRevision,
    content: { blocks: [{ ...chart, points: [...chart.points].reverse() }] },
    source,
  });
  const [message] = (
    await mcpFeedback.list("chart-reader", {
      kind: "artifact",
      ref: artifact.ref,
    })
  ).messages;
  assert.equal(message.baseRevision, artifact.currentRevision);
  assert.deepEqual(message.anchor, anchor);
  assert.deepEqual(message.context, {
    blockType: "chart",
    chartType: "scatter",
    point: chart.points[1],
    text: `High · Dose: ${Number.MAX_VALUE} · Effect: 8`,
  });
  assert.equal(next.currentRevision !== artifact.currentRevision, true);

  const exported = path.join(host.root, "points.json");
  await artifactService.exportFeedback(
    artifact.ref,
    artifact.currentRevision,
    exported,
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(exported, "utf8")).feedback[0].anchor,
    anchor,
  );
  const revision = await artifactApi.getRevision(artifact.ref);
  const manifest = path.join(host.root, "portable-chart.json");
  await fs.writeFile(
    manifest,
    JSON.stringify({
      schemaVersion: 1,
      ...options,
      assets: [],
      content: revision.content,
    }),
  );
  const imported = await importArtifactPackage(manifest);
  assert.deepEqual(
    (await artifactApi.getRevision(imported.ref)).content,
    revision.content,
  );
});

test("live edit previews replay per writer, ignore stale snapshots and leave stored revisions untouched", async (t) => {
  const host = await setup(t);
  const saved = await artifactApi.create(report());
  const manifest = path.join(
    host.directory(host.items.get(saved.itemID)!),
    "artifact.json",
  );
  const original = await fs.readFile(manifest);
  t.after(clearArtifactEdits);
  const initial = {
    expectedRevision: saved.currentRevision,
    source,
    sequence: 1,
    blockId: "summary",
    text: "Study",
  };
  await artifactApi.previewRevision(saved.ref, initial);
  let latest: readonly ArtifactEditActivity[] = [];
  const stop = watchArtifactEdits(saved.ref, (activities) => {
    latest = activities;
  });
  t.after(stop);
  const localID = latest[0].id;
  assert.equal(latest[0].text, "Study");
  await artifactApi.previewRevision(saved.ref, {
    ...initial,
    sequence: 3,
    text: "Study findings",
  });
  await assert.rejects(
    artifactApi.previewRevision(saved.ref, { ...initial, sequence: 2 }),
    { code: "WRITE_CONFLICT" },
  );
  await artifactService.previewRevision(
    saved.ref,
    { ...initial, text: "Independent" },
    undefined,
    "other-grant",
  );
  assert.equal(latest.length, 2);
  assert.notEqual(latest[1].id, localID);
  clearMcpArtifactEdits("other-grant");
  assert.deepEqual(
    latest.map((a) => [a.id, a.text]),
    [[localID, "Study findings"]],
  );
  await artifactApi.previewRevision(saved.ref, {
    ...initial,
    sequence: 4,
    text: null,
  });
  await assert.rejects(
    artifactApi.previewRevision(saved.ref, { ...initial, sequence: 3 }),
    { code: "WRITE_CONFLICT" },
  );
  assert.deepEqual(latest, []);
  assert.deepEqual(await fs.readFile(manifest), original);
  assert.equal((await artifactApi.get(saved.ref)).revisionCount, 1);
});

test("ordinary revisions display their changed block, clear temporary edits after publish or failure, and do not affect other artifacts", async (t) => {
  await setup(t);
  const [saved, other] = await Promise.all([
    artifactApi.create(report()),
    artifactApi.create(report("Other")),
  ]);
  t.after(clearArtifactEdits);
  const options = {
    expectedRevision: saved.currentRevision,
    source,
    sequence: 1,
    text: "old draft",
  };
  await artifactApi.previewRevision(saved.ref, options);
  await artifactService.previewRevision(
    saved.ref,
    options,
    undefined,
    "editor-b",
  );
  await artifactApi.previewRevision(other.ref, {
    ...options,
    expectedRevision: other.currentRevision,
    text: "other",
  });
  const seen: (readonly ArtifactEditActivity[])[] = [];
  t.after(watchArtifactEdits(saved.ref, (edits) => seen.push(edits)));
  await assert.rejects(
    artifactApi.addRevision(saved.ref, {
      expectedRevision: saved.currentRevision,
      source,
      content: { blocks: [{ type: "bad" }] },
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.equal(seen.at(-1)?.length, 1);
  await assert.rejects(artifactApi.previewRevision(saved.ref, options), {
    code: "WRITE_CONFLICT",
  });
  await artifactApi.previewRevision(saved.ref, {
    ...options,
    sequence: 2,
    text: "Corrected draft",
  });
  const content = {
    blocks: [{ type: "markdown", id: "summary", markdown: "Observed change" }],
  };
  const committed = await artifactApi.addRevision(saved.ref, {
    expectedRevision: saved.currentRevision,
    source,
    content,
  });
  assert.ok(
    seen.some((edits) =>
      edits.some(
        (edit) =>
          edit.phase === "saving" &&
          edit.text === "Observed change" &&
          edit.blockId === "summary",
      ),
    ),
  );
  assert.deepEqual(seen.at(-1), []);
  const reopened = await artifactApi.getRevision(
    saved.ref,
    committed.currentRevision,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(reopened.content)), content);
  let retained = "";
  t.after(
    watchArtifactEdits(other.ref, (edits) => {
      retained = edits[0]?.text ?? "";
    }),
  );
  assert.equal(retained, "other");
});

test("a delayed preview cannot replace the saving passage while an artifact revision is being written", async (t) => {
  await setup(t);
  const saved = await artifactApi.create(report());
  const base = { expectedRevision: saved.currentRevision, source };
  const content = {
    blocks: [{ type: "markdown", id: "summary", markdown: "Final passage" }],
  };
  let visible: readonly ArtifactEditActivity[] = [];
  t.after(clearArtifactEdits);
  t.after(
    watchArtifactEdits(saved.ref, (edits) => {
      visible = edits;
    }),
  );
  await artifactApi.previewRevision(saved.ref, {
    ...base,
    sequence: 1,
    text: "Draft",
  });

  const writing = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const write = IOUtils.write;
  t.mock.method(IOUtils, "write", async (...args: Parameters<typeof write>) => {
    writing.resolve();
    await resume.promise;
    return write(...args);
  });
  const saving = artifactApi.addRevision(saved.ref, { ...base, content });
  try {
    await Promise.race([
      writing.promise,
      saving.then(() => assert.fail("write did not pause")),
    ]);
    await artifactApi.previewRevision(saved.ref, {
      ...base,
      sequence: 2,
      text: "Delayed draft",
    });
    assert.deepEqual(
      visible.map((edit) => [edit.phase, edit.text]),
      [["saving", "Final passage"]],
    );
  } finally {
    resume.resolve();
    await saving;
  }
  assert.deepEqual(visible, []);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify((await artifactApi.getRevision(saved.ref)).content),
    ),
    content,
  );
});

test("abandoned previews expire, and a preview still reading on unload cannot recreate its activity", async (t) => {
  await setup(t);
  const saved = await artifactApi.create(report());
  t.after(clearArtifactEdits);
  const preview = {
    expectedRevision: saved.currentRevision,
    source,
    sequence: 1,
    text: "partial",
  };
  let latest: readonly ArtifactEditActivity[] = [];
  t.after(
    watchArtifactEdits(saved.ref, (edits) => {
      latest = edits;
    }),
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await artifactApi.previewRevision(saved.ref, preview);
  assert.equal(latest.length, 1);
  t.mock.timers.tick(120_000);
  assert.deepEqual(latest, []);
  await assert.rejects(
    artifactApi.previewRevision(saved.ref, { ...preview, sequence: 2 }),
    { code: "WRITE_CONFLICT" },
  );
  const pending = artifactApi.previewRevision(saved.ref, preview);
  clearArtifactEdits();
  await assert.rejects(pending, { code: "INVALID_STATE" });
  t.after(
    watchArtifactEdits(saved.ref, (edits) => {
      latest = edits;
    }),
  );
  assert.deepEqual(latest, []);
});

test("a group becoming read-only preserves direct and MCP previews on revision refusal and allows withdrawal", async (t) => {
  const host = await setup(t);
  const saved = await artifactApi.create({ ...report(), libraryID: 2 });
  t.after(clearArtifactEdits);
  const initial = {
    expectedRevision: saved.currentRevision,
    source,
    text: "work in progress",
    sequence: 1,
  };
  const peer = { ...initial, source: { ...source, sessionId: "peer" } };
  const target = { kind: "artifact", ref: saved.ref } as const;
  const call = (name: string, args: Record<string, unknown>) =>
    dispatchMcp(
      { id: "peer-grant", name: "Peer", targets: [target], scopes: ["write"] },
      {
        operation: "tool",
        name,
        arguments: { uri: targetURI(target), ...args },
      },
      () => {},
    );
  await artifactApi.previewRevision(saved.ref, initial);
  await call("artifact_preview", peer);
  const seen: (readonly ArtifactEditActivity[])[] = [];
  t.after(watchArtifactEdits(saved.ref, (edits) => seen.push(edits)));
  const previews = seen[0];
  assert.deepEqual(
    previews.map((edit) => edit.sessionId),
    [source.sessionId, "peer"],
  );
  host.setGroupEditable(false);
  const revision = {
    expectedRevision: saved.currentRevision,
    source,
    content: report().content,
  };
  await assert.rejects(artifactApi.addRevision(saved.ref, revision), {
    code: "READ_ONLY",
  });
  await assert.rejects(
    call("artifact_revise", { ...revision, source: peer.source }),
    { code: "READ_ONLY" },
  );
  for (const edits of seen) assert.deepEqual(edits, previews);
  await assert.rejects(call("artifact_preview", { ...peer, sequence: 2 }), {
    code: "READ_ONLY",
  });
  await call("artifact_preview", {
    ...peer,
    sequence: 2,
    text: null,
  });
  assert.deepEqual(seen.at(-1), [previews[0]]);
  assert.equal(
    (await artifactApi.get(saved.ref)).currentRevision,
    saved.currentRevision,
  );
});

test("external manifest replacement withdraws the stale edit without dropping a concurrent preview on the new revision", async (t) => {
  const host = await setup(t);
  t.after(clearArtifactEdits);
  const original = await artifactApi.create(report());
  const pathToManifest = path.join(
    host.directory(host.items.get(original.itemID)!),
    "artifact.json",
  );
  const oldManifest = await fs.readFile(pathToManifest);
  const remote = await artifactApi.addRevision(original.ref, {
    expectedRevision: original.currentRevision,
    source,
    content: {
      blocks: [
        { id: "summary", type: "markdown", markdown: "Synced revision" },
      ],
    },
  });
  const newManifest = await fs.readFile(pathToManifest);
  await fs.writeFile(pathToManifest, oldManifest);
  const preview = {
    source,
    expectedRevision: original.currentRevision,
    sequence: 1,
    text: "Original draft",
  };
  await artifactApi.previewRevision(original.ref, preview);
  const next = {
    ...preview,
    expectedRevision: remote.currentRevision,
    text: "Synced draft",
  };
  const read = IOUtils.read.bind(IOUtils);
  const entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  let intercepted = false;
  t.mock.method(
    IOUtils,
    "read",
    async (filename: string, options?: Parameters<typeof IOUtils.read>[1]) => {
      const bytes = await read(filename, options);
      if (filename === pathToManifest && !intercepted) {
        intercepted = true;
        entered.resolve();
        await resume.promise;
      }
      return bytes;
    },
  );
  // This request sees old bytes, but the same editor's higher sequence on
  // the new base arrives before those bytes reach the validation boundary.
  const late = artifactApi.previewRevision(original.ref, next);
  await Promise.race([
    entered.promise,
    late.then(() => assert.fail("manifest read did not pause")),
  ]);
  try {
    await fs.writeFile(pathToManifest, newManifest);
    await artifactApi.previewRevision(original.ref, next);
    await artifactApi.previewRevision(original.ref, {
      ...next,
      sequence: 2,
      text: "Current draft",
    });
    await assert.rejects(
      artifactApi.previewRevision(original.ref, {
        ...preview,
        sequence: 2,
        text: null,
      }),
      { code: "WRITE_CONFLICT", currentRevision: remote.currentRevision },
    );
  } finally {
    resume.resolve();
  }
  await assert.rejects(late, { code: "WRITE_CONFLICT" });
  let edits: readonly ArtifactEditActivity[] = [];
  t.after(
    watchArtifactEdits(original.ref, (list) => {
      edits = list;
    }),
  );
  assert.deepEqual(
    edits.map((edit) => [edit.expectedRevision, edit.text]),
    [[remote.currentRevision, "Current draft"]],
  );
});
