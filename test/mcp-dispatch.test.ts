import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import fs from "node:fs/promises";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import { canvasQuestionNode } from "../packages/whiteboard/src/model/questions.ts";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry.ts";
import {
  clearAgentEdits,
  currentAgentEdit,
  currentAgentStatus,
  subscribeAgentEdit,
  subscribeAgentEditCommit,
} from "../src/modules/agent-edit-activity.ts";
import { reviewRevision } from "../src/modules/markdown/review-model.ts";
import { itemRef } from "../src/modules/research-package/repository.ts";
import { McpHttpAccessError } from "../src/modules/mcp/http-protocol.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { targetURI } from "../src/modules/research-package/target.ts";
import type { McpGrant } from "../src/modules/mcp/contract.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { parseSlideDeck } from "../src/modules/slides/schema.ts";
import {
  setupSlides,
  sampleDeck,
  sampleSource,
} from "./helpers/slides-fixture.ts";

test("MCP read and whole-deck write round-trip a bound deck without sending or erasing its CSS", async (t) => {
  await setupSlides(t);
  t.after(() => clearAgentEdits("author"));
  const initial = await slidesApi.create({ deck: sampleDeck });
  const bound = await slidesService.setStyle(initial.ref, {
    expectedRevision: initial.revision,
    style: {
      presetId: "scholarly",
      name: "Scholarly",
      css: ":root { --zmd-slide-accent: #123456; }",
    },
  });
  const target = { kind: "slides", ref: initial.ref } as const;
  const call = (name: string, args: Record<string, unknown> = {}) =>
    dispatchMcp(
      {
        id: "author",
        name: "Author",
        targets: [target],
        scopes: ["read", "write"],
      },
      {
        operation: "tool",
        name,
        arguments: { uri: targetURI(target), ...args },
      },
      () => {},
    );
  const commits: string[] = [];
  t.after(
    subscribeAgentEditCommit(initial.itemID, (revision) =>
      commits.push(revision),
    ),
  );
  const read = (await call("research_read")) as {
    revision: string;
    deck: typeof sampleDeck;
    styleSummary: unknown;
  };
  assert.deepEqual(read.styleSummary, {
    presetId: "scholarly",
    name: "Scholarly",
  });
  assert.equal("style" in read.deck, false);
  assert.ok(!JSON.stringify(read).includes("--zmd-slide-"));
  await call("slides_update", {
    expectedRevision: read.revision,
    source: sampleSource,
    deck: { ...read.deck, title: "Revised title" },
  });
  const next = await slidesApi.read(initial.ref);
  assert.deepEqual(commits, [next.revision]);
  assert.equal(next.deck.title, "Revised title");
  assert.deepEqual(next.deck.style, bound.deck.style);
});

test("MCP resolves an opt-in layout identically for a preview, page patch and whole deck without extending the file format", async (t) => {
  await setupSlides(t);
  t.after(() => clearAgentEdits("layout"));
  const initial = await slidesApi.create({ deck: sampleDeck });
  const target = { kind: "slides", ref: initial.ref } as const;
  const call = (name: string, args: Record<string, unknown>) =>
    dispatchMcp(
      {
        id: "layout",
        name: "Author",
        targets: [target],
        scopes: ["read", "write"],
      },
      {
        operation: "tool",
        name,
        arguments: {
          uri: targetURI(target),
          source: sampleSource,
          expectedRevision: initial.revision,
          ...args,
        },
      },
      () => {},
    );
  const slide = {
    ...sampleDeck.slides[0],
    layout: "auto",
    blocks: [
      { id: "heading", type: "heading", text: "Street temperatures" },
      {
        id: "north",
        type: "text",
        text: "**North**\n\n- 2.4 °C [p. 2](zotero://open-pdf/library/items/ATTACH01?page=2)",
      },
      { id: "south", type: "text", text: "**South**\n\n- 1.1 °C" },
    ],
  };
  const patch = { slideId: slide.id, value: slide };
  const deck = { ...sampleDeck, slides: [slide] };
  assert.throws(() => parseSlideDeck(deck), { code: "INVALID_ARGUMENT" });
  await call("slides_preview", { sequence: 1, patch });
  const preview = currentAgentEdit(initial.itemID);
  assert.ok(preview?.kind === "slides");
  assert.deepEqual(preview.patch.value, { ...slide, layout: "two-column" });
  assert.equal((await slidesApi.read(initial.ref)).revision, initial.revision);
  await call("slides_update", { patch });
  const saved = await slidesApi.read(initial.ref);
  assert.deepEqual(saved.deck.slides[0], preview.patch.value);
  await call("slides_update", {
    expectedRevision: saved.revision,
    deck: {
      ...deck,
      slides: [
        { ...slide, layout: "content" },
        {
          ...slide,
          id: "temperature",
          blocks: [
            { id: "number", type: "heading", text: "2.4 °C" },
            { id: "caption", type: "text", text: "North, afternoon only." },
          ],
        },
        {
          ...slide,
          id: "quote",
          blocks: [
            { id: "q", type: "text", text: "> A short excerpt." },
            { id: "ref", type: "text", text: "— Study, p. 2" },
          ],
        },
        {
          ...slide,
          id: "dense",
          blocks: [
            slide.blocks[0],
            {
              ...slide.blocks[1],
              text: "**North**\n\n- " + "数据".repeat(150),
            },
            slide.blocks[2],
          ],
        },
      ],
    },
  });
  assert.deepEqual(
    (await slidesApi.read(initial.ref)).deck.slides.map((s) => s.layout),
    ["content", "fact", "quote", "content"],
  );
});

