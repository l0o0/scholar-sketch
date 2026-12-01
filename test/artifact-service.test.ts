import assert from "node:assert/strict";
import { lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { artifactApi } from "../src/modules/artifacts/api.ts";
import { artifactService } from "../src/modules/artifacts/service.ts";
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
      File: {
        getContentsAsync: (target: string) => fs.readFile(target, "utf8"),
        pathToFile: (target: string) => ({
          isSymlink() {
            try {
              return lstatSync(target).isSymbolicLink();
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === "ENOENT")
                return false;
              throw error;
            }
          },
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
  await assert.rejects(
    artifactService.exportAsset(archival.ref, "original", exported),
    {
      code: "OPERATION_FAILED",
    },
  );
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

test("sync marking and manifest write failures preserve the old revision and its resources", async (t) => {
  const host = await setup(t);
  const input = report();
  const created = await artifactApi.create(input);
  const folder = host.directory(host.items.get(created.itemID)!);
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
  host.failUpload(true);
  await assert.rejects(artifactApi.addRevision(created.ref, update), {
    code: "OPERATION_FAILED",
  });
  host.failUpload(false);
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
  const next = await artifactApi.addRevision(created.ref, update);
  assert.equal(next.revisionCount, 2);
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
