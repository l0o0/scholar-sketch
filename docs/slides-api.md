# Slide decks

Choose **New slide deck** or **Import slide deck** from the Zotero creation menu. Scholar Sketch creates a stored attachment under a presentation item. Selecting an existing presentation lets you add the deck to that item. Double-click the attachment in the library to open its slides. The creation menu also lists recent and pending research outputs.

In a whiteboard's insert menu, **Create slides from outline** uses the current canvas, including edits still open in its editor. Frame headings become slides in reading order. A canvas outline carries text, captions and portable source links. **Add slide deck** adds a link to the selected slide attachment. A shared board can reference slides from the same group. Removing the card leaves the presentation in Zotero.

In the slide tab, choose **Review and tools → Revision history** to read a previous version. Choose **Restore as new revision…** to publish that version’s slides and images as a new latest revision. Existing versions and review threads remain in history. If the latest revision changes before the restore finishes, review the update and try again. Restore is a reader action confirmed by the researcher. Plugins continue to publish changes through `slides.update` with their own source metadata.

## Edit and present in Zotero or a browser

Double-click a slide attachment to edit or present directly in its Zotero tab. The tab loads the packaged editor without a local HTTP connection. The same editor can open in a separate browser through **Review and tools → Open in browser**. Keep Zotero running for that browser session. Both views show the selected slide with its theme, figures and citations. Use the bottom thumbnails or **Grid** to move between slides. Choose **Present** for playback, use the arrow keys to change slides and press Escape to return.

Double-click a text block or choose **Edit** to open the side panel. Changes to headings, Markdown text, image captions and layouts appear immediately on the slide. The panel also lets you edit speaker notes, add or reorder slides, and add or move text blocks.

Choose **Save** or press Ctrl+S (Cmd+S on macOS) to write a new revision to the original Zotero attachment. A historical revision or a deck in a read-only library opens for viewing and presenting. If another user, tab or agent saves first, the browser keeps your edits. Use **Download draft JSON** to keep a copy of the edited deck before reopening the current revision. This JSON references the figures stored in the Zotero attachment.

In Zotero, opening **Review and tools** or closing the tab saves pending edits first. If saving fails, the tab keeps the draft. **Reload** asks for confirmation before discarding it. If Zotero closes the window while the deck cannot be saved, right-click the attachment and choose **Local history…** to recover the draft. **Back to slides** returns from the Zotero tools to the same slide and revision.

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

An optional top-level `style` binds the presentation to a theme. It contains a validated, normalized `css` snapshot of up to 16 KiB and optional `presetId` and `name` metadata. The name can contain up to 80 characters. The snapshot travels with each revision and its exported package. The reader shows a warning and uses Scholarly if an external theme is damaged, so the slide content and referenced images remain readable. Package import and revision writes require valid styles.

## Reader themes

Open **Scholar Sketch settings → Slides** to choose a default or make a local preset. Duplicate a built-in theme to edit its CSS. The cover and results previews update together. Invalid values show their line numbers and the preview keeps its last valid appearance. **Copy AI prompt** includes the supported variables and decoration rules.

In the reader, open **Theme** and select a preset to preview it in the current tab. Full-screen playback and PDF export use the visible theme. For example, select a light preset to export a handout from a dark presentation. A preview lasts until you change it, switch revisions or close the tab.

- **Apply to this deck** saves a copy of the selected theme in a new revision. Collaborators will see that copy even if they have different local presets.
- **Use the local default** removes the binding in a new revision. The deck then follows the viewing profile’s default. Changing the default in Settings updates open tabs that follow it. Bound decks and active previews keep their appearance.
- **Save deck theme as a local preset…** copies the bound theme into your profile for use in other talks. This also works in a read-only library, where you can preview themes and export a PDF.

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

When updating a complete deck, omitting `style` preserves the current binding. A slide or block patch also retains it. Binding or removing a theme in the reader uses the displayed revision as the write baseline and publishes a human revision with no agent `source`. Restoring a historical revision restores its theme, including an originally unbound state. For MCP clients, `research_read` returns the editable `deck` separately from a bound theme’s `styleSummary` (`presetId` and `name` when supplied). Clients can change that deck and return it directly to `slides_update` with the read revision.

## Review and export

In the editor, use **Grid** or `G` to browse the deck. In **Review and tools**, open **Overview** with `O` or `G` to see the unresolved review badges, or choose **Speaker notes** to read the notes. Select a page to jump there or press Escape to return to the current page. Open the review panel to comment on a page or a block. A draft belongs to its author on this device. Submitting it makes it available to external tools and native file sync. Later replies have their own draft and submission. Threads retain their original text when an update removes their target.

In **Export**, choose **Export PDF…** to save a file or **Save PDF to presentation** to attach it in Zotero. Both use the visible theme and produce one 16:9 landscape page per slide with its figures. If a page overflows, the reader identifies it so you can split or shorten its content before exporting. The print job times out after 60 seconds and supports PDFs up to 128 MiB, including an existing PDF being replaced. **Export slide package…** includes the saved deck, its bound theme and the referenced images.

Choose **Present** for full-screen playback. The arrow keys and Page Up/Page Down change slides. Home and End jump to the first and last slide. Speaker notes start collapsed. Escape returns to the reader on the current slide and restores the reader’s notes setting.

The review panel groups revisions and submitted messages by tool and session ID. You can copy an ID or attach a session file to the parent presentation. A group library asks for confirmation before importing the file. **Export submitted feedback** saves feedback for the displayed revision as JSON. Review history can be saved as a separate local file. The sync control at the top shows the attachment’s status and can request an earlier sync.
