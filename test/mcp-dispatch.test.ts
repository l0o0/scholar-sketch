import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file.ts";
import { emptyCanvasDocument } from "../packages/whiteboard/src/model/document.ts";
import {
  applyCanvasArtifactPlacement,
  canvasQuestionNode,
} from "../packages/whiteboard/src/model/artifact.ts";
import { artifactService } from "../src/modules/artifacts/service.ts";
import {
  clearMcpArtifactEdits,
  watchArtifactEdits,
} from "../src/modules/artifacts/edit-activity.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { targetURI, type McpGrant } from "../src/modules/mcp/contract.ts";
import { slidesApi } from "../src/modules/slides/api.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import {
  setupSlides,
  sampleDeck,
  sampleSource,
} from "./helpers/slides-fixture.ts";

test("an artifact grant can read and retain only published revision assets", async (t) => {
  const fixture = await setupSlides(t);
  await fs.mkdir(fixture.storage);
  const content = {
    blocks: [{ id: "intro", type: "markdown", markdown: "Saved report." }],
  };
  const doc = await artifactService.create({
    title: "Research",
    source: sampleSource,
    kind: "report",
    content,
  });
  const tmp = await artifactService.putAsset(doc.ref, {
    mimeType: "text/csv",
    base64: Buffer.from("one,two\n").toString("base64"),
  });
  const target = { kind: "artifact", ref: doc.ref } as const;
  const grant: McpGrant = {
    id: "reader1",
    name: "Review",
    targets: [target],
    scopes: ["read", "write"],
  };
  const call = (name: string, options: Record<string, unknown>) =>
    dispatchMcp(
      grant,
      {
        operation: "tool",
        name,
        arguments: { uri: targetURI(target), ...options },
      },
      () => {},
    );
  await assert.rejects(call("asset_read", { asset: tmp.id }), {
    code: "ASSET_NOT_FOUND",
  });
  const phases: string[][] = [];
  t.after(() => clearMcpArtifactEdits(grant.id));
  t.after(
    watchArtifactEdits(doc.ref, (edits) => {
      phases.push(edits.map((edit) => edit.phase));
    }),
  );
  const preview = {
    expectedRevision: doc.currentRevision,
    source: sampleSource,
    sequence: 1,
    text: "Working passage",
    blockId: "intro",
  };
  await assert.rejects(
    dispatchMcp(
      { ...grant, scopes: ["read"] },
      {
        operation: "tool",
        name: "artifact_preview",
        arguments: { ...preview, uri: targetURI(target) },
      },
      () => {},
    ),
    { code: "SCOPE_DENIED" },
  );
  assert.deepEqual(phases.at(-1), []);
  await call("artifact_preview", preview);
  assert.deepEqual(phases.at(-1), ["editing"]);
  await assert.rejects(
    call("artifact_revise", {
      source: sampleSource,
      expectedRevision: doc.currentRevision,
      content,
      assetIds: [tmp.id],
    }),
    { code: "INVALID_ARGUMENT" },
  );
  assert.ok(phases.some((phase) => phase.includes("saving")));
  assert.deepEqual(phases.at(-1), []);
  assert.equal(
    (await artifactService.get(doc.ref)).currentRevision,
    doc.currentRevision,
  );
  assert.equal(
    (await artifactService.getAsset(doc.ref, tmp.id)).mimeType,
    "text/csv",
  );
});

test("a canvas question reveals a fixed report preview only to a separately authorized reader", async (t) => {
  const fixture = await setupSlides(t);
  await fs.mkdir(fixture.storage);
  Object.assign(Zotero.Items, { get: (id: number) => fixture.items.get(id) });
  const report = await artifactService.create({
    title: "Field report",
    source: sampleSource,
    kind: "report",
    content: {
      blocks: [{ type: "markdown", id: "intro", markdown: "Observation." }],
    },
  });
  const board = new Zotero.Item("attachment");
  board.attachmentFilename = "Questions.canvas";
  board.attachmentContentType = "application/json";
  await Zotero.DB.executeTransaction(async () => {
    await board.save();
  });
  const document = emptyCanvasDocument();
  const placement = applyCanvasArtifactPlacement(document, {
    nodeIds: ["report-card"],
    items: [
      {
        ref: report.ref,
        pinned: true,
        snapshot: {
          revisionId: report.currentRevision,
          title: "Field report",
          preview: "Private measurement",
          sourceCount: 0,
          unresolvedCount: 0,
        },
      },
    ],
  });
  document.nodes = [
    ...placement.nodes!,
    canvasQuestionNode(
      "question",
      "Compare the measurements",
      ["report-card"],
      { x: 0, y: 150 },
    ),
  ];
  await fs.mkdir(Zotero.Attachments.getStorageDirectory(board).path);
  const path = await board.getFilePathAsync();
  assert.ok(path);
  await fs.writeFile(path, serializeCanvasDocument(document));
  const target = {
    kind: "canvas",
    ref: { library: { type: "user" }, key: board.key },
  } as const;
  const grant: McpGrant = {
    id: "board-reader",
    name: "Researcher",
    scopes: ["read"],
    targets: [target],
  };
  const call = (name: string) =>
    dispatchMcp(
      grant,
      { operation: "tool", name, arguments: { uri: targetURI(target) } },
      () => {},
    );
  const read = async () =>
    JSON.parse(JSON.stringify(await call("canvas_questions")));
  const [question] = await read();
  assert.equal(question.id, "question");
  assert.deepEqual(question.cards, [
    { id: "report-card", kind: "artifact", previewStatus: "unavailable" },
  ]);
  grant.targets.push({ kind: "artifact", ref: report.ref });
  const [authorized] = await read();
  assert.equal(authorized.cards[0].text, "Private measurement");
  assert.equal(authorized.cards[0].revision, report.currentRevision);
  await assert.rejects(call("canvas_selection"), { code: "CANVAS_CHANGED" });
  await assert.rejects(call("research_finish_batch"), { code: "SCOPE_DENIED" });
});

test("MCP read and whole-deck write round-trip a bound deck without sending or erasing its CSS", async (t) => {
  await setupSlides(t);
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
  assert.equal(next.deck.title, "Revised title");
  assert.deepEqual(next.deck.style, bound.deck.style);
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
