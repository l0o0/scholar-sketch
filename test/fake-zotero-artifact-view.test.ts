import assert from "node:assert/strict";
import { posix as path } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { createFakeZotero } from "@zotero-plugin/fake-zotero";
import { Window } from "happy-dom";
import {
  registerArtifactMenus,
  unregisterArtifactMenus,
} from "../src/modules/artifacts/menu";
import { artifactApi } from "../src/modules/artifacts/api";
import { clearArtifactEdits } from "../src/modules/artifacts/edit-activity";
import {
  ARTIFACT_MIME_TYPE,
  digestJSON,
  prepareAssets,
  writeJSON,
  writeRevisionPackage,
} from "../src/modules/artifacts/repository";
import {
  parseBody,
  parseSource,
  type AssetInput,
  type ArtifactKind,
  type StoredRevision,
} from "../src/modules/artifacts/schema";
import { getString } from "../src/utils/locale";
import { artifactService } from "../src/modules/artifacts/service";
import { openArtifactAttachment } from "../src/modules/artifacts/open";
import {
  artifactTabSave,
  closeArtifactViews,
  openArtifactView,
  registerArtifactTabHooks,
} from "../src/modules/artifacts/view";
const source = parseSource({
  agent: "Study assistant",
  sessionId: "screening",
  at: "2026-12-01T12:00:00.000Z",
});

const picture: AssetInput = {
  id: "chart",
  mimeType: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBi0AAAAASUVORK5CYII=",
};

