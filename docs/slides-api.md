# Slide decks

In the Scholar Sketch toolbar menu, choose **New slide deck…** to create a presentation or **Import and Export → Import slide deck…** to open a slide package. Scholar Sketch creates a stored attachment under a presentation item. Selecting an existing presentation lets you add the deck to that item. Double-click the attachment in the library to open its workspace in a Zotero tab.

Right-click a blank part of a whiteboard and choose **Create slides from outline**. The deck uses the current editor snapshot. Frame headings start sections in reading order. Cards keep independent editable blocks, image captions and portable sources. Short cards can share a page. **Add slide deck** links an existing presentation to a board in the same library. Removing the card leaves the presentation in Zotero.

On boards without frames, separate connected groups stay separate. A short question connected to two observations that both point to one claim or summary can fit on a single comparison slide. Each observation retains its link labels and relation. Longer or incomplete chains use separate pages and a compact list of explicit relationships. No relation is inferred from proximity.

In a Markdown note, choose **More → Create slides from this note…** to turn the current text, including unsaved edits, into a new deck. The converter skips the same YAML frontmatter as the note preview, including empty metadata and blocks closed with `...`. If the body contains horizontal rules (`---`), each part becomes a slide named by its first heading. Leave a blank line before each rule. Otherwise a leading `#` heading becomes the cover, later `#` headings become section slides and `##` headings start content slides. Deeper headings stay on their slide.

A PNG, JPEG or WebP image from the note's `assets/` folder in a paragraph of its own becomes a figure. Its title supplies the caption, with the alt text as a fallback. Other images stay as Markdown text.

A line containing only `Note:` starts the speaker notes, even immediately after a list or blockquote. Explicit list items (`- Note:`), quoted markers (`> Note:`) and markers in code blocks stay visible. A following Setext underline (`===` or `---`) in the same paragraph stays in the notes. In a deck divided by headings, the next H1 or H2 starts a new slide.

Long text is split into blocks at character boundaries. If the note is still larger than a deck holds (200 slides, 63 blocks per slide, 32,768 characters of notes per slide), the rest is left out and a warning says so. The note is not changed.

Wiki links keep their visible labels and portable citations stay live. In Zotero, click an item, PDF selection or annotation link brought over from Markdown or a board outline to return to its source. The standalone workbench and rendered exports show the label without the local Zotero destination. An editable deck still contains the original reference.

In a writable deck, click a heading, paragraph, table cell, figure caption or speaker note to edit it. Undo and redo take you back to the slide affected by the edit. Open **Grid** to see the full deck. Use the arrow keys to browse thumbnails and Enter to open the selected slide. Edit the title at the top of the grid to rename the presentation.

The arrows beside the page number step through the slides. In the thumbnail strip, use **+** to insert a slide after the current one. When the slides extend beyond the strip, use its arrows to browse more thumbnails. Click a thumbnail to switch slides or drag it to reorder. The lower-left button moves the thumbnails between the bottom and left edge and shows the destination. In a narrow workspace, the same button shows or hides the strip. Section slides start new thumbnail groups.

Open **Adjust** to see properties for the current selection. With the slide background selected, choose the layout or arrange the layers. In automatic two-column and image-with-text layouts, drag **Left column width** to set its share between 28% and 72%. Click a heading or text element to change its font family, size, weight and color. Text boxes also have a fill. Shapes and lines have stroke color and width controls, closed shapes have a fill, and rectangles have a corner radius. The panel shows position and size for images, citation cards and other selected elements. Click the slide background or **Slide** at the top of the panel to return to page settings. The **×** in the upper-right corner closes the panel and keeps the current selection.

The **+ Insert** menu groups content that follows the page layout (headings, body text, equations, tables and images) separately from elements you can place anywhere (text boxes, shapes, arrows, images, literature cards and linked PDF excerpts). Selecting an element also opens its floating toolbar. Changing the geometry or formatting of a semantic block switches that page to free placement. Headings and body text grow vertically until you set their height explicitly. Use the arrow keys to move a selection by one logical pixel or hold Shift for eight. Press Delete or Backspace to remove the selected element. Choose **Automatic** to restore layout-driven positions and formatting. Undo and redo also cover this switch.

