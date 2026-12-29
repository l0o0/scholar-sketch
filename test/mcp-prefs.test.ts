import assert from "node:assert/strict";
import { lstatSync, realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Window } from "happy-dom";
import { version } from "../package.json";
import { MCP_HTTP_VERSION } from "../src/modules/mcp/contract";
import { SLIDES_MIME_TYPE } from "../src/modules/slides/detect";
import { createMarkdownModalController } from "../src/modules/markdown/modal";
import {
  listLocalMcpGrants,
  setLocalMcpWorkspaceRoots,
  startLocalMcp,
  stopLocalMcp,
} from "../src/modules/mcp/server";
import { getString } from "../src/utils/locale";

test("local MCP settings manage scoped workspaces, HTTP configuration, rotation and revocation", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "sketch-mcp-prefs-"));
  const data = path.join(root, "data");
  const workspace = path.join(root, "agent-files");
  const selectedAlias = path.join(root, "visible-workspace");
  let pickedWorkspace = selectedAlias;
  await fs.mkdir(data);
  await fs.mkdir(workspace);
  await fs.symlink(
    workspace,
    selectedAlias,
    process.platform === "win32" ? "junction" : "dir",
  );
  const window = new Window({
    settings: { disableJavaScriptEvaluation: true },
  });
  const document = window.document as unknown as Document;
  let panel: HTMLElement;
  const deck = {
    id: 1,
    key: "SLIDE001",
    libraryID: 1,
    isAttachment: () => true,
    isRegularItem: () => false,
    attachmentLinkMode: 0,
    attachmentContentType: SLIDES_MIME_TYPE,
    getField: () => "Evidence deck",
  };
  const article = {
    ...deck,
    id: 2,
    key: "ARTICLE1",
    isRegularItem: () => true,
    itemType: "journalArticle",
  };
  const otherDeck = { ...deck, id: 3, key: "SLIDE002" };
  let selection = [deck, article];
  let serial = 0;
  let clipboard = "";
  const skill = await fs.readFile(
    new URL("../skills/scholar-sketch/SKILL.md", import.meta.url),
    "utf8",
  );
  let confirm = false;
  Object.defineProperty(window, "confirm", { value: () => confirm });
  const globalBindings = {
    addon: { data: { config: { addonRef: "sketch-test" } } },
    PathUtils: {
      join: path.join,
      parent: path.dirname,
      isAbsolute: path.isAbsolute,
      split: (p: string) => p.split(path.sep),
      profileDir: path.join(root, "profile"),
    },
    Zotero: {
      version: "10.0.9",
      Prefs: { get: () => undefined },
      isMac: true,
      isWin: false,
      DataDirectory: { dir: data },
      Server: { Endpoints: {}, port: 23155 },
      Libraries: { userLibraryID: 1 },
      Users: { getCurrentUserID: () => 7 },
      Attachments: { LINK_MODE_IMPORTED_FILE: 0 },
      Items: {
        getAsync: async () => selection,
        getByLibraryAndKeyAsync: async (_library: number, key: string) =>
          [deck, otherDeck].find((item) => item.key === key),
      },
      File: {
        getContentsFromURLAsync: async (url: string) => {
          assert.equal(
            url,
            "chrome://sketch-test/content/mcp/scholar-sketch/SKILL.md",
          );
          return skill;
        },
        pathToFile(target: string) {
          return {
            get path() {
              return target;
            },
            normalize: () => {
              target = realpathSync(target);
            },
            equals: (other: { path: string }) => target === other.path,
            contains: (other: { path: string }) =>
              other.path.startsWith(target + path.sep),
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
      getChildren: fs.readdir,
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
    ChromeWorker: class {},
    ztoolkit: {
      FilePicker: class {
        async open() {
          return pickedWorkspace;
        }
      },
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
  const modal = createMarkdownModalController(document);
  t.after(async () => {
    modal.destroy();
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
  modal.open("settings");
  const navigate = (page: string) =>
    document
      .querySelector<HTMLButtonElement>('[data-settings-page="' + page + '"]')!
      .click();
  navigate("mcp");
  panel = document.querySelector<HTMLElement>(".zmd-mcp-settings")!;
  await until(() => !!panel.querySelector("form"));
  assert.equal(document.querySelector("form form"), null);
  const form = panel.querySelector("form")!;
  const [name, read, review, write] = form.querySelectorAll("input");
  const grant = button("mcp-prefs-grant");
  assert.equal(grant.disabled, true);
  assert.equal(read.disabled && read.checked, true);
  assert.equal(write.checked, false);
  await until(() => form.getAttribute("aria-busy") === "false");
  const copySetup = button("mcp-prefs-copy-setup");
  const status = () => panel.querySelector("[role=status]")?.textContent;
  copySetup.click();
  await until(() => status() === getString("mcp-prefs-setup-copied"));
  const setup = clipboard;
  const skillStart = setup.indexOf("\n---\n") + 1;
  assert.ok(skillStart > 0);
  assert.equal(setup.slice(skillStart), skill);
  const instructions = setup.slice(0, skillStart);
  assert.ok(instructions.includes(getString("mcp-prefs-setup-prompt")));
  assert.ok(instructions.includes(MCP_HTTP_VERSION));
  assert.ok(instructions.includes("http://127.0.0.1:23155/scholar-sketch/mcp"));
  assert.ok(
    instructions.includes(
      "https://raw.githubusercontent.com/l0o0/scholar-sketch/v" +
        version +
        "/skills/scholar-sketch/SKILL.md",
    ),
  );
  assert.deepEqual(await listLocalMcpGrants(), []);
  button("mcp-prefs-add-workspace").click();
  await until(() => form.textContent?.includes(selectedAlias) === true);
  name.value = "Methods client";
  review.checked = true;
  navigate("general");
  navigate("mcp");
  assert.equal(
    document.querySelector<HTMLInputElement>(".zmd-mcp-settings input")?.value,
    "Methods client",
  );
  button("mcp-prefs-pick").click();
  await until(() => !grant.disabled);
  form.dispatchEvent(
    new window.Event("submit", { cancelable: true }) as unknown as Event,
  );
  await until(() => !!panel.querySelector(".zmd-mcp-connection"));
  const [registered] = await listLocalMcpGrants();
  assert.deepEqual(registered.scopes, ["read", "review"]);
  assert.equal(registered.targets.length, 1);
  assert.equal(registered.targets[0].ref.key, deck.key);
  assert.deepEqual(registered.workspaceRoots, [realpathSync(workspace)]);
  assert.deepEqual(registered.workspaceAliases, {
    [selectedAlias]: realpathSync(workspace),
  });
  await stopLocalMcp();
  await startLocalMcp();
  assert.deepEqual(
    (await listLocalMcpGrants())[0].workspaceAliases,
    registered.workspaceAliases,
  );
  button("mcp-prefs-copy-http").click();
  await until(
    () => clipboard.startsWith("{") && clipboard.includes(registered.id),
  );
  const getHTTP = () =>
    JSON.parse(clipboard).mcpServers[`scholar-sketch-${registered.id}`];
  const oldCredential = getHTTP().headers.Authorization;
  assert.ok(oldCredential.startsWith("Bearer " + registered.id + "."));
  assert.equal(panel.textContent?.includes(oldCredential), false);
  const client = { ...JSON.parse(clipboard).mcpServers };
  button("mcp-prefs-copy-codex").click();
  await until(() => clipboard.startsWith("[mcp_servers."));
  assert.equal(
    clipboard,
    [
      `[mcp_servers.scholar-sketch-${registered.id}]`,
      'url = "http://127.0.0.1:23155/scholar-sketch/mcp"',
      `http_headers = { Authorization = "${oldCredential}" }`,
    ].join("\n"),
  );
  selection = [otherDeck];
  name.value = "Second connection";
  review.checked = false;
  button("mcp-prefs-pick").click();
  await until(() => !grant.disabled);
  form.dispatchEvent(
    new window.Event("submit", { cancelable: true }) as unknown as Event,
  );
  await until(() => panel.querySelectorAll(".zmd-mcp-connection").length === 2);
  const [, second] = await listLocalMcpGrants();
  assert.deepEqual(second.scopes, ["read"]);
  assert.equal(second.targets[0].ref.key, otherDeck.key);
  const secondRow = panel.querySelector(`[data-connection-id="${second.id}"]`)!;
  const secondCopy = [...secondRow.querySelectorAll("button")].find(
    (b) => b.textContent === getString("mcp-prefs-copy-http"),
  )!;
  secondCopy.click();
  await until(() => clipboard.includes(second.id));
  Object.assign(client, JSON.parse(clipboard).mcpServers);
  assert.deepEqual(
    Object.keys(client).sort(),
    [registered.id, second.id].map((id) => "scholar-sketch-" + id).sort(),
  );
  // A failed copy must not invite the user to paste the previous secret.
  const previous = clipboard;
  const failure = t.mock.method(
    globalBindings.Zotero.File,
    "getContentsFromURLAsync",
    async () => {
      throw new Error("Bundled file unavailable");
    },
  );
  copySetup.click();
  await until(() => status() === getString("mcp-prefs-setup-failed"));
  assert.equal(clipboard, previous);
  failure.mock.restore();
  copySetup.click();
  await until(() => status() === getString("mcp-prefs-setup-copied"));
  // Names, paths, target IDs and credentials must not affect text meant for chat.
  assert.ok(clipboard === setup);
  const otherCredential =
    client["scholar-sketch-" + second.id].headers.Authorization;
  confirm = true;
  button("mcp-prefs-rotate").click();
  await until(
    () =>
      panel.querySelector("[role=status]")?.textContent ===
      getString("mcp-prefs-rotated"),
  );
  button("mcp-prefs-copy-http").click();
  await until(
    () =>
      clipboard.includes(registered.id) && !clipboard.includes(oldCredential),
  );
  assert.ok(
    getHTTP().headers.Authorization.startsWith("Bearer " + registered.id + "."),
  );
  assert.equal((await listLocalMcpGrants()).length, 2);
  // Another manager removed the folder while this settings window was open.
  await setLocalMcpWorkspaceRoots(
    registered.id,
    [],
    registered.workspaceRoots!,
    registered.workspaceAliases,
  );
  pickedWorkspace = path.join(root, "new-files");
  await fs.mkdir(pickedWorkspace);
  function addToFirstGrant() {
    const row = panel.querySelector(`[data-connection-id="${registered.id}"]`)!;
    const add = [...row.querySelectorAll("button")].find(
      (control) => control.textContent === getString("mcp-prefs-add-workspace"),
    )!;
    add.click();
  }
  addToFirstGrant();
  await until(
    () =>
      panel.querySelector("[role=status]")?.textContent ===
      getString("mcp-prefs-workspace-changed"),
  );
  assert.deepEqual((await listLocalMcpGrants())[0].workspaceRoots, []);
  assert.ok(!panel.textContent?.includes(selectedAlias));
  const denied = t.mock.method(IOUtils, "getChildren", async () => {
    throw new DOMException("Folder access denied", "NotAllowedError");
  });
  addToFirstGrant();
  await until(
    () =>
      panel.querySelector("[role=status]")?.textContent ===
      getString("mcp-prefs-workspace-failed"),
  );
  assert.deepEqual((await listLocalMcpGrants())[0].workspaceRoots, []);
  denied.mock.restore();
  addToFirstGrant();
  await until(() => panel.textContent?.includes(pickedWorkspace) === true);
  assert.deepEqual((await listLocalMcpGrants())[0].workspaceRoots, [
    realpathSync(pickedWorkspace),
  ]);
  button("mcp-prefs-remove-workspace").click();
  await until(() => !panel.textContent?.includes(pickedWorkspace));
  assert.deepEqual((await listLocalMcpGrants())[0].workspaceRoots, []);
  confirm = false;
  const revoke = button("mcp-prefs-revoke");
  revoke.click();
  assert.equal((await listLocalMcpGrants()).length, 2);
  confirm = true;
  revoke.click();
  await until(
    () =>
      panel.querySelector("[role=status]")?.textContent ===
      getString("mcp-prefs-revoked"),
  );
  assert.deepEqual(
    (await listLocalMcpGrants()).map((g) => g.id),
    [second.id],
  );
  button("mcp-prefs-copy-http").click();
  await until(() => clipboard.includes(otherCredential));
  button("mcp-prefs-revoke").click();
  await until(() => !panel.querySelector(".zmd-mcp-connection"));
  assert.deepEqual(await listLocalMcpGrants(), []);
  await stopLocalMcp();
  copySetup.click();
  await until(() => status() === getString("mcp-prefs-setup-copied"));
  assert.ok(clipboard.includes(getString("mcp-prefs-http-offline")));
  assert.ok(!clipboard.includes("127.0.0.1:23155"));
  assert.ok(clipboard.endsWith(skill));
  await startLocalMcp();
  modal.close();
  assert.equal(panel.childElementCount, 0);
  globalBindings.Zotero.isMac = false;
  modal.open("settings", {}, "mcp");
  panel = document.querySelector<HTMLElement>(".zmd-mcp-settings")!;
  await until(() => !!panel.querySelector("form"));
  assert.equal(panel.querySelector("input")?.value, "");
  assert.ok(
    ![...panel.querySelectorAll("button")].some(
      (control) => control.textContent === getString("mcp-prefs-add-workspace"),
    ),
  );
  modal.close();
});