function substitute(t: TestContext, globals: Record<string, unknown>) {
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

async function openFixture(t: TestContext) {
  const window = new Window({
    settings: { disableJavaScriptEvaluation: true },
  });
  const fixture = createFakeZotero({
    items: [
      {
        id: 20,
        key: "ART00001",
        itemType: "attachment",
        attachmentLinkMode: 0,
        attachmentContentType: ARTIFACT_MIME_TYPE,
      },
    ],
  });
  const fake = fixture.Zotero;
  const pane = fake.getMainWindow().ZoteroPane;
  const fakeItem = fake.Items.get(20);
  assert.ok(fakeItem);
  const directory = "/profile/storage/ART00001";
  const manifestPath = path.join(directory, "artifact.json");
  const item = Object.assign(fakeItem, {
    loadDataType: async () => undefined,
    getFilePathAsync: async () => manifestPath,
    isStoredFileAttachment: () => true,
    isEditable: () => true,
    attachmentSyncState: 2,
  }) as unknown as Zotero.Item;

  const fileMap = new Map<
    string,
    { bytes: Uint8Array; lastModified: number }
  >();
  const directories = new Set(["/profile", "/profile/storage", directory]);
  const read = (target: string) => {
    const entry = fileMap.get(target);
    if (!entry) throw Error("Missing file");
    return entry;
  };
  const write = (target: string, bytes: Uint8Array) => {
    fileMap.set(target, { bytes, lastModified: Date.now() });
  };
  const exists = (target: string) =>
    fileMap.has(target) || directories.has(target);
  let temporarySequence = 0;
  const io = {
    createUniqueFile: async (parent: string, prefix: string) => {
      const target = path.join(parent, `${prefix}-${++temporarySequence}`);
      write(target, new Uint8Array());
      return target;
    },
    createUniqueDirectory: async (parent: string, prefix: string) => {
      const target = path.join(parent, `${prefix}-${++temporarySequence}`);
      directories.add(target);
      return target;
    },
    exists: async (target: string) => exists(target),
    stat: async (target: string) => {
      if (directories.has(target)) return { type: "directory" };
      const { bytes, lastModified } = read(target);
      return { type: "regular", size: bytes.length, lastModified };
    },
    read: async (target: string, { maxBytes }: { maxBytes: number }) =>
      read(target).bytes.slice(0, maxBytes),
    readUTF8: async (target: string) =>
      new TextDecoder().decode(read(target).bytes),
    write: async (
      target: string,
      bytes: Uint8Array,
      opts?: { mode?: string },
    ) => {
      if (opts?.mode === "create" && fileMap.has(target))
        throw Error("File exists");
      write(target, bytes);
    },
    writeUTF8: async (target: string, content: string) =>
      write(target, new TextEncoder().encode(content)),
    move: async (from: string, to: string, opts: { noOverwrite: boolean }) => {
      if (opts.noOverwrite && fileMap.has(to)) throw Error("File exists");
      write(to, read(from).bytes);
      fileMap.delete(from);
    },
    makeDirectory: async (target: string) => {
      directories.add(target);
    },
    setModificationTime: async (target: string, lastModified: number) => {
      read(target).lastModified = lastModified;
    },
    getChildren: async (target: string) =>
      [...fileMap.keys()].filter((file) => path.dirname(file) === target),
    remove: async (target: string) => {
      directories.delete(target);
      fileMap.delete(target);
    },
  };
  type TabRecord = {
    type: string;
    title: string;
    data?: { itemID: number; artifactRevision?: string };
  };
  const tabEntries = new Map<
    string,
    TabRecord & {
      container: HTMLElement;
      onClose: () => void;
    }
  >();
  let tabID = 0;
  const tabs = {
    tabHooks: {
      refocus: {} as Record<string, (tab: { id: string }) => Promise<void>>,
      undoClose: {} as Record<
        string,
        (tab: TabRecord, index: number) => Promise<boolean>
      >,
    },
    order: ["library"],
    closed: [] as Array<TabRecord & { index: number }>,
    selectedID: "library",
    add(options: TabRecord & { index?: number; onClose: () => void }) {
      const id = `test-artifact-${++tabID}`;
      const container = window.document.createElement("div");
      window.document.body.append(container);
      this.order.splice(options.index ?? this.order.length, 0, id);
      tabEntries.set(id, {
        ...options,
        container: container as unknown as HTMLElement,
      });
      return { id, container };
    },
    rename() {},
    select(id: string) {
      this.selectedID = id;
    },
    close(id: string, options?: { skipHistory?: boolean }) {
      const tab = tabEntries.get(id);
      if (!tab) return;
      const index = this.order.indexOf(id);
      this.order.splice(index, 1);
      if (this.selectedID === id) this.selectedID = "library";
      tab.container.remove();
      tabEntries.delete(id);
      tab.onClose();
      if (!options?.skipHistory) {
        this.closed.push({
          type: tab.type,
          title: tab.title,
          data: tab.data,
          index,
        });
      }
    },
  };
  const win = Object.assign(window, {
    ZoteroPane: pane,
    Zotero_Tabs: tabs,
  }) as unknown as _ZoteroTypes.MainWindow;
  const messages: string[] = [];
  let saveDestination: string | null = null;
  substitute(t, {
    IOUtils: io,
    PathUtils: {
      join: path.join,
      parent: path.dirname,
      filename: path.basename,
    },
    Zotero: {
      ...fake,
      getMainWindow: () => win,
      DataDirectory: { dir: "/profile" },
      Items: {
        ...fake.Items,
        getAsync: async (id: number) => fake.Items.get(id),
        getByLibraryAndKeyAsync: async (libraryID: number, key: string) =>
          fake.Items.getByLibraryAndKey(libraryID, key),
      },
      File: {
        getContentsAsync: io.readUTF8,
        pathToFile: (target: string) => ({
          isSymlink: () => false,
          exists: () => exists(target),
        }),
      },
      Attachments: {
        LINK_MODE_IMPORTED_FILE: 0,
        getStorageDirectory: () => ({ path: directory }),
      },
      Libraries: {
        ...fake.Libraries,
        get: (id: number) => ({
          ...fake.Libraries.get(id),
          editable: true,
          filesEditable: true,
        }),
      },
      logError: (error: Error) => {
        throw error;
      },
    },
    ztoolkit: {
      log: (...parts: unknown[]) => messages.push(parts.map(String).join(" ")),
      FilePicker: class {
        async open() {
          return saveDestination;
        }
      },
      ProgressWindow: class {
        createLine({ text }: { text: string }) {
          messages.push(text);
          return this;
        }
        show() {
          return this;
        }
      },
    },
    addon: {
      data: { config: { addonName: "Scholar Sketch", addonRef: "bamboo" } },
    },
  });

  t.after(async () => {
    await closeArtifactViews();
    await window.close();
  });
  const unregisterTabHooks = registerArtifactTabHooks(win);
  t.after(unregisterTabHooks);
  return {
    win,
    tabs,
    item,
    manifestPath,
    messages,
    unregisterTabHooks,
    selectSaveDestination(path: string) {
      saveDestination = path;
    },
    output(path: string) {
      const entry = fileMap.get(path);
      return entry && new TextDecoder().decode(entry.bytes);
    },
    get reader() {
      const tab = tabEntries.get(tabs.selectedID);
      assert.ok(tab);
      return tab.container;
    },
    async seed(
      kind: ArtifactKind,
      content: unknown,
      inputs: AssetInput[] = [],
    ) {
      const prepared = await prepareAssets(inputs);
      const assets = prepared.map((asset) => asset.descriptor);
      const body = {
        ...parseBody(kind, content, assets),
        createdAt: source.at,
        source,
        assets,
      };
      const revisionId = await digestJSON(body);
      const revision: StoredRevision = { ...body, revisionId };
      await writeRevisionPackage(directory, revision, prepared);
      await writeJSON(manifestPath, {
        schemaVersion: 1,
        title: "Research synthesis",
        kind,
        revisions: [revisionId],
        currentRevision: revisionId,
      });
      return revisionId;
    },
  };
}

function imageContent(version = 2.9) {
  return { assetId: picture.id, caption: `Effect size ${version}` };
}

function click(root: HTMLElement, id: string) {
  const target = Array.from(root.querySelectorAll("button")).find(
    (node) => node.textContent === id || node.getAttribute("aria-label") === id,
  );
  assert.ok(target, id);
  target.click();
  return target;
}

async function waitFor(check: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 3_000;
  do {
    if (await check()) return;
    await delay(5);
  } while (performance.now() < deadline);
  assert.fail("Timed out waiting for the Zotero reader interaction");
}

function input(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value;
  const Event = el.ownerDocument.defaultView!.Event;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

test("revision history groups interleaved revisions by source session and selects the chosen revision", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const followUp = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: imageContent(3.5),
    source: { ...source, sessionId: "follow-up" },
  });
  const latest = await artifactApi.addRevision(host.item.id, {
    expectedRevision: followUp.currentRevision,
    content: imageContent(4.5),
    source,
  });
  await openArtifactView(host.item.id, { win: host.win, revisionId: first });
  const select = host.reader.querySelector("header select");
  assert.ok(select);
  await waitFor(() => select.options.length === 3);
  const groups = Array.from(select.querySelectorAll(":scope > optgroup"));
  assert.deepEqual(
    groups.map((group) =>
      Array.from(group.querySelectorAll("option"), (option) => option.value),
    ),
    [[latest.currentRevision, first], [followUp.currentRevision]],
  );
  assert.equal(select.value, first);
  select.value = followUp.currentRevision;
  const Event = select.ownerDocument.defaultView!.Event;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor(() => select.value === followUp.currentRevision);
  assert.match(
    host.reader.querySelector("figcaption")?.textContent ?? "",
    /3\.5/,
  );
});