Edits save automatically. While a tab stays open, its saves update that tab's latest revision in place, so revision history keeps one entry per editing session. A version that already has a comment or question, or that another session or tool published, stays in history. A deck keeps at most 200 revisions. When it reaches that limit, the next save removes about 20 of the oldest revisions, and **Revision history** notes that older revisions were removed. Revisions that comments, questions or linked feedback refer to are kept and can still be read by review tools, but they no longer appear in the list. Stored images count toward a 120 MiB limit per deck. When a save would exceed it, images that no remaining revision uses are deleted first; after that, undo in an open tab cannot bring those images back. Update every device that edits the deck: earlier versions of Scholar Sketch cannot list a history whose oldest revisions were removed, although they can still open and save the deck. If another session publishes first, the editor keeps your local draft and shows a conflict. Export the draft before choosing **Reload** to replace it with the latest revision. Read-only libraries can open, review the displayed content and export decks.

Undo and redo are available beside **Insert**. Open **More** (⋮) for speaker notes, presenter view and revision history. In smaller windows, **Theme** and **Export** move to **More**. In the narrowest layout, **More** also contains undo, redo and comments. Save errors remain visible above the slide. In **Revision history**, choose a previous version to read it, or choose **Restore as new revision…** to publish that version’s slides and images as a new latest revision. Existing versions and review threads remain in history. If the latest revision changes before the restore finishes, review the update and try again. Restore is a reader action confirmed by the researcher. Plugins continue to publish changes through `slides.update` with their own source metadata.

When an agent is editing another slide, click the page number in the activity bar to visit it once. Choose **Follow agent** to keep tracking subsequent changes. A blue highlight marks a preview and a brief green highlight identifies the saved change. These cues stay out of the presentation and exports.

Under **Insert**, preview nine slide templates in the current theme. Choose a layout with the pointer or use the arrow keys and Enter. The new slide appears after the current one. Its text is editable and starts in the interface language. The Chart template includes a `chart` block.

**Metric comparison** starts with a headline, caption and one-row Markdown table. The headline `{{mean}}` shows the arithmetic mean of the two to four measurements in that third block. Use a decimal point and the same unit throughout. The result rounds to the precision of the most precise input, with at least two decimal places before trimming trailing zeros. Missing values, mixed units or extra data rows show an em dash. Appending a source or another table leaves the calculation alone. Editing the headline replaces the calculation with your text. Undo the edit or enter `{{mean}}` to restore it.

Short pages use the same layout in the editor, presentation and export. A short numbered list of two to four points can sit beside the heading. Short comparisons, quotations and excerpts have more room between the main text and supporting details. Longer pages, custom column widths and free placement keep their regular layout. In Zotero you can still click each excerpt’s source. Static output keeps its label and spacing.

Bar charts show values when the bars are wide enough to fit all labels. Missing measurements stay blank. For a crowded chart, use the bar’s tooltip in the interactive view.

## Automatic layout

When creating slides from Markdown, two short lists with separate bold labels under a level-two heading become editable columns. A short measured heading such as `2.4 °C` with a one-line explanation becomes a fact slide. An unqualified year stays ordinary text.

For a complete page sent through MCP, `layout: "auto"` selects a layout from the supplied blocks during preview and submission. A heading followed by two short labelled lists in separate text blocks creates columns. A figure alongside text, a short quotation with attribution, and a key measurement each have their own layouts. Read back the saved page to see the choice. The editable file contains a standard layout. Ordinary block edits preserve the layout. Keep the existing notes and unchanged blocks when submitting a whole page.

## Browser workbench

