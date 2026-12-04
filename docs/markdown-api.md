# Markdown API

Scholar Sketch exposes its in-process API at `Zotero.ScholarSketch.api.markdown`
for other plugins / MCP bridges to create and edit `.md` documents inside Zotero.
Methods are async and JSON-friendly. Inspect the stable `error.code` on rejection.

```js
const md = Zotero.ScholarSketch.api.markdown;

// List markdown attachments in the user library
const docs = await md.list({ q: "note" });

// Read one
const { content } = await md.read(docs[0].itemID);

// Create under a literature item, then edit
const created = await md.create({
  parentItemID: 123,
  initialContent: "# Title",
});
await md.update(created.itemID, { content: "# New\n\nupdated" });

// Patch frontmatter only
await md.patchFrontmatter(created.itemID, {
  set: { tags: ["ai", "draft"] },
  delete: ["old-key"],
});

// Open / flush / close editor tabs
await md.openTab(created.itemID);
await md.flush(created.itemID);
await md.closeTab(tabID);
```

Methods: `list`, `stat`, `read`, `create`, `createLinked`, `update`,
`patchFrontmatter`, `rename`, `trash`, `openTab`, `closeTab`, `sessions`,
`flush`, `toHtml`, `render`, `documentTitle`,
`createManuscript`, `getReviewBundle`, `submitEdit`, `suggest`,
`postSummary`, `postQuestion`, `replyThread`.

Error codes: `ITEM_NOT_FOUND`, `NOT_MARKDOWN`, `WRITE_CONFLICT`,
`WRITE_FAILED`, `INVALID_ARGUMENT`, `NOT_OPEN`. Review and collaboration
also use `ArtifactError`, which provides `code`, `retryable`, and, when
available after a conflict, `currentRevision`. These operations can report
`UNSUPPORTED_ATTACHMENT`, `READ_ONLY`, `ASSET_NOT_FOUND`, `FEEDBACK_NOT_FOUND`,
`INVALID_STATE`, `LIMIT_EXCEEDED`, or `INCOMPLETE_PACKAGE` in addition to
`ITEM_NOT_FOUND`, `INVALID_ARGUMENT`, and `WRITE_CONFLICT`.

Notes:

- All writes go through the same persistence path as the editor (file write,
  image-asset cleanup, item-title sync, Zotero file-sync marking).
- `update` rejects with `WRITE_CONFLICT` when an open editor tab has unsaved
  changes — `force: true` permits that API update, but does not bypass external file conflict checks.
- Pass `expectedRevision: content` from a prior `read()` to `update` when preparing
  a replacement asynchronously. The exact current content must still match before
  either writing or returning a no-op; otherwise it rejects with `WRITE_CONFLICT`.
  `force` does not bypass this precondition.
- `closeTab` rejects with `WRITE_FAILED` if the final save fails and keeps the
  editor and draft available for retry.
- `rename` renames the underlying file; for linked attachments this renames
  the file on disk.
- API version: `Zotero.ScholarSketch.api.version` (currently `7`).

See also the [Canvas API](canvas-api.md).

## Document review

Use **Create → Manuscript** for a paper draft. The new manuscript item contains its imported Markdown attachment. `md.createManuscript({ title, content, libraryID?, collectionID? })` creates the same pair and returns the Markdown attachment information. Regular Markdown notes can continue using `md.create`.

In Source or Live Preview, select a passage and choose **Comment on selection** to open the **Review** tab in the right sidebar. To browse existing threads, open the right sidebar from the toolbar and choose **Review**. Save a draft to keep a comment on this computer, then submit it to share that message with the library and the in-process API. Each follow-up needs its own submission. Readers can locate the quoted passage in Preview. If the text can no longer be identified, the thread retains its quotation and shows that the location was lost. Only the researcher can resolve a thread.

Review requires a Zotero imported Markdown attachment. A submitted thread lives in `review/markdown-review.json` beside the document. Private drafts, including recovered review history, live in the plugin data directory. Editing drafts or published feedback requires item and file editing permissions in the library. Use Review to export one thread or all submitted feedback for this document as JSON.

```js
const api = Zotero.ScholarSketch.api;
const md = api.markdown;
const { revision, threads } = await md.getReviewBundle(itemID);
const message = threads.find((thread) => !thread.resolved);
if (message) {
  await md.replyThread(itemID, {
    threadId: message.id,
    expectedRevision: revision,
    body: "Which sampling period should appear in the methods?",
    source: {
      agent: "Methods editor",
      sessionId: "methods-1",
      at: new Date().toISOString(),
    },
  });
}
await api.sync.finishBatch([itemID]);
```

`postQuestion(itemID, { expectedRevision, from, to, body, source })` starts a question at a nonempty text range. Offsets are UTF-16 positions in Markdown with LF line endings. Read the review bundle afresh when the document changes. Dirty open editors or a stale body revision cause the external write to fail; use the current text and its new revision to reconsider the question. `capabilities.get()` describes review anchors and limits.

An offline profile keeps its private feedback when it first connects to a Zotero account. Pending submissions interrupted by an account change must be submitted again. Other accounts cannot withdraw the original author's messages.

### Manuscript collaboration

