import { getString } from "../../utils/locale";
import { getPref } from "../../utils/prefs";
import type { AgentExecutor } from "./types";
import { watchCreationMenus } from "../creation-toolbar";
import { localTaskCatalogs, withLocalTaskGrant } from "../mcp/server";
import { mcpTargetForItem } from "../mcp/target-access";
import { targetURI, targetFromURI } from "../research-package/target";
import { createAgentRunner } from "./runner";
import { runArtifactTask } from "./artifacts";
import { piExecutor, ompExecutor } from "./cli-host";
import { mountAgentPanel } from "./panel";

function describeError(error: unknown, executor: AgentExecutor) {
  const code =
    error && typeof error === "object" && "code" in error
      ? error.code
      : error instanceof Error
        ? error.message
        : undefined;
  switch (code) {
    case "NO_DOCUMENT_READ":
      return getString("agent-run-no-read");
    case "WRITE_CONFLICT":
    case "UNSAVED":
      return getString("agent-run-conflict");
    case "SCOPE_DENIED":
    case "TARGET_UNAVAILABLE":
    case "READ_ONLY":
      return getString("agent-run-access-error");
    default:
      return executor.describeError(code) ?? getString("agent-run-error");
  }
}

const executors = new Map(
  [piExecutor, ompExecutor].map((executor) => [executor.name, executor]),
);

function documentRunner(win: Window) {
  return createAgentRunner({
    executorNames: Array.from(executors.keys()),
    get executorName() {
      const name = getPref("agentTaskExecutor");
      return executors.has(name) ? name : piExecutor.name;
    },
    controller: () => new win.AbortController(),
    describeError: (error, request) =>
      describeError(error, executors.get(request.executorName)!),
    reportError: (error) =>
      Zotero.logError(
        error instanceof Error ? error : new Error("Agent panel failed"),
      ),
    async options(name) {
      const executor = executors.get(name)!;
      const [path, connections] = await Promise.all([
        executor.executable?.(),
        localTaskCatalogs(),
      ]);
      const targets = connections.flatMap(({ id, name, writable, resources }) =>
        resources
          .filter(({ uri }) => targetFromURI(uri).kind !== "container")
          .map(({ uri, name: title }) => ({
            uri,
            title,
            grantId: id,
            grantName: name,
            writable,
          })),
      );
      const counts = new Map<string, number>();
      for (const { title } of targets)
        counts.set(title, (counts.get(title) ?? 0) + 1);
      for (const target of targets) {
        if (counts.get(target.title)! > 1) {
          const { ref } = targetFromURI(target.uri);
          target.title += " · " + ref.key;
        }
      }
      return { path, targets };
    },
    execute(request, events) {
      const executor = executors.get(request.executorName)!;
      const source = {
        agent: executor.name,
        sessionId: win.crypto.randomUUID(),
      };
      return withLocalTaskGrant(
        request.target.grantId,
        events.controller,
        (grant, check) =>
          runArtifactTask(
            request,
            events,
            grant,
            check,
            source,
            (run) => executor.execute(run, request.path),
            win,
          ),
      );
    },
  });
}

function attach(win: Window) {
  const controller = documentRunner(win);
  let panel: (() => void) | undefined;
  const close = () => {
    panel?.();
    panel = undefined;
  };
  function unload(e: Event) {
    if (e.target === win.document) void disposeAgentTasks(win);
  }
  win.addEventListener("unload", unload);
  return {
    open(uri?: string) {
      close();
      panel = mountAgentPanel(win.document, controller, uri, close);
    },
    async dispose() {
      win.removeEventListener("unload", unload);
      close();
      await controller.dispose();
    },
  };
}
const views = new Map<Window, ReturnType<typeof attach>>();
const menus = new Map<Window, () => void>();

function documentURI(item: Zotero.Item | undefined) {
  const target = item && mcpTargetForItem(item);
  return target && target.kind !== "container" ? targetURI(target) : undefined;
}

export function openAgentTask(win: Window, item?: Zotero.Item) {
  if (win.closed) return;
  let view = views.get(win);
  if (!view) {
    view = attach(win);
    views.set(win, view);
  }
  view.open(documentURI(item));
}

export function registerAgentTasks(win: _ZoteroTypes.MainWindow) {
  menus.get(win)?.();
  const doc = win.document;
  function entry(
    parent: Element,
    id: string,
    selected: () => Zotero.Item | undefined,
  ) {
    const button = doc.createXULElement("menuitem");
    button.id = addon.data.config.addonRef + "-agent-task-" + id;
    button.setAttribute("label", getString("agent-task-open"));
    button.addEventListener("command", () => openAgentTask(win, selected()));
    parent.append(button);
    return button;
  }
  function selection() {
    const items = win.ZoteroPane.getSelectedItems();
    return items.length === 1 ? items[0] : undefined;
  }
  const detach = watchCreationMenus(win, (groups) => {
    if (!groups) return;
    const item = entry(groups.root, "toolbar", selection);
    return () => item.remove();
  });
  const popup = doc.getElementById("zotero-itemmenu");
  const context = popup && entry(popup, "item", selection);
  const refresh = (event: Event) => {
    if (context && event.target === popup)
      context.toggleAttribute("hidden", !documentURI(selection()));
  };
  popup?.addEventListener("popupshowing", refresh);
  const tools = doc.getElementById("menu_ToolsPopup");
  const menu =
    tools &&
    entry(tools, "tools", () => {
      const tabs = win.Zotero_Tabs;
      const data = tabs._getTab(tabs.selectedID)?.tab?.data;
      return data?.itemID
        ? Zotero.Items.get(data.itemID) || undefined
        : selection();
    });
  menus.set(win, () => {
    detach();
    popup?.removeEventListener("popupshowing", refresh);
    context?.remove();
    menu?.remove();
  });
}

export async function disposeAgentTasks(win?: Window) {
  const targets = win ? [win] : new Set([...views.keys(), ...menus.keys()]);
  await Promise.all(
    Array.from(targets, async (w) => {
      menus.get(w)?.();
      menus.delete(w);
      const view = views.get(w);
      views.delete(w);
      await view?.dispose();
    }),
  );
}
