import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  exportTarget,
  writeExportTarget,
} from "../src/modules/slides/export-target";

async function setup(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "slides-export-"));
  const names = ["IOUtils", "PathUtils", "ztoolkit"] as const;
  const previous = names.map((key) => [key, Reflect.get(globalThis, key)]);
  let unique = 0;
  let beforeWrite: (() => Promise<void>) | undefined;
  const io = {
    exists: async (target: string) =>
      fs.access(target).then(
        () => true,
        () => false,
      ),
    stat: async (target: string) => {
      const info = await fs.stat(target);
      return {
        type: info.isFile() ? "regular" : "directory",
        size: info.size,
        lastModified: info.mtimeMs,
      };
    },
    computeHexDigest: async (file: string, algorithm: string) =>
      createHash(algorithm)
        .update(await fs.readFile(file))
        .digest("hex"),
    createUniqueFile: async (parent: string, prefix: string) => {
      const file = path.join(parent, `${prefix}-${unique++}`);
      await fs.writeFile(file, "", { flag: "wx" });
      return file;
    },
    write: async (
      target: string,
      bytes: Uint8Array,
      options: { tmpPath?: string } = {},
    ) => {
      await beforeWrite?.();
      if (options.tmpPath) {
        await fs.writeFile(options.tmpPath, bytes);
        await fs.rename(options.tmpPath, target);
      } else await fs.writeFile(target, bytes);
      return bytes.length;
    },
    move: async (
      from: string,
      to: string,
      options: { noOverwrite?: boolean } = {},
    ) => {
      if (options.noOverwrite && (await io.exists(to)))
        throw new Error("NotAllowedError: exists");
      await fs.rename(from, to);
    },
    remove: (target: string) => fs.rm(target, { force: true }),
  };
  Object.assign(globalThis, {
    IOUtils: io,
    PathUtils: { parent: (target: string) => path.dirname(target) },
    ztoolkit: { log() {} },
  });
  t.after(async () => {
    for (const [key, value] of previous)
      if (value === undefined) Reflect.deleteProperty(globalThis, key);
      else Reflect.set(globalThis, key, value);
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    root,
    onWrite: (hook: () => Promise<void>) => (beforeWrite = hook),
    leftovers: async () =>
      (await fs.readdir(root)).filter((name) => name.startsWith(".")),
  };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const ok = () => {};

test("a new export is created, adding the missing extension", async (t) => {
  const { root, leftovers } = await setup(t);
  const target = await exportTarget(
    path.join(root, "Talk"),
    /\.pptx$/i,
    ".pptx",
  );
  assert.equal(target.path, path.join(root, "Talk.pptx"));
  assert.equal(target.baseline, null);
  await writeExportTarget(target, bytes("deck"), ok);
  assert.equal(await fs.readFile(target.path, "utf8"), "deck");
  assert.deepEqual(await leftovers(), []);
});

test("an existing file reached only by adding the extension is refused", async (t) => {
  const { root } = await setup(t);
  await fs.writeFile(path.join(root, "Talk.html"), "mine");
  await assert.rejects(
    exportTarget(path.join(root, "Talk"), /\.html?$/i, ".html"),
    /slides-view-export-exists/,
  );
  assert.equal(await fs.readFile(path.join(root, "Talk.html"), "utf8"), "mine");
});

test("a file that appears during the export is not overwritten", async (t) => {
  const { root, leftovers } = await setup(t);
  const target = await exportTarget(
    path.join(root, "Talk.pptx"),
    /\.pptx$/i,
    ".pptx",
  );
  await fs.writeFile(target.path, "other program");
  await assert.rejects(
    writeExportTarget(target, bytes("deck"), ok),
    /slides-view-export-conflict/,
  );
  assert.equal(await fs.readFile(target.path, "utf8"), "other program");
  assert.deepEqual(await leftovers(), []);
});

test("a chosen file is replaced, unless it changed meanwhile", async (t) => {
  const { root, leftovers } = await setup(t);
  const file = path.join(root, "Talk.html");
  await fs.writeFile(file, "old export");
  const target = await exportTarget(file, /\.html?$/i, ".html");
  assert.ok(target.baseline);
  await writeExportTarget(target, bytes("new export"), ok);
  assert.equal(await fs.readFile(file, "utf8"), "new export");

  const again = await exportTarget(file, /\.html?$/i, ".html");
  await fs.writeFile(file, "edited elsewhere, longer");
  await assert.rejects(
    writeExportTarget(again, bytes("newer export"), ok),
    /slides-view-export-conflict/,
  );
  assert.equal(await fs.readFile(file, "utf8"), "edited elsewhere, longer");
  assert.deepEqual(await leftovers(), []);
});

test("a same-size external replacement with the same timestamp is preserved", async (t) => {
  const { root, leftovers } = await setup(t);
  const time = new Date("2026-01-01T00:00:00Z");
  for (const suffix of [".html", ".pptx"]) {
    const file = path.join(root, "Talk" + suffix);
    await fs.writeFile(file, "mine");
    await fs.utimes(file, time, time);
    const target = await exportTarget(file, /\.(html|pptx)$/i, suffix);
    await fs.writeFile(file, "next");
    await fs.utimes(file, time, time);
    await assert.rejects(
      writeExportTarget(target, bytes("new export"), ok),
      /slides-view-export-conflict/,
    );
    assert.equal(await fs.readFile(file, "utf8"), "next");
  }
  assert.deepEqual(await leftovers(), []);
});

test("a failed content check aborts the overwrite and removes the temporary file", async (t) => {
  const { root, leftovers } = await setup(t);
  const file = path.join(root, "Talk.html");
  await fs.writeFile(file, "keep this");
  const target = await exportTarget(file, /\.html?$/i, ".html");
  t.mock.method(IOUtils, "computeHexDigest", async () => {
    throw new Error("cannot read target");
  });
  await assert.rejects(
    writeExportTarget(target, bytes("deck"), ok),
    /cannot read target/,
  );
  assert.equal(await fs.readFile(file, "utf8"), "keep this");
  assert.deepEqual(await leftovers(), []);
});

test("a cancelled export writes nothing", async (t) => {
  const { root, leftovers } = await setup(t);
  const target = await exportTarget(
    path.join(root, "Talk.pptx"),
    /\.pptx$/i,
    ".pptx",
  );
  await assert.rejects(
    writeExportTarget(target, bytes("deck"), () => {
      throw new Error("cancelled");
    }),
    /cancelled/,
  );
  assert.equal(
    await fs.access(target.path).then(
      () => true,
      () => false,
    ),
    false,
  );
  assert.deepEqual(await leftovers(), []);
});