test("live Agent passages update in place while feedback and historical revisions retain their saved content", async (t) => {
  t.after(clearArtifactEdits);
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const { ref, currentRevision } = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: imageContent(3.5),
    source,
  });
  const preview = (sequence: number, text: string | null, writer = source) =>
    artifactApi.previewRevision(ref, {
      source: writer,
      expectedRevision: currentRevision,
      sequence,
      text,
    });
  await preview(1, "Evidence");
  await openArtifactView(host.item.id, { win: host.win });
  const reader = host.reader;
  const excerpt = reader.querySelector(".sketch-artifact-edit-preview p")!;
  assert.equal(excerpt.textContent, "Evidence");
  const indicator = reader.querySelector(
    ".sketch-artifact-edit-status button",
  )!;
  assert.equal(
    indicator.textContent,
    getString("artifact-edit-writing", { args: { agent: source.agent } }),
  );
  click(reader, "bamboo-artifact-feedback");
  click(reader, "bamboo-artifact-feedback-add");
  await waitFor(() => reader.querySelector("textarea") !== null);
  const composer = reader.querySelector("textarea")!;
  composer.focus();
  input(composer, "Check this against the original");
  const originalNode = excerpt.firstChild;
  await preview(2, "Evidence <script>plain text</script>");
  assert.equal(excerpt.textContent, "Evidence <script>plain text</script>");
  assert.equal(excerpt.firstChild, originalNode);
  assert.equal(excerpt.querySelector("script"), null);
  assert.equal(reader.ownerDocument.activeElement, composer);
  assert.equal(composer.value, "Check this against the original");
  assert.equal((await artifactApi.get(ref)).currentRevision, currentRevision);
  const second = { ...source, agent: "Data reviewer", sessionId: "data" };
  await preview(1, "Updated sample sizes", second);
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-status button").length,
    2,
  );
  assert.deepEqual(
    Array.from(
      reader.querySelectorAll(".sketch-artifact-edit-unanchored p"),
      (node) => node.textContent,
    ),
    ["Evidence <script>plain text</script>", "Updated sample sizes"],
  );

  await openArtifactView(ref, { win: host.win, revisionId: first });
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-status button:disabled")
      .length,
    2,
  );
  assert.match(reader.querySelector("figcaption")?.textContent ?? "", /2\.9/);
  await openArtifactView(ref, { win: host.win, revisionId: currentRevision });
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-preview").length,
    2,
  );
  await preview(2, null, second);
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-unanchored p").length,
    1,
  );

  const published = await artifactApi.addRevision(ref, {
    expectedRevision: currentRevision,
    content: imageContent(4.5),
    source,
  });
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
  assert.equal(
    reader.querySelector(".sketch-artifact-edit-status button"),
    null,
  );
  assert.match(reader.querySelector("figcaption")?.textContent ?? "", /3\.5/);
  click(reader, "bamboo-artifact-new-revision");
  await waitFor(
    () =>
      reader.querySelector("header select")?.value ===
      published.currentRevision,
  );
  assert.match(reader.querySelector("figcaption")?.textContent ?? "", /4\.5/);
});

