import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  registerRangeEditSurface,
  withDocumentRangeEdit,
} from "../src/modules/markdown/collab-transaction.ts";
import { reviewRevision } from "../src/modules/markdown/review-model.ts";
import { markdownApi } from "../src/modules/markdown/api.ts";
import { editorSnapshotChanged } from "../src/modules/markdown/api-guards.ts";
import { documentSyncRegistry } from "../src/modules/markdown/document-sync.ts";
import { SaveCoordinator } from "../src/modules/markdown/save-coordinator.ts";
import { sessionRegistry } from "../src/modules/markdown/session-registry.ts";
import type { MarkdownEditorHandle } from "../src/modules/markdown/editor.ts";

test("detects editor input that arrives after the API snapshot", () => {
  assert.equal(editorSnapshotChanged("before", "after"), true);
  assert.equal(editorSnapshotChanged("same", "same"), false);
  assert.equal(editorSnapshotChanged("a\nb", "a\r\nb"), false);
  assert.equal(editorSnapshotChanged("a\nb", "a\r\n\r\nb"), true);
});

test("does not skip image cleanup when replacement content is unchanged", () => {
  const source = readFileSync(
    new URL("../src/modules/markdown/api.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /content === existing && !options\.cleanupImages/);
});

test("Markdown update checks the caller's revision before writes and no-ops", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "markdown-api-"));
  const target = path.join(root, "note.md");
  const initial = "Original tutorial";
  await fs.writeFile(target, initial);
  const globals = globalThis as Record<string, unknown>;
  const names = ["Zotero", "IOUtils", "PathUtils", "ztoolkit", "addon"];
  const previous = names.map((name) => globals[name]);
  let writes = 0;
  let itemSaves = 0;
  const item = {
    id: 42,
    key: "EXAMPLE1",
    libraryID: 1,
    attachmentFilename: "note.md",
    attachmentContentType: "text/markdown",
    attachmentLinkMode: 2,
    isAttachment: () => true,
    isStoredFileAttachment: () => false,
    getFilePathAsync: async () => target,
    getField: () => "note.md",
    saveTx: async () => itemSaves++,
  };
  Object.assign(globals, {
    Zotero: {
      Items: { get: (id: number) => (id === item.id ? item : undefined) },
      Libraries: { get: () => ({ editable: true, filesEditable: true }) },
      Attachments: { LINK_MODE_LINKED_URL: 3 },
      DataDirectory: { dir: root },
      File: { getContentsAsync: (file: string) => fs.readFile(file, "utf8") },
    },
    IOUtils: {
      exists: (file: string) =>
        fs.access(file).then(
          () => true,
          () => false,
        ),
      stat: async (file: string) => ({ size: (await fs.stat(file)).size }),
      getChildren: async (directory: string) =>
        (await fs.readdir(directory)).map((name) => path.join(directory, name)),
      readUTF8: (file: string) => fs.readFile(file, "utf8"),
      makeDirectory: (directory: string) =>
        fs.mkdir(directory, { recursive: true }),
      writeUTF8: async (file: string, content: string) => {
        writes++;
        await fs.writeFile(file, content);
      },
    },
    PathUtils: { join: path.join, parent: path.dirname },
    ztoolkit: { log: () => {} },
    addon: {
      data: {
        locale: {
          current: { formatMessagesSync: () => [{ value: "Conflict" }] },
        },
      },
    },
  });
  t.after(async () => {
    sessionRegistry.unregister("markdown-api-test");
    names.forEach((name, index) => {
      if (previous[index] === undefined) delete globals[name];
      else globals[name] = previous[index];
    });
    await fs.rm(root, { recursive: true, force: true });
  });

  await t.test(
    "a file changed after read is preserved, even with force",
    async () => {
      const observed = await markdownApi.read(item.id);
      await fs.writeFile(target, "User edits on disk");
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "New tutorial",
          expectedRevision: observed.content,
          force: true,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(await fs.readFile(target, "utf8"), "User edits on disk");
      assert.equal(writes, 0);
      assert.equal(itemSaves, 0);
    },
  );

  await t.test(
    "stale no-op updates are rejected before returning success",
    async () => {
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "User edits on disk",
          expectedRevision: initial,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(writes, 0);
    },
  );

  await t.test(
    "matching revisions still use protected persistence and history",
    async () => {
      const observed = await markdownApi.read(item.id);
      await markdownApi.update(item.id, {
        content: "New tutorial",
        expectedRevision: observed.content,
      });
      assert.equal((await markdownApi.read(item.id)).content, "New tutorial");
      const history = path.join(
        root,
        "scholar-sketch",
        "history",
        "1",
        item.key,
      );
      const versions = await fs.readdir(history);
      assert.equal(versions.length, 1);
      assert.equal(
        JSON.parse(await fs.readFile(path.join(history, versions[0]), "utf8"))
          .content,
        observed.content,
      );
    },
  );

  let buffer = "New tutorial";
  let applied = 0;
  let saved = 0;
  let snapshot: () => Promise<string> = async () => buffer;
  const save = new SaveCoordinator({
    getSnapshot: () => ({ rev: save.currentRev, value: buffer }),
    write: async (content) => {
      saved++;
      await fs.writeFile(target, content);
    },
  });
  sessionRegistry.register({
    tabID: "markdown-api-test",
    surface: "tab",
    sourceID: "tab:markdown-api-test",
    itemID: item.id,
    path: target,
    win: {} as Window,
    isActive: () => true,
    updateTitle: () => {},
    storageLabel: "linked",
    mode: "live",
    save,
    editor: {
      isComposing: () => false,
      requestSnapshot: () => snapshot(),
      getValue: () => buffer,
      setValue: (content: string) => {
        applied++;
        buffer = content;
        save.markChanged();
      },
    } as MarkdownEditorHandle,
  });

  await t.test(
    "changed live buffers reject stale revisions and stale no-ops",
    async () => {
      const observed = await markdownApi.read(item.id);
      buffer = "Unsaved user edits";
      save.markChanged();
      for (const content of ["New tutorial", buffer]) {
        await assert.rejects(
          markdownApi.update(item.id, {
            content,
            expectedRevision: observed.content,
            force: true,
          }),
          { code: "WRITE_CONFLICT" },
        );
      }
      assert.equal(buffer, "Unsaved user edits");
      assert.equal(applied, 0);
      assert.equal(saved, 0);
      assert.equal(await fs.readFile(target, "utf8"), "New tutorial");
    },
  );

  await t.test(
    "editor changes after the matching snapshot are also preserved",
    async () => {
      const observed = buffer;
      snapshot = async () => {
        buffer = "Typed while the snapshot was in flight";
        save.markChanged();
        return observed;
      };
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "New tutorial",
          expectedRevision: observed,
          force: true,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(buffer, "Typed while the snapshot was in flight");
      assert.equal(applied, 0);
      assert.equal(saved, 0);
      snapshot = async () => buffer;
    },
  );

  await t.test(
    "matching live revisions retain the existing dirty-buffer guard",
    async () => {
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "Update",
          expectedRevision: buffer,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(applied, 0);
      await markdownApi.update(item.id, {
        content: "Explicitly updated buffer",
        expectedRevision: buffer,
        force: true,
      });
      assert.equal(applied, 1);
      assert.equal(saved, 1);
      assert.equal(
        await fs.readFile(target, "utf8"),
        "Explicitly updated buffer",
      );
    },
  );
  await t.test(
    "API updates refresh a hidden clean view after a tab save but preserve its draft",
    async (test) => {
      sessionRegistry.unregister("markdown-api-test");
      const initial = "Before tab save";
      await fs.writeFile(target, initial);
      let composing = false;
      const mount = (sourceID: string, active: boolean) => {
        let text = initial;
        const save = new SaveCoordinator({
          getSnapshot: () => ({ rev: save.currentRev, value: text }),
          write: async (value) => {
            await fs.writeFile(target, value);
            documentSyncRegistry.markSaved(sourceID);
          },
        });
        const editor = {
          getValue: () => text,
          isComposing: () => !active && composing,
          requestSnapshot: async () => text,
          setValue: (value: string) => {
            text = value;
            save.markChanged();
            documentSyncRegistry.markEdited(sourceID);
          },
        } as MarkdownEditorHandle;
        sessionRegistry.register({
          tabID: sourceID,
          surface: "tab",
          sourceID,
          itemID: item.id,
          path: target,
          win: {} as Window,
          isActive: () => active,
          updateTitle: () => {},
          storageLabel: "linked",
          mode: "live",
          save,
          editor,
        });
        const unregister = documentSyncRegistry.register({
          sourceID,
          itemID: item.id,
          hasLocalWork: () =>
            save.dirty || save.writing || save.rangeEditReserved,
          flush: () => save.request({ force: true }),
          isComposing: editor.isComposing,
          getCurrentValue: editor.getValue,
          readPersisted: () => fs.readFile(target, "utf8"),
          applyPersisted: (value) => {
            text = value;
            save.adoptPersistedSnapshot();
          },
        });
        test.after(() => {
          unregister();
          sessionRegistry.unregister(sourceID);
        });
        return { editor, save };
      };
      const tab = mount("active-tab", true);
      const hidden = mount("hidden-tab", false);
      tab.editor.setValue("Saved title");
      await tab.save.request();
      assert.equal(hidden.editor.getValue(), initial);
      assert.equal(hidden.save.dirty, false);
      await markdownApi.update(item.id, {
        content: "API update",
        expectedRevision: "Saved title",
      });
      assert.equal(await fs.readFile(target, "utf8"), "API update");
      for (const { editor, save } of [tab, hidden]) {
        assert.equal(editor.getValue(), "API update");
        assert.equal(save.dirty, false);
      }

      composing = true;
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "Would interrupt IME",
          expectedRevision: "API update",
          force: true,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(hidden.editor.getValue(), "API update");
      assert.equal(tab.editor.getValue(), "API update");
      assert.equal(await fs.readFile(target, "utf8"), "API update");
      composing = false;

      tab.editor.setValue("Next title");
      await tab.save.request();
      hidden.editor.setValue("Unpublished draft");
      await assert.rejects(
        markdownApi.update(item.id, {
          content: "Would overwrite the draft",
          expectedRevision: "Next title",
          force: true,
        }),
        { code: "WRITE_CONFLICT" },
      );
      assert.equal(hidden.editor.getValue(), "Unpublished draft");
      assert.equal(hidden.save.dirty, true);
      assert.equal(tab.editor.getValue(), "Next title");
      assert.equal(await fs.readFile(target, "utf8"), "Next title");
    },
  );
  await t.test(
    "collaboration applies one saved range while preserving independent surface drafts",
    async (test) => {
      sessionRegistry.unregister("markdown-api-test");
      const base =
        "First paragraph.\n\nCandidate text here.\n\nThird paragraph.";
      await fs.writeFile(target, base);
      const makeSurface = (id: string, live: string) => {
        let diskBase = base;
        let held = false;
        const edits: boolean[] = [];
        const save = new SaveCoordinator({
          getSnapshot: () => ({ rev: save.currentRev, value: live }),
          write: async () => {},
        });
        if (live !== base) save.markChanged();
        const editor = {
          getValue: () => live,
          reserveRangeEdit: async () => {
            assert.equal(held, false);
            held = true;
            return {
              value: live,
              async commit(change, undo) {
                assert.equal(held, true);
                live =
                  live.slice(0, change.from) +
                  change.insert +
                  live.slice(change.to);
                edits.push(undo);
                return true;
              },
              release: () => {
                held = false;
              },
            };
          },
        } as MarkdownEditorHandle;
        sessionRegistry.register({
          tabID: id,
          surface: "tab",
          sourceID: id,
          itemID: item.id,
          path: target,
          win: {} as Window,
          isActive: () => true,
          updateTitle: () => {},
          storageLabel: "linked",
          mode: "live",
          save,
          editor,
        });
        const unregister = registerRangeEditSurface(item.id, {
          sourceID: id,
          editor,
          save,
          diskBase: () => diskBase,
          adopt(disk, dirty) {
            diskBase = disk;
            save.adoptRangeEdit(dirty);
          },
        });
        test.after(() => {
          unregister();
          sessionRegistry.unregister(id);
        });
        return { save, edits, read: () => live };
      };
      const active = makeSurface(
        "active",
        base.replace("First", "Human's first"),
      );
      const peer = makeSurface("peer", base.replace("Third", "Human's third"));
      const quote = "Candidate text";
      const from = base.indexOf(quote);
      const anchor = { from, to: from + quote.length, quote };
      const expectedRevision = await reviewRevision(base);
      const hooks: string[] = [];
      const proposal = "Accepted text";
      const result = await withDocumentRangeEdit(
        item as unknown as Zotero.Item,
        anchor,
        proposal,
        {
          expectedRevision,
          undoSourceID: "active",
          async beforeCommit() {
            hooks.push("before");
            assert.equal(await fs.readFile(target, "utf8"), base);
          },
          async afterCommit() {
            hooks.push("after");
            assert.equal(
              await fs.readFile(target, "utf8"),
              base.replace(quote, proposal),
            );
          },
        },
      );
      assert.deepEqual(result, {
        kind: "committed",
        revision: await reviewRevision(base.replace(quote, proposal)),
      });
      assert.deepEqual(hooks, ["before", "after"]);
      assert.equal(
        active.read(),
        base.replace("First", "Human's first").replace(quote, proposal),
      );
      assert.equal(
        peer.read(),
        base.replace("Third", "Human's third").replace(quote, proposal),
      );
      assert.equal(active.save.dirty, true);
      assert.equal(peer.save.dirty, true);
      assert.deepEqual(active.edits, [true]);
      assert.deepEqual(peer.edits, [false]);

      const saved = base.replace(quote, proposal);
      const nextFrom = saved.indexOf(proposal);
      const nextAnchor = {
        from: nextFrom,
        to: nextFrom + proposal.length,
        quote: proposal,
      };
      const expectedNext = await reviewRevision(saved);
      await assert.rejects(
        withDocumentRangeEdit(
          item as unknown as Zotero.Item,
          nextAnchor,
          "Next proposal",
          {
            expectedRevision: expectedNext,
            async beforeCommit() {
              throw new Error("staging failed");
            },
            async afterCommit() {
              assert.fail("staging failure cannot commit");
            },
          },
        ),
        /staging failed/,
      );
      assert.equal(await fs.readFile(target, "utf8"), saved);
      assert.equal(active.read(), saved.replace("First", "Human's first"));
      assert.equal(peer.read(), saved.replace("Third", "Human's third"));
      const overlapText = "First";
      const blocked = await withDocumentRangeEdit(
        item as unknown as Zotero.Item,
        {
          from: 0,
          to: overlapText.length,
          quote: overlapText,
        },
        "External overwrite",
        {
          expectedRevision: await reviewRevision(saved),
          async beforeCommit() {
            assert.fail("overlap must not start publication");
          },
        },
      );
      assert.deepEqual(blocked, { kind: "conflict", reason: "overlap" });
      assert.equal(await fs.readFile(target, "utf8"), saved);
      assert.equal(active.read(), saved.replace("First", "Human's first"));
      assert.equal(peer.read(), saved.replace("Third", "Human's third"));
    },
  );
});