test("research_read distinguishes portable slides from a damaged preview", async (t) => {
  const host = await setupSlides(t);
  const saved = await slidesApi.create({ deck: sampleDeck });
  const path = await host.item(saved.itemID).getFilePathAsync();
  const target = { kind: "slides", ref: saved.ref } as const;
  const grant: McpGrant = {
    id: "reader",
    name: "Reader",
    targets: [target],
    scopes: ["read"],
  };
  const call = () =>
    dispatchMcp(
      grant,
      {
        operation: "tool",
        name: "research_read",
        arguments: { uri: targetURI(target) },
      },
      () => {},
    );
  await fs.writeFile(path, JSON.stringify(sampleDeck));
  const portable = (await call()) as { issue: string; deck: unknown };
  assert.equal(portable.issue, "portable");
  assert.deepEqual(portable.deck, sampleDeck);
  const broken = structuredClone(sampleDeck);
  Object.assign(broken.slides[0].blocks[0], { text: { corrupt: true } });
  await fs.writeFile(path, JSON.stringify(broken));
  await assert.rejects(call(), { code: "INCOMPLETE_PACKAGE" });
});

test("a canvas grant reads saved questions and live selected cards, with synchronization reserved for writable target types", async (t) => {
  const f = await setupSlides(t);
  Object.assign(Zotero.Items, { get: (id: number) => f.items.get(id) });
  const board = new Zotero.Item("attachment");
  board.attachmentFilename = "Questions.canvas";
  board.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const doc = emptyCanvasDocument();
  doc.nodes = [
    {
      id: "evidence",
      kind: "note",
      noteType: "evidence",
      content: "Eight observations",
      position: { x: 0, y: 0 },
      width: 200,
      height: 100,
    },
    canvasQuestionNode("question", "How many?", ["evidence"], { x: 220, y: 0 }),
  ];
  const dir = Zotero.Attachments.getStorageDirectory(board).path;
  await fs.mkdir(dir, { recursive: true });
  const file = await board.getFilePathAsync();
  assert.ok(file);
  await fs.writeFile(file, serializeCanvasDocument(doc));
  const target = {
    kind: "canvas",
    ref: { library: { type: "user" }, key: board.key },
  } as const;
  const grant: McpGrant = {
    id: "board-reader",
    name: "Researcher",
    targets: [target],
    scopes: ["read", "write"],
  };
  const call = (name: string) =>
    dispatchMcp(
      grant,
      { operation: "tool", name, arguments: { uri: targetURI(target) } },
      () => {},
    );
  const card = { id: "evidence", kind: "note", text: "Eight observations" };
  const json = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(json(await call("canvas_questions")), [
    {
      id: "question",
      question: "How many?",
      nodeIds: ["evidence"],
      cards: [card],
    },
  ]);
  await assert.rejects(call("canvas_selection"), { code: "CANVAS_CHANGED" });
  await assert.rejects(call("research_finish_batch"), { code: "SCOPE_DENIED" });
  const session = {
    itemID: board.id,
    tabID: "canvas-question-test",
    canvasId: "test",
    win: { closed: false },
    path: file,
    title: "Questions",
    editor: {
      requestSnapshot: async () => ({
        snapshot: doc,
        selectionState: { selectedNodeIds: ["evidence"], generation: 4 },
        rev: 1,
      }),
    },
  } as unknown as WhiteboardSession;
  whiteboardRegistry.register(session);
  t.after(() => whiteboardRegistry.unregister(session.tabID));
  assert.deepEqual(json(await call("canvas_selection")), { cards: [card] });
});