test("refocusing after an external revision replaces outdated Agent status with activity for the latest revision", async (t) => {
  t.after(clearArtifactEdits);
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const tab = await openArtifactView(host.item.id, { win: host.win });
  assert.ok(tab);
  const reader = host.reader;
  const preview = (expectedRevision: string, text: string) =>
    artifactApi.previewRevision(host.item.id, {
      source,
      expectedRevision,
      text,
      sequence: 1,
    });
  await preview(first, "Earlier work");
  const status = ".sketch-artifact-edit-status button";
  assert.equal(reader.querySelector(status)?.disabled, false);

  // A synced package replaces the manifest without publishing through the local service.
  const external = await host.seed("image", imageContent(4.5), [picture]);
  await host.tabs.tabHooks.refocus.artifact({ id: tab });
  await waitFor(() =>
    Array.from(reader.querySelectorAll("header select option")).some(
      (option) => option.value === external,
    ),
  );
  assert.equal(reader.querySelectorAll(status).length, 0);
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
  await preview(external, "Current work");
  assert.equal(reader.querySelectorAll(status).length, 1);
  assert.equal(reader.querySelector(status)?.disabled, true);
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
});

test("the image attachment opens in a Zotero tab and feedback locates the selected region", async (t) => {
  const host = await openFixture(t);
  const revision = await host.seed("image", imageContent(), [picture]);
  assert.equal(await openArtifactAttachment(host.item, host.win), true);
  const reader = host.reader;
  await waitFor(
    () => reader.querySelector('img[src^="data:image/png;"]') !== null,
  );
  click(reader, "bamboo-artifact-region");
  const fields = reader.querySelectorAll<HTMLInputElement>(
    'figure input[type="number"]',
  );
  const region = ["12.8", "12.8", "51.2", "51.2"];
  fields.forEach((field, index) => input(field, region[index]));
  click(reader, "bamboo-artifact-region-use");
  await waitFor(() => !!reader.querySelector("textarea"));
  input(reader.querySelector("textarea")!, "Check this region");
  click(reader, "bamboo-artifact-feedback-submit");
  await waitFor(
    async () => (await artifactApi.feedback.list(host.item.id)).length === 1,
  );
  const [entry] = await artifactApi.feedback.list(host.item.id);
  assert.equal(entry.baseRevision, revision);
  assert.deepEqual(entry.anchor, {
    type: "region",
    x: 0.128,
    y: 0.128,
    width: 0.512,
    height: 0.512,
  });
  await waitFor(
    () => !!reader.querySelector(".sketch-artifact-feedback-list button"),
  );
  click(reader, "bamboo-artifact-feedback-locate");
  assert.equal(
    host.win.document.activeElement,
    reader.querySelector(".sketch-artifact-image-frame"),
  );
});

test("a file artifact opens with its CSV preview", async (t) => {
  const host = await openFixture(t);
  const asset: AssetInput = {
    id: "data",
    mimeType: "text/csv",
    base64: btoa("Name,Value\nSample,42"),
  };
  await host.seed("file", { assetId: asset.id }, [asset]);
  assert.equal(await openArtifactAttachment(host.item, host.win), true);
  await waitFor(() => !!host.reader.querySelector("tbody tr"));
  assert.deepEqual(
    Array.from(
      host.reader.querySelectorAll("tbody td"),
      (cell) => cell.textContent,
    ),
    ["Sample", "42"],
  );
});

