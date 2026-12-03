import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { artifactString as label } from "../src/modules/artifacts/i18n.ts";
import { mountReclaimDialog } from "../src/modules/artifacts/reclaim-dialog.ts";
import { ArtifactError } from "../src/modules/artifacts/schema.ts";
import type { artifactService } from "../src/modules/artifacts/service.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("changing the checked revisions discards their preview; stale confirmation requires another preview", async (t) => {
  const win = new Window();
  const zotero = Object.getOwnPropertyDescriptor(globalThis, "Zotero");
  Object.defineProperty(globalThis, "Zotero", {
    configurable: true,
    value: { locale: "en-US" },
  });
  t.after(async () => {
    if (zotero) Object.defineProperty(globalThis, "Zotero", zotero);
    else Reflect.deleteProperty(globalThis, "Zotero");
    await win.happyDOM.close();
  });
  const ref = { key: "TEST0001", library: { type: "user" } } as const;
  const head = "a".repeat(64);
  const viewed = "b".repeat(64);
  const oldOne = "c".repeat(64);
  const oldTwo = "d".repeat(64);
  const source = {
    agent: "Test",
    sessionId: "session",
    at: "2026-12-01T20:00:00Z",
  };
  const requests: { planId?: string; revisionIds: string[] }[] = [];
  const service: Pick<
    typeof artifactService,
    | "listRevisions"
    | "planReclaim"
    | "commitReclaim"
    | "listReclaimed"
    | "listPendingReclaims"
    | "restoreReclaimed"
  > = {
    listRevisions: async () =>
      [head, viewed, oldOne, oldTwo].map((revisionId) => ({
        revisionId,
        createdAt: source.at,
        source,
      })),
    planReclaim: async (_ref, { revisionIds }) => {
      requests.push({ revisionIds });
      return {
        planId: "e".repeat(64),
        currentRevision: head,
        revisions: revisionIds.map((revisionId) => ({
          revisionId,
          createdAt: source.at,
        })),
        blocked: [],
        bytes: 500,
        files: 1,
      };
    },
    commitReclaim: async (_ref, confirmation) => {
      requests.push(confirmation);
      throw new ArtifactError("WRITE_CONFLICT", "Plan became stale", true);
    },
    listReclaimed: async () => [],
    listPendingReclaims: async () => [],
    restoreReclaimed: async () => {
      throw new Error("not expected");
    },
  };
  const root = win.document.body as unknown as HTMLElement;
  const cleanup = mountReclaimDialog({
    host: root,
    ref,
    service,
    viewedRevision: () => viewed,
    currentRevision: () => head,
    onChanged: async () => {},
  });
  root.append(cleanup.trigger);
  cleanup.trigger.click();
  await flush();
  const dialog = root.querySelector("dialog")!;
  const input = (id: string) =>
    dialog.querySelector<HTMLInputElement>(`input[value="${id}"]`);
  const action = (id: Parameters<typeof label>[0]) =>
    [...dialog.querySelectorAll("button")].find(
      (control) => control.textContent === label(id),
    )!;
  assert.equal(input(head), null);
  assert.equal(input(viewed)?.disabled, true);
  assert.equal(action("reclaim-preview").disabled, true);
  input(oldOne)!.click();
  action("reclaim-preview").click();
  await flush();
  assert.equal(action("reclaim-confirm").hidden, false);
  assert.match(
    dialog.querySelector("section")!.textContent!,
    /artifact-reclaim-warning/,
  );

  input(oldTwo)!.click();
  assert.equal(action("reclaim-confirm").hidden, true);
  assert.equal(requests.length, 1);
  action("reclaim-preview").click();
  await flush();
  action("reclaim-confirm").click();
  await flush();
  assert.equal(action("reclaim-confirm").hidden, true);
  assert.equal(
    dialog.querySelector("[role=status]")!.textContent,
    label("reclaim-stale"),
  );
  assert.deepEqual(requests, [
    { revisionIds: [oldOne] },
    { revisionIds: [oldOne, oldTwo] },
    { revisionIds: [oldOne, oldTwo], planId: "e".repeat(64) },
  ]);
  cleanup.dispose();
});
