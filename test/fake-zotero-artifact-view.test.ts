import assert from "node:assert/strict";
import { posix as path } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { createFakeZotero } from "@zotero-plugin/fake-zotero";
import { Window } from "happy-dom";
import { chooseExcerptTarget } from "../src/modules/artifacts/extract-dialog";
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
  type ReportContent,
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
import {
  mountArtifactContent,
  transferReadingState,
  type ReadingState,
} from "../src/modules/artifacts/ui-content";

const source = parseSource({
  agent: "Study assistant",
  sessionId: "screening",
  at: "2026-12-01T12:00:00.000Z",
});

const citation = {
  id: "paper",
  ref: { library: { type: "user" as const }, key: "REF00001" },
  title: "A Zotero paper",
};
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

async function openFixture(t: TestContext, withCanvas = false) {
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
      {
        id: 21,
        key: "REF00001",
        itemType: "journalArticle",
        fields: { title: "A Zotero paper" },
      },
      ...(withCanvas
        ? [
            {
              id: 22,
              key: "BOARD001",
              itemType: "attachment",
              attachmentLinkMode: 0,
              attachmentContentType: "application/json",
              fields: { title: "Evidence board", filename: "Evidence.canvas" },
            },
          ]
        : []),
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
  const canvasPath = "/profile/storage/BOARD001/Evidence.canvas";
  if (withCanvas) {
    Object.assign(fake.Items.get(22)!, {
      attachmentFilename: "Evidence.canvas",
      getFilePathAsync: async () => canvasPath,
      isEditable: () => true,
      isStoredFileAttachment: () => true,
      attachmentSyncState: 2,
    });
    directories.add(path.dirname(canvasPath));
    write(
      canvasPath,
      new TextEncoder().encode(JSON.stringify({ nodes: [], edges: [] })),
    );
  }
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
        createLine() {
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
    canvasPath,
    messages,
    fixture,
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

function report(bScore = 2.9): ReportContent {
  return {
    sources: [
      citation,
      {
        id: "missing",
        ref: { library: { type: "user" }, key: "NOREF001" },
        title: "Unresolved snapshot",
      },
    ],
    blocks: [
      {
        id: "overview",
        type: "markdown",
        markdown:
          "**Evidence** <script>alert(1)</script> ![unsafe](https://host.invalid/remote.svg) [bad](javascript:alert(1))",
        sourceIds: ["missing"],
      },
      {
        id: "studies",
        type: "table",
        columns: [
          { id: "study", label: "Study" },
          { id: "score", label: "Score" },
        ],
        rows: [
          { id: "beta", cells: { study: "Beta", score: bScore } },
          {
            id: "alpha",
            cells: { study: "Alpha", score: 2.15 },
            sourceIds: ["paper"],
          },
        ],
      },
      {
        id: "figure",
        type: "image",
        assetId: picture.id,
        caption: "Effect sizes",
      },
    ],
  };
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
  const first = await host.seed("report", report(), [picture]);
  const followUp = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: report(3.5),
    source: { ...source, sessionId: "follow-up" },
  });
  const latest = await artifactApi.addRevision(host.item.id, {
    expectedRevision: followUp.currentRevision,
    content: report(4.5),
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
  assert.match(host.reader.querySelector("tbody")?.textContent ?? "", /3\.5/);
});

test("live Agent passages update in place while feedback and historical revisions retain their saved content", async (t) => {
  t.after(clearArtifactEdits);
  const host = await openFixture(t);
  const first = await host.seed("report", report(), [picture]);
  const { ref, currentRevision } = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: report(3.5),
    source,
  });
  const preview = (
    sequence: number,
    text: string | null,
    writer = source,
    blockId?: string,
  ) =>
    artifactApi.previewRevision(ref, {
      source: writer,
      expectedRevision: currentRevision,
      sequence,
      text,
      blockId,
    });
  await preview(1, "Evidence", source, "overview");
  await openArtifactView(host.item.id, { win: host.win });
  const reader = host.reader;
  const excerpt = reader.querySelector(".sketch-artifact-edit-preview p")!;
  assert.equal(excerpt.textContent, "Evidence");
  assert.equal(
    excerpt.closest(".sketch-artifact-block")?.querySelector("strong")
      ?.textContent,
    "Evidence",
  );
  const indicator = reader.querySelector(
    ".sketch-artifact-edit-status button",
  )!;
  assert.equal(
    indicator.textContent,
    getString("artifact-edit-writing", { args: { agent: source.agent } }),
  );
  const filter = reader.querySelector('input[type="search"]')!;
  input(filter, "Beta");
  click(reader, "bamboo-artifact-feedback-row");
  await waitFor(() => reader.querySelector("textarea") !== null);
  const composer = reader.querySelector("textarea")!;
  composer.focus();
  input(composer, "Check this against the original");
  const originalNode = excerpt.firstChild;
  await preview(2, "Evidence <script>plain text</script>", source, "overview");
  assert.equal(excerpt.textContent, "Evidence <script>plain text</script>");
  assert.equal(excerpt.firstChild, originalNode);
  assert.equal(excerpt.querySelector("script"), null);
  assert.equal(reader.ownerDocument.activeElement, composer);
  assert.equal(composer.value, "Check this against the original");
  assert.equal(filter.value, "Beta");
  assert.equal((await artifactApi.get(ref)).currentRevision, currentRevision);
  const second = { ...source, agent: "Data reviewer", sessionId: "data" };
  await preview(1, "Updated sample sizes", second);
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-status button").length,
    2,
  );
  assert.equal(
    reader.querySelector(".sketch-artifact-edit-unanchored p")?.textContent,
    "Updated sample sizes",
  );

  await openArtifactView(ref, { win: host.win, revisionId: first });
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-status button:disabled")
      .length,
    2,
  );
  assert.match(reader.querySelector("tbody")?.textContent ?? "", /2\.9/);
  await openArtifactView(ref, { win: host.win, revisionId: currentRevision });
  assert.equal(
    reader.querySelectorAll(".sketch-artifact-edit-preview").length,
    2,
  );
  await preview(2, null, second);
  assert.equal(
    reader.querySelector(".sketch-artifact-edit-unanchored p"),
    null,
  );

  const published = await artifactApi.addRevision(ref, {
    expectedRevision: currentRevision,
    content: report(4.5),
    source,
  });
  assert.equal(reader.querySelector(".sketch-artifact-edit-preview"), null);
  assert.equal(
    reader.querySelector(".sketch-artifact-edit-status button"),
    null,
  );
  assert.match(reader.querySelector("tbody")?.textContent ?? "", /3\.5/);
  click(reader, "bamboo-artifact-new-revision");
  await waitFor(
    () =>
      reader.querySelector("header select")?.value ===
      published.currentRevision,
  );
  assert.match(reader.querySelector("tbody")?.textContent ?? "", /4\.5/);
});