test("opening a retired report leaves its manifest intact and shows the unsupported format message", async (t) => {
  const host = await openFixture(t);
  const revisionId = "e".repeat(64);
  await writeJSON(host.manifestPath, {
    schemaVersion: 1,
    title: "Previous report",
    kind: "report",
    revisions: [revisionId],
    currentRevision: revisionId,
  });
  const before = host.output(host.manifestPath);
  assert.equal(await openArtifactAttachment(host.item, host.win), true);
  assert.deepEqual(host.tabs.order, ["library"]);
  assert.equal(host.output(host.manifestPath), before);
  assert.ok(host.messages.includes(getString("artifact-unsupported")));
});

test("exports only submitted feedback for the revision open in the reader", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const { ref } = await artifactService.get(host.item.id);
  async function feedback(
    baseRevision: string,
    message: string,
    submitted: boolean,
  ) {
    const entry = await artifactService.saveDraft(ref, {
      baseRevision,
      anchor: { type: "artifact" },
      kind: "comment",
      message,
    });
    return submitted
      ? await artifactService.submitFeedback(ref, entry.feedbackId)
      : entry;
  }
  const selected = await feedback(
    first,
    "Comment on the selected revision",
    true,
  );
  await feedback(first, "Private draft on the selected revision", false);
  const next = await artifactApi.addRevision(ref, {
    expectedRevision: first,
    content: imageContent(3.7),
    source: { ...source, at: "2026-12-01T15:00:00.000Z" },
  });
  await feedback(next.currentRevision, "Submitted for another revision", true);
  const response = await artifactApi.feedback.reply(ref, selected.feedbackId, {
    expectedRevision: next.currentRevision,
    suggestedRevision: next.currentRevision,
    source,
    message: "Addressed in the next revision",
  });
  await artifactService.resolveFeedback(ref, response.feedbackId);

  await openArtifactView(ref, { win: host.win, revisionId: first });
  click(host.reader, "bamboo-artifact-feedback");
  const destination = "/profile/feedback-export.json";
  host.selectSaveDestination(destination);
  click(host.reader, "bamboo-artifact-feedback-export");
  await waitFor(() => host.output(destination) !== undefined);
  const json = host.output(destination)!;
  assert.doesNotMatch(json, /Private draft|Submitted for another revision/);
  const exported = JSON.parse(json);
  assert.equal(exported.schemaVersion, 1);
  assert.deepEqual(exported.target, ref);
  assert.equal(exported.revisionId, first);
  assert.equal(exported.feedback.length, 1);
  const [entry] = exported.feedback;
  assert.equal(entry.feedbackId, selected.feedbackId);
  assert.equal(entry.message, "Comment on the selected revision");
  assert.equal(entry.state, "resolved");
  assert.equal(entry.replies[0].message, "Addressed in the next revision");
  click(host.reader, "bamboo-artifact-feedback-export");
  await waitFor(
    () =>
      host.reader.textContent?.includes(
        "bamboo-artifact-feedback-export-exists",
      ) === true,
  );
  assert.equal(host.output(destination), json);
});

test("submitting while a revision switch is saving publishes the latest edit", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const subject = await artifactService.get(host.item.id);
  await openArtifactView(subject.ref, { win: host.win });
  const reader = host.reader;
  click(reader, "bamboo-artifact-feedback");
  click(reader, "bamboo-artifact-feedback-add");
  await waitFor(() => !!reader.querySelector("textarea"));
  const composer = reader.querySelector("textarea")!;
  input(composer, "First wording");
  await artifactApi.addRevision(subject.ref, {
    expectedRevision: first,
    content: imageContent(3.5),
    source,
  });
  const save = artifactService.saveDraft;
  let release!: () => void;
  const writing = new Promise<void>((resolve) => {
    release = resolve;
  });
  const delayed = t.mock.method(
    artifactService,
    "saveDraft",
    async (...args: Parameters<typeof save>) => {
      await writing;
      return save(...args);
    },
  );
  click(reader, "bamboo-artifact-new-revision");
  await waitFor(() => delayed.mock.callCount() === 1);
  input(composer, "Final wording");
  click(reader, "bamboo-artifact-feedback-submit");
  release();
  await waitFor(
    async () => (await artifactApi.feedback.list(subject.ref)).length === 1,
  );
  const [entry] = await artifactApi.feedback.list(subject.ref);
  assert.equal(entry.message, "Final wording");
  assert.equal(entry.baseRevision, first);
});