Run `pnpm --dir packages/slides run dev` and open the local URL printed by Vite. The standalone workbench opens an editable _Attention Is All You Need_ sample using the same slide editor and renderer as the Zotero tab. Changes and imported images are stored by this browser at that origin, subject to its site storage quota. Reopen the same URL to resume. A concurrent save in another tab displays a revision conflict and allows the current draft to be downloaded before reloading.

Use the Zotero tab for library citation and PDF excerpt selection, review threads, native sync, revision history, and PDF, PNG, HTML, PowerPoint or portable package export.

For HTML and PowerPoint exports, select the full filename to replace an existing file. Export stops if adding the extension would overwrite another file or if the selected file changes before the final check.

**Export → Web page (HTML)…** saves the deck as one `.html` file that plays in any current browser without a network connection: images, styles and math fonts are embedded. Arrow keys, Space, Page Up/Down and clicks step through build steps and slides (click the left third to go back); Home and End jump to the first and last slide; F toggles full screen. The address ends in `#3` for the third slide, so a link can open at a page. Printing the page prints every slide with all steps shown. Speaker notes and review threads are not included, and a slide that overflows stops the export as it does for PDF.

**Export → PowerPoint (pictures)…** saves a `.pptx` with one full-slide picture per slide, rendered at twice the slide size exactly as PDF and PNG exports render it, in a 16:9 page. Speaker notes become PowerPoint notes; slides without notes get no notes page. Text, math and charts are pictures, so they cannot be edited in PowerPoint, and build steps are shown all at once. The file is built without Office; it opens in python-pptx, and has not yet been checked in PowerPoint, Keynote or LibreOffice.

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

