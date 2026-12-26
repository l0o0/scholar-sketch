import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { clearAgentEdits } from "../src/modules/agent-edit-activity.ts";
import { prepareAsset } from "../src/modules/research-package/repository.ts";
import { collabService } from "../src/modules/markdown/collab-service.ts";
import { reviewRevision } from "../src/modules/markdown/review-model.ts";
import { slidesService } from "../src/modules/slides/service.ts";
import { dispatchMcp } from "../src/modules/mcp/dispatch.ts";
import { targetURI } from "../src/modules/research-package/target.ts";
import type { McpGrant } from "../src/modules/mcp/contract.ts";
import { withWorkspaceAssets } from "../src/modules/mcp/workspace-assets.ts";
import { MAX_ASSET_BYTES } from "../src/modules/research-package/schema.ts";
import {
  sampleDeck,
  sampleSource,
  setupSlides,
} from "./helpers/slides-fixture.ts";

import { workspaceHost } from "./helpers/mcp-workspace.ts";

afterEach(() => clearAgentEdits());

const posixWorkspace = {
  skip: process.platform === "win32" && "Windows uses inline MCP assets",
};

test("inline research assets reject retired report file types", async () => {
  await assert.rejects(
    prepareAsset({
      id: "table",
      mimeType: "text/csv",
      base64: Buffer.from("time,observation").toString("base64"),
    }),
    { code: "INVALID_ARGUMENT", message: "Invalid asset MIME type" },
  );
});

test(
  "MCP preserves workspace images and cleans staging after a failed slide revision",
  posixWorkspace,
  async (t) => {
    const { host, staging, workspace, figure, png } = await workspaceHost(t);
    const original = await slidesService.create({
      deck: sampleDeck,
      source: sampleSource,
    });
    const target = { kind: "slides", ref: original.ref } as const;
    const grant: McpGrant = {
      id: "workspace-reader",
      name: "research",
      scopes: ["read", "write"],
      targets: [target],
      workspaceRoots: [workspace],
    };
    const csv = Buffer.from("sample,count\na,42\n");
    const table = path.join(workspace, "table.csv");
    await fs.writeFile(table, csv);
    const uri = targetURI(target);
    const call = (name: string, args: Record<string, unknown>) =>
      dispatchMcp(
        grant,
        { operation: "tool", name, arguments: { uri, ...args } },
        () => {},
      );
    const args = {
      expectedRevision: original.revision,
      source: sampleSource,
      deck: {
        ...sampleDeck,
        slides: [
          {
            id: "first",
            layout: "content",
            blocks: [
              { id: "figure", type: "image", asset: "assets/fig-1.png" },
            ],
          },
        ],
      },
      assets: [{ id: "fig-1", mimeType: "image/png", path: figure }],
    };
    const updated = (await call("slides_update", args)) as {
      revision: string;
    };
    const saved = await slidesService.read(original.ref, updated.revision);
    const block = saved.deck.slides[0].blocks[0];
    assert.ok(block.type === "image");
    const loaded = (await call("asset_read", {
      asset: block.asset,
      revision: updated.revision,
    })) as { base64: string };
    assert.deepEqual(Buffer.from(loaded.base64, "base64"), png);
    await assert.rejects(
      call("slides_update", {
        ...args,
        assets: [{ id: "table", mimeType: "text/csv", path: table }],
      }),
      { code: "FILE_TYPE_NOT_ALLOWED" },
    );
    await assert.rejects(call("slides_update", args), {
      code: "WRITE_CONFLICT",
    });
    assert.deepEqual(await fs.readdir(staging), []);
    assert.deepEqual(await fs.readFile(figure), png);
    assert.deepEqual(await fs.readFile(table), csv);
    await assert.rejects(
      call("slides_update", {
        ...args,
        assets: [
          { ...args.assets[0], path: path.join(host.root, "unavailable.png") },
        ],
      }),
      { code: "FILE_OUTSIDE_WORKSPACE" },
    );
    await assert.rejects(
      call("slides_update", {
        ...args,
        assets: [{ ...args.assets[0], base64: png.toString("base64") }],
      }),
      { code: "INVALID_ARGUMENT" },
    );
    const wrongType = path.join(workspace, "mistyped.png");
    await fs.writeFile(wrongType, csv);
    await assert.rejects(
      call("slides_update", {
        ...args,
        assets: [{ ...args.assets[0], path: wrongType }],
      }),
      { code: "FILE_TYPE_NOT_ALLOWED" },
    );
    assert.deepEqual(await fs.readdir(staging), []);
  },
);

test(
  "workspace imports report an unsupported file type and reject empty files before committing",
  posixWorkspace,
  async (t) => {
    const { workspace, staging } = await workspaceHost(t);
    const file = path.join(workspace, "empty.png");
    await fs.writeFile(file, "");
    const write = (mimeType: string) =>
      withWorkspaceAssets(
        [{ id: "table", mimeType, path: file }],
        [workspace],

        () => {},
        async () => assert.fail("invalid input committed"),
      );
    await assert.rejects(write("text/css"), { code: "FILE_TYPE_NOT_ALLOWED" });
    await assert.rejects(write("image/png"), { code: "INVALID_ARGUMENT" });
    assert.deepEqual(await fs.readdir(staging), []);
  },
);