test("native undo-close reopens the artifact's selected revision at its former index", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  const followUp = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: imageContent(3.5),
    source,
  });
  const original = await openArtifactView(host.item.id, {
    win: host.win,
    revisionId: first,
  });
  assert.ok(original);
  assert.equal(
    await openArtifactView(host.item.id, {
      win: host.win,
      revisionId: followUp.currentRevision,
    }),
    original,
  );
  const permanentReader = host.tabs.add({
    type: "reader",
    title: "PDF",
    onClose() {},
  });
  const latest = await artifactApi.addRevision(host.item.id, {
    expectedRevision: followUp.currentRevision,
    content: imageContent(4.5),
    source,
  });
  host.tabs.close(original);

  const closed = host.tabs.closed.pop();
  assert.ok(closed);
  assert.equal(closed.index, 1);
  assert.deepEqual(closed.data, {
    itemID: host.item.id,
    artifactRevision: followUp.currentRevision,
  });
  const replacement = await openArtifactView(host.item.id, { win: host.win });
  assert.ok(replacement);
  assert.equal(
    host.reader.querySelector("header select")?.value,
    latest.currentRevision,
  );
  host.tabs.select(permanentReader.id);

  const undoClose = host.tabs.tabHooks.undoClose[closed.type];
  assert.ok(undoClose);
  assert.equal(await undoClose(closed, closed.index), true);
  // The host picks the final focus target only after all reopened tabs mount.
  assert.equal(host.tabs.selectedID, permanentReader.id);
  const reopened = host.tabs.order[closed.index];
  assert.notEqual(reopened, original);
  assert.notEqual(reopened, replacement);
  assert.deepEqual(host.tabs.order, ["library", reopened, permanentReader.id]);
  host.tabs.select(reopened);
  assert.equal(
    host.reader.querySelector("header select")?.value,
    followUp.currentRevision,
  );
  assert.match(
    host.reader.querySelector("figcaption")?.textContent ?? "",
    /3\.5/,
  );

  await closeArtifactViews(host.win);
  assert.deepEqual(host.tabs.closed, []);
  host.unregisterTabHooks();
  assert.equal(host.tabs.tabHooks.undoClose.artifact, undefined);
  assert.equal(await undoClose(closed, closed.index), false);
});

test("workspace restoration falls back to the current image when the remembered revision is gone", async (t) => {
  const host = await openFixture(t);
  const head = await host.seed("image", imageContent(), [picture]);
  const gone = "e".repeat(64);
  await assert.rejects(
    openArtifactView(host.item.id, { win: host.win, revisionId: gone }),
    { code: "REVISION_NOT_FOUND" },
  );
  const tab = await openArtifactView(host.item.id, {
    win: host.win,
    revisionId: gone,
    workspaceRestore: true,
  });
  assert.ok(tab);
  assert.equal(host.reader.querySelector("header select")?.value, head);
});

test("background workspace restoration leaves an image in another window open", async (t) => {
  const first = await openFixture(t);
  await first.seed("image", imageContent(), [picture]);
  const tab = await openArtifactView(first.item.id, { win: first.win });
  assert.ok(tab);
  const reader = first.reader;

  const second = await openFixture(t);
  await second.seed("image", imageContent(5), [picture]);
  assert.equal(
    await openArtifactView(second.item.id, {
      win: second.win,
      workspaceRestore: true,
      select: false,
    }),
    undefined,
  );
  assert.equal(first.tabs.selectedID, tab);
  assert.equal(first.reader, reader);
  assert.equal(reader.isConnected, true);
  assert.deepEqual(second.tabs.order, ["library"]);
});

