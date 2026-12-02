import { getString } from "../../utils/locale";
import { button, element } from "../artifacts/ui-content";
import { pickZoteroItems } from "../item-picker";
import {
  installMcpClientAdapter,
  mcpClientFiles,
  publishMcpClientConfig,
  removeMcpClientConfig,
} from "./client-files";
import {
  mcpTargetForItem,
  targetURI,
  type McpGrant,
  type McpScope,
  type McpTarget,
} from "./contract";
import { grantLocalMcp, listLocalMcpGrants, revokeLocalMcp } from "./server";

const mounted = new WeakMap<Document, () => void>();

const scopes = [
  "read",
  "review",
  "write",
] as const satisfies readonly McpScope[];

type SelectedTarget = { target: McpTarget; title: string };

function commandFor(
  files: NonNullable<Awaited<ReturnType<typeof mcpClientFiles>>>,
) {
  return ["node", files.adapter, "--config", files.configuration];
}

export function bindMcpPreferencePane(doc: Document): () => void {
  mounted.get(doc)?.();
  const root = doc.getElementById("zotero-scholar-sketch-mcp");
  const window = doc.defaultView;
  if (!root || !window) return () => {};
  const win: Window = window;
  let disposed = false;
  let busy = false;
  let selected: SelectedTarget[] = [];
  let grants: McpGrant[] = [];

  const heading = element(doc, "h2", getString("mcp-prefs-title"));
  const explanation = element(doc, "p", getString("mcp-prefs-description"));
  const form = element(doc, "form");
  const nameLabel = element(doc, "label", getString("mcp-prefs-name"));
  const name = element(doc, "input");
  name.required = true;
  name.maxLength = 120;
  nameLabel.append(name);
  const select = button(doc, getString("mcp-prefs-pick"), () => void choose());
  const targets = element(doc, "ul");
  targets.setAttribute("aria-label", getString("mcp-prefs-targets"));
  const containerScope = element(
    doc,
    "p",
    getString("mcp-prefs-container-scope"),
  );
  containerScope.hidden = true;
  const permissions = element(doc, "fieldset");
  permissions.append(element(doc, "legend", getString("mcp-prefs-scopes")));
  const scopeBoxes = new Map(
    scopes.map((scope) => {
      const field = element(doc, "label");
      const check = element(doc, "input");
      check.type = "checkbox";
      check.checked = scope === "read";
      check.disabled = scope === "read";
      field.append(
        check,
        doc.createTextNode(getString(`mcp-prefs-scope-${scope}`)),
      );
      permissions.append(field);
      return [scope, check];
    }),
  );
  const create = element(doc, "button", getString("mcp-prefs-grant"));
  create.type = "submit";
  form.append(nameLabel, select, targets, containerScope, permissions, create);
  const list = element(doc, "div");
  const listHeading = element(doc, "h3", getString("mcp-prefs-connections"));
  const status = element(doc, "p");
  status.setAttribute("role", "status");
  root.replaceChildren(heading, explanation, form, listHeading, list, status);

  function selectedScopes() {
    return scopes.filter((scope) => scopeBoxes.get(scope)!.checked);
  }

  function syncControls() {
    form.setAttribute("aria-busy", String(busy));
    select.disabled = name.disabled = permissions.disabled = busy;
    create.disabled = busy || !name.value.trim() || !selected.length;
    for (const action of list.querySelectorAll<HTMLButtonElement>("button"))
      action.disabled = busy;
  }

  function announce(key: Parameters<typeof getString>[0]) {
    if (!disposed) status.textContent = getString(key);
  }

  async function action(
    run: () => Promise<void>,
    failure: Parameters<typeof getString>[0],
  ) {
    if (busy || disposed) return;
    busy = true;
    status.textContent = "";
    syncControls();
    try {
      await run();
    } catch {
      // Backend exceptions are intentionally not logged here. A failed I/O
      // operation can otherwise include the private configuration or its token.
      announce(failure);
    } finally {
      busy = false;
      if (!disposed) syncControls();
    }
  }

  async function choose() {
    await action(async () => {
      const ids = pickZoteroItems(win);
      if (!ids) return;
      const choices = new Map<string, SelectedTarget>();
      const items = await Zotero.Items.getAsync(ids);
      for (const item of items) {
        if (item.deleted) continue;
        const target = mcpTargetForItem(item);
        if (!target) continue;
        const title = item.getField("title") || item.key;
        choices.set(targetURI(target), { target, title: String(title) });
      }
      if (disposed) return;
      selected = [...choices.values()];
      containerScope.hidden = !selected.some(
        ({ target }) => target.kind === "container",
      );
      targets.replaceChildren(
        ...selected.map(({ target, title }) =>
          element(
            doc,
            "li",
            getString("mcp-prefs-target-item", {
              args: { type: getString(`mcp-prefs-kind-${target.kind}`), title },
            }),
          ),
        ),
      );
      if (!choices.size) announce("mcp-prefs-no-supported-target");
      else if (choices.size < ids.length)
        announce("mcp-prefs-some-unsupported-targets");
    }, "mcp-prefs-picker-failed");
  }

  function copy(text: string) {
    try {
      new ztoolkit.Clipboard().addText(text, "text/unicode").copy();
      announce("mcp-prefs-copied");
    } catch {
      announce("mcp-prefs-copy-failed");
    }
  }

  async function renderList() {
    const items = grants;
    const rows = await Promise.all(
      items.map(async (grant) => {
        const row = element(doc, "section");
        row.className = "zmd-mcp-connection";
        row.dataset.connectionId = grant.id;
        const name = element(doc, "strong", grant.name);
        const permissions = element(
          doc,
          "p",
          grant.scopes
            .map((scope) => getString(`mcp-prefs-scope-${scope}`))
            .join(" · "),
        );
        const authorized = element(doc, "ul");
        authorized.append(
          ...grant.targets.map((target) =>
            element(
              doc,
              "li",
              getString("mcp-prefs-target-item", {
                args: {
                  type: getString(`mcp-prefs-kind-${target.kind}`),
                  title: targetURI(target),
                },
              }),
            ),
          ),
        );
        row.append(name, permissions, authorized);
        const files = await mcpClientFiles(grant.id).catch(() => undefined);
        if (files) {
          const stdio = commandFor(files);
          const command = element(
            doc,
            "code",
            stdio
              .map((part, index) =>
                index === 0
                  ? part
                  : "'" +
                    part.replace(/'/g, Zotero.isWin ? "''" : "'\\''") +
                    "'",
              )
              .join(" "),
          );
          const config = JSON.stringify(
            {
              mcpServers: {
                [`scholar-sketch-${grant.id}`]: {
                  command: stdio[0],
                  args: stdio.slice(1),
                },
              },
            },
            null,
            2,
          );
          const destination = element(doc, "code", files.configuration);
          destination.className = "zmd-mcp-config-path";
          row.append(
            command,
            destination,
            button(doc, getString("mcp-prefs-copy-command"), () =>
              copy(command.textContent!),
            ),
            button(doc, getString("mcp-prefs-copy-config"), () => copy(config)),
          );
        } else
          row.append(element(doc, "p", getString("mcp-prefs-config-missing")));
        const revoke = button(doc, getString("mcp-prefs-revoke"), () => {
          if (
            !win.confirm(
              getString("mcp-prefs-confirm-revoke", {
                args: { name: grant.name },
              }),
            )
          )
            return;
          void action(async () => {
            const { receiptsRemoved } = await revokeLocalMcp(grant.id);
            grants = grants.filter(({ id }) => id !== grant.id);
            await renderList();
            try {
              await removeMcpClientConfig(grant.id);
            } catch {
              announce("mcp-prefs-config-cleanup-failed");
              return;
            }
            announce(
              receiptsRemoved
                ? "mcp-prefs-revoked"
                : "mcp-prefs-config-cleanup-failed",
            );
          }, "mcp-prefs-revoke-failed");
        });
        row.append(revoke);
        return row;
      }),
    );
    if (disposed || items !== grants) return;
    list.replaceChildren(
      ...(rows.length
        ? rows
        : [element(doc, "p", getString("mcp-prefs-empty"))]),
    );
  }

  form.addEventListener("input", syncControls);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (create.disabled) return;
    const input = {
      name: name.value.trim(),
      scopes: selectedScopes(),
      targets: selected.map(({ target }) => target),
    };
    void action(async () => {
      await installMcpClientAdapter();
      if (disposed) return;
      const { grant, clientConfig } = await grantLocalMcp(input);
      try {
        await publishMcpClientConfig(grant.id, clientConfig);
      } catch (error) {
        try {
          await revokeLocalMcp(grant.id);
        } catch {
          grants = [...grants, grant];
          await renderList();
          announce("mcp-prefs-rollback-failed");
          return;
        }
        throw error;
      }
      grants = [...grants, grant];
      await renderList();
      if (!disposed) {
        name.value = "";
        selected = [];
        targets.replaceChildren();
        containerScope.hidden = true;
        announce("mcp-prefs-granted");
      }
    }, "mcp-prefs-grant-failed");
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    root.replaceChildren();
    root.removeEventListener("unload", dispose);
    win.removeEventListener("unload", dispose);
    mounted.delete(doc);
  };
  root.addEventListener("unload", dispose);
  win.addEventListener("unload", dispose);
  mounted.set(doc, dispose);
  void action(async () => {
    grants = await listLocalMcpGrants();
    let adapterFailed = false;
    if (grants.length) {
      try {
        await installMcpClientAdapter();
      } catch {
        adapterFailed = true;
      }
    }
    await renderList();
    if (adapterFailed) announce("mcp-prefs-adapter-failed");
  }, "mcp-prefs-load-failed");

  return dispose;
}
