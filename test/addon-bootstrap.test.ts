import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { config } from "../package.json";

const source = readFileSync("addon/bootstrap.js", "utf8")
  .replaceAll("__addonInstance__", config.addonInstance)
  .replaceAll("__addonRef__", config.addonRef)
  .replaceAll("__addonName__", config.addonName);

const legacy = "bamboo@@linxzh.com";
const current = "scholar-sketch@linxzh.com";

function host() {
  const events: string[] = [];
  const Zotero = {
    ScholarSketch: undefined as unknown,
    uiReadyPromise: Promise.resolve(),
    getMainWindow: () => ({
      L10nRegistry: class {
        registerSources() {}
      },
      L10nFileSource: class {},
    }),
    ProgressWindow: class {
      show() {}
      changeHeadline() {}
      addDescription(text: string) {
        events.push(text);
      }
      close() {
        events.push("dismiss");
      }
    },
  };
  function plugin(id: string) {
    const scope = {
      Zotero,
      APP_SHUTDOWN: 2,
      Localization: class {
        formatValueSync() {
          return "Remove the old version and restart Zotero";
        }
      },
      Components: {
        classes: {
          "@mozilla.org/addons/addon-manager-startup;1": {
            getService: () => ({
              registerChrome() {
                events.push("register " + id);
                return { destruct: () => events.push("release " + id) };
              },
            }),
          },
        },
        interfaces: {},
      },
      Services: {
        io: { newURI: (uri: string) => uri },
        scriptloader: {
          loadSubScript() {
            events.push("script " + id);
            Zotero.ScholarSketch ??= {
              data: { config: { addonID: id } },
              hooks: {
                onStartup: () => events.push("start " + id),
                onMainWindowLoad: () => events.push("load " + id),
                onMainWindowUnload: () => events.push("unload " + id),
                onShutdown() {
                  events.push("stop " + id);
                  Zotero.ScholarSketch = undefined;
                },
              },
            };
          },
        },
      },
    };
    const hooks = runInNewContext(
      source + "\n({startup, onMainWindowLoad, onMainWindowUnload, shutdown})",
      scope,
    );
    return {
      start: () => hooks.startup({ id, rootURI: "file:///test.xpi/" }, 3),
      window: async () => {
        await hooks.onMainWindowLoad({ window: {} });
        await hooks.onMainWindowUnload({ window: {} });
      },
      stop: () => hooks.shutdown({ id }, 4),
    };
  }
  return { events, plugin, Zotero };
}

for (const [first, second] of [
  [legacy, current],
  [current, legacy],
]) {
  test(`when ${first} is active, ${second} leaves its chrome and hooks alone`, async () => {
    const { events, plugin, Zotero } = host();
    const owner = plugin(first),
      duplicate = plugin(second);
    await owner.start();
    const original = Zotero.ScholarSketch;
    events.length = 0;
    await duplicate.start();
    await duplicate.window();
    await duplicate.stop();
    assert.deepEqual(events, [
      "Remove the old version and restart Zotero",
      "dismiss",
    ]);
    assert.equal(Zotero.ScholarSketch, original);

    events.length = 0;
    await owner.window();
    await owner.stop();
    assert.deepEqual(events, [
      `load ${first}`,
      `unload ${first}`,
      `stop ${first}`,
      `release ${first}`,
    ]);
    await duplicate.start();
    assert.equal(events.at(-1), `start ${second}`);
  });
}

test("disabling the duplicate before Zotero is ready leaves no late notice", async () => {
  const { events, plugin, Zotero } = host();
  const owner = plugin(legacy);
  const duplicate = plugin(current);
  await owner.start();
  events.length = 0;
  const ready = Promise.withResolvers<void>();
  Zotero.uiReadyPromise = ready.promise;
  const starting = duplicate.start();
  await duplicate.stop();
  ready.resolve();
  await starting;
  assert.deepEqual(events, []);
  await owner.stop();
});
