import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { copyFile, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import config from "../zotero-plugin.config.ts";

interface BuildResult {
  outputFiles: { path: string; text: string }[];
  metafile: {
    outputs: Record<
      string,
      { inputs: Record<string, { bytesInOutput: number }> }
    >;
  };
}

const esbuild = createRequire(
  realpathSync("node_modules/zotero-plugin-scaffold/package.json"),
)("esbuild") as { build(options: object): Promise<BuildResult> };

test("the packaged slide document preserves mixed-case closing tags inside bundled JS and CSS", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "sketch-slides-build-"));
  const cwd = process.cwd();
  const win = new Window({ settings: { disableJavaScriptEvaluation: true } });
  t.after(async () => {
    process.chdir(cwd);
    await win.happyDOM.close();
    await rm(directory, { recursive: true, force: true });
  });
  const template = "addon/content/slides/index.html";
  await mkdir(join(directory, "addon/content/slides"), { recursive: true });
  await copyFile(template, join(directory, template));
  const options = config.build?.esbuildOptions;
  assert.ok(Array.isArray(options));
  const plugin = options
    .flatMap((o) => o.plugins ?? [])
    .find((p) => p.name === "slides-sandbox-document");
  assert.ok(plugin);
  type Bundle = {
    errors: unknown[];
    outputFiles: { path: string; text: string }[];
  };
  let emit: ((bundle: Bundle) => unknown) | undefined;
  plugin.setup({
    onEnd(cb) {
      emit = cb as typeof emit;
    },
  } as Parameters<typeof plugin.setup>[0]);
  assert.ok(emit);
  process.chdir(directory);
  const contents = "Example </ScRiPt> in slide text";
  await emit({
    errors: [],
    outputFiles: [
      {
        path: "slides.js",
        text: "globalThis.value = " + JSON.stringify(contents),
      },
      {
        path: "slides.css",
        text: 'p::before{content:"</StYlE> end"}p{display:block}',
      },
    ],
  });
  win.document.write(
    await readFile(join(directory, ".scaffold/build", template), "utf8"),
  );
  const script = win.document.querySelector("script")!;
  assert.equal(script.hasAttribute("src"), false);
  const ctx: Record<string, unknown> = {};
  runInNewContext(script.textContent, ctx);
  assert.equal(ctx.value, contents);
  const style = win.document.querySelector("style")!;
  assert.equal(style.sheet?.cssRules.length, 2);
  assert.match(style.textContent, /StYlE> end/);
});

test("packaged bundles deduplicate offline slides math fonts and omit react-dom/server from whiteboard", async () => {
  const options = config.build?.esbuildOptions;
  assert.ok(Array.isArray(options));
  const findEntry = (entry: string) => {
    const match = options.find(
      (o) => Array.isArray(o.entryPoints) && o.entryPoints.includes(entry),
    );
    assert.ok(match, `missing build config for ${entry}`);
    return match;
  };

  const host = findEntry("src/index.ts");
  assert.equal(host.minify, true);
  assert.match(
    String(host.define?.__SLIDES_MATH_CSS__ ?? ""),
    /data:font\/woff2;base64,/,
  );

  const slides = findEntry("packages/slides/src/bootstrap.tsx");
  assert.equal(slides.define?.__SLIDES_MATH_CSS__, '""');
  const slidesBuild = await esbuild.build({
    ...slides,
    write: false,
    plugins: [],
    metafile: true,
    logLevel: "silent",
  });
  const slidesJs = slidesBuild.outputFiles.find((f) => f.path.endsWith(".js"));
  assert.ok(slidesJs);
  assert.doesNotMatch(slidesJs.text, /data:font\/woff2;base64,/);

  const whiteboard = findEntry("packages/whiteboard/src/bootstrap.tsx");
  assert.equal(whiteboard.define?.["process.env.NODE_ENV"], '"production"');
  const whiteboardBuild = await esbuild.build({
    ...whiteboard,
    write: false,
    plugins: [],
    metafile: true,
    logLevel: "silent",
  });
  const serverInputs = Object.values(whiteboardBuild.metafile.outputs).flatMap(
    (output) =>
      Object.entries(output.inputs)
        .filter(
          ([file, info]) => /react-dom-server/.test(file) && info.bytesInOutput,
        )
        .map(([file]) => file),
  );
  assert.deepEqual(serverInputs, []);
});
