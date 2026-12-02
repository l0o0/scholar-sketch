import assert from "node:assert/strict";
import { lstatSync, mkdirSync } from "node:fs";
import {
  access,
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
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  importArtifactPackage,
  exportArtifactPackage,
} from "../src/modules/artifacts/package";
import { artifactApi } from "../src/modules/artifacts/api";
import type {
  AssetInput,
  ReportContent,
  ArtifactRevision,
} from "../src/modules/artifacts/schema";

const example = fileURLToPath(
  new URL("../examples/artifacts/study-comparison", import.meta.url),
);
async function disk(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "scholar-package-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  class LocalFile {
    constructor(public path: string) {}
    clone() {
      return new LocalFile(this.path);
    }
    append(leaf: string) {
      this.path = join(this.path, leaf);
    }
    isSymlink() {
      return lstatSync(this.path).isSymbolicLink();
    }
    create() {
      mkdirSync(this.path);
    }
  }
  const io = {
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
    exists: (p: string) =>
      access(p).then(
        () => true,
        () => false,
      ),
    makeDirectory: (p: string) => mkdir(p, { recursive: true }),
    write: (p: string, b: Uint8Array) => writeFile(p, b, { flag: "wx" }),
    writeUTF8: (p: string, s: string) => writeFile(p, s, { flag: "wx" }),
    move: rename,
    remove: (p: string) => rm(p, { recursive: true, force: true }),
  };
  const globals = globalThis as Record<string, unknown>;
  const host = {
    IOUtils: io,
    PathUtils: { join, parent: dirname },
    Components: { interfaces: { nsIFile: { DIRECTORY_TYPE: 1 } } },
    Zotero: {
      File: { pathToFile: (p: string) => new LocalFile(p) },
      Utilities: { randomString: () => "unique" },
      getMainWindow: () => ({ crypto }),
    },
  };
  for (const [key, value] of Object.entries(host)) {
    const previous = Object.getOwnPropertyDescriptor(globals, key);
    Object.defineProperty(globals, key, {
      configurable: true,
      value,
      writable: true,
    });
    t.after(() => {
      if (previous) Object.defineProperty(globals, key, previous);
      else delete globals[key];
    });
  }
  await cp(example, join(dir, "input"), { recursive: true });
  return { dir, manifest: join(dir, "input", "artifact.json"), io };
}

test("an exported revision reimports with its image, dataset, content and attribution", async (t) => {
  const { dir, manifest, io } = await disk(t);
  const fixture = JSON.parse(await readFile(manifest, "utf8"));
  const captured: { assets: AssetInput[]; content: ReportContent }[] = [];
  const summary = {
    kind: "report" as const,
    ref: { library: { type: "user" as const }, key: "ABCD1234" },
    itemID: 1,
    title: fixture.title,
    currentRevision: "1".repeat(64),
    updatedAt: fixture.source.at,
    revisionCount: 1,
    preview: "",
    sourceCount: 0,
    unresolvedCount: 0,
  };
  t.mock.method(
    artifactApi,
    "create",
    async (input: (typeof captured)[number]) => {
      captured.push(input);
      return summary;
    },
  );
  await importArtifactPackage(manifest);
  t.mock.method(artifactApi, "get", async () => summary);
  const revision: ArtifactRevision = {
    kind: "report",
    content: captured[0].content,
    source: fixture.source,
    createdAt: fixture.source.at,
    revisionId: summary.currentRevision,
    issues: [],
    assets: captured[0].assets.map(({ base64, ...a }) => ({
      ...a,
      size: Buffer.from(base64, "base64").length,
    })),
  };
  t.mock.method(artifactApi, "getRevision", async () => revision);
  t.mock.method(artifactApi, "getAsset", async (_ref: unknown, id: string) =>
    captured[0].assets.find((a) => a.id === id),
  );
  const destination = await exportArtifactPackage(summary.ref, dir);
  const exported = JSON.parse(
    await readFile(join(destination, "artifact.json"), "utf8"),
  );
  assert.equal(exported.source.sessionId, fixture.source.sessionId);
  assert.deepEqual(Object.keys(exported).sort(), Object.keys(fixture).sort());
  await importArtifactPackage(join(destination, "artifact.json"));
  assert.deepEqual(captured[1], captured[0]);

  const failDirectory = join(dir, "unpublished");
  await mkdir(failDirectory);
  t.mock.method(io, "write", async () => {
    throw Error("disk full");
  });
  await assert.rejects(
    exportArtifactPackage(summary.ref, failDirectory),
    /disk full/,
  );
  assert.deepEqual(await readdir(failDirectory), []);
});

test("a damaged or escaping resource is rejected before creating any Zotero item", async (t) => {
  const { dir, manifest } = await disk(t);
  const source = JSON.parse(await readFile(manifest, "utf8"));
  const create = t.mock.method(artifactApi, "create", async () => {
    throw Error("unexpected create");
  });
  const alter = async (path: string, sha256 = source.assets[0].sha256) => {
    await writeFile(
      manifest,
      JSON.stringify({
        ...source,
        assets: [{ ...source.assets[0], path, sha256 }],
      }),
    );
    await assert.rejects(importArtifactPackage(manifest), (err) =>
      ["INVALID_ARGUMENT", "INCOMPLETE_PACKAGE"].includes(
        (err as { code: string }).code,
      ),
    );
  };
  await alter("../outside.dat");
  await alter("assets/../../outside.dat");
  await alter("assets/sample-sizes.png", "0".repeat(64));
  await rename(join(dir, "input", "assets"), join(dir, "original-assets"));
  await symlink(join(dir, "original-assets"), join(dir, "input", "assets"));
  await alter("assets/sample-sizes.png");
  assert.equal(create.mock.callCount(), 0);
});
