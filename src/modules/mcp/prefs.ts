import { version } from "../../../package.json";
import { getString } from "../../utils/locale";
import { button, element } from "../research-package/ui-content";
import { pickZoteroItems } from "../item-picker";
import { mcpTargetForItem } from "./target-access";
import { targetURI, type ArtifactTarget } from "../research-package/target";
import { MCP_HTTP_VERSION, type McpGrant, type McpScope } from "./contract";
import { supportsWorkspaceFileImport } from "./workspace-assets";
import {
  mcpWorkspaceSelections,
  McpWorkspaceRootsChanged,
  validateMcpWorkspaceRoots,
} from "./grants";
import {
  getLocalMcpHttpConfig,
  getLocalMcpHttpUrl,
  grantLocalMcp,
  listLocalMcpGrants,
  revokeLocalMcp,
  rotateLocalMcpCredential,
  setLocalMcpWorkspaceRoots,
} from "./server";

const scopes = [
  "read",
  "review",
  "write",
] as const satisfies readonly McpScope[];

type SelectedTarget = { target: ArtifactTarget; title: string };

export function mountMcpSettings(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  const window = doc.defaultView;
  if (!window) return () => {};
  const win: Window = window;
  let disposed = false;
  let busy = false;
  let selected: SelectedTarget[] = [];
  let workspaceRoots: string[] = [];
  let grants: McpGrant[] = [];

  const explanation = element(doc, "p", getString("mcp-prefs-description"));
  const form = element(doc, "form");
  const nameLabel = element(doc, "label", getString("mcp-prefs-name"));
  const name = element(doc, "input");
  name.type = "text";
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
  const newRoots = element(doc, "div");
  const supportsFileImport = supportsWorkspaceFileImport();
  newRoots.hidden = !supportsFileImport;
  function renderNewRoots() {
    if (!supportsFileImport) return;
    newRoots.replaceChildren(
      workspaceEditor(workspaceRoots, async (paths) => {
        workspaceRoots = paths;
        renderNewRoots();
      }),
    );
  }
  const identity = element(doc, "div");
  identity.className = "zmd-mcp-identity";
  identity.append(nameLabel, select);
  form.append(identity, targets, containerScope, permissions, newRoots, create);
  const list = element(doc, "div");
  const listHeading = element(doc, "h4", getString("mcp-prefs-connections"));
  listHeading.hidden = true;
  const status = element(doc, "p");
  status.setAttribute("role", "status");
  const httpStatus = element(doc, "p");
  const copySetup = button(doc, getString("mcp-prefs-copy-setup"), () => {
    void action(async () => {
      const content = await Zotero.File.getContentsFromURLAsync(
        `chrome://${addon.data.config.addonRef}/content/mcp/scholar-sketch/SKILL.md`,
      );
      if (disposed) return;
      if (
        typeof content !== "string" ||
        !/^---\r?\nname: scholar-sketch\r?\n/.test(content)
      )
        throw new Error("Agent skill unavailable");
      // This text goes into a chat. Never include a grant or client configuration.
      const endpoint =
        getLocalMcpHttpUrl() ?? getString("mcp-prefs-http-offline");
      const download =
        "https://raw.githubusercontent.com/l0o0/scholar-sketch/v" +
        version +
        "/skills/scholar-sketch/SKILL.md";
      copy(
        [
          getString("mcp-prefs-setup-prompt"),
          "",
          "Scholar Sketch v" + version,
          "MCP · Streamable HTTP " + MCP_HTTP_VERSION,
          endpoint,
          download,
          "",
          content,
        ].join("\n"),
        "mcp-prefs-setup-copied",
      );
    }, "mcp-prefs-setup-failed");
  });
  copySetup.title = getString("mcp-prefs-setup-hint");
  const service = element(doc, "div");
  service.className = "zmd-mcp-service";
  service.append(httpStatus, copySetup);
  root.replaceChildren(explanation, service, form, listHeading, list, status);
  renderNewRoots();

  function selectedScopes() {
    return scopes.filter((scope) => scopeBoxes.get(scope)!.checked);
  }

  function syncControls() {
    form.setAttribute("aria-busy", String(busy));
    select.disabled = name.disabled = permissions.disabled = busy;
    copySetup.disabled = busy;
    for (const action of newRoots.querySelectorAll<HTMLButtonElement>("button"))
      action.disabled = busy;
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

  function copy(text: string, success: Parameters<typeof getString>[0]) {
    new ztoolkit.Clipboard().addText(text, "text/unicode").copy();
    announce(success);
  }

  function copyHttpConfig(id: string, format: "json" | "toml") {
    void action(async () => {
      if (!getLocalMcpHttpUrl()) {
        announce("mcp-prefs-http-offline");
        return;
      }
      const config = await getLocalMcpHttpConfig(id);
      if (disposed) return;
      if (!config) {
        announce("mcp-prefs-http-token-missing");
        return;
      }
      const name = `scholar-sketch-${id}`;
      const authorization = `Bearer ${config.token}`;
      if (format === "toml") {
        copy(
          [
            `[mcp_servers.${name}]`,
            `url = ${JSON.stringify(config.url)}`,
            `http_headers = { Authorization = ${JSON.stringify(authorization)} }`,
          ].join("\n"),
          "mcp-prefs-codex-copied",
        );
      } else {
        copy(
          JSON.stringify(
            {
              mcpServers: {
                [name]: {
                  type: "http",
                  url: config.url,
                  headers: { Authorization: authorization },
                },
              },
            },
            null,
            2,
          ),
          "mcp-prefs-http-copied",
        );
      }
    }, "mcp-prefs-copy-failed");
  }

  function workspaceEditor(
    roots: string[],
    save: (next: string[]) => Promise<void>,
  ) {
    const field = element(doc, "fieldset");
    field.append(element(doc, "legend", getString("mcp-prefs-workspaces")));
    for (const path of roots) {
      const row = element(doc, "div");
      const remove = button(
        doc,
        getString("mcp-prefs-remove-workspace"),
        () => {
          void action(
            () => save(roots.filter((entry) => entry !== path)),
            "mcp-prefs-workspace-failed",
          );
        },
      );
      remove.setAttribute(
        "aria-label",
        getString("mcp-prefs-remove-workspace-label", { args: { path } }),
      );
      row.append(element(doc, "code", path), remove);
      field.append(row);
    }
    field.append(
      button(doc, getString("mcp-prefs-add-workspace"), () => {
        void action(async () => {
          const picked = await new ztoolkit.FilePicker(
            getString("mcp-prefs-add-workspace"),
            "folder",
            [],
            undefined,
            win,
          ).open();
          if (!picked || disposed) return;
          if (roots.includes(picked)) return;
          await validateMcpWorkspaceRoots([picked]);
          if (!disposed) await save([...roots, picked]);
        }, "mcp-prefs-workspace-failed");
      }),
    );
    return field;
  }

  async function refreshList() {
    grants = await listLocalMcpGrants();
    renderList();
  }

  function renderList() {
    if (disposed) return;
    const url = getLocalMcpHttpUrl();
    httpStatus.textContent = url
      ? getString("mcp-prefs-http-url", { args: { url } })
      : getString("mcp-prefs-http-offline");
    const rows = grants.map((grant) => {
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
      if (supportsFileImport)
        row.append(
          workspaceEditor(mcpWorkspaceSelections(grant), async (roots) => {
            try {
              await setLocalMcpWorkspaceRoots(
                grant.id,
                roots,
                grant.workspaceRoots ?? [],
                grant.workspaceAliases ?? {},
              );
            } catch (error) {
              if (!(error instanceof McpWorkspaceRootsChanged)) throw error;
              await refreshList();
              announce("mcp-prefs-workspace-changed");
              return;
            }
            await refreshList();
          }),
        );
      const actions = element(doc, "div");
      actions.className = "zmd-mcp-actions";
      if (url) {
        row.append(
          element(
            doc,
            "p",
            getString(
              grant.httpActivated
                ? "mcp-prefs-http-active"
                : "mcp-prefs-http-pending",
            ),
          ),
        );
        actions.append(
          button(doc, getString("mcp-prefs-copy-http"), () =>
            copyHttpConfig(grant.id, "json"),
          ),
          button(doc, getString("mcp-prefs-copy-codex"), () =>
            copyHttpConfig(grant.id, "toml"),
          ),
        );
        actions.append(
          button(doc, getString("mcp-prefs-rotate"), () => {
            if (
              !win.confirm(
                getString("mcp-prefs-confirm-rotate", {
                  args: { name: grant.name },
                }),
              )
            )
              return;
            void action(async () => {
              await rotateLocalMcpCredential(grant.id);
              await refreshList();
              announce("mcp-prefs-rotated");
            }, "mcp-prefs-rotate-failed");
          }),
        );
      }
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
          renderList();
          announce(
            receiptsRemoved
              ? "mcp-prefs-revoked"
              : "mcp-prefs-config-cleanup-failed",
          );
        }, "mcp-prefs-revoke-failed");
      });
      actions.append(revoke);
      row.append(actions);
      return row;
    });
    listHeading.hidden = !rows.length;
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
      workspaceRoots,
    };
    void action(async () => {
      const { grant } = await grantLocalMcp(input);
      grants = [...grants, grant];
      renderList();
      if (!disposed) {
        name.value = "";
        selected = [];
        workspaceRoots = [];
        renderNewRoots();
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
    win.removeEventListener("focus", refreshOnFocus);
    win.removeEventListener("unload", dispose);
  };
  const refreshOnFocus = () => {
    if (!busy && !disposed) void action(refreshList, "mcp-prefs-load-failed");
  };
  win.addEventListener("focus", refreshOnFocus);
  win.addEventListener("unload", dispose);
  void action(refreshList, "mcp-prefs-load-failed");

  return dispose;
}
