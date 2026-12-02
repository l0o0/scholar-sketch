# Canvas API

The in-process namespace is `Zotero.ScholarSketch.api.canvas` (Canvas API version `1`; aggregate API version `7`). Available after plugin initialization. This API requires execution inside Zotero; it does not start a network or MCP service. Available starting with Scholar Sketch v0.2.2.

Methods are asynchronous and return JSON-friendly values. Canvas inputs accept a JSON Canvas object or its JSON string. The standard is [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/), not the internal editor snapshot format. Normalized output includes the plugin's existing `bamboo` extensions, preserving Zotero source identities.

| Method                                                      | Result                                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate(canvas)`                                          | Normalized Canvas JSON; rejects malformed data and recoverable issues rather than silently deleting content. Does not write files.                                                      |
| `list({ libraryID?, parentItemID? })`                       | Canvas attachment metadata. Defaults to the personal library; excludes deleted items.                                                                                                   |
| `read(itemID)`                                              | Metadata, `canvas`, opaque `revision`, parser `issues`, `open`, and `dirty`. Reads saved contents, not unsaved editor changes.                                                          |
| `create({ canvas?, parentItemID?, libraryID?, filename? })` | New imported `.canvas` attachment metadata. Defaults to an empty canvas in the personal library. Parent must be a regular item in the same library. Does not select or open the result. |
| `update(itemID, canvas, { expectedRevision })`              | Replace a closed canvas, with file history and content conflict checking; mark imported attachment for sync. Returns metadata.                                                          |
| `open(itemID)`                                              | `{ opened: boolean }`.                                                                                                                                                                  |
| `getSelection()`                                            | Selected Zotero item IDs, keys, library IDs, types and titles.                                                                                                                          |
| `fromItems(itemIDs)`                                        | A standalone canvas containing source cards for actual items, notes, supported attachment annotations or attachments. Does not save. Deduplicates IDs; accepts at most 500 IDs.         |
| `listAnnotations(itemID)`                                   | `{ candidates, failures }` for a literature item or supported file attachment; candidates contain source identities and snapshots. Inspect failures for incomplete results.             |
| `resolveItem({ library, key })`                             | Resolve a persistent source identity to `{ itemID, libraryID, key }`. `library` is `{ type: "user" }` or `{ type: "group", groupID }`.                                                  |

## Create a canvas from the current selection

```js
const api = Zotero.ScholarSketch.api.canvas;
const selected = await api.getSelection();
const canvas = await api.fromItems(selected.map((item) => item.itemID));
const created = await api.create({ canvas, filename: "Reading.canvas" });
await api.open(created.itemID);
```

For group libraries, pass the destination `libraryID` explicitly. Source references can point to a different library; creating the destination requires editable items and files in its library.

## Import and export

Use **Export canvas package…** from the canvas attachment’s Zotero context menu. The new directory contains the `.canvas` file and its referenced managed files under `assets/`. **Import canvas package…** in the creation menu imports the selected `.canvas` together with those files. Keep both in the same directory. The inclusive per-file limit for ordinary managed assets is available at `(await api.capabilities.get()).canvas.limits.localAssetBytes`. PDF, EPUB and office documents are stored as independent attachments at any size. Links to independent Zotero items still resolve against their original libraries.

The JSON API accepts parsed canvas data via `create` and returns saved canvas data via `read`. It does not grant access to arbitrary filesystem paths. Use the package workflow when moving file-backed canvases.

## Modify a saved canvas

```js
const saved = await api.read(itemID);
if (saved.issues.length)
  throw new Error("Resolve existing format issues first");
