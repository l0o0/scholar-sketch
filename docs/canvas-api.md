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

Use **Export canvas package…** from the canvas attachment’s Zotero context menu. The new directory contains the `.canvas` file and its referenced managed files under `assets/`. **Import and Export → Import canvas package…** in the Scholar Sketch toolbar menu imports the selected `.canvas` together with those files. Keep both in the same directory. The inclusive per-file limit for ordinary managed assets is available at `(await api.capabilities.get()).canvas.limits.localAssetBytes`. PDF, EPUB and office documents are stored as independent attachments at any size. Links to independent Zotero items still resolve against their original libraries.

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

`update` replaces the entire document, so preserve IDs, unmodified nodes, edges, array order and unknown extension fields. Remove affected edges when deleting nodes. A normalized node's standard fallback text and `bamboo.node` can both contain content: editing fallback `text` alone does not modify its authoritative plugin payload. Preserve source cards, or use a standard-only document for newly authored content.

## Read selected cards and questions

`getCardSelection(itemID)` reads selected cards from the open Canvas. `listQuestions(itemID)` returns questions created with **Ask about cards** and their available context cards. A question is placed in the same Frame when its selected cards share one. Note context includes content, note type and source, annotation quotes include their comment, and literature cards include their stored bibliographic snapshot.

Readers preserve unknown Bamboo node kinds with a valid JSON Canvas fallback, their extension fields and their connected edges.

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

Failures throw `CanvasApiError` with a stable `code`: `INVALID_ARGUMENT`, `ITEM_NOT_FOUND`, `NOT_CANVAS`, `CANVAS_OPEN`, `WRITE_CONFLICT`, `READ_ONLY`, or `OPERATION_FAILED`. Reading context from an unavailable editor returns `CANVAS_CHANGED`. Annotation listing can also return per-source failures without rejecting the entire call. External clients use a separately authorized [local MCP connection](research-mcp.md).

## Create slides from an outline

Use `api.canvas.outline(itemID)` to read the live grouped Markdown outline (or the saved canvas when closed). The response contains `itemID`, `libraryID`, `title` and `markdown`. See [Slide decks](slides-api.md) for creating a presentation from this outline.

## MCP editing and live previews

A client with write access to a Canvas can read its current revision with `research_read`, then submit `canvas_preview` and `canvas_edit` with that revision, its `source`, and an ordered batch of 1–64 operations. In one batch you can create a frame, place notes in it, and connect them using the IDs you assigned.

| Operation          | Fields                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `addFrame`         | `id`, `title`, absolute `x` and `y`; optional `width` and `height`                                                                                                       |
| `addNote`          | `id`, `content`, optional `width`, `height`, `noteType` (`note`, `question`, `claim`, `evidence`, or `summary`), paired `x` and `y`, optional `frameId` with coordinates |
| `updateNote`       | Existing note `id`, replacement `content`, optional `noteType`                                                                                                           |
| `moveNodes`        | `nodeIds` and a translation `dx`, `dy`. A frame moves its members once, including members explicitly selected.                                                           |
| `addConnection`    | New edge `id`, source node ID `source`, target node ID `target`, optional `label` and academic `relation` (`related`, `supports`, or `contradicts`)                      |
| `removeConnection` | Edge `id`                                                                                                                                                                |

Omit both coordinates to arrange new notes in columns from questions through evidence and notes to claims and summaries. The group starts to the right of linked cards and moves down to avoid occupied space. With no linked cards, it follows the existing board. Manual positions and existing cards stay put. To place a note inside a frame or move it in the same batch, supply both absolute coordinates.

For an existing board, call `research_read` with `canvasOffset: 0` to discover node and edge IDs, labels and any academic relations. Continue with the returned offset and revision for subsequent pages. The preview draws proposed connections as dashed arrows. Committing the same batch at the same revision preserves the proposed positions.

Both tools accept an optional `stepTitle` and `progress` (0–100) for the activity indicator. Each operation uses the `op` discriminator. A preview also takes a strictly increasing `sequence`. It draws temporary outlines on the open board. New and edited notes show a short plain-text preview inside the outline. The preview expires after two minutes and can be withdrawn with `operations: null`. For the sequence and status lifecycle, see [local MCP access](research-mcp.md).

When a board is open, the activity indicator appears below the toolbar. Following frames the target cards below the toolbar and activity indicator. Scrolling, dragging, selecting a card or pausing previews stops following. Resuming previews leaves the viewport under your control until you choose to follow again. When a question targets a question card, **View question** selects that card.

An edit on an open board appears as a single undoable change and completes when that batch has been saved. On a closed board it uses the protected attachment writer. The result contains the new saved `revision`, `createdNodeIds`, and `affectedNodeIds`. If the saved file could not be confirmed in the open editor, `viewNeedsReopen: true` accompanies the saved revision. Reopen the board to display it. If Zotero could not register the saved file for upload, the response includes `syncPending: true`. If the board has changed or contains uncommitted human edits, wait for saving to finish, reread it and reconcile the batch. The whole batch is validated before modifying the board. Unknown extension nodes remain intact. These operations can reuse managed assets already referenced on the board.