test("MCP can stream a slide block before the tab opens and commit a single revision", async (t) => {
  const host = await setupSlides(t);
  t.after(() => clearAgentEdits("presenter"));
  const original = await slidesApi.create({ deck: sampleDeck });
  const target = { kind: "slides", ref: original.ref } as const;
  const grant: McpGrant = {
    id: "presenter",
    name: "Presenter",
    scopes: ["read", "write"],
    targets: [target],
  };
  const call = (
    name: string,
    args: Record<string, unknown>,
    grantOverride = grant,
  ) =>
    dispatchMcp(
      grantOverride,
      {
        operation: "tool",
        name,
        arguments: {
          uri: targetURI(target),
          expectedRevision: original.revision,
          source: sampleSource,
          ...args,
        },
      },
      () => {},
    );
  const preview = (text: string, sequence: number) => ({
    sequence,
    patch: {
      slideId: "s-one",
      blockId: "heading",
      value: { id: "heading", type: "heading", text },
    },
  });
  await assert.rejects(
    call("slides_preview", preview("Draft", 1), { ...grant, scopes: ["read"] }),
    { code: "SCOPE_DENIED" },
  );
  await call("research_status", {
    state: "working",
    advisory: true,
    sequence: 100,
  });
  await call("slides_preview", {
    ...preview("Draft", 1),
    stepTitle: "Drafting slide",
    progress: 25,
  });
  assert.equal(currentAgentStatus(original.itemID)?.title, "Drafting slide");
  assert.equal(currentAgentStatus(original.itemID)?.progress, 25);
  await call("research_status", {
    state: "done",
    advisory: true,
    sequence: 101,
  });
  assert.equal(currentAgentStatus(original.itemID)?.state, "working");
  let visible: string | null = null;
  t.after(
    subscribeAgentEdit(original.itemID, (p) => {
      const block =
        p?.kind === "slides" && p.patch.blockId ? p.patch.value : undefined;
      visible = block && "text" in block ? block.text : null;
    }),
  );
  assert.equal(visible, "Draft");
  await call("slides_preview", preview("Results", 3));
  assert.equal(visible, "Results");
  await assert.rejects(call("slides_preview", preview("Delayed", 2)), {
    code: "WRITE_CONFLICT",
  });
  await assert.rejects(
    call("slides_preview", {
      ...preview("Invalid", 4),
      patch: { slideId: "missing", value: sampleDeck.slides[0] },
    }),
    { code: "INVALID_ARGUMENT" },
  );
  const prior = currentAgentEdit(original.itemID);
  for (const invalid of [
    { patch: { slideId: "missing", value: sampleDeck.slides[0] } },
    { deck: { ...sampleDeck, slides: [] } },
    { deck: sampleDeck, assets: [{ bad: true }] },
  ]) {
    await assert.rejects(call("slides_update", invalid), {
      code: "INVALID_ARGUMENT",
    });
    assert.equal(currentAgentEdit(original.itemID), prior);
    assert.equal(currentAgentStatus(original.itemID)?.state, "working");
  }
  host.library.filesEditable = false;
  await assert.rejects(
    call("research_status", { state: "blocked", sequence: 5 }),
    { code: "READ_ONLY" },
  );
  await assert.rejects(
    call("slides_update", { patch: preview("Results", 3).patch }),
    { code: "READ_ONLY" },
  );
  host.library.filesEditable = true;
  assert.equal(visible, "Results");
  assert.equal(
    (await slidesApi.read(original.ref)).revision,
    original.revision,
  );
  const commits: string[] = [];
  t.after(
    subscribeAgentEditCommit(original.itemID, (revision) =>
      commits.push(revision),
    ),
  );
  const saved = (await call("slides_update", {
    patch: preview("Results", 3).patch,
  })) as { revision: string };
  assert.deepEqual(commits, [saved.revision]);
  assert.equal(visible, null);
  const final = await slidesApi.read(original.ref);
  assert.equal(final.parentRevision, original.revision);
  assert.deepEqual(
    final.deck.slides[0].blocks[0],
    preview("Results", 3).patch.value,
  );
  await assert.rejects(call("slides_preview", preview("Stale revision", 4)), {
    code: "WRITE_CONFLICT",
  });
});