test(
  "macOS imports the same file with alternative spellings of its authorized root",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const { workspace, png } = await workspaceHost(t);
    const name = "Références-中文-Maße-Σ-µm";
    const root = path.join(workspace, name);
    await fs.mkdir(root);
    const file = "Résumé.png";
    await fs.writeFile(path.join(root, file), png);
    const alias = path.join(workspace, "MonRépertoire");
    await fs.symlink(root, alias, "dir");
    for (const [approved, spelling] of [
      [root, name.toUpperCase()],
      [root, name.replace("ß", "ẞ").replace("Σ", "ς")],
      [root, name.normalize("NFD")],
      [alias + "/", path.basename(alias).normalize("NFD")],
    ]) {
      const submitted = path.join(workspace, spelling, file.normalize("NFD"));
      const write = () =>
        withWorkspaceAssets(
          [{ id: "table", mimeType: "image/png", path: submitted }],
          [root],

          () => {},
          async (files) => {
            const prepared = await prepareAsset(files?.[0]);
            assert.deepEqual(Buffer.from(prepared.bytes), png);
          },
          approved === root ? {} : { [approved]: root },
        );
      if (
        await fs.stat(submitted).then(
          () => true,
          () => false,
        )
      )
        await write();
      else await assert.rejects(write(), { code: "FILE_OUTSIDE_WORKSPACE" });
    }
  },
);

test(
  "path images remain referenced after reopening slides and accepting a Markdown suggestion",
  posixWorkspace,
  async (t) => {
    const { host, workspace, figure, png, staging } = await workspaceHost(t);
    const slides = await slidesService.create({
      deck: sampleDeck,
      source: sampleSource,
    });
    const slideTarget = { kind: "slides", ref: slides.ref } as const;
    const item = new Zotero.Item("attachment");
    item.attachmentFilename = "methods.md";
    item.attachmentContentType = "text/markdown";
    await Zotero.DB.executeTransaction(async () => {
      await item.save();
    });
    const directory = path.join(host.storage, item.key);
    await fs.mkdir(directory);
    const filename = path.join(directory, item.attachmentFilename);
    const draft = "Observations";
    await fs.writeFile(filename, draft);
    const mdTarget = {
      kind: "markdown",
      ref: { library: { type: "user" }, key: item.key },
    } as const;
    const grant: McpGrant = {
      id: "workspace-writer",
      name: "research",
      targets: [slideTarget, mdTarget],
      scopes: ["read", "write"],
      workspaceRoots: [workspace],
    };
    const image = { id: "fig-1", mimeType: "image/png", path: figure };
    const call = (name: string, args: Record<string, unknown>) =>
      dispatchMcp(
        grant,
        { operation: "tool", name, arguments: args },
        () => {},
      );
    await call("slides_update", {
      uri: targetURI(slideTarget),
      expectedRevision: slides.revision,
      source: sampleSource,
      assets: [image],
      deck: {
        ...sampleDeck,
        slides: sampleDeck.slides.map((slide, i) =>
          i
            ? slide
            : {
                ...slide,
                blocks: [
                  ...slide.blocks,
                  { id: "figure", type: "image", asset: "assets/fig-1.png" },
                ],
              },
        ),
      },
    });
    const saved = await slidesService.read(slides.ref);
    const block = saved.deck.slides[0].blocks.find((b) => b.type === "image");
    assert.ok(block?.type === "image");
    const fetched = (await call("asset_read", {
      uri: targetURI(slideTarget),
      revision: saved.revision,
      asset: block.asset,
    })) as { base64: string };
    assert.deepEqual(Buffer.from(fetched.base64, "base64"), png);
    const edit = (await call("markdown_edit", {
      uri: targetURI(mdTarget),
      expectedRevision: await reviewRevision(draft),
      source: sampleSource,
      assets: [image],
      from: draft.length,
      to: draft.length,
      quote: "",
      candidates: [
        { replacement: "\n![Figure](review/fig-1)", reason: "Include figure" },
      ],
    })) as { id: string };
    assert.equal(await fs.readFile(filename, "utf8"), draft);
    const state = await collabService.getState(item.id);
    const suggestion = state.suggestions.find((s) => s.id === edit.id)!;
    assert.ok(suggestion);
    const candidate = suggestion.candidates[0];
    const ref = candidate.replacement.match(
      /!\[Figure\]\((review\/[^)]+)\)/,
    )?.[1];
    assert.ok(ref);
    assert.deepEqual(await fs.readFile(path.join(directory, ref)), png);
    await collabService.acceptCandidate(item.id, suggestion.id, candidate.id);
    const linked = (await fs.readFile(filename, "utf8")).match(
      /!\[Figure\]\((assets\/[^)]+)\)/,
    )?.[1];
    assert.ok(linked);
    assert.deepEqual(await fs.readFile(path.join(directory, linked)), png);
    assert.deepEqual(await fs.readdir(staging), []);
  },
);