for (const restoreFirst of [false, true]) {
  test(`an interactive open takes precedence when ${restoreFirst ? "restoration" : "the user open"} is still loading`, async (t) => {
    const host = await openFixture(t);
    await host.seed("image", imageContent(), [picture]);
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const original = artifactService.getRevision;
    let delayed = false;
    t.mock.method(
      artifactService,
      "getRevision",
      async (...args: Parameters<typeof original>) => {
        if (!delayed) {
          delayed = true;
          started.resolve();
          await resume.promise;
        }
        return original(...args);
      },
    );

    const user = { win: host.win };
    const workspace = { win: host.win, workspaceRestore: true, select: false };
    const first = openArtifactView(
      host.item.id,
      restoreFirst ? workspace : user,
    );
    try {
      await started.promise;
      assert.deepEqual(host.tabs.order, ["library"]);
      const next = await openArtifactView(
        host.item.id,
        restoreFirst ? user : workspace,
      );
      if (restoreFirst) {
        assert.ok(next);
        assert.equal(host.tabs.selectedID, next);
      } else {
        assert.equal(next, undefined);
        assert.deepEqual(host.tabs.order, ["library"]);
      }
      resume.resolve();
      const result = await first;
      if (restoreFirst) assert.equal(result, undefined);
      else assert.equal(result, host.tabs.selectedID);
      assert.equal(host.tabs.order.length, 2);
      assert.ok(host.reader.querySelector(".sketch-artifact"));
    } finally {
      resume.resolve();
      await first;
    }
  });
}

test("native tab close saves a private draft and returning to the canvas reuses its existing selection callback", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("image", imageContent(), [picture]);
  let returned = 0;
  const tab = await openArtifactView(host.item.id, {
    win: host.win,
    returnToCanvas: () => {
      returned++;
      return true;
    },
  });
  assert.ok(tab);
  click(host.reader, "bamboo-artifact-feedback");
  click(host.reader, "bamboo-artifact-feedback-add");
  await waitFor(() => host.reader.querySelector("textarea") !== null);
  input(host.reader.querySelector("textarea")!, "A private draft");
  host.tabs.close(tab);
  await closeArtifactViews(host.win);
  const summary = await artifactService.get(host.item.id);
  const [draft] = await artifactService.listFeedback(summary.ref);
  assert.equal(draft?.baseRevision, first);
  assert.equal(draft?.message, "A private draft");
  assert.deepEqual(await artifactApi.feedback.list(summary.ref), []);

  assert.ok(
    await openArtifactView(summary.ref, {
      win: host.win,
      returnToCanvas: () => {
        returned++;
        return true;
      },
    }),
  );
  click(host.reader, "bamboo-artifact-return");
  await waitFor(
    () =>
      returned === 1 && !host.win.document.querySelector(".sketch-artifact"),
  );
  assert.equal(host.win.document.querySelector(".sketch-artifact"), null);
  assert.equal(host.messages.length, 0, host.messages.join("\n"));
});

test("a failed draft write keeps the same editor available to retry closing", async (t) => {
  const host = await openFixture(t);
  await host.seed("image", imageContent(), [picture]);
  let returned = false;
  const tab = await openArtifactView(host.item.id, {
    win: host.win,
    returnToCanvas: () => {
      returned = true;
      return true;
    },
  });
  assert.ok(tab);
  const reader = host.reader;
  click(reader, "bamboo-artifact-feedback");
  click(reader, "bamboo-artifact-feedback-add");
  await waitFor(() => !!reader.querySelector("textarea"));
  input(reader.querySelector("textarea")!, "Keep my work");
  const failure = t.mock.method(artifactService, "saveDraft", async () => {
    throw Error("disk full");
  });
  const guard = artifactTabSave(host.win, tab);
  assert.ok(guard);
  await assert.rejects(guard(), /disk full/);
  click(reader, "bamboo-artifact-return");
  await waitFor(
    () =>
      failure.mock.callCount() === 2 &&
      !reader.querySelector(".sketch-artifact")!.hasAttribute("inert"),
  );
  assert.equal(reader.querySelector("textarea")!.value, "Keep my work");
  assert.equal(returned, false);
  failure.mock.restore();
  click(reader, "bamboo-artifact-return");
  await waitFor(() => returned);
  assert.equal(
    (await artifactService.listFeedback(host.item.id))[0].message,
    "Keep my work",
  );
});