function delayNextRead(t: TestContext, path: string) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const readUTF8 = IOUtils.readUTF8.bind(IOUtils);
  let hold = true;
  t.mock.method(
    IOUtils,
    "readUTF8",
    async (...args: Parameters<typeof readUTF8>) => {
      const content = await readUTF8(...args);
      if (hold && args[0] === path) {
        hold = false;
        entered.resolve();
        await release.promise;
      }
      return content;
    },
  );
  return { entered, release };
}

async function markdownPreviewFixture(t: TestContext) {
  await setupSlides(t);
  t.after(() => clearAgentEdits("writer"));
  const item = new Zotero.Item("attachment");
  item.attachmentFilename = "Notes.md";
  item.attachmentContentType = "text/markdown";
  await Zotero.DB.executeTransaction(async () => {
    await item.save();
  });
  const dir = Zotero.Attachments.getStorageDirectory(item).path;
  await fs.mkdir(dir, { recursive: true });
  const path = (await item.getFilePathAsync())!;
  const source = "📎\r\nFindings";
  await fs.writeFile(path, source);
  const target = { kind: "markdown", ref: itemRef(item) } as const;
  const grant: McpGrant = {
    id: "writer",
    name: "Writer",
    scopes: ["write"],
    targets: [target],
  };
  const revision = await reviewRevision(source);
  const call = (
    name: string,
    args: Record<string, unknown>,
    assertActive = () => {},
  ) =>
    dispatchMcp(
      grant,
      {
        operation: "tool",
        name,
        arguments: {
          uri: targetURI(target),
          expectedRevision: revision,
          source: sampleSource,
          ...args,
        },
      },
      assertActive,
    );
  return { call, path, source, dir, item };
}

test("a grant that expires during Markdown or slide validation retains its access error", async (t) => {
  const markdown = await markdownPreviewFixture(t);
  const slides = await slidesApi.create({ deck: sampleDeck });
  const target = { kind: "slides", ref: slides.ref } as const;
  const slidePath = (await (
    await Zotero.Items.getAsync(slides.itemID)
  ).getFilePathAsync())!;
  let checkedPath: string | undefined;
  const read = IOUtils.read.bind(IOUtils),
    readText = IOUtils.readUTF8.bind(IOUtils);
  t.mock.method(IOUtils, "read", (...args: Parameters<typeof read>) => {
    if (args[0] === slidePath) checkedPath = slidePath;
    return read(...args);
  });
  t.mock.method(IOUtils, "readUTF8", (...args: Parameters<typeof readText>) => {
    if (args[0] === markdown.path) checkedPath = markdown.path;
    return readText(...args);
  });
  async function check(
    path: string,
    write: (active: () => void) => Promise<unknown>,
  ) {
    const before = await fs.readFile(path, "utf8");
    await assert.rejects(
      write(() => {
        if (checkedPath === path)
          throw new McpHttpAccessError(401, "UNAUTHORIZED");
      }),
      (error) =>
        error instanceof McpHttpAccessError &&
        error.status === 401 &&
        error.reason === "UNAUTHORIZED",
    );
    assert.equal(await fs.readFile(path, "utf8"), before);
  }
  await check(markdown.path, (active) =>
    markdown.call(
      "markdown_edit",
      {
        from: 3,
        to: 11,
        quote: "Findings",
        candidates: [{ replacement: "Results", reason: "Clarify" }],
      },
      active,
    ),
  );
  await check(slidePath, (active) =>
    dispatchMcp(
      {
        id: "slides-review",
        name: "Slides",
        targets: [target],
        scopes: ["write"],
      },
      {
        operation: "tool",
        name: "slides_update",
        arguments: {
          uri: targetURI(target),
          expectedRevision: slides.revision,
          source: sampleSource,
          deck: { ...sampleDeck, title: "Edited" },
        },
      },
      active,
    ),
  );
});

