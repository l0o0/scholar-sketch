# Slide decks

Choose **New slide deck** or **Import slide deck** from the Zotero creation menu. Scholar Sketch creates a stored attachment under a presentation item. Selecting an existing presentation lets you add the deck to that item. Double-click the attachment in the library to open its slides. The creation menu also lists recent and pending research outputs.

In a whiteboard's insert menu, **Create slides from outline** uses the current canvas, including edits still open in its editor. Frame headings become slides in reading order. A canvas outline carries text, captions and portable source links. **Add slide deck** adds a link to the selected slide attachment. A shared board can reference slides from the same group. Removing the card leaves the presentation in Zotero.

Open **Revision history** in the slide viewer to read a previous version. Choose **Restore as new revision…** to publish that version’s slides and images as a new latest revision. Existing versions and review threads remain in history. If the latest revision changes before the restore finishes, review the update and try again. Restore is a reader action confirmed by the researcher. Plugins continue to publish changes through `slides.update` with their own source metadata.

## Open file format

A portable deck uses UTF-8 JSON. Its image files travel beside it under `assets/`. Slide IDs and block IDs within a slide identify review targets. Keep them stable when editing content or moving slides.

```json
{
  "schemaVersion": 1,
  "title": "研究方法",
  "slides": [
    {
      "id": "methods",
      "layout": "content",
      "blocks": [
        { "id": "heading", "type": "heading", "text": "研究方法" },
        {
          "id": "finding",
          "type": "text",
          "text": "Sample size and **inclusion criteria**."
        },
        {
          "id": "figure",
          "type": "image",
          "asset": "assets/sample.png",
          "caption": "样本分布"
        }
      ],
      "notes": "Explain the inclusion criteria."
    }
  ]
}
```

The reader supports `title`, `section`, `content`, `two-column` and `blank` layouts. Text uses controlled Markdown and portable Zotero citations. Import validates the deck and the referenced raster files. Files in a managed deck use content hashes, so a later revision can change a figure while an older revision still displays the original.

## In-process API

Get the API at `Zotero.ScholarSketch.api.slides`. A target can be an attachment item ID for this Zotero instance or a portable `{library,key}` attachment reference. Call `api.capabilities.get()` for the current limits.

| Operation                                                                | Result                                                                                                                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create({deck, assets?, libraryID?, parentItemID?, source?})`            | Creates a presentation attachment and returns its identity, deck and revision. For an image, supply `{id,filename,mimeType,base64}` in the API call. The stored JSON uses an asset path. |
| `read(target, revision?)`                                                | Reads the current deck or the requested immutable revision.                                                                                                                              |
| `list({libraryID?})`                                                     | Lists slide attachments in the selected library.                                                                                                                                         |
| `getAsset(target, path, revision?)`                                      | Reads a raster file belonging to that revision.                                                                                                                                          |
| `update(target, {expectedRevision, patch, source, feedbackIds?})`        | Replaces the page at `{slideId,value}` or the block at `{slideId,blockId,value}`. Pass `deck` in place of `patch` for a complete revision. A stale baseline requires a fresh review.     |
| `getReviewBundle(target)`                                                | Returns submitted threads, their original quote and stable location.                                                                                                                     |
| `postQuestion(target, {expectedRevision,anchor,body,source})`            | Asks a question about a slide or a block.                                                                                                                                                |
| `replyThread(target, {expectedRevision,threadId,messageId,body,source})` | Replies to one submitted message. Only the researcher can resolve the thread.                                                                                                            |

The API accepts imported Zotero slide attachments. Linked files and other
attachment types return `UNSUPPORTED_ATTACHMENT`. Errors expose a stable
`code` and `retryable` flag. Common codes are `ITEM_NOT_FOUND`,
`INVALID_ARGUMENT`, `READ_ONLY`, `WRITE_CONFLICT`, `INVALID_STATE`,
`REVISION_NOT_FOUND`, `ASSET_NOT_FOUND`, `FEEDBACK_NOT_FOUND`,
`INCOMPLETE_PACKAGE`, and `LIMIT_EXCEEDED`. After `WRITE_CONFLICT`, read the
current deck and review the changes before retrying. When a package is
incomplete, let Zotero finish downloading its files before retrying.

A source includes `agent`, `sessionId`, `at` and an optional `model`. Use submitted message IDs in `feedbackIds` to link a new revision to the feedback it addresses. See the [slide review example](../examples/slides/review-workflow.js).

## Review and export

Select a page or block and enter a comment. A draft belongs to its author on this device. Submitting it makes it available to external tools and native file sync. Later replies have their own draft and submission. Threads retain their original text when an update removes their target.

PDF export uses the Zotero print engine and renders one landscape page per slide with its embedded figures. The print job times out after 60 seconds and supports PDFs up to 128 MiB, including an existing PDF being replaced. Speaker notes are available in the reader. The portable JSON export retains the authored slide content and the images required to reopen it.

Choose **Present** for full-screen playback. The arrow keys and Page Up/Page Down change slides. Home and End jump to the first and last slide. Speaker notes start collapsed. Escape returns to the reader on the current slide and restores the reader’s notes setting.

The review panel groups revisions and submitted messages by tool and session ID. You can copy an ID or attach a session file to the parent presentation. A group library asks for confirmation before importing the file. **Export submitted feedback** saves feedback for the displayed revision as JSON. Review history can be saved as a separate local file. The sync control at the top shows the attachment’s status and can request an earlier sync.
