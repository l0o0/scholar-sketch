import assert from "node:assert/strict";
import { lstatSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Window } from "happy-dom";
import { ARTIFACT_MIME_TYPE } from "../src/modules/artifacts/repository";
import { bindMcpPreferencePane } from "../src/modules/mcp/prefs";
import {
  listLocalMcpGrants,
  startLocalMcp,
  stopLocalMcp,
} from "../src/modules/mcp/server";
import { getString } from "../src/utils/locale";

test("local MCP settings grant scoped access, copy only the config path, and revoke the connection", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "sketch-mcp-prefs-"));
  const window = new Window({
    settings: { disableJavaScriptEvaluation: true },
  });
  const document = window.document as unknown as Document;
  const panel = document.createElement("div");
  panel.id = "zotero-scholar-sketch-mcp";
  document.body.append(panel);
  const report = {
    id: 1,
    key: "REPORT01",
    libraryID: 1,
    isAttachment: () => true,
    isRegularItem: () => false,
    attachmentLinkMode: 0,
    attachmentContentType: ARTIFACT_MIME_TYPE,
    getField: () => "Evidence report",
  };
  const article = {
    ...report,
    id: 2,
    key: "ARTICLE1",
    isRegularItem: () => true,
    itemType: "journalArticle",
  };
  let serial = 0;
  let clipboard = "";
  let listening = false;
  let confirm = false;
  Object.defineProperty(window, "confirm", { value: () => confirm });
  const globalBindings = {
    PathUtils: {
      join: path.join,
      parent: path.dirname,
      profileDir: path.join(root, "profile"),
    },
    Zotero: {
      isWin: process.platform === "win32",
      DataDirectory: { dir: root },
      Libraries: { userLibraryID: 1 },
      Users: { getCurrentUserID: () => 7 },
      Attachments: { LINK_MODE_IMPORTED_FILE: 0 },
      Items: {
        getAsync: async () => [report, article],
        getByLibraryAndKeyAsync: async (_library: number, key: string) =>
          key === report.key ? report : undefined,
      },
      File: {
        getContentsFromURLAsync: async () => "// packaged adapter fixture",
        pathToFile(target: string) {
          return {
            isSymlink: () => lstatSync(target).isSymbolicLink(),
            isDirectory: () => lstatSync(target).isDirectory(),
            isFile: () => lstatSync(target).isFile(),
            get permissions() {
              return lstatSync(target).mode;
            },
          };
        },
      },
    },
    IOUtils: {
      exists: (target: string) =>
        fs.access(target).then(
          () => true,
          () => false,
        ),
      stat: async (target: string) => ({
        type: (await fs.stat(target)).isDirectory() ? "directory" : "regular",
      }),
      makeDirectory: (target: string, options: { permissions: number }) =>
        fs.mkdir(target, { recursive: true, mode: options.permissions }),
      createUniqueFile: async (
        directory: string,
        prefix: string,
        mode: number,
      ) => {
        const target = path.join(directory, prefix + ++serial);
        await fs.writeFile(target, "", { flag: "wx", mode });
        return target;
      },
      read: async (target: string) => new Uint8Array(await fs.readFile(target)),
      readUTF8: (target: string) => fs.readFile(target, "utf8"),
      write: (target: string, bytes: Uint8Array) => fs.writeFile(target, bytes),
      writeUTF8: (target: string, content: string) =>
        fs.writeFile(target, content),
      move: fs.rename,
      remove: (target: string) => fs.rm(target, { force: true }),
    },
    ChromeUtils: {
      importESModule: () => ({
        HttpServer: class {
          identity = { primaryPort: 49168 };
          registerPathHandler() {}
          registerPrefixHandler() {}
          start() {
            listening = true;
          }
          stop(done: () => void) {
            listening = false;
            done();
          }
        },
      }),
    },
    ztoolkit: {
      getGlobal: () => ({
        ww: {
          openWindow: (...args: unknown[]) =>
            Object.assign(args.at(-1) as object, { dataOut: [1, 2] }),
        },
      }),
      Clipboard: class {
        addText(value: string) {
          clipboard = value;
          return this;
        }
        copy() {}
      },
    },
  };
  const descriptors = new Map(
    Object.keys(globalBindings).map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  for (const [name, value] of Object.entries(globalBindings))
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  t.after(async () => {
    panel.dispatchEvent(new window.Event("unload") as unknown as Event);
    await stopLocalMcp();
    await window.close();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  async function until(condition: () => boolean) {
    for (let n = 0; n < 100 && !condition(); n++) await delay(10);
    assert.ok(
      condition(),
      panel.querySelector("[role=status]")?.textContent ??
        "MCP settings did not settle",
    );
  }
  const button = (label: Parameters<typeof getString>[0]) => {
    const control = [...panel.querySelectorAll("button")].find(
      (button) => button.textContent === getString(label),
    );
    assert.ok(control, label);
    return control;
  };
  await startLocalMcp();
  const dispose = bindMcpPreferencePane(document);
  const form = panel.querySelector("form")!;
  const [name, read, review, write] = form.querySelectorAll("input");
  const grant = button("mcp-prefs-grant");
  assert.equal(grant.disabled, true);
  assert.equal(read.disabled && read.checked, true);
  assert.equal(write.checked, false);
  await until(() => form.getAttribute("aria-busy") === "false");
  name.value = "Methods client";
  review.checked = true;
  button("mcp-prefs-pick").click();
  await until(() => !grant.disabled);
  form.dispatchEvent(
    new window.Event("submit", { cancelable: true }) as unknown as Event,
  );
  await until(() => !!panel.querySelector(".zmd-mcp-connection"));
  const [registered] = await listLocalMcpGrants();
  assert.deepEqual(registered.scopes, ["read", "review"]);
  assert.equal(registered.targets.length, 1);
  assert.equal(registered.targets[0].ref.key, report.key);
  assert.equal(listening, true);
  button("mcp-prefs-copy-config").click();
  const client = Object.values(JSON.parse(clipboard).mcpServers)[0] as {
    args: string[];
  };
  assert.equal(client.args[1], "--config");
  const configPath = client.args[2];
  const stored = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.ok(stored.token);
  assert.equal(clipboard.includes(stored.token), false);
  if (process.platform !== "win32")
    assert.equal((await fs.stat(configPath)).mode & 0o777, 0o600);
  const revoke = button("mcp-prefs-revoke");
  revoke.click();
  assert.equal((await listLocalMcpGrants()).length, 1);
  confirm = true;
  revoke.click();
  await until(
    () =>
      panel.querySelector("[role=status]")?.textContent ===
      getString("mcp-prefs-revoked"),
  );
  assert.deepEqual(await listLocalMcpGrants(), []);
  assert.equal(listening, false);
  await assert.rejects(fs.stat(configPath), { code: "ENOENT" });
  dispose();
  assert.equal(panel.childElementCount, 0);
});