test("Markdown previews validate LF UTF-16 ranges, withdraw without sidecars and finish as human-mode suggestions", async (t) => {
  const { call, path, source, dir, item } = await markdownPreviewFixture(t);
  const range = { from: 3, to: 11, quote: "Findings" };
  await call("markdown_preview", {
    ...range,
    text: "Observations",
    sequence: 1,
  });
  const p = currentAgentEdit(item.id);
  assert.ok(p?.kind === "markdown");
  assert.equal(p.text, "Observations");
  await assert.rejects(
    call("markdown_preview", {
      ...range,
      from: 2,
      to: 10,
      text: "Wrong range",
      sequence: 2,
    }),
    { code: "WRITE_CONFLICT" },
  );
  await assert.rejects(
    call("markdown_preview", {
      ...range,
      text: "Wrong base",
      sequence: 2,
      expectedRevision: "0".repeat(64),
    }),
    { code: "WRITE_CONFLICT" },
  );
  await call("markdown_preview", { text: null, sequence: 2 });
  assert.equal(currentAgentEdit(item.id), null);
  assert.deepEqual(await fs.readdir(dir), ["Notes.md"]);
  assert.equal(await fs.readFile(path, "utf8"), source);
  await call("markdown_preview", {
    ...range,
    text: "Observations",
    sequence: 3,
  });
  // A human-mode submission keeps the body revision unchanged. Delay a newer
  // preview in the read so its baseline and sequence would both still match.
  const { entered, release } = delayNextRead(t, path);
  const delayed = call("markdown_preview", {
    ...range,
    text: "Already submitted",
    sequence: 4,
  });
  await entered.promise;
  const result = (await call("markdown_edit", {
    ...range,
    candidates: [
      { replacement: "Observations", reason: "Use a more precise heading" },
    ],
  })) as { kind: string; revision: string };
  release.resolve();
  await assert.rejects(delayed, { code: "WRITE_CONFLICT" });
  assert.equal(result.kind, "suggestion");
  assert.equal(currentAgentEdit(item.id), null);
  assert.equal(await fs.readFile(path, "utf8"), source);
});

test("a failed Markdown edit only clears the draft belonging to that request", async (t) => {
  const { call, path, source, dir, item } = await markdownPreviewFixture(t);
  const range = { from: 3, to: 11, quote: "Findings" };
  const invalidEdit = {
    ...range,
    quote: "Outcomes",
    candidates: [{ replacement: "Results", reason: "Clarify the heading" }],
  };
  await call("markdown_preview", {
    ...range,
    sequence: 1,
    text: "First draft",
  });
  let active = true;
  const assertActive = () => {
    if (!active) throw new Error("Request expired");
  };
  const { entered, release } = delayNextRead(t, path);
  const pending = assert.rejects(
    call("markdown_edit", invalidEdit, assertActive),
    { message: "Request expired" },
  );
  await entered.promise;
  try {
    active = false;
    // The host clears the previous connection's activity when replacing it.
    clearAgentEdits("writer");
    await call("markdown_preview", {
      ...range,
      sequence: 1,
      text: "New draft",
    });
  } finally {
    release.resolve();
    await pending;
  }
  const draft = currentAgentEdit(item.id);
  assert.ok(draft?.kind === "markdown");
  assert.equal(draft.text, "New draft");
  assert.equal(currentAgentStatus(item.id)?.state, "working");
  assert.equal(await fs.readFile(path, "utf8"), source);
  assert.deepEqual(await fs.readdir(dir), ["Notes.md"]);

  // An active request still clears its own stale draft and reports the conflict.
  await assert.rejects(call("markdown_edit", invalidEdit), {
    code: "WRITE_CONFLICT",
  });
  assert.equal(currentAgentEdit(item.id), null);
  assert.equal(currentAgentStatus(item.id)?.state, "error");
  assert.equal(await fs.readFile(path, "utf8"), source);
  assert.deepEqual(await fs.readdir(dir), ["Notes.md"]);
});

