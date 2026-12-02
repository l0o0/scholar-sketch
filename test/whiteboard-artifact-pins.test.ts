import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCanvasArtifactPlacement,
  type CanvasArtifactCard,
} from "../packages/whiteboard/src/model/artifact";
import { serializeCanvasDocument } from "../packages/whiteboard/src/model/canvas-file";
import type { ArtifactRef } from "../src/modules/artifacts/schema";
import { readArtifactPins } from "../src/modules/whiteboard/artifact-revision-pins";
import {
  whiteboardRegistry,
  type WhiteboardSession,
} from "../src/modules/whiteboard/session-registry";
import type { CanvasDocument } from "../src/modules/whiteboard/snapshot";

const group: ArtifactRef = {
  library: { type: "group", groupID: 500 },
  key: "ARTIFACT",
};
const personal: ArtifactRef = { ...group, library: { type: "user" } };

function document(cards: [ArtifactRef, string, boolean][]): CanvasDocument {
  const base: CanvasDocument = { version: 2, connections: [], nodes: [] };
  const items = cards.map(([ref, revisionId, pinned]): CanvasArtifactCard => ({
    ref,
    snapshot: {
      revisionId,
      title: "Report",
      preview: "Snapshot",
      sourceCount: 0,
      unresolvedCount: 0,
    },
    ...(pinned ? { pinned: true } : {}),
  }));
  return {
    ...base,
    nodes: applyCanvasArtifactPlacement(base, {
      items,
      nodeIds: items.map((_, index) => String(index)),
    }).nodes!,
  };
}

test("reads pinned revisions from saved and live canvases in eligible libraries", async (t) => {
  const disk = new Map([
    [
      "/10.canvas",
      serializeCanvasDocument(
        document([
          [group, "personal-board", true],
          [group, "following", false],
          [personal, "personal-target", true],
        ]),
      ),
    ],
    [
      "/20.canvas",
      serializeCanvasDocument(document([[group, "group-board", true]])),
    ],
    [
      "/30.canvas",
      serializeCanvasDocument(document([[group, "other-group", true]])),
    ],
  ]);
  let includeUndownloaded = false;
  const item = (id: number) => ({
    id,
    attachmentFilename: `${id}.canvas`,
    attachmentLinkMode: 0,
    isAttachment: () => true,
    getFilePathAsync: async () =>
      disk.has(`/${id}.canvas`) ? `/${id}.canvas` : false,
  });
  const globals = globalThis as Record<string, unknown>;
  const previous = globals.Zotero;
  globals.Zotero = {
    Items: {
      getAll: async (id: number) => {
        if (id === 1)
          return includeUndownloaded ? [item(10), item(11)] : [item(10)];
        if (id === 2) return [item(20)];
        return [item(30)];
      },
    },
    Groups: { get: () => ({ libraryID: 2 }) },
    Libraries: { userLibraryID: 1 },
    Attachments: { LINK_MODE_LINKED_URL: 3 },
    File: {
      getContentsAsync: async (path: string) => {
        if (!disk.has(path)) throw new Error("Cannot read canvas");
        return disk.get(path);
      },
    },
  };
  let liveDocument = document([[group, "live-draft", true]]);
  const session: WhiteboardSession = {
    itemID: 10,
    tabID: "pin-test",
    canvasId: "canvas-test",
    path: "/10.canvas",
    title: "Open Canvas",
    win: { closed: false } as Window,
    editor: {
      requestSnapshot: async () => ({
        rev: 1,
        snapshot: liveDocument,
        artifactState: {
          generation: 1,
          selectedNodeIds: [],
          restorablePins: [],
        },
      }),
    } as WhiteboardSession["editor"],
  };
  whiteboardRegistry.register(session);
  t.after(() => {
    whiteboardRegistry.unregister(session.tabID);
    globals.Zotero = previous;
  });

  const result = await readArtifactPins(group);
  assert.equal(result.complete, true);
  assert.deepEqual(result.revisionIds, [
    "group-board",
    "live-draft",
    "personal-board",
  ]);
  assert.deepEqual((await readArtifactPins(personal)).revisionIds, [
    "personal-target",
  ]);

  liveDocument = document([[group, "new-draft", true]]);
  assert.notEqual((await readArtifactPins(group)).stamp, result.stamp);

  includeUndownloaded = true;
  assert.equal((await readArtifactPins(group)).complete, false);
  includeUndownloaded = false;

  const malformed = JSON.parse(disk.get("/20.canvas")!);
  malformed.nodes[0].bamboo.extensions.artifact.pinned = "unknown";
  disk.set("/20.canvas", JSON.stringify(malformed));
  assert.equal((await readArtifactPins(group)).complete, false);
  assert.equal((await readArtifactPins(personal)).complete, true);

  disk.set("/20.canvas", "{");
  assert.equal((await readArtifactPins(group)).complete, false);
});