test("an unavailable return canvas keeps the reader open and cancel editing abandons only unsaved changes", async (t) => {
  const host = await openFixture(t);
  await host.seed("image", imageContent(), [picture]);
  let returnAttempt = 0;
  const tab = await openArtifactView(host.item.id, {
    win: host.win,
    returnToCanvas: () => {
      returnAttempt++;
      return false;
    },
  });
  assert.ok(tab);
  click(host.reader, "bamboo-artifact-return");
  await waitFor(() => returnAttempt === 1);
  assert.ok(host.reader.querySelector(".sketch-artifact"));
  click(host.reader, "bamboo-artifact-feedback");
  click(host.reader, "bamboo-artifact-feedback-add");
  await waitFor(() => !!host.reader.querySelector("textarea"));
  input(host.reader.querySelector("textarea")!, "Unsaved change");
  const failure = t.mock.method(artifactService, "saveDraft", async () => {
    throw Error("disk full");
  });
  click(host.reader, "bamboo-artifact-feedback-save");
  await waitFor(
    () =>
      !host.reader.querySelector("aside")?.inert &&
      failure.mock.callCount() === 1,
  );
  click(host.reader, "bamboo-artifact-feedback-cancel-edit");
  await waitFor(() => !host.reader.querySelector("textarea"));
  assert.equal(artifactTabSave(host.win, tab), undefined);
  assert.deepEqual(await artifactService.listFeedback(host.item.id), []);
});

test("the image revision chooser restores a selected older version as a new current version", async (t) => {
  const host = await openFixture(t);
  const early = await host.seed(
    "image",
    { assetId: picture.id, caption: "First version evidence" },
    [picture],
  );
  const latest = await artifactApi.addRevision(host.item.id, {
    expectedRevision: early,
    content: { assetId: picture.id, caption: "Later version evidence" },
    source,
  });
  await openArtifactView(host.item.id, {
    win: host.win,
    revisionId: early,
  });
  const more = host.reader.querySelector<HTMLButtonElement>(
    'header [aria-haspopup="menu"]',
  )!;
  const menu = host.reader.querySelector<HTMLElement>('header [role="menu"]')!;
  assert.equal(menu.hidden, true);
  const key = (target: Element, key: string) =>
    target.dispatchEvent(
      new host.win.KeyboardEvent("keydown", { key, bubbles: true }),
    );
  more.focus();
  key(more, "ArrowUp");
  assert.equal(menu.hidden, false);
  assert.ok(menu.contains(host.win.document.activeElement));
  key(host.win.document.activeElement!, "Escape");
  assert.equal(menu.hidden, true);
  assert.equal(host.win.document.activeElement, more);
  more.click();
  const action = [...menu.querySelectorAll("button")].find(
    (button) => button.textContent === getString("revision-history-restore"),
  );
  assert.ok(action && !action.hidden);
  Object.defineProperty(host.win, "confirm", { value: () => true });
  action.click();
  assert.equal(menu.hidden, true);
  await waitFor(
    () => action.hidden && host.reader.querySelector("select")?.value !== early,
  );
  const current = await artifactApi.get(host.item.id);
  assert.notEqual(current.currentRevision, latest.currentRevision);
  assert.equal(
    host.reader.querySelector("select")?.value,
    current.currentRevision,
  );
  assert.match(
    host.reader.querySelector("article")!.textContent!,
    /First version evidence/,
  );
  assert.deepEqual(
    (await artifactService.listRevisions(host.item.id)).map(
      ({ revisionId }) => revisionId,
    ),
    [current.currentRevision, latest.currentRevision, early],
  );
});

test("artifact context menu follows the selected item and unregisters its controls", async (t) => {
  const fixture = await openFixture(t);
  const { win, item } = fixture;
  await fixture.seed("image", imageContent(), [picture]);
  fixture.unregisterTabHooks();
  const document = win.document;
  Object.defineProperty(document, "createXULElement", {
    configurable: true,
    value: (tag: string) => document.createElement(tag),
  });
  const popup = document.createElement("menupopup");
  popup.id = "zotero-itemmenu";
  document.body.append(popup);
  const library = document.createElement("menupopup");
  library.id = "menu_ToolsPopup";
  document.body.append(library);
  let selected: Zotero.Item[] = [];
  t.mock.method(win.ZoteroPane, "getSelectedItems", () => selected);
  registerArtifactMenus(win);
  t.after(() => unregisterArtifactMenus(win));
  const show = (menu: Element) =>
    menu.dispatchEvent(new win.Event("popupshowing"));
  const open = document.getElementById("bamboo-item-artifact-open");
  assert.ok(open);
  show(popup);
  assert.equal(open.hidden, true);
  selected = [item];
  show(popup);
  await waitFor(() => !open.hidden);
  show(library);
  const importItem = document.getElementById("bamboo-import-artifact");
  assert.equal(importItem?.hasAttribute("disabled"), false);
  unregisterArtifactMenus(win);
  assert.equal(open.isConnected, false);
  assert.equal(importItem?.isConnected, false);
});