for (const nextDraft of ["Revised draft", null]) {
  const action = nextDraft === null ? "withdrawal" : "replacement";
  test(`a preview ${action} in the same session survives an earlier edit conflict`, async (t) => {
    const { call, path, item } = await markdownPreviewFixture(t);
    const range = { from: 3, to: 11, quote: "Findings" };
    await call("research_status", {
      state: "working",
      title: "Editing",
      sequence: 1,
    });
    await call("markdown_preview", {
      ...range,
      sequence: 2,
      text: "First draft",
    });
    const { entered, release } = delayNextRead(t, path);
    const pending = assert.rejects(
      call("markdown_edit", {
        ...range,
        quote: "Outcomes",
        candidates: [{ replacement: "Results", reason: "Clarify the heading" }],
      }),
      { code: "WRITE_CONFLICT" },
    );
    await entered.promise;
    try {
      await call("markdown_preview", {
        ...range,
        sequence: 3,
        text: nextDraft,
      });
    } finally {
      release.resolve();
      await pending;
    }
    const draft = currentAgentEdit(item.id);
    if (nextDraft === null) assert.equal(draft, null);
    else {
      assert.ok(draft?.kind === "markdown");
      assert.equal(draft.text, nextDraft);
    }
    assert.equal(currentAgentStatus(item.id)?.state, "working");
  });
}

test("a status read that straddles a human-mode submission cannot revive a finished step", async (t) => {
  const { call, path, item } = await markdownPreviewFixture(t);
  const { entered, release } = delayNextRead(t, path);
  const late = call("research_status", {
    sequence: 9,
    state: "working",
    title: "Earlier step",
  });
  await entered.promise;
  try {
    await call("markdown_edit", {
      from: 3,
      to: 11,
      quote: "Findings",
      candidates: [{ replacement: "Results", reason: "Use a shorter heading" }],
    });
  } finally {
    release.resolve();
  }
  await assert.rejects(late, { code: "WRITE_CONFLICT" });
  assert.equal(currentAgentStatus(item.id)?.state, "done");
});

test("an older delayed preview cannot displace the draft based on a newer human save", async (t) => {
  const { call, path, item } = await markdownPreviewFixture(t);
  const { entered, release } = delayNextRead(t, path);
  const delayed = call("markdown_preview", {
    sequence: 1,
    from: 3,
    to: 11,
    quote: "Findings",
    text: "Draft before human edit",
  });
  await entered.promise;
  const updated = "📎\r\nOutcomes";
  await fs.writeFile(path, updated);
  const expectedRevision = await reviewRevision(updated);
  await call("markdown_preview", {
    expectedRevision,
    sequence: 1,
    from: 3,
    to: 11,
    quote: "Outcomes",
    text: "Draft on latest revision",
  });
  const latest = currentAgentEdit(item.id);
  assert.ok(latest?.kind === "markdown");
  assert.equal(latest.text, "Draft on latest revision");
  release.resolve();
  await assert.rejects(delayed, { code: "WRITE_CONFLICT" });
  assert.deepEqual(currentAgentEdit(item.id), latest);
});