Existing notes and manuscripts created from the Zotero toolbar start in **Suggestions** mode. The mode button at the bottom right of the editor shows the current document’s setting. Click it to switch modes. To enable **Auto-draft**, save any other open editor for the attachment and confirm the change. This pins the manuscript as a local checkpoint. The latest checkpoint survives rotation of the 50 ordinary saved versions. You can restore it from the collaboration history. Manuscripts created through `api.markdown.createManuscript` start in Auto-draft. Pass `source` when creating an AI draft to record its origin.

The Markdown API uses LF-normalized UTF-16 offsets. For a submitted thread, `getReviewBundle(itemID, sinceRevision?)` returns its current range, surrounding prose and cited items. Passing an earlier revision requests the intervening human changes. Check `available` and `truncated` before using the delta. Read the current state again after a conflict.

The native collaboration history offers an explicit **Export AI attribution** action. Its JSON records the initial AI draft source and, for newly created drafts, its revision and full UTF-16 range without copying the manuscript text. Older drafts retain their recorded source. Applied contributions include their source, text, heading, range, surrounding revisions, and linked feedback IDs. Reverted changes remain marked in history. Pending and rejected suggestions, private feedback, and session transcripts are excluded. Normal document exports omit attribution history. To keep a complete external transcript, export it from that tool first, then choose **Attach external session file** in the history. Zotero imports it as a regular attachment under the parent item, with confirmation when the parent belongs to a group library.

| Operation                                                 | Behavior                                                                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `suggest(itemID, edit)`                                   | Queues alternatives for the researcher's review. Each candidate has a replacement and a reason.                                                                                       |
| `submitEdit(itemID, edit)`                                | In Suggestions mode, queues a suggestion. Auto-draft can apply one candidate to an unchanged paragraph. A competing edit in an open surface or multiple alternatives requires review. |
| `postSummary(itemID, { expectedRevision, source, body })` | Adds a session summary alongside that agent's contributions.                                                                                                                          |

Both edit calls require `expectedRevision`, `from`, `to`, the exact original `quote`, `source`, and `candidates`. Use `feedbackIds` to connect an edit to specific submitted message IDs in a thread. A zero-length range with an empty quote inserts text. A stale saved revision fails before changing the manuscript. When accepting a proposal, one Undo removes the accepted change. Review history also supports reverting individual AI revisions.

The manuscript and its collaboration records are separate files. A local recovery journal records the contribution when the text is committed and the metadata write is interrupted. Concurrent sync decisions on other candidates are retained. A decision downloaded after the final metadata check can coexist with an already committed text change; review the recorded contribution to see or revert that change. Retrying acceptance returns the original contribution, including after an Undo.

An optional raster image in `assets: [{ id, mimeType, base64 }]` is referenced in the proposed Markdown as `![description](review/ID)`. The attachment keeps pending images under `review/`. Acceptance verifies the selected bytes, puts the image in `assets/`, and rewrites the Markdown reference. A candidate may also reuse a raster file already in the manuscript’s `assets/` directory. Explicit image cleanup preserves files referenced by pending candidates. If a pending suggestion’s base differs from the current manuscript, cleanup retains the attachment’s existing images until all remaining candidates can be checked against the current text. If a newly referenced local image disappears before acceptance or Auto-draft writes the passage, the operation fails and the original text stays in place.

The review panel's **Cited works** list opens each available reference in Zotero. In the editor, hovering over a portable citation opens its item details. Missing items are marked in the editor and in proposed text. The lookup checks the item's existence in the indicated library. Assessing whether the cited work supports a claim remains part of scholarly review. Word export continues to stop on unresolved references.

The [in-process example](../examples/paper-writing/review-workflow.js) uses a submitted comment as the target, checks intervening human changes and proposes alternative versions. For programmatic collaboration, use the range operations above. The legacy `update({ force: true })` API performs an explicit whole-document replacement.

### File sync timing

Local editor saves continue on their existing schedule. Saving marks the attachment for upload. With Zotero automatic sync enabled, edits request a native 60-second delay. Further edits to the queued attachment can use the same request. Other Zotero activity can start sync earlier. Closing an editor, changing sidebar documents, choosing **Sync now**, or calling `api.sync.finishBatch(itemIDs)` requests the earliest native timer (one second). The API returns `{ requested }`; completed transfer is reflected by the attachment's native sync status.

On macOS, isolated Zotero 9.0.6, 10.0.9, and 11.0-beta.6 clients were run with both Zotero Storage and WebDAV selected. With no competing edits, native timers reached the sync entry point after 60.005–60.115 seconds and expedited requests after 1.004–1.083 seconds. Automatic sync off suppressed the requests. These observations intercepted the sync entry point before network access. Complete file transfers are documented in the [attachment sync acceptance record](https://github.com/l0o0/scholar-sketch/blob/4c6b9e6c4b5933f0a4ab2b87d5518f9da5afa9f0/docs/artifacts.md#附件跨资料验收).

Two isolated Zotero 11 profiles also exchanged an imported manuscript through the native group sync client and a local test server. A submitted an anchored comment. While B's answer was private, the remote ZIP was byte-for-byte identical and A saw no answer after restarting. B then bound its offline profile to a synthetic Zotero account, reopened the draft and submitted it. After downloading again, A saw the answer. Only `review/markdown-review.json` changed in the package. Each account retained its own withdrawal controls and local history. The test used synthetic accounts on one Mac.
