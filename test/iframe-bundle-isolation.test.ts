import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import config from "../zotero-plugin.config.ts";

interface Bundle {
  outputFiles: { path: string; text: string }[];
  metafile: {
    outputs: Record<
      string,
      { entryPoint?: string; inputs: Record<string, { bytesInOutput: number }> }
    >;
  };
}
// Bundle with the same esbuild copy the release build uses.
const esbuild = createRequire(
  realpathSync("node_modules/zotero-plugin-scaffold/package.json"),
)("esbuild") as { build(options: object): Promise<Bundle> };

// Editor, whiteboard and slides iframes and the preview worker must stay
// independent of the host. Their shared modules live under src/, so an import
// that reaches Zotero, ztoolkit or chrome-only IO would otherwise go unnoticed
// until the sandboxed page fails or shows raw message IDs in Zotero.
const HOST_GLOBAL =
  /\b(?:Zotero|ztoolkit|Services|ChromeUtils|Components|IOUtils|PathUtils)(?:\.[A-Za-z_$]|\[)|\btypeof\s+(?:Zotero|ztoolkit|addon)\b/g;
// Host runtime modules that tolerate a missing Zotero and would fail quietly.
const HOST_MODULE =
  /^src\/(?:addon|hooks|index|utils\/(?:locale|ztoolkit|prefs|shutdown))\.ts$/;

const options = config.build?.esbuildOptions;
assert.ok(Array.isArray(options));
const isolated = options.filter((option) => {
  const entries = Array.isArray(option.entryPoints) ? option.entryPoints : [];
  return !entries.includes("src/index.ts");
});

test("every isolated build is checked", () => {
  const entries = isolated.flatMap((option) =>
    Array.isArray(option.entryPoints) ? option.entryPoints : [],
  );
  for (const expected of [
    "src/editor/bootstrap.ts",
    "packages/whiteboard/src/bootstrap.tsx",
    "packages/slides/src/bootstrap.tsx",
  ])
    assert.ok(entries.includes(expected), expected);
});

for (const option of isolated) {
  const [entry] = Array.isArray(option.entryPoints) ? option.entryPoints : [];
  test(`${entry} bundles without host runtime code`, async () => {
    const result = await esbuild.build({
      ...option,
      write: false,
      plugins: [],
      metafile: true,
      logLevel: "silent",
    });
    const scripts = result.outputFiles.filter((file) =>
      file.path.endsWith(".js"),
    );
    assert.ok(scripts.length, "the build must emit JavaScript");
    const globals = new Set(
      scripts.flatMap((file) => file.text.match(HOST_GLOBAL) ?? []),
    );
    assert.deepEqual([...globals], []);
    const hostModules = Object.values(result.metafile.outputs).flatMap(
      (output) =>
        Object.entries(output.inputs)
          .filter(
            ([path, input]) => HOST_MODULE.test(path) && input.bytesInOutput,
          )
          .map(([path]) => path),
    );
    assert.deepEqual(hostModules, []);
  });
}