test("refocusing after an external revision replaces outdated Agent status with activity for the latest revision", async (t) => {
  t.after(clearArtifactEdits);
  const host = await openFixture(t);
  const first = await host.seed("report", report(), [picture]);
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
  const external = await host.seed("report", report(4.5), [picture]);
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

test("short citations retain their exact source target and expand to full references", async (t) => {
  const host = await openFixture(t);
  const citedPage = {
    ...citation,
    authors: "Lee",
    year: "2024",
    page: "第 6 页（表 1）",
    pageIndex: 11,
  };
  const byline = { ...citation, id: "review", authors: "Chen", year: "2025" };
  const figure = { ...citedPage, id: "figure", page: "第 6 页（图 2）" };
  const otherPaper = { ...citedPage, id: "comparison", authors: "Liu" };
  const companion = { ...byline, id: "companion", title: "Companion study" };
  const edition = { ...byline, id: "edition" };
  const url = "https://example.org/paper.pdf#page=12";
  await host.seed("report", {
    blocks: [
      {
        type: "markdown",
        id: "results",
        markdown: `[Publisher PDF](${url})`,
        sourceIds: [citedPage.id, byline.id],
      },
      {
        type: "markdown",
        id: "figures",
        markdown: "Tables and figures",
        sourceIds: [citedPage.id, figure.id],
      },
      {
        type: "table",
        id: "comparison-table",
        columns: [{ id: "name", label: "Study" }],
        rows: [
          {
            id: "pair",
            cells: { name: "Page 6" },
            sourceIds: [citedPage.id, otherPaper.id],
          },
        ],
      },
      {
        type: "markdown",
        id: "discussion",
        markdown: "Reviews",
        sourceIds: [byline.id, companion.id, edition.id],
      },
    ],
    sources: [citedPage, byline, figure, otherPaper, companion, edition],
  });
  const open = t.mock.method(artifactService, "openCitation", async () => {});
  await openArtifactView(host.item.id, { win: host.win });
  const reader = host.reader;
  // The external link in the authored report and the Zotero source have distinct targets.
  assert.equal(reader.querySelector("article a")?.getAttribute("href"), url);
  const sources = reader.querySelector("article")!.querySelector("details")!;
  assert.equal(sources.open, false);
  await waitFor(() => sources.querySelectorAll("button").length === 6);
  const groups = [...reader.querySelectorAll(".sketch-artifact-source-refs")];
  const links = groups[0].querySelectorAll("button");
  assert.deepEqual(
    [...links].map((node) => node.textContent),
    ["第 6 页", "Chen · 2025"],
  );
  assert.deepEqual(
    groups
      .slice(1)
      .map((group) =>
        [...group.querySelectorAll("button")].map((node) => node.textContent),
      ),
    [
      ["第 6 页（表 1）", "第 6 页（图 2）"],
      ["Lee · 2024 · 第 6 页（表 1）", "Liu · 2024 · 第 6 页（表 1）"],
      ["[2] Chen · 2025", "Companion study · Chen · 2025", "[6] Chen · 2025"],
    ],
  );
  const full = "A Zotero paper · Lee · 2024 · 第 6 页（表 1）";
  assert.equal(links[0].getAttribute("aria-label"), full);
  (links[0] as HTMLButtonElement).click();
  assert.deepEqual(open.mock.calls[0].arguments[0], citedPage);
  sources.open = true;
  assert.equal(sources.querySelector("button")?.textContent, full);
});

test("opening an imported artifact sorts and filters the actual report and keeps feedback with the original revision", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("report", report(), [picture]);
  const base = await artifactService.get(host.item.id);
  assert.equal(await openArtifactAttachment(host.item, host.win), true);
  const reader = host.reader;
  assert.equal(reader.querySelector("h1")?.textContent, "Research synthesis");
  assert.equal(reader.querySelector("strong")?.textContent, "Evidence");
  assert.equal(reader.querySelector("script"), null);
  assert.equal(reader.querySelector('a[href^="javascript"]'), null);
  assert.equal(reader.querySelector('img[src^="https:"]'), null);
  await waitFor(() =>
    /Unresolved snapshot.*source-missing/s.test(reader.textContent ?? ""),
  );
  await waitFor(
    () => reader.querySelector('img[src^="data:image/png;"]') !== null,
  );
  click(reader, "A Zotero paper");
  await waitFor(() => {
    const selected =
      host.fixture.Zotero.getMainWindow().ZoteroPane.getSelectedItems(true);
    return selected.length === 1 && selected[0] === 21;
  });

  const names = () =>
    Array.from(reader.querySelectorAll("tbody tr")).map(
      (row) => row.querySelector("td")?.textContent,
    );
  assert.deepEqual(names(), ["Beta", "Alpha"]);
  click(reader, "Score");
  assert.deepEqual(names(), ["Alpha", "Beta"]);
  click(reader, "Score");
  assert.deepEqual(names(), ["Beta", "Alpha"]);
  const filter = reader.querySelector('input[type="search"]');
  assert.ok(filter);
  input(filter, "Beta");
  assert.deepEqual(names(), ["Beta"]);
  click(reader, "bamboo-artifact-feedback-row");
  await waitFor(() => reader.querySelector("textarea") !== null);
  input(reader.querySelector("textarea")!, "Confirm Beta data");
  assert.deepEqual(await artifactApi.feedback.list(base.ref), []);

  const next = await artifactApi.addRevision(base.ref, {
    expectedRevision: first,
    content: report(3.5),
    source: { ...source, at: "2026-12-01T13:00:00.000Z" },
  });
  assert.match(reader.querySelector("tbody")!.textContent ?? "", /2\.9/);
  assert.equal(reader.querySelector("textarea")?.value, "Confirm Beta data");
  const update = click(reader, "bamboo-artifact-new-revision");
  await waitFor(
    () => reader.querySelector("header select")?.value === next.currentRevision,
  );
  assert.equal(update.hidden, true);
  assert.equal(reader.querySelector('input[type="search"]')?.value, "Beta");
  assert.match(reader.querySelector("tbody")!.textContent ?? "", /3\.5/);
  const drafts = await artifactService.listFeedback(base.ref);
  assert.equal(drafts[0]?.state, "draft");
  assert.equal(drafts[0]?.baseRevision, first);
  assert.deepEqual(drafts[0]?.anchor, {
    type: "row",
    blockId: "studies",
    rowId: "beta",
  });
  assert.deepEqual(await artifactApi.feedback.list(base.ref), []);

  assert.ok(
    await openArtifactView(base.ref, { win: host.win, revisionId: first }),
  );
  assert.equal(reader.querySelector("textarea")?.value, "Confirm Beta data");
  click(reader, "bamboo-artifact-feedback-submit");
  await waitFor(
    async () => (await artifactApi.feedback.list(base.ref)).length === 1,
  );
  const [submitted] = await artifactApi.feedback.list(base.ref);
  assert.equal(submitted.message, "Confirm Beta data");
  await waitFor(() => reader.querySelector("textarea") === null);
  click(reader, "bamboo-artifact-feedback-locate");
  assert.equal(host.win.document.activeElement?.tagName, "TR");
  assert.equal(host.messages.length, 0, host.messages.join("\n"));
});

test("exports only submitted feedback for the revision open in the reader", async (t) => {
  const host = await openFixture(t);
  const first = await host.seed("report", report(), [picture]);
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
    content: report(3.7),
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
  const first = await host.seed("report", report(), [picture]);
  const subject = await artifactService.get(host.item.id);
  await openArtifactView(subject.ref, { win: host.win });
  const reader = host.reader;
  click(reader, "bamboo-artifact-feedback-row");
  await waitFor(() => !!reader.querySelector("textarea"));
  const composer = reader.querySelector("textarea")!;
  input(composer, "First wording");
  await artifactApi.addRevision(subject.ref, {
    expectedRevision: first,
    content: report(3.5),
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
  const first = await host.seed("report", report(), [picture]);
  const followUp = await artifactApi.addRevision(host.item.id, {
    expectedRevision: first,
    content: report(3.5),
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
    content: report(4.5),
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
  assert.match(host.reader.querySelector("tbody")?.textContent ?? "", /3\.5/);

  await closeArtifactViews(host.win);
  assert.deepEqual(host.tabs.closed, []);
  host.unregisterTabHooks();
  assert.equal(host.tabs.tabHooks.undoClose.artifact, undefined);
  assert.equal(await undoClose(closed, closed.index), false);
});

test("workspace restoration falls back to the current report when the remembered revision is gone", async (t) => {
  const host = await openFixture(t);
  const head = await host.seed("report", report(), [picture]);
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

test("background workspace restoration leaves a report in another window open", async (t) => {
  const first = await openFixture(t);
  await first.seed("report", report(), [picture]);
  const tab = await openArtifactView(first.item.id, { win: first.win });
  assert.ok(tab);
  const reader = first.reader;

  const second = await openFixture(t);
  await second.seed("report", report(5), [picture]);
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
  test(`an interactive report takes precedence when ${restoreFirst ? "restoration" : "the user open"} is still loading`, async (t) => {
    const host = await openFixture(t);
    await host.seed("report", report(), [picture]);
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
  const first = await host.seed("report", report(), [picture]);
  let returned = 0;
  const tab = await openArtifactView(host.item.id, {
    win: host.win,
    returnToCanvas: () => {
      returned++;
      return true;
    },
  });
  assert.ok(tab);
  click(host.reader, "bamboo-artifact-feedback-block");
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
  await host.seed("report", report(), [picture]);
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
  click(reader, "bamboo-artifact-feedback-block");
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
  await host.seed("report", report(), [picture]);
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
  click(host.reader, "bamboo-artifact-feedback-block");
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

test("the validated content delegates Mermaid to the isolated renderer and destroys its mount", async (t) => {
  const host = await openFixture(t);
  const id = await host.seed("report", {
    blocks: [
      {
        id: "flow",
        type: "mermaid",
        text: "flowchart TD\n  A --> B",
        caption: "Study flow",
      },
    ],
  });
  const revision = await artifactService.getRevision(host.item.id, id);
  const article = host.win.document.createElement("article");
  const invocations: string[] = [];
  const content = mountArtifactContent(
    article,
    revision,
    { scrollTop: 0, tables: new Map(), zoom: new Map() },
    {
      addFeedback() {},
      fetchAsset: async () => {
        throw Error("No asset");
      },
      exportAsset() {},
      canOpenSource: async () => false,
      openSource() {},
      mountDiagram(container, text) {
        invocations.push(text);
        container.textContent = "Rendered diagram";
        return () => {
          invocations.push("Disposed diagram");
        };
      },
    },
  );
  assert.match(article.textContent ?? "", /Rendered diagram.*Study flow/s);
  content.dispose();
  assert.deepEqual(invocations, [
    "flowchart TD\n  A --> B",
    "Disposed diagram",
  ]);
  assert.equal(article.childNodes.length, 0);
});

test("chart point selection is keyboard accessible and survives only matching revisions", async (t) => {
  const host = await openFixture(t);
  const chart = {
    type: "chart",
    chartType: "bar",
    id: "effect",
    caption: "Effect sizes",
    yLabel: "Difference",
    points: [
      { id: "one", label: "Control", y: -2 },
      { id: "two", label: "Treatment", y: 5 },
    ],
  };
  const first = await host.seed("report", { blocks: [chart] });
  const initial = await artifactService.getRevision(host.item.id, first);
  const article = host.win.document.createElement("article");
  host.win.document.body.append(article);
  const state: ReadingState = {
    scrollTop: 0,
    tables: new Map(),
    zoom: new Map(),
  };
  const requests: unknown[] = [];
  const content = mountArtifactContent(article, initial, state, {
    addFeedback: (...args) => requests.push(args),
    extract: (...args) => requests.push(args),
    fetchAsset: async () => {
      throw Error("Chart must not load an asset");
    },
    exportAsset() {},
    canOpenSource: async () => false,
    openSource() {},
  });
  t.after(() => content.dispose());
  const marks = [
    ...article.querySelectorAll<HTMLButtonElement>(
      ".sketch-artifact-chart-mark",
    ),
  ];
  assert.deepEqual(
    marks.map((button) => button.tabIndex),
    [0, -1],
  );
  marks[0].focus();
  const event = article.ownerDocument.createEvent("KeyboardEvent");
  Object.defineProperty(event, "key", { value: "ArrowRight" });
  event.initEvent("keydown", true, true);
  marks[0].dispatchEvent(event);
  assert.equal(marks[1].getAttribute("aria-pressed"), "true");
  assert.equal(article.ownerDocument.activeElement, marks[1]);
  assert.deepEqual(
    marks.map((button) => button.tabIndex),
    [-1, 0],
  );
  const target = { type: "point", blockId: "effect", pointId: "two" };
  assert.deepEqual(state.location, target);
  assert.match(
    article.querySelector("table")!.textContent ?? "",
    /Control-2.*Treatment5/,
  );
  click(article, "bamboo-artifact-feedback-point");
  click(article, "bamboo-artifact-extract-note");
  assert.deepEqual(requests, [
    [target, "Treatment · Difference: 5"],
    [target, "Treatment · Difference: 5"],
  ]);
  click(article, "bamboo-artifact-chart-zoom-in");
  assert.equal(marks[0].hidden, true);
  click(article, "bamboo-artifact-chart-reset");
  assert.ok(marks.every((mark) => !mark.hidden));
  assert.equal(
    content.locate(
      { type: "point", blockId: "effect", pointId: "unused" },
      false,
    ),
    false,
  );

  const reordered = await host.seed("report", {
    blocks: [{ ...chart, points: [...chart.points].reverse() }],
  });
  const reorderedRevision = await artifactService.getRevision(
    host.item.id,
    reordered,
  );
  const matching: ReadingState = {
    scrollTop: 0,
    tables: new Map(),
    zoom: new Map(),
  };
  assert.equal(
    transferReadingState(initial, reorderedRevision, state, matching),
    false,
  );
  assert.deepEqual(matching.location, target);
  assert.equal(matching.charts?.get("effect")?.pointId, "two");

  const next = await host.seed("report", {
    blocks: [{ ...chart, points: [chart.points[0]] }],
  });
  const changed = await artifactService.getRevision(host.item.id, next);
  const view: ReadingState = {
    scrollTop: 0,
    tables: new Map(),
    zoom: new Map(),
  };
  assert.equal(transferReadingState(initial, changed, state, view), true);
  assert.equal(view.location, undefined);
  assert.equal(view.charts?.get("effect")?.pointId, undefined);
});

test("the report revision chooser restores a selected older version as a new current version", async (t) => {
  const host = await openFixture(t);
  const early = await host.seed("report", {
    blocks: [
      {
        id: "evidence",
        type: "markdown",
        markdown: "First version evidence",
      },
    ],
  });
  const latest = await artifactApi.addRevision(host.item.id, {
    expectedRevision: early,
    content: {
      blocks: [
        {
          id: "evidence",
          type: "markdown",
          markdown: "Later version evidence",
        },
      ],
    },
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

async function until(condition: () => boolean) {
  for (let n = 0; n < 100 && !condition(); n++) await delay(10);
  assert.ok(condition(), "The artifact operation did not complete");
}

test("artifact context menu follows the selected item and unregisters its controls", async (t) => {
  const fixture = await openFixture(t);
  const { win, item } = fixture;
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
  assert.equal(open.hidden, false);
  show(library);
  const importItem = document.getElementById("bamboo-import-artifact");
  assert.equal(importItem?.hasAttribute("disabled"), false);
  unregisterArtifactMenus(win);
  assert.equal(open.isConnected, false);
  assert.equal(importItem?.isConnected, false);
});

test("extract dialog writes a fixed excerpt and the chosen note role into a real saved Canvas", async (t) => {
  const { win, canvasPath, output, seed } = await openFixture(t, true);
  const title = "Excerpt to preserve";
  const revisionId = await seed("report", {
    blocks: [{ id: "finding", type: "markdown", markdown: title }],
    sources: [],
  });
  let saved = false;
  chooseExcerptTarget(
    win.document.body,
    {
      target: { library: { type: "user" }, key: "ART00001" },
      revisionId,
      anchor: { type: "block", blockId: "finding" },
      quote: title,
      title: "A".repeat(600),
      libraryID: 1,
    },
    () => {
      saved = true;
    },
  );
  await until(
    () => !!win.document.querySelector("dialog select option[value='22']"),
  );
  const dialog = win.document.querySelector("dialog")!;
  const [boards, roles] = dialog.querySelectorAll("select");
  boards.value = "22";
  roles.value = "evidence";
  const add = [...dialog.querySelectorAll("button")].at(-1)!;
  assert.equal(add.disabled, false);
  add.click();
  await until(() => saved);
  const [node] = JSON.parse(output(canvasPath)!).nodes;
  assert.equal(node.bamboo.node.content, title);
  assert.equal(node.bamboo.node.noteType, "evidence");
  assert.equal(node.bamboo.extensions.artifactExcerpt.revisionId, revisionId);
  assert.equal(node.bamboo.node.badge.length, 512);
  assert.equal(dialog.open, false);
});
