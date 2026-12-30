/**
 * Most of this code is from Zotero team's official Make It Red example[1]
 * or the Zotero 7 documentation[2].
 * [1] https://github.com/zotero/make-it-red
 * [2] https://www.zotero.org/support/dev/zotero_7_for_developers
 */

var chromeHandle;
var instance;
var conflictNotice;
var stopped;

function ownedInstance() {
  return instance === Zotero.__addonInstance__ ? instance : null;
}

function showConflict(rootURI) {
  // The active plugin may predate this message. Read our own packaged locale
  // without loading the shared runtime or replacing its chrome registration.
  const win = Zotero.getMainWindow();
  const registry = new win.L10nRegistry();
  registry.registerSources([
    new win.L10nFileSource(
      "__addonRef__",
      "app",
      ["en-US", "zh-CN", "ru-RU", "ja-JP"],
      rootURI + "locale/{locale}/",
    ),
  ]);
  const locale = new Localization(["__addonRef__-addon.ftl"], true, registry);
  const text = locale.formatValueSync("__addonRef__-startup-addon-id-conflict");
  conflictNotice = new Zotero.ProgressWindow({
    window: win,
    closeOnClick: true,
  });
  conflictNotice.show();
  conflictNotice.changeHeadline("__addonName__");
  conflictNotice.addDescription(text);
}

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
  stopped = false;
  const active = Zotero.__addonInstance__;
  if (active && active.data.config.addonID !== id) {
    await Zotero.uiReadyPromise;
    if (!stopped && active === Zotero.__addonInstance__) showConflict(rootURI);
    return;
  }

  var aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  var manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "__addonRef__", rootURI + "content/"],
  ]);

  /**
   * Global variables for plugin code.
   * The `_globalThis` is the global root variable of the plugin sandbox environment
   * and all child variables assigned to it is globally accessible.
   * See `src/index.ts` for details.
   */
  const ctx = { rootURI };
  ctx._globalThis = ctx;

  Services.scriptloader.loadSubScript(
    `${rootURI}/content/scripts/__addonRef__.js`,
    ctx,
  );
  instance = Zotero.__addonInstance__;
  await instance.hooks.onStartup();
}

async function onMainWindowLoad({ window }, reason) {
  await ownedInstance()?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
  await ownedInstance()?.hooks.onMainWindowUnload(window);
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  stopped = true;
  conflictNotice?.close();
  conflictNotice = null;
  const owner = ownedInstance();
  instance = null;
  try {
    await owner?.hooks.onShutdown(reason === APP_SHUTDOWN);
  } finally {
    if (reason !== APP_SHUTDOWN && chromeHandle) {
      chromeHandle.destruct();
      chromeHandle = null;
    }
  }
}

async function uninstall(data, reason) {}