test(
  "a batch shares one resource budget across inline and workspace files and discards staging on permission loss",
  posixWorkspace,
  async (t) => {
    const { host, workspace, staging, png } = await workspaceHost(t);
    const file = path.join(workspace, "measurement.png");
    await fs.writeFile(file, png);
    await fs.truncate(file, MAX_ASSET_BYTES);
    const incoming = { mimeType: "image/png", path: file };
    const entries = [
      { id: "summary", mimeType: "image/png", base64: png.toString("base64") },
      ...[1, 2, 3, 4].map((n) => ({ ...incoming, id: "data-" + n })),
    ];
    await assert.rejects(
      withWorkspaceAssets(
        entries,
        [workspace],

        () => {},
        async () => assert.fail("over-budget write"),
      ),
      { code: "LIMIT_EXCEEDED" },
    );
    assert.deepEqual(await fs.readdir(staging), []);
    let authorized = true;
    host.beforeWrite((target) => {
      if (path.dirname(path.dirname(target)) === staging) authorized = false;
    });
    await assert.rejects(
      withWorkspaceAssets(
        [{ ...incoming, id: "one" }],
        [workspace],

        () => {
          if (!authorized) throw new Error("grant changed");
        },
        async () => assert.fail("revoked write"),
      ),
      /grant changed/,
    );
    assert.deepEqual(await fs.readdir(staging), []);
    assert.equal((await fs.stat(file)).size, MAX_ASSET_BYTES);
  },
);

test("hosts without descriptor access retain inline import", async (t) => {
  await setupSlides(t);
  Object.assign(Zotero, { isMac: false, isLinux: false, isWin: true });
  const meta = { id: "attachment", mimeType: "image/png" };
  await assert.rejects(
    withWorkspaceAssets(
      [{ ...meta, path: "C:\\Research\\data.png" }],
      ["C:\\Research"],

      () => {},
      async () => assert.fail("unsupported path import"),
    ),
    { code: "FILE_NOT_READABLE" },
  );
  const files = await withWorkspaceAssets(
    [
      {
        ...meta,
        base64:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=",
      },
    ],
    [],

    () => {},
    async (assets) => assets,
  );
  assert.equal(files?.length, 1);
});

test(
  "an approved visible directory alias imports from its original root",
  posixWorkspace,
  async (t) => {
    const { workspace, host, png } = await workspaceHost(t);
    const links = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "sketch-mcp-links-")),
    );
    t.after(() => fs.rm(links, { recursive: true, force: true }));
    const visibleRoot = path.join(links, "Research");
    await fs.symlink(workspace, visibleRoot, "dir");
    const original = await slidesService.create({
      deck: sampleDeck,
      source: sampleSource,
    });
    const target = { kind: "slides", ref: original.ref } as const;
    const uri = targetURI(target);
    const grant: McpGrant = {
      id: "alias-test",
      name: "Research",
      scopes: ["read", "write"],
      targets: [target],
      workspaceRoots: [workspace],
      workspaceAliases: { [visibleRoot]: workspace },
    };
    const write = (dir: string, revision: string) =>
      dispatchMcp(
        grant,
        {
          operation: "tool",
          name: "slides_update",
          arguments: {
            uri,
            expectedRevision: revision,
            source: sampleSource,
            deck: {
              ...sampleDeck,
              slides: [
                {
                  id: "first",
                  layout: "content",
                  blocks: [
                    {
                      type: "image",
                      id: "figure",
                      asset: "assets/display.png",
                    },
                  ],
                },
              ],
            },
            assets: [
              {
                id: "display",
                mimeType: "image/png",
                path: path.join(dir, "figure.png"),
              },
            ],
          },
        },
        () => {},
      ) as Promise<{ revision: string }>;
    const saved = await write(visibleRoot, original.revision);
    const block = (await slidesService.read(original.ref, saved.revision)).deck
      .slides[0].blocks[0];
    assert.ok(block.type === "image");
    const asset = (await dispatchMcp(
      grant,
      {
        operation: "tool",
        name: "asset_read",
        arguments: { uri, revision: saved.revision, asset: block.asset },
      },
      () => {},
    )) as { base64: string };
    assert.deepEqual(Buffer.from(asset.base64, "base64"), png);
    await fs.unlink(visibleRoot);
    await fs.symlink(host.storage, visibleRoot, "dir");
    await assert.rejects(write(visibleRoot, saved.revision), {
      code: "FILE_OUTSIDE_WORKSPACE",
    });
    const other = path.join(links, "Unselected");
    await fs.symlink(workspace, other, "dir");
    await assert.rejects(write(other, saved.revision), {
      code: "FILE_OUTSIDE_WORKSPACE",
    });
  },
);
