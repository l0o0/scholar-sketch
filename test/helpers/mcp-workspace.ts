import { existsSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setupSlides } from "./slides-fixture.ts";

function setHostValue(t: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

export async function workspaceHost(t: TestContext) {
  const host = await setupSlides(t);
  await fs.mkdir(host.storage);
  const workspace = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "sketch-mcp-source-")),
  );
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const staging = path.join(host.root, "private-temp");
  await fs.mkdir(staging);
  Object.assign(PathUtils, { tempDir: staging });
  Object.assign(Zotero, { isMac: true });
  const pathToFile = Zotero.File.pathToFile;
  Object.assign(Zotero.File, {
    pathToFile: (filename: string) =>
      Object.assign(pathToFile(filename), {
        path: filename,
        exists: () => existsSync(filename),
        normalize() {
          this.path = realpathSync.native(filename);
        },
      }),
  });
  setHostValue(t, "addon", { data: { config: { addonRef: "scholarsketch" } } });
  setHostValue(t, "Services", {
    dirsvc: { get: () => ({ parent: { path: "/runtime" } }) },
  });
  setHostValue(t, "Ci", { nsIFile: {} });
  // Replace the platform file-descriptor API only. The actual dispatch, file
  // admission, staging and the complete domain commit use production code.
  setHostValue(
    t,
    "ChromeWorker",
    class {
      declare onmessage: (event: { data: { bytes: ArrayBuffer } }) => void;
      async postMessage(request: { path: string }) {
        this.onmessage({
          data: {
            bytes: Uint8Array.from(await fs.readFile(request.path)).buffer,
          },
        });
      }
      terminate() {}
    },
  );
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=",
    "base64",
  );
  const figure = path.join(workspace, "figure.png");
  await fs.writeFile(figure, png);
  return { host, staging, workspace, figure, png };
}