// Standard geometry fields remain authoritative for positions and dimensions.
saved.canvas.nodes[0].x += 120;
await api.update(itemID, saved.canvas, {
  expectedRevision: saved.revision,
});
```

Use `revision` unchanged; it is an exact saved-content token, not an mtime. Close an open canvas first. Do not automatically retry a conflict by replacing the revision: reread and reconcile the changes. History and atomic writes are shared with the editor. A later sync-metadata failure may occur after the file was saved; reread before retrying.

`update` replaces the entire document, so preserve IDs, unmodified nodes, edges, array order and unknown extension fields. Remove affected edges when deleting nodes. A normalized node's standard fallback text and `bamboo.node` can both contain content: editing fallback `text` alone does not modify its authoritative plugin payload. Preserve source cards, or use a standard-only document for newly authored content. Use the Artifact placement methods for live editor insertion.

## Place research artifacts

`listTargets({ libraryID?, parentItemID? })` returns imported Canvas attachments and
their frame IDs and titles. An open Canvas is read from the live editor, so its
uncommitted frames are visible. Entries with `available: false` could not be
read. Use the attachment's `itemID` when calling `addArtifacts`.

```js
const { canvas, artifacts } = Zotero.ScholarSketch.api;
const report = await artifacts.get(artifactItemID);
const placement = await canvas.addArtifacts(
  canvasItemID,
  [{ target: report.ref }],
  { idempotencyKey: "review-batch-031", frameId },
);
```

Each `target` is an Artifact attachment item ID or a portable `{ library, key }`
reference. Shared canvases only accept artifacts from the same group library.
A caller can provide `revisionId` per entry to pin that card. Cards
follow the latest revision by default. A placement accepts between 1 and 32
references. Pass an optional `frameId` to place the cards inside that frame, or
`nearNodeIds` to place them beside existing cards. Placement preserves existing
geometry and reports `FRAME_FULL` if the entire batch does not fit in the frame.

An open Canvas inserts the batch as one undoable operation. A closed Canvas
requires the `expectedRevision` returned by `read`. Placement returns
`{ status: "placed" | "reused", nodeIds }` after the save completes. Retrying with
the same placement key and inputs reuses the receipt stored in this Zotero
profile. The key for a completed placement remains reserved after undo. A new placement with the same key and different inputs returns
`IDEMPOTENCY_CONFLICT`. If the Artifact save succeeded and placement returned
`SAVE_FAILED`, resolve the Canvas save problem and retry the same placement
key. Closing or transferring the editor during an in-flight placement may
return `CANVAS_CHANGED`. Retry against the intended attachment.

`getCardSelection(itemID)` reads the current selection of an open Canvas.
`listQuestions(itemID)` reads question cards created by **Ask about cards** and
returns the question and the available context cards. Artifact context includes
the actual `revisionId` and `previewStatus` (`current`, `pinned`, `snapshot` when
the attachment is unavailable, or `unavailable` for an out-of-scope reference). External tools can create
an Artifact separately and call `addArtifacts` with `answerTo: question.id`.
The reply appears near the question and its referenced cards and is marked AI.
When the relevant cards share a Frame, questions and replies use the available
space in that Frame unless the caller supplies another `frameId`. Context
also includes `noteType` and readable `artifactExcerpt` provenance for Notes,
`comment` for annotation quotes, and the `literature` snapshot for literature
cards.

Creating, importing, or updating a Canvas checks newly added fixed revisions
against available Artifact manifests. Portable references can remain unresolved
while the Artifact itself is unavailable. Copying Artifact cards into a group
Canvas requires that their references belong to that group.

Artifact previews use a standard Canvas text node. The title and excerpt remain
readable in Canvas viewers and the portable reference and revision policy are
stored in `bamboo.extensions.artifact`. Current readers also preserve unknown
Bamboo node kinds with a valid JSON Canvas fallback and keep connected edges.

## Import attachment annotations

```js
// A regular item aggregates its child attachments; an attachment ID lists only that file.
const result = await api.listAnnotations(paperOrAttachmentItemID);
const ids = [];
for (const candidate of result.candidates) {
  const source = candidate.acquisition.source;
  const item = await api.resolveItem({
    library: source.library,
    key: source.annotationKey,
  });
  ids.push(item.itemID);
}
const canvas = await api.fromItems(ids);
// Inspect result.failures before treating this as a complete import.
```

Annotation sources can be PDF, EPUB or HTML snapshot file attachments, including
standalone attachments without a parent regular item. URL-only attachments do
not support annotation listing. Supported types are `highlight`, `underline`,
`note`, `text`, `image` and `ink`.

Each candidate's `acquisition.source` contains `library`, `attachmentKey` and
`annotationKey`, plus `itemKey` when the attachment has a regular-item parent.
Its snapshot contains `text` (which may be empty), `annotationType`, and any
available `comment`, `pageLabel`, `color` and `tags`. Note and text-box annotation
content is stored in `comment`. Image and ink annotations preserve metadata and
source navigation; cached image previews are not copied. Source identities come
from actual Zotero objects and are verified within their library.

`fromItems` creates source cards without edges. In the editor's annotation picker,
new Quote cards and their connections to the selected source card are added as a
single undoable operation. These picker semantics do not apply to the API call.

Zotero Notes are imported as content snapshots with source references; this does
not enable write-back. Attachments keep Zotero references, not embedded copies of
their bytes.

## Errors

Failures throw `CanvasApiError` with a stable `code`: `INVALID_ARGUMENT`, `ITEM_NOT_FOUND`, `NOT_CANVAS`, `CANVAS_OPEN`, `WRITE_CONFLICT`, `READ_ONLY`, or `OPERATION_FAILED`. Artifact placement can also return `CANVAS_CHANGED`, `FRAME_NOT_FOUND`, `FRAME_FULL`, `SELECTION_CHANGED`, `IDEMPOTENCY_CONFLICT`, `ARTIFACT_UNAVAILABLE`, `ARTIFACT_SCOPE`, `UNSUPPORTED_ATTACHMENT`, and `SAVE_FAILED`. Annotation listing can also return per-source failures without rejecting the entire call. External clients use a separately authorized [local MCP connection](research-mcp.md).

## Research artifact placement

For report references, selected-card context, frame placement, retries and revision pinning, see the [Artifacts API and example](artifacts.md).

Use `api.canvas.outline(itemID)` to read the live grouped Markdown outline (or the saved canvas when closed). The response contains `itemID`, `libraryID`, `title` and `markdown`. See [Slide decks](slides-api.md) for creating a presentation from this outline.
