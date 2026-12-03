import { artifactString as label } from "./i18n";
import { ArtifactError, type ArtifactRef } from "./schema";
import { ARTIFACT_RECOMMENDED_KEEP, type artifactService } from "./service";
import { button, element } from "./ui-content";

type ReclaimService = Pick<
  typeof artifactService,
  | "listRevisions"
  | "planReclaim"
  | "commitReclaim"
  | "listReclaimed"
  | "listPendingReclaims"
  | "restoreReclaimed"
>;
type Plan = Awaited<ReturnType<ReclaimService["planReclaim"]>>;
type Revision = Awaited<ReturnType<ReclaimService["listRevisions"]>>[number];

function entryLabel(revision: Pick<Revision, "revisionId" | "createdAt">) {
  return label("revision-entry", {
    revision: revision.revisionId.slice(0, 10),
    date: new Date(revision.createdAt).toLocaleString(),
  });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return label("reclaim-size-bytes", { bytes });
  const mebibyte = 1024 ** 2;
  return label(bytes >= mebibyte ? "reclaim-size-mib" : "reclaim-size-kib", {
    size: new Intl.NumberFormat(Zotero.locale || "en-US", {
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    }).format(bytes / (bytes >= mebibyte ? mebibyte : 1024)),
  });
}

export function mountReclaimDialog(options: {
  host: HTMLElement;
  ref: ArtifactRef;
  service: ReclaimService;
  viewedRevision(): string;
  currentRevision(): string;
  onChanged(): Promise<void>;
}) {
  const { host, ref, service } = options;
  const doc = host.ownerDocument;
  const trigger = button(doc, label("reclaim"), show);
  trigger.setAttribute("aria-haspopup", "dialog");
  const dialog = element(doc, "dialog");
  dialog.className = "sketch-artifact-reclaim";
  dialog.setAttribute("aria-label", label("reclaim"));
  const title = element(doc, "h2", label("reclaim"));
  const choices = element(doc, "fieldset");
  const list = element(doc, "div");
  list.className = "sketch-artifact-reclaim-list";
  choices.append(element(doc, "legend", label("reclaim-choose")), list);
  const preview = element(doc, "section");
  const status = element(doc, "p");
  status.setAttribute("role", "status");
  const recovered = element(doc, "details");
  recovered.append(element(doc, "summary", label("reclaim-recovery")));
  const recoveryList = element(doc, "div");
  recovered.append(recoveryList);
  const footer = element(doc, "div");
  footer.className = "sketch-artifact-controls";
  const cancel = button(doc, label("reclaim-close"), () => dialog.close());
  const planButton = button(doc, label("reclaim-preview"), startPreview);
  const confirm = button(doc, label("reclaim-confirm"), () => void apply());
  confirm.hidden = true;
  footer.append(cancel, planButton, confirm);
  dialog.append(title, choices, preview, status, recovered, footer);
  host.append(dialog);

  let active = true;
  let ready = false;
  let busy: Promise<void> | undefined;
  let plan: Plan | undefined;
  let selection: string[] | undefined;
  let viewed: string | undefined;
  const current = () => active && dialog.open;
  const selected = () =>
    [...list.querySelectorAll<HTMLInputElement>("input:checked")].map(
      (entry) => entry.value,
    );
  const report = (
    message: Parameters<typeof label>[0],
    args?: Record<string, unknown>,
  ) => {
    status.textContent = label(message, args);
  };

  function update() {
    dialog.setAttribute("aria-busy", String(!!busy));
    choices.disabled = !!busy;
    cancel.disabled = !!busy;
    planButton.disabled = !!busy || !ready || !selected().length;
    confirm.hidden = !plan?.revisions.length;
    confirm.disabled = !!busy;
    for (const control of recoveryList.querySelectorAll<HTMLButtonElement>(
      "button",
    ))
      control.disabled = !!busy;
  }

  function resetPlan() {
    plan = undefined;
    selection = undefined;
    preview.replaceChildren();
  }

  function run(action: () => Promise<void>) {
    if (busy || !current()) return;
    busy = Promise.resolve().then(action);
    void busy
      .catch((error: unknown) => {
        if (!current()) return;
        if (typeof ztoolkit !== "undefined")
          ztoolkit.log("Artifact revision history action failed", error);
        if (error instanceof ArtifactError && error.code === "WRITE_CONFLICT") {
          resetPlan();
          report("reclaim-stale");
        } else report("reclaim-failed");
      })
      .finally(() => {
        busy = undefined;
        if (current()) update();
      });
    update();
  }

  async function load(chooseDefaults: boolean) {
    const [history, recoverable, pending] = await Promise.all([
      service.listRevisions(ref),
      service.listReclaimed(ref),
      service.listPendingReclaims(ref),
    ]);
    if (!current()) return;
    const previous = new Set(selected());
    const currentRevision = options.currentRevision();
    const kept = new Set(
      history
        .slice(0, ARTIFACT_RECOMMENDED_KEEP)
        .map(({ revisionId }) => revisionId),
    );
    const selectable = history.filter(
      ({ revisionId }) => revisionId !== currentRevision,
    );
    list.replaceChildren(
      ...selectable.map((entry) => {
        const row = element(doc, "label");
        const input = element(doc, "input");
        input.type = "checkbox";
        input.value = entry.revisionId;
        input.disabled = entry.revisionId === viewed;
        input.checked =
          !input.disabled &&
          (chooseDefaults
            ? !kept.has(entry.revisionId)
            : previous.has(entry.revisionId));
        const name = entryLabel(entry);
        row.append(
          input,
          doc.createTextNode(
            input.disabled ? label("reclaim-viewed", { revision: name }) : name,
          ),
        );
        return row;
      }),
    );
    if (!selectable.length)
      list.append(element(doc, "p", label("reclaim-empty")));
    recoveryList.replaceChildren(
      ...pending.map((confirmation) =>
        button(doc, label("reclaim-retry-files"), () => perform(confirmation)),
      ),
      ...recoverable.map((entry) => {
        const row = element(doc, "div");
        row.className = "sketch-artifact-controls";
        const restore = button(doc, label("reclaim-restore"), () =>
          run(async () => {
            await service.restoreReclaimed(ref, entry.revisionId);
            await options.onChanged();
            if (!current()) return;
            resetPlan();
            await load(false);
            if (current()) report("reclaim-restored");
          }),
        );
        restore.setAttribute(
          "aria-label",
          label("reclaim-restore-entry", { revision: entryLabel(entry) }),
        );
        row.append(element(doc, "span", entryLabel(entry)), restore);
        return row;
      }),
    );
    recovered.hidden = !recoverable.length && !pending.length;
    if (pending.length) recovered.open = true;
    ready = true;
  }

  function show() {
    if (!active || dialog.open) return;
    resetPlan();
    ready = false;
    viewed = options.viewedRevision();
    list.replaceChildren();
    status.replaceChildren();
    recovered.hidden = true;
    recovered.open = false;
    dialog.showModal();
    cancel.focus();
    run(async () => {
      await load(true);
    });
  }

  function renderPlan(plan: Plan) {
    const heading = element(doc, "h3", label("reclaim-reclaimable"));
    const counts = element(
      doc,
      "p",
      label("reclaim-estimate", {
        revisions: plan.revisions.length,
        files: plan.files,
        size: formatBytes(plan.bytes),
      }),
    );
    const candidates = element(doc, "ul");
    for (const entry of plan.revisions)
      candidates.append(element(doc, "li", entryLabel(entry)));
    preview.replaceChildren(heading, counts, candidates);
    if (plan.blocked.length) {
      const warning = element(doc, "h3", label("reclaim-protected"));
      const excluded = element(doc, "ul");
      for (const entry of plan.blocked) {
        const row = [...list.querySelectorAll<HTMLInputElement>("input")].find(
          (input) => input.value === entry.revisionId,
        )?.parentElement;
        excluded.append(
          element(
            doc,
            "li",
            label("reclaim-blocked", {
              revision: row?.textContent ?? entry.revisionId.slice(0, 10),
              reasons: entry.reasons
                .map((reason) => label(`reclaim-reason-${reason}`))
                .join(" · "),
            }),
          ),
        );
      }
      preview.append(warning, excluded);
    }
    if (plan.revisions.length)
      preview.append(element(doc, "p", label("reclaim-warning")));
  }

  function startPreview() {
    const ids = selected();
    if (!ids.length) return;
    resetPlan();
    status.replaceChildren();
    run(async () => {
      const next = await service.planReclaim(ref, { revisionIds: ids });
      if (!current()) return;
      plan = next;
      selection = ids;
      renderPlan(next);
    });
  }

  async function apply() {
    if (!plan || !selection || viewed !== options.viewedRevision()) return;
    perform({ planId: plan.planId, revisionIds: selection });
  }

  function perform(confirmation: { planId: string; revisionIds: string[] }) {
    run(async () => {
      const result = await service.commitReclaim(ref, confirmation);
      await options.onChanged();
      if (!current()) return;
      resetPlan();
      if (result.syncPending) report("reclaim-sync-pending");
      else if (result.pendingFiles)
        report("reclaim-pending", { files: result.pendingFiles });
      else
        report("reclaim-complete", {
          revisions: result.reclaimedRevisionIds.length,
          size: formatBytes(result.bytes),
        });
      await load(false);
    });
  }

  list.addEventListener("change", () => {
    resetPlan();
    status.replaceChildren();
    update();
  });
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (active) trigger.focus();
  });

  return {
    trigger,
    isOpen: () => dialog.open,
    pending: () => busy,
    dispose() {
      active = false;
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}