test("research_status enforces scoped writable targets, ranges and sequence before publishing", async (t) => {
  const { call, item, path, source } = await markdownPreviewFixture(t);
  const args = {
    state: "working",
    title: "Planning",
    progress: 25,
    sequence: 1,
  };
  assert.deepEqual(await call("research_status", args), {
    state: "working",
    sequence: 1,
  });
  assert.equal(currentAgentStatus(item.id)?.title, "Planning");
  for (const value of [
    { state: "busy" },
    { state: "clear", title: "keep" },
    { advisory: "yes" },
    { progress: 101 },
    { progress: -1 },
    { progress: 0.5 },
    { title: "x".repeat(121) },
    { message: "x".repeat(401) },
    { kind: "question" },
    { state: "done", progress: 50 },
    { target: { slideId: "bad" } },
    { target: { from: 3, to: 1 } },
  ]) {
    await assert.rejects(
      call("research_status", { ...args, sequence: 2, ...value }),
      { code: "INVALID_ARGUMENT" },
    );
  }
  await assert.rejects(call("research_status", args), {
    code: "WRITE_CONFLICT",
  });
  await assert.rejects(
    call("research_status", {
      ...args,
      sequence: 2,
      expectedRevision: "a".repeat(64),
    }),
    { code: "WRITE_CONFLICT" },
  );
  assert.equal(currentAgentStatus(item.id)?.sequence, 1);
  await call("research_status", {
    state: "blocked",
    kind: "question",
    sequence: 2,
    target: { from: 3, to: 11 },
  });
  assert.deepEqual(currentAgentStatus(item.id)?.target, { from: 3, to: 11 });
  await call("research_status", { state: "clear", sequence: 3 });
  assert.equal(currentAgentStatus(item.id), null);
  assert.equal(await fs.readFile(path, "utf8"), source);
});