The reader supports `title`, `section`, `statement`, `fact`, `content`, `two-column`, `image-left`, `image-right`, `quote` and `blank`. Text uses controlled Markdown, portable Zotero citations, and offline KaTeX for inline and display equations. Fenced code blocks are syntax highlighted; add line numbers or ranges after the language to focus those lines, for example ` ```python {2,4-5} `. A `mermaid` fence is drawn as a diagram in the Zotero tab, full-screen playback and PDF/PNG export. If the diagram cannot be drawn, the slide shows its source with a notice. The standalone browser workbench shows the source. A `chart` fence draws a bar, line or pie chart from `key: values` lines: `type: bar|line|pie` (bar by default), an optional `title`, `unit` (appended to values, such as `%`) and `labels`, then one line per series, such as `Group A: 12, 15, 20`. A blank value or `-` leaves a gap. Pies use the first series. Charts are drawn as static vector graphics in the slide's text color, so they look the same in the tab, playback and every export; at most 8 series and 40 labels. A chart that cannot be read shows its source with a red edge. Import validates the deck and the referenced raster files. Files in a managed deck use content hashes, so a later revision can change a figure while an older revision still displays the original.

Each page uses automatic layout by default. On a split layout, `columnRatio` sets the width of the left column (0.28–0.72). In `positioning: "free"` mode, `placements` maps stable block IDs to `{x,y,width,height?}` on the 1280 × 720 canvas. Text placements and text overlay styles support optional `fontFamily` (one of `sans-serif`, `serif`, or `monospace`), `fontSize`, `fontWeight`, and `color`. Omit `fontFamily` to use the theme font. An optional `overlays` array holds editable `rect`, `ellipse`, `line`, `arrow`, `text`, `image` and `citation-card` elements. Overlay images use the same asset paths as block images. A citation card records its portable citation key and may include a PDF excerpt with a Zotero page or annotation link.

External whole-deck updates and page patches inherit omitted layout fields by stable slide and block ID. A block patch retains the page’s existing placements and overlays. When an external update changes the text under manual positions or annotations, `visualReviewSlideIds` on the saved snapshot identifies the pages to check.

An optional top-level `style` binds the presentation to a theme. It contains a validated, normalized `css` snapshot of up to 16 KiB and 32 decoration rules (the `:root` variable declarations are counted separately) and optional `presetId` and `name` metadata. The name can contain up to 80 characters. The snapshot travels with each revision and its exported package. The reader shows a warning and uses Scholarly if an external theme is damaged, so the slide content and referenced images remain readable. Package import and revision writes require valid styles.

## Reader themes

Open **Scholar Sketch settings → Slides** to choose a default or make a local preset. Duplicate a built-in theme to edit its CSS. The cover, section and results previews update together. Invalid values show their line numbers and the preview keeps its last valid appearance. **Copy AI prompt** includes the supported variables and decoration rules.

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
current deck and review the changes before retrying. A revision saved by an
open reader tab can be replaced by that tab's next save unless a review thread
refers to it. Reading the replaced ID then returns `REVISION_NOT_FOUND`;
anchor comments and questions to the revision you read. Pruning at the
200-revision limit also removes the oldest unreferenced revisions; anchored and
feedback-linked revisions stay readable through `read(target, revision)`. When a package is
incomplete, let Zotero finish downloading its files before retrying.

A source includes `agent`, `sessionId`, `at` and an optional `model`. Use submitted message IDs in `feedbackIds` to link a new revision to the feedback it addresses. See the [slide review example](../examples/slides/review-workflow.js).

When updating a complete deck, omitting `style` preserves the current binding. A slide or block patch also retains it. Binding or removing a theme in the reader uses the displayed revision as the write baseline and publishes a human revision with no agent `source`. Restoring a historical revision restores its theme, including an originally unbound state. For MCP clients, `research_read` returns the editable `deck` separately from a bound theme’s `styleSummary` (`presetId` and `name` when supplied). Clients can change that deck and return it directly to `slides_update` with the read revision.

## Review and export

Open the grid with `O` or `G` to browse the deck. Select a page to jump there or press Escape to return to the current page. Page badges show unresolved review threads. In comment mode, click a point on the page to pin a comment or use the review panel to comment on a page or block. The optional review anchor `pin` stores `{x,y}` in logical slide coordinates. A draft belongs to its author on this device. Submitting it makes it available to external tools and native file sync. Later replies have their own draft and submission. Threads retain their original text when an update removes their target.

In **Export**, choose **Export PDF…** to save a file or **Save PDF to presentation** to attach it in Zotero. Both use the visible theme and produce one 16:9 landscape page per slide with its figures. If a page overflows, the reader identifies it so you can split or shorten its content before exporting. The print job times out after 60 seconds and supports PDFs up to 128 MiB, including an existing PDF being replaced. **Export slides as PNG images…** saves numbered 2560 × 1440 images in a new `<title> - PNG` folder inside the selected directory. A conflicting folder or an overflowing page stops the export. **Export slide package…** includes the saved deck, bound theme, free placements, overlays and all referenced images.

To build a slide up during a talk, select an element and choose a number in **Appear on click** in **Adjust**. While editing, the element shows that number. In full-screen playback and presenter view, elements appear in step order before the next slide. Elements with the same number appear together. Going back to a previous slide shows all of its elements. Thumbnails, PDF and PNG exports always show the complete slide. In the file, an optional `steps` object maps block and overlay IDs on that page to a step from 1 to 20. When an external update omits `steps`, the steps of elements that still exist carry forward.

Choose **Present** for full-screen playback. Click the slide to reveal the next step or advance to the next slide. Following a link, selecting text or drawing with the pen keeps the current step. Speaker notes stay hidden during audience playback. The arrow keys and Page Up/Page Down move through the same steps and slides. Home and End jump to the first and last slide. The temporary pen annotates the current presentation session. **Presenter view** shows the current slide, the next slide, speaker notes and a timer. Escape returns to the reader on the current slide.

The review panel groups revisions and submitted messages by tool and session ID. You can copy an ID or attach a session file to the parent presentation. A group library asks for confirmation before importing the file. **Export submitted feedback** saves feedback for the displayed revision as JSON. Review history can be saved as a separate local file. The sync control at the top shows the attachment’s status and can request an earlier sync.
