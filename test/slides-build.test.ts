import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import config from "../zotero-plugin.config.ts";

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