test("a closed canvas preview leaves the file intact and a saved batch can be rediscovered by ID", async (t) => {
  const f = await setupSlides(t);
  t.after(() => clearAgentEdits("board-writer"));
  Object.assign(Zotero.Items, { get: (id: number) => f.items.get(id) });
  const board = new Zotero.Item("attachment");
  board.attachmentFilename = "Planning.canvas";
  board.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const saved = serializeCanvasDocument(emptyCanvasDocument());
  await fs.mkdir(Zotero.Attachments.getStorageDirectory(board).path, {
    recursive: true,
  });
  const path = await board.getFilePathAsync();
  assert.ok(path);
  await fs.writeFile(path, saved);
  const target = { kind: "canvas", ref: itemRef(board) } as const,
    uri = targetURI(target);
  const grant: McpGrant = {
    id: "board-writer",
    name: "Writer",
    scopes: ["read", "write"],
    targets: [target],
  };
  const call = (name: string, args: Record<string, unknown>) =>
    dispatchMcp(
      grant,
      { operation: "tool", name, arguments: { uri, ...args } },
      () => {},
    );
  const { revision } = (await call("research_read", {})) as {
    revision: string;
  };
  const operations = [
    { op: "addFrame", id: "part", title: "Argument", x: 0, y: 0 },
    {
      op: "addNote",
      id: "claim",
      content: "First claim",
      noteType: "claim",
      frameId: "part",
      x: 24,
      y: 48,
    },
    {
      op: "addNote",
      id: "support",
      content: "Evidence",
      noteType: "evidence",
    },
    {
      op: "addConnection",
      id: "argument",
      source: "support",
      target: "claim",
      relation: "supports",
    },
  ];
  const args = { source: sampleSource, expectedRevision: revision, operations };
  await call("canvas_preview", { ...args, sequence: 1, progress: 25 });
  const preview = currentAgentEdit(board.id);
  assert.ok(preview?.kind === "canvas");
  assert.deepEqual(preview.nodes.find((n) => n.id === "support")?.draft, {
    type: "evidence",
    text: "Evidence",
  });
  assert.equal(preview.nodes.find((n) => n.id === "part")?.draft, undefined);
  assert.equal(await fs.readFile(path, "utf8"), saved);
  await call("canvas_preview", {
    ...args,
    sequence: 2,
    operations: [
      ...operations,
      {
        op: "updateNote",
        id: "claim",
        content: "**Kept** [Title](https://example.org/a(1)?token=secret)",
      },
      { op: "updateNote", id: "support", content: "🌲".repeat(240) },
    ],
  });
  const updated = currentAgentEdit(board.id);
  assert.ok(updated?.kind === "canvas");
  assert.equal(
    updated.nodes.find((n) => n.id === "claim")?.draft?.text,
    "Kept Title",
  );
  assert.equal(
    updated.nodes.find((n) => n.id === "support")?.draft?.text,
    "🌲".repeat(119) + "…",
  );
  await call("canvas_preview", { ...args, operations: null, sequence: 3 });
  assert.equal(currentAgentEdit(board.id), null);
  f.library.filesEditable = false;
  await assert.rejects(call("canvas_edit", args), { code: "READ_ONLY" });
  f.library.filesEditable = true;
  await assert.rejects(
    call("canvas_edit", {
      ...args,
      operations: [...operations, { op: "raw", type: "file" }],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.equal(await fs.readFile(path, "utf8"), saved);
  const result = (await call("canvas_edit", args)) as {
    uri: string;
    revision: string;
    createdNodeIds: string[];
  };
  assert.equal(result.uri, uri);
  assert.deepEqual(result.createdNodeIds, ["part", "claim", "support"]);
  assert.notEqual(result.revision, revision);
  const read = (await call("research_read", {
    canvasOffset: 0,
    revision: result.revision,
  })) as {
    nodes: { id: string; content?: string; x: number; y: number }[];
    edges: { id: string; relation?: string }[];
    nextCanvasOffset: number | null;
  };
  assert.deepEqual(
    read.nodes.map((n) => n.id),
    ["part", "claim", "support"],
  );
  assert.equal(
    read.nodes.find((n) => n.id === "claim")?.content,
    "First claim",
  );
  assert.deepEqual(
    read.edges.map((e) => e.id),
    ["argument"],
  );
  assert.equal(read.edges[0].relation, "supports");
  const expected = preview.nodes.find((n) => n.id === "support")!;
  assert.deepEqual(
    [read.nodes[2].x, read.nodes[2].y],
    [expected.x, expected.y],
  );
  assert.equal(read.nextCanvasOffset, null);
  await assert.rejects(call("canvas_edit", args), { code: "WRITE_CONFLICT" });
});

test("invalid Markdown write arguments leave the visible preview and status untouched", async (t) => {
  const { call, item } = await markdownPreviewFixture(t);
  const span = { from: 3, to: 11, quote: "Findings" };
  await call("markdown_preview", {
    ...span,
    text: "Draft",
    sequence: 1,
    stepTitle: "Editing",
    progress: 42,
  });
  const initial = currentAgentEdit(item.id),
    status = currentAgentStatus(item.id);
  assert.equal(status?.title, "Editing");
  assert.equal(status?.progress, 42);
  for (const input of [
    { candidates: [] },
    {
      candidates: [{ replacement: "one", reason: "" }],
      assets: [{ bad: true }],
    },
  ]) {
    await assert.rejects(call("markdown_edit", { ...span, ...input }), {
      code: "INVALID_ARGUMENT",
    });
    assert.equal(currentAgentEdit(item.id), initial);
    assert.equal(currentAgentStatus(item.id), status);
  }
});

test("container planning uses the write scope; linked canvases cannot publish activity", async (t) => {
  await setupSlides(t);
  t.after(() => clearAgentEdits("planner"));
  const item = new Zotero.Item("presentation");
  Object.assign(item, { itemType: "presentation" });
  const linked = new Zotero.Item("attachment");
  linked.attachmentFilename = "Linked.canvas";
  linked.attachmentLinkMode = 2;
  await Zotero.DB.executeTransaction(async () => {
    await item.save();
    await linked.save();
  });
  const parent = { kind: "container", ref: itemRef(item) } as const;
  const canvas = { kind: "canvas", ref: itemRef(linked) } as const;
  const call = (
    target: typeof parent | typeof canvas,
    scopes: McpGrant["scopes"],
    args: Record<string, unknown> = {},
  ) =>
    dispatchMcp(
      { id: "planner", name: "Planner", targets: [target], scopes },
      {
        operation: "tool",
        name: "research_status",
        arguments: {
          uri: targetURI(target),
          source: sampleSource,
          state: "working",
          sequence: 1,
          ...args,
        },
      },
      () => {},
    );
  await assert.rejects(call(parent, ["read"]), { code: "SCOPE_DENIED" });
  await assert.rejects(call(canvas, ["write"]), { code: "TARGET_UNAVAILABLE" });
  assert.equal(currentAgentStatus(linked.id), null);
  await call(parent, ["write"], { title: "Plan a deck" });
  assert.equal(currentAgentStatus(item.id)?.title, "Plan a deck");
  await assert.rejects(
    call(parent, ["write"], { sequence: 2, target: { slideId: "missing" } }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.equal(currentAgentStatus(item.id)?.sequence, 1);
});
