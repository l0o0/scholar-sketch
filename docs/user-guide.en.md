---
plugin: l0o0/scholar-sketch
---

# Scholar Sketch

[English](user-guide.en.md) | [简体中文](user-guide.md)

Scholar Sketch adds Markdown notes and visual whiteboards to Zotero. Write notes while reading papers, then bring papers, annotations, and ideas onto a whiteboard. Use groups and connections to organize your thinking.

- Project: [Scholar Sketch](https://github.com/l0o0/scholar-sketch)
- Download: [Latest release](https://github.com/l0o0/scholar-sketch/releases/latest)
- Report a problem: [GitHub Issues](https://github.com/l0o0/scholar-sketch/issues)

## Install the plugin

The current version supports Zotero 9, 10, and 11 for desktop.

1. Download the `.xpi` file from the latest release page.
2. In Zotero, open **Tools → Plugins**.
3. Click the gear button, choose **Install Plugin From File…**, and select the downloaded `.xpi` file.

After installation, a Scholar Sketch button appears in the toolbar above your Zotero library. Open it to create a Markdown note, manuscript draft, whiteboard or slide deck, or choose **Import and Export** or **Open Recent**.

The screenshots in this guide use the Chinese interface, including Zotero's dark appearance on macOS. The instructions use the English interface labels. Icons and menu wording may vary slightly between operating systems and versions.

![Zotero library toolbar; the highlighted button at the far right opens Scholar Sketch](screenshots/zotero-toolbar.webp)

**Open Recent** lists up to eight documents opened on this device, most recent first. Select a Markdown note, manuscript draft, whiteboard or slide deck to reopen it.

## Start with a note and a whiteboard

### Create a Markdown note

1. Select a paper in Zotero.
2. Click the Scholar Sketch toolbar button and choose **New Markdown Note…**.
3. Enter a title and body in the editor.

When a paper is selected, the new note becomes its attachment. With no paper selected, Scholar Sketch creates a standalone Markdown attachment in the current library or collection.

Markdown notes are saved as `.md` files and are separate from Zotero's built-in rich-text notes. Double-click the `.md` attachment to continue editing. You can also edit in the Markdown section of Zotero's item pane, then use its menu to open the note in a tab or a standalone window.

In the Zotero library, select a single `.md` or `.canvas` attachment to edit it in the **Scholar Sketch** pane on the right. Selecting a parent item or another file type hides the editor.

In a PDF tab, click **Scholar Sketch** in the right sidebar to take notes while reading. Search both collapsible groups by note title, filename, or parent item title.

- **Item Notes** lists Markdown notes attached to the same paper as the PDF. Click **+** to add a child note. A standalone PDF needs a parent item before you can add a child note.
- **All Notes** lists every Markdown note in the current library, including the item notes above. Click **+** to create a standalone note in that library.

Child notes show the parent title at the top of the card. Click a card to edit it. The back arrow saves your work and returns to the list. If saving fails, the draft stays open. Fix the problem and click the arrow again to retry.

![Markdown editor with a table, note links, an outline, and a backlinks sidebar](screenshots/markdown-linked-notes.jpg)

### Create a whiteboard

Click the same Scholar Sketch button and choose **New Whiteboard…**. Whiteboards are saved as `.canvas` attachments. If a paper is selected, the whiteboard is attached to it; otherwise, it is created in the current library or collection.

To try the whiteboard controls, choose **Help → Scholar Sketch: Create Example Whiteboard**. Follow the example's prompts to add papers, write cards, and connect them.

The plugin records each example's item key and tutorial version in local preferences. At startup it checks that the items still exist before comparing versions. The same version is reused; a newer tutorial creates a separate copy and preserves the original content. Ordinary plugin updates do not create more examples. Deleted examples stay deleted unless you restore them through the Help menu. Without local records, the plugin first searches for existing examples and adopts those with an unknown version unchanged. Files awaiting download do not cause duplicates, and existing duplicates are not automatically deleted or merged. Before installing on a new computer, complete Zotero library sync so the plugin can find your existing examples.

![Research whiteboard connecting papers, annotations, questions, viewpoints, and summaries](screenshots/research-whiteboard.jpg)

## Insert content with slash commands

At the start of a blank paragraph in Live Preview or Source mode, type `/` to open the insert menu. Keep typing a command name or keyword. Search language follows Zotero by default: Chinese interfaces use pinyin keywords (such as `/biaoge`); other interfaces use English keywords (such as `/heading`). Choose **Automatic**, **English**, or **Pinyin** in **Settings → Markdown → Slash menu search**. Saving applies the choice to open editors immediately. Menu labels still follow the interface language and remain searchable. Commands include headings, lists, tasks, block quotes, bold, italic, code, links, tables, dividers, local images, and literature or note references.

Use `↑` / `↓` to select a command, `Enter` to insert it, or `Esc` to dismiss the menu. You can also click a command. When using an IME, confirm the composed text before navigating the menu. **Reference literature or notes** opens the existing `[[` picker; the local-image command opens the file picker.

The menu activates only in an editable blank paragraph. It stays closed inside code, existing text, URLs, and YAML frontmatter. Dismissing it keeps your typed text; formatting insertions can be undone.

## Quickly link papers and notes in Markdown

### Find Zotero content with two opening brackets

You do not need to copy an item link first. Type two opening brackets, `[[`, in your Markdown note, then enter words from a title to open the candidate list.

For example, `[[knowledge management` finds papers, notes, and attachments with “knowledge management” in their titles. Each result shows its Zotero item icon, title, item type, and first author when available. Notes and attachments use author information from their parent item.

There are four filters at the top of the list:

| Filter            | Scope                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| All               | Regular items, notes, and attachments in the current library                                |
| Regular items     | Bibliographic items such as journal articles, books, and theses                             |
| Notes/attachments | Zotero notes, Markdown notes, whiteboards, PDFs, and other attachments                      |
| Open tabs         | Attachments in all open tabs of the current Zotero window, together with their parent items |

**Open tabs** is useful when reading several PDFs and linking the materials currently at hand. It includes all open tabs in that Zotero window and excludes the note you are editing, while keeping its parent item. To link to a heading in the current note, use `#heading` under **All** or **Notes/attachments**.

While the candidate list is open, you can use the keyboard:

| Key           | Action                                |
| ------------- | ------------------------------------- |
| `Tab`         | Switch to the next filter             |
| `Shift + Tab` | Switch to the previous filter         |
| `←` / `→`     | Switch to the previous or next filter |
| `↑` / `↓`     | Select the previous or next result    |
| `Enter`       | Insert the selected link              |
| `Esc`         | Close the list                        |

After switching filters, continue typing without clicking the editor again. If you use an input method such as a Chinese IME, finish confirming the composed text before using these list controls.

These are **links that open papers or notes**, connecting your reading materials and ideas. They do not generate formal citations in styles such as APA or GB/T 7714, or create a bibliography automatically.

### Open an inserted link

- While editing, hold `Ctrl` (`Cmd` on macOS) and click the link.
- In read-only preview, click the link directly.

Paper links are opened by Zotero. Links to Markdown notes or whiteboards open the corresponding document.

Hover briefly over a paper, note, or PDF link to see a preview card. Links in the references sidebar also support previews. Cards show item details, a note excerpt, or the linked PDF page. Move into the card to keep reading, choose **Open** for the full content, or press `Esc` to close. Markdown excerpts support formulas and tables. For a target note already open in the same window, the preview uses its editor content; otherwise it reads the saved file. Attachments that have not been downloaded show an unavailable state; hovering does not download them.

Use the mouse wheel or trackpad inside a PDF card to read consecutive pages without scrolling the note. Cards keep their placement while content loads, and background item refreshes do not interrupt the current preview.

**Settings → Markdown → Preview PDFs on hover** is on by default. Clear the checkbox and choose **Done** to skip loading PDF pages when you hover over links. Annotation links still offer **Show Item** and **Go to Annotation**.

Select **Settings → Markdown → Vim key bindings** and choose **Done** to switch open editors to Vim keys: `Esc` enters normal mode and `i`, `a` or `o` insert mode, with the usual motions, operators, visual mode, `.` repeat, `/` search and `:` commands such as `:s/old/new/g`; a status line at the bottom shows the pending command. Notes still save automatically, so `:w` is not needed. It is off by default.

### Translate selected text

Select text in Markdown's Live, Source, or reading-preview mode and choose the translation icon beside the selection. This works in tabs and standalone windows. The icon's tooltip is **Translate**; the compact popup expands when loading a result. It requires **Translate for Zotero (Zotero PDF Translate)** and initially uses that plugin's configured service, source language, and target language. Open the vertical three-dot menu to choose a translation service provided by the plugin. Choosing one immediately translates the current selection and remembers the choice in this document window. **Follow plugin default** restores the default behavior without changing the plugin's global settings. Configure any required credentials in the translation plugin. Selecting text alone sends no translation request. Choosing the icon loads the result asynchronously while you continue reading and scrolling. Typing and input-method composition dismiss the popup.

Press `Esc` or use the close button to dismiss the popup. Changing the selection, switching modes, or closing the document prevents old results from appearing again. If the plugin is unavailable or translation fails, enable the plugin or check its service settings, then retry.

### Link to a heading in a note

After `[[`, enter a note name followed by `#` to choose a heading in that note. For example:

```markdown
[[Reading notes#Methods|See the methods]]
[[#Next steps|Jump to next steps in this note]]
```

The text after `|` is the displayed label. Markdown note links inserted from the candidate list usually include an attachment identifier to distinguish notes with the same name. For everyday use, simply select a result from the list.

To link to a single paragraph or list item, add a space and a block ID to the end of its last line, as in Obsidian: `…the result holds. ^finding`. For tables, quotes and other blocks, put `^table-1` on its own line after a blank line below the block. Block IDs may contain letters, digits and hyphens. Then `[[Reading notes#^finding]]` jumps to that paragraph, `![[Reading notes#^finding]]` embeds only that paragraph, and hover previews show only that paragraph. Type block IDs yourself; read-only preview, exports and slides hide them, and live preview dims them.

### Embed another note

Put `!` before a note link to show the target note's content in read-only preview. With `#heading`, only that section appears:

```markdown
![[Reading notes#Methods]]
```

A section runs to the next heading of the same or a higher level and includes its subheadings; `#` lines inside code blocks are not headings. A section longer than about 12,000 characters ends with "…"; click the title to read the rest in the note.

The embed shows the target note's title at the top; click it to open the note. If the target is open in the same window, the embed shows its current edits; otherwise it reads the saved file. Embedded content omits images, and embeds inside an embed stay as links. If the target cannot be found, the link remains. Links with an image extension, such as `![[figure.png]]`, are still images. Live preview and source mode show the Markdown as written; HTML and PDF exports keep the link.

To embed a whiteboard, add `.canvas` to its name, for example `![[Study map.canvas]]`. Read-only preview shows an overview of the whole board, with frames, the first lines of each card, connections and pen strokes, under a title link that opens the board. The overview is for orientation: it doesn't reproduce card styles or images, and boards with more than 400 cards show the first 400. If the board is open in the same window, its current state is shown. If several boards share the name, or none matches, the link remains.

### Highlights, callouts and tags

As in Obsidian, wrap text in two equals signs to highlight it, for example `==key finding==`. Other formatting such as bold and links works inside a highlight. There must be no space between the equals signs and the text, so `a == b` stays as written. Highlights appear in live preview, read-only preview, HTML/PDF exports and slides.

A callout is a quote whose first line starts with `[!type] Title`:

```markdown
> [!warning] Small sample
> Group two has only 12 participants.
```

Supported types are `note`, `info`, `tip`, `success`, `question`, `warning`, `failure`, `danger`, `bug`, `example`, `quote`, `abstract` and `todo`, plus Obsidian's aliases such as `faq` and `caution`; unknown types look like `note`. Without a title, the type name is used. `[!tip]-` starts folded and `[!tip]+` starts open; click the title to toggle. Read-only preview, HTML/PDF exports and slides show the full callout; live preview keeps the source text editable and tints the whole callout with its type color, including the border, type marker and title; folding applies only in read-only preview.

Type `#tag` after a space or at the start of a line to add a tag, for example `#method` or `#to-do`; use `/` for levels, as in `#method/survey`. Numbers alone (such as `#2026`) are not tags, and `#` in code is ignored. Live preview and read-only preview show tags as colored chips. In read-only preview, click a tag (or focus it and press `Enter`) to open **Search library notes** for that tag. The results include nested tags (`#method/survey`) but not longer tag names (`#methods`).

Tags listed under `tags` in frontmatter count as the note's tags too, and `#tag` searches find those notes. Choose **More → Tags…** to list every tag in the library with the number of notes using it; type to filter, and choose a tag to search for it.

### Edit note properties

Choose **More → Properties…** (or search for "Properties" in the command palette) to view and edit frontmatter as a table: change names and values, add properties or remove them. List properties such as `tags` and `authors` take comma-separated items; plain numbers and `true`/`false` are saved as numbers and booleans. Saving preserves unchanged fields, including blank lines within lists. You can undo the edit in one step. Common fields such as `title` and `tags` are written in a fixed order. If the frontmatter has duplicate keys, comments, nested values, inline `[a, b]` lists or multi-line text, the panel is read-only so nothing is lost; edit it in source mode instead. If the note changes while the panel is open, saving is refused.

## Choose an editing mode

In note tabs and standalone windows, the toolbar floats at the top center of the editor while the document scrolls beneath it, without reserving a separate row. Narrow windows group the controls into menus. Choose whether the toolbar stays visible, hides automatically, or stays hidden in [settings](#customize-appearance-and-shortcuts).

The toolbar mode button shows the current mode. Click it to choose **Live**, **Source**, or **Read-only preview**. In Reading mode, formatting and undo controls are hidden. Switch back to Live Preview to edit. Wide tables and long equations scroll horizontally within the reading column.

Choose **More → Side-by-side preview** to show the rendered note to the right of the editor. It refreshes about 0.3 seconds after you stop typing and keeps its scroll position; links, tags and in-page anchors work as in read-only preview. Choose the command again to close it. The side preview does not scroll with the editor, and Mermaid diagrams show as code there.

For Markdown attachments stored in Zotero, the status bar at the bottom right shows the document’s collaboration mode. In **Suggestions** mode, agent edits appear in **Review** for you to accept or reject. Click **Suggestions** and confirm to switch to **Auto-draft**. An agent can then update a passage directly when it proposes a single revision that does not conflict with your edits.

The **More actions** button (the three dots at the right end of the editor toolbar) opens the **More** menu, where you can find exports, local history, and settings.

Use arrow keys to choose a menu option, Enter to activate it, and Escape to return to the trigger.

| Mode              | Best for                                                                        |
| ----------------- | ------------------------------------------------------------------------------- |
| Live              | Writing while seeing formatted headings, tables, images, formulas, and diagrams |
| Source            | Viewing and editing all Markdown markup, or troubleshooting formatting          |
| Read-only preview | Reading a whole note and clicking links or footnotes directly                   |

In Live mode, the content being edited reveals the Markdown markup you need. Formatting returns when the cursor moves away. When the toolbar is narrow, some actions move into **Headings**, **Text formatting**, and **Insert** menus.

Bold, italic, and inline code toggle on or off for the selection. With an empty selection inside formatting, the command removes the enclosing format. A nonempty selection affects only the selected text and preserves other nested formats. List, task, and heading commands apply to all selected lines and preserve the selection, blank lines, and indentation. Inserting a regular link selects its address placeholder so you can paste a URL immediately.

Common default shortcuts include:

| Key                                                          | Action                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| `Ctrl/Cmd + S`                                               | Save                                                      |
| `Ctrl/Cmd + Z`                                               | Undo                                                      |
| `Ctrl + Y` (macOS: `Cmd + Shift + Z`)                        | Redo                                                      |
| `Ctrl/Cmd + B`                                               | Bold                                                      |
| `Ctrl/Cmd + I`                                               | Italic                                                    |
| `Ctrl/Cmd + K`                                               | Insert a standard Markdown link                           |
| `Ctrl + Alt + A` (macOS: `Cmd + Option + A`)                 | Insert PDF annotations                                    |
| `Ctrl + Alt + I` (macOS: `Cmd + Option + I`)                 | Import a local image                                      |
| `Ctrl + Alt + Shift + T` (macOS: `Cmd + Option + Shift + T`) | Choose table dimensions and insert                        |
| `Ctrl + Alt + X` (macOS: `Cmd + Option + X`)                 | Task list                                                 |
| `Ctrl + Alt + C` (macOS: `Cmd + Option + C`)                 | Inline code                                               |
| `Ctrl/Cmd + F`                                               | Find and replace                                          |
| `Ctrl/Cmd + G` / `Ctrl/Cmd + Shift + G`                      | Find next / previous match                                |
| `Ctrl + Alt + 1 / 2 / 3` (macOS: `Cmd + Option + 1 / 2 / 3`) | Heading level 1 / 2 / 3                                   |
| `Tab` / `Shift + Tab`                                        | Indent / unindent                                         |
| `Tab` / `Shift + Tab` inside a table                         | Next / previous cell; `Tab` from the last cell adds a row |

`Ctrl/Cmd + 1…9` remains available for switching Zotero tabs. For more shortcuts and the shortcuts you can customize, see **More → Shortcuts** and the **Shortcuts** page in settings.

Customize every binding in the Markdown and Whiteboard groups in **More → Shortcuts** or **Settings → Shortcuts**, including saving, search, editing, insert actions, canvas tools, hold-to-pan, and drag modifiers. Click a row’s keys or **Edit**, then press the new shortcut. To record a modifier by itself, release that key to confirm it. Markdown editing and insert commands require `Ctrl` (`Cmd` on macOS); indentation and table navigation also accept navigation keys such as `Tab`. Whiteboard actions also support single keys. `Esc` cancels recording. Each row’s three-dot menu offers **Clear shortcut** and **Restore default**; **Restore all default shortcuts** at the top resets both groups and the new standalone note shortcut. Duplicate or known reserved bindings show a conflict. Indentation and table navigation use separate contexts and may share `Tab`. Click **Done** to update open editors, whiteboards, and menus; closing settings discards the draft. Clearing a binding leaves its menu or toolbar action available.

Use the local-image shortcut inside an editable Markdown editor, including Source mode and the sidebar editor. Selected images use the same image-saving flow as the toolbar. Cancelling the picker inserts nothing. `Ctrl/Cmd + Shift + I` remains available for Zotero's Import command.

## Work with tables, images, formulas, and diagrams

### Edit tables

Click **Insert table** on the toolbar, or type a Markdown table directly. In Live mode, long cell contents wrap naturally; click a cell to edit it. The table-size picker supports all four arrow keys to choose rows and columns, Enter to insert, and Escape to return to the toolbar.

- `Tab` moves to the next cell; `Shift + Tab` moves to the previous cell.
- Press `Tab` in the last cell to add another row.
- Use the add buttons at the table's edges to insert rows or columns.
- Right-click inside a table to insert, move, or delete rows and columns, or change column alignment.
- Use the row and column handles to select entire rows or columns, and drag them to change their order.

**To remove a row you just added**, right-click a cell in that row and choose **Delete row**. If you have selected an entire row or column, use **Delete selected row** or **Delete selected column**. **Clear selected cells** removes the contents while keeping the table structure.

The bottom-right status area reports saves and operations such as image downloads. Success notices disappear automatically; warnings and failures remain until another operation starts or you dismiss them. Click the status to read the full message. Save failures always take priority and cannot be cleared by dismissing an operation notice.

### Insert and manage images

Use **Insert image** on the toolbar, paste an image from the clipboard, or drag an image file into the editor. PNG, JPEG, GIF, and WebP images are supported, with a limit of 15 MB per image.

Select an image to adjust its display width or view the original. Image files are stored in the Markdown stored attachment's `assets/` directory and referenced by relative paths in the note.

In Live Preview, click an image to select it, then press `Delete` or `Backspace` (`⌫` on a Mac keyboard) to remove that image reference. Press `Ctrl/Cmd + Z` to undo. Deletion keys in the width input continue to edit the number.

The local file in `assets/` is removed after the document saves successfully, unless another reference or reference definition still uses it. Undo in an open editor also works after autosave: the image is displayed from temporary storage and its original file is restored on the next save. The undo copy is released when all editors for that note close. Remote images and files outside `assets/` are not deleted.

When a note opens or an image loads, the plugin uses the saved Markdown references to silently restore images that were misplaced beside the Markdown file because of malformed sync paths. For example, if the note refers to `assets/image.png` but the actual file is named `assetsimage.png`, the plugin restores the directory and filename and marks the attachment for upload again. Healthy images are left alone. Repairs are skipped when there are conflicting files with different contents, missing originals, read-only attachments, or unsaved drafts; the plugin does not force a save or overwrite files.

The **More** menu also provides these actions:

- **Download external images locally**: downloads accessible external images to the attachment's `assets` directory and replaces their links with local image links for offline reading. Progress and results appear at the bottom right. If the note changes during the download, its contents and original links are preserved; you can retry later.
- **Check and repair images…**: manually checks local image references in the saved note, in addition to automatic repair. It can restore clearly matched image files located beside the Markdown file into `assets/`. Clicking repair first saves the current note. Files with the same name but different contents are not overwritten, and missing originals and conflicts are listed separately.
- **Clean up unused images**: removes image resources that the current note no longer references. Make sure you no longer need them before running cleanup.

The bottom-right area displays operation status: a spinner means an operation is running, a check mark means it finished, a triangle means partial completion or something needs attention, and a circled cross means failure. Download, cleanup, and manual check or repair results appear briefly before the area returns to save status. Save failures always take priority. The manual check and repair dialog also shows details for individual images.

Inserting images requires a writable Zotero stored attachment. Linked-file attachments do not support this image-writing workflow. You can first use Scholar Sketch's **Import Markdown…** action to create a stored attachment.

### Write formulas and footnotes

Use `$...$` for inline math and `$$...$$` for display math. For example:

```markdown
The energy relation is $E = mc^2$.

$$
\sum_{i=1}^{n} x_i
$$

This conclusion needs an additional explanation.[^note]

[^note]: Write the footnote here.
```

Formulas also support fenced code blocks with the `math` language. Read-only preview and HTML/PDF exports display formatted math. Footnotes support jumping to the note and back to the text.

### Draw diagrams with Mermaid

Add a fenced code block with the `mermaid` language to describe a flowchart, sequence diagram, or mind map. For example:

````markdown
```mermaid
flowchart LR
  A[Read papers] --> B[Take notes] --> C[Connect ideas]
```
````

In Live mode, move the cursor outside the code block to see the diagram. Click the diagram to edit its source again. Read-only preview and HTML/PDF exports also include the rendered diagram.

Diagrams support light and dark appearances. Rendering is bundled with the plugin and works offline. If the syntax is invalid or a diagram is too complex, the editor keeps the source and shows an explanation so you can edit it.

## Navigate long notes and multiple notes

### Jump using the outline

The outline on the left is generated from headings in the note. Click a heading to jump to it. If the outline is empty, add headings with `#`, `##`, and `###`.

The left sidebar button controls the outline. The right sidebar button opens the **References** and **Review** tabs. Choose **Review** to see comments on passages and edits suggested by an agent. In Source or Live mode, select a passage and choose **Comment on selection** to open **Review** directly. Switch to **References** and back while writing a comment to keep working on the same draft.

On narrow windows, the outline starts collapsed. Sidebars open as overlays when there is too little room to dock them beside the document.

Collapse outline sections or drag the edge to resize the outline. Use Up/Down or Home/End to focus headings, Left/Right to collapse or expand a section, and Enter to jump. Escape closes the overlay and returns focus to its toolbar button. You can also use its close button or click the document to dismiss it.

### Note templates and today's note

Any Markdown note becomes a template when its frontmatter has `template: true`. In the editor, choose **More → Insert template…** and pick one: its body is inserted at the cursor, and properties the current note does not have yet (such as `tags` or `status`) are added to its frontmatter. Existing values are never replaced. In an empty note or at the start of a file, the body goes after the frontmatter. One undo restores both the text and the properties. Templates can use these variables:

- `{{title}}`: the current note's title
- `{{date}}`: today's date, such as `2026-12-19`
- `{{time}}`: the current time, such as `09:05`
- `{{date:FORMAT}}`: a custom format with `YYYY`, `YY`, `MMMM` (full month name), `MMM`, `MM`, `M`, `DD`, `D`, `dddd` (full weekday name), `ddd`, `HH`, `mm` and `ss`; text in square brackets is kept as written, as in `{{date:dddd, MMMM D [at] HH:mm}}`

Other `{{…}}` text is left unchanged. The template note itself is never modified.

In the Scholar Sketch menu on the library toolbar, choose **Today's Note** to open the note in the current library titled with today's date (`YYYY-MM-DD`). If there is none, a new one is created in the selected collection. When a note has `template: daily` in its frontmatter, new daily notes start from it; otherwise they contain only a title. Link to a day's note with `[[2026-12-19]]`.

### See how notes link in the graph view

Choose **More → Graph view…** (or search for it in the command palette) to see the network of links between notes. It starts with the current note, highlighted in the accent color, and the notes within two links of it; under **Show**, switch to the whole library and choose whether to include notes without links. Notes with more links have larger dots. Hover or `Tab` to a note to highlight its links; click it or press `Enter` to open it. Drag empty space to pan and scroll to zoom. Each view shows up to 300 notes, giving priority to the current note and the notes with the most links. The graph uses saved note content.

### Links follow a renamed note

When you rename a note with **More → Rename**, links to it in other notes in the library are updated to the new name: `[[Old name]]`, `[[Old name#Heading|alias]]`, `![[Old name]]`, `[[Old name#^block-id]]` and `[text](Old%20name.md#Heading)`. Headings, block IDs, aliases and the `.md` style stay as written, and the note's links to itself are updated too. Links in code, links by Zotero item or stable `Name--KEY` links (which keep working after a rename), and ambiguous links are left alone. Each note is saved as one ordinary write; a note that changed meanwhile or cannot be written is skipped, and the notice says how many were.

### Explore outgoing links and backlinks

The **References** tab in the right sidebar offers two directions and initially shows **Links to here**:

- **Links from here** lists notes and Zotero items linked in the current Markdown note. Filter by **All**, **Literature**, **Notes**, or **Files**. A PDF attached to a paper appears under **Literature** with the parent title, first author and year when available. Standalone PDFs and canvases appear under **Files**. **Notes** includes Markdown and native Zotero notes. Ordinary web links and images are omitted.
- **Links to here** lists other Markdown notes in the current library that link to this note. It does not currently index references inside native notes, bibliographic metadata, or canvases, so it has no category filter.

A paper and its PDFs form one group. A standalone PDF page label appears beside the source details. Numeric link labels without a page are omitted from the snippet. For repeated citations, expand the count to see individual pages or passages. Hover over a mention and choose **Go to reference in text** to return to that passage in the current note. Reading view briefly highlights the matching link. You can locate a reference even with PDF previews disabled. Clicking the mention itself opens the original heading, PDF page or annotation. Incoming links return to the reference location in the source note. Older title-only links appear under **All** and resolve on click, with a chooser for ambiguous titles. Changing a category only filters the loaded results and does not rescan the library.

In a wide window, drag the sidebar's left edge to resize it. You can also focus the separator and use the left and right arrow keys; press Enter or double-click to restore the default width. In a narrow window, the sidebar appears as an overlay.

When attachments are missing locally, **Links to here** shows **Incomplete results** below the references. Expand it and choose **Download attachment** for one note, or **Download all** for every downloadable missing attachment in that list, including entries beyond the visible preview. Downloads use Zotero's file-sync configuration: Zotero Storage or WebDAV for your personal library, and Zotero Storage for group libraries. The panel refreshes after files become available, without opening attachments or downloading over existing local files. Closing the note stops queued batch items; Zotero continues any native download already started.

If an attachment is not retrieved, the panel shows a compact count and guidance below the affected note. Check Zotero sync settings if file sync is disabled or not ready; check your connection and Zotero sync errors if the download did not start or failed. When a native download finishes but the file remains unavailable locally, it may not have been uploaded: complete file sync on the device holding the original file, then retry. This does not confirm that the remote file was deleted. Linked files and other read errors require locating and fixing the item.

Both directions update from **saved notes**. After adding a link, save it first, then check the panel or click **Refresh links**.

**Incomplete results** also explains other read errors. Restore the affected attachment, then refresh the links. This message alone does not mean that the current note is damaged.

### Search Markdown notes across your library

Choose **More → Search library notes…** and enter keywords to search the titles, filenames, and contents of saved Markdown notes in the current library. Click a result to open the note at the matching text.

All entered keywords must match. Up to 100 notes are shown. Content that has not been downloaded, could not be read, or has not yet been saved may be absent from the results. To search only the current document, use `Ctrl/Cmd + F`.

### Open notes and run commands quickly

In a Markdown tab:

- `Ctrl/Cmd + O` opens the quick switcher. With no input, it lists recently opened notes, whiteboards and slide decks. Type a name to fuzzy-match Markdown notes and whiteboards in the current library by title; type `note name#` to pick a heading.
- `Ctrl/Cmd + P` opens the command palette. Fuzzy-search the commands in the **More** menu, each export format and the editing modes. Commands that are currently unavailable, such as inserting a citation in a read-only note, are not listed.

Use the arrow keys to choose, `Enter` to run and `Esc` to close. These two shortcuts are fixed and work in the editor and in read-only preview.

## Quote PDF text and return to the passage

Select text in Zotero's PDF reader and paste it into Markdown, or drag it to the insertion point. Scholar Sketch inserts a blockquote and a source link containing the attachment, page, and text-region coordinates. The link survives saving and reopening.

Click the source link in reading preview to return to the original passage. In Live Preview and Source mode, use `Ctrl/Cmd + click`.

Pasting or dragging onto an empty whiteboard creates an excerpt Note card. When editing an existing Note card, the quotation is inserted into its content. The card body shows the excerpt. Hover over the card or focus it with the keyboard to reveal the **Open source** icon at the top right. Click it to return to the PDF, or choose a destination when the card has several sources. Saved Markdown and Markdown exports include the source links. The import can be undone in one step.

## Insert PDF annotations into the current note

1. Place the cursor in a Markdown tab or standalone window, then click **Annotation** in the top toolbar. In a narrower window, choose **Insert → Annotation**. The default shortcut is `Ctrl + Alt + A` (macOS: `Cmd + Option + A`), and it can be customized in settings.
2. Use the single search field to find excerpts, comments, tags, or page labels across PDF annotations in the current library. Choosing a paper first is optional. An empty query offers sources such as the current paper without automatically restricting the search.
3. The same field finds papers and PDFs by title or author. Choose a suggested source to add a removable source chip and clear the field, then enter a content query. Multiple source chips narrow the search to those sources; removing them broadens it again.
4. Filter by type, color, or tag. **Load more** reads subsequent results in batches. Each annotation shows its paper, PDF, and page. A page link opens the original annotation in a separate PDF window while keeping the picker and its selections.
5. Nothing is selected initially. Select annotations individually or use **Select displayed results**, which selects only the currently displayed, loaded results. Changing the query, source chips, filters, or loaded page preserves prior selections. The footer summarizes the selected annotations and sources; use **View selected** to review or remove entries.
6. **Insert N annotations** inserts the complete selection together. Multiple papers are grouped by source, and annotations within a PDF follow reading order. An inline citation such as **(Smith, 2020, p. iv)** follows the excerpt or comment and opens the original annotation. Sources without an author use the source title, and standalone PDFs use the attachment title. Missing years and page numbers are omitted. Hover over the citation for **Show Item** and **Go to Annotation**. **Show Item** selects the paper or standalone PDF in Zotero’s main window. One undo reverses the batch. Insertion failures retain the selection; changes to the document or native annotations require review.

Highlights, underlines, sticky notes, text annotations, and other PDF annotations with text or comments are supported. Image-only and ink annotations without text or comments are omitted. The scope is the current note's library, including multiple papers and standalone PDFs; results do not mix personal and other group libraries.

## Create notes from PDF annotations

1. Select a bibliographic item or PDF attachment in your Zotero library.
2. Right-click, open the Scholar Sketch menu, and choose **Create Markdown from PDF annotations…**.
3. Search excerpts, comments, pages or tags, and filter by type, color or tag. The palette button beside the type filters opens color choices; select multiple colors or reset to **All colors**. Results are grouped by PDF; long content can be expanded.
4. All annotations are selected initially. Use **Clear selection**, then **Select results** or individual checkboxes. Changing filters preserves your selection; the footer shows the total selected count.
5. Click **Create Markdown note**. If creation fails, your selection is kept for a retry.

The resulting note contains text excerpts, comments, page numbers, and links back to the original PDF annotations. Image-only or area-snapshot annotations without text or comments are not included in this text-annotation export.

## Import, export, and move Markdown notes

### Convert native Zotero Notes to Markdown

Finish editing the native Note, then select one or more Note items in the Zotero library. Right-click and choose **Scholar Sketch → Convert Notes to MD**. Conversion reads Zotero's saved Note content and creates new `.md` stored attachments while keeping the original Notes.

A child Note produces an MD attachment under the same parent item. A standalone Note produces an attachment in the same library and collections. Conversion reports results without changing the current selection or opening the new MD. If a batch partly fails, select only the failed Notes before retrying to avoid duplicate copies. Running conversion again creates another copy; it does not overwrite an earlier MD attachment or your edits to it.

Conversion uses Zotero's Markdown exporter for headings, lists, ordinary tables, math, citations, and annotation source links. Downloaded embedded images are copied into the new attachment's `assets` directory; remote images keep their URLs. Missing or unsupported images, or source changes during conversion, stop that Note's conversion with an error while preserving the original. Batch conversion reports successful and failed Notes separately.

Markdown cannot represent every rich-text format. Content such as subscripts, superscripts, and merged table cells is retained as HTML, with a notice to inspect it in Source mode; general HTML rendering remains disabled. Fonts, sizes, and colors may not survive conversion, so check complex Notes against their originals. You can export the resulting MD files with images as described below; conversion does not create automatic two-way sync with native Notes or external folders.

### Import existing Markdown files

Click the Scholar Sketch toolbar button in Zotero and choose **Import and Export → Import Markdown…**. If a paper is selected, the imported note is attached to it. Otherwise, it is imported into the current library or collection.

Import copies the Markdown content and supported local images it references into a new Zotero stored attachment. The original file does not become an external note that automatically syncs changes in both directions with Zotero.

### Manuscript writing and Word export (experimental)

Use **More → Insert citation…** in an editable document to select Zotero references and optionally enter a locator such as `p. 23`. Personal-library references use `[@zotero-user-ABCD1234, p. 23]`, and group references use `[@zotero-group-42-ABCD1234]`. They retain native item keys rather than local database IDs. Ordinary `[[reading links]]` do not become scholarly citations.

Choose **More → Export → Word document…**, locate your installed Pandoc executable, select a Zotero citation style and optionally a `.docx` style reference. Export reads the current draft without changing Markdown or Zotero data. Headings, text, ordinary tables, footnotes, native Word equations and figures are supported. Mermaid, SVG and WebP are rasterized to PNG when needed, capped at 4096 pixels on the longest side; original PNG/JPEG/GIF data is retained.

Citations and the bibliography are static text in Word. Maintain the Markdown manuscript and export again; the Zotero Word plugin cannot refresh these citations. Word-to-Markdown updates, automatic figure cross-references and complex cover/section layouts are outside this trial. A Word reference document supplies styles, not every layout feature of an arbitrary university template.

Missing references/images, Pandoc warnings or unsupported raw HTML/TeX stop conversion with an explanation. Download external images first. The destination is written only after conversion completes, and an external change to an existing destination stops replacement. See the [sample manuscript](../examples/paper-writing/README.md).

### Choose an export format

| What you want to do                                                           | Action and result                                                                                                                               |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Share the current note as a formatted page                                    | In the editor, **More → Export → HTML**                                                                                                         |
| Save the current note as a PDF                                                | **More → Export → PDF**, then click **Save as PDF…** at the top right of the preview.                                                           |
| Export only selected Markdown notes from the library                          | Select one or more `.md` attachments, then choose **Export selected Markdown files…** from **Import and Export** or the attachment context menu |
| Move all Markdown notes in the current library to Obsidian                    | In the editor, **More → Export → Obsidian…**                                                                                                    |
| Export all Markdown notes in the current library with standard Markdown links | In the editor, **More → Export → Markdown…**                                                                                                    |

The last two actions export **Markdown notes from the current library**, rather than just the open note. Export creates a new subdirectory in your chosen destination and processes links between notes and supported local images. If images are missing or links cannot be resolved, check `REPORT.md` in the export directory.

Obsidian export keeps Wiki links; Markdown export uses standard Markdown links. Zotero source links to papers, PDFs, and other items still require those Zotero items to be accessible. Remote images keep their URLs by default. For offline use, run **Download external images locally** first.

This is an export feature, not real-time, two-way sync between Zotero and Obsidian. If you continue editing in both applications, decide which version to keep before importing or moving the notes again.

## Connect papers, annotations, and ideas on a whiteboard

### Add papers and attachment annotations

- Click **Add Zotero materials** at the top of the whiteboard and select items in the picker, or drag papers and attachments from your Zotero library onto the canvas.
- Drag saved annotations from a Zotero reader page or its annotation list onto the whiteboard to create quote cards. You can also copy annotations and press `Ctrl/Cmd + V` on an empty area of the whiteboard to add cards at the center of the current view. Multiple annotations can be added together and undone in one step. Copying or dragging a PDF text selection creates a Note card with a source-region link, or inserts it into the content of the Note card being edited.
- Select a literature card and click **Add annotations** in the floating toolbar above it to browse annotations from its PDF, EPUB, and webpage snapshot attachments.
- Zotero PDF, EPUB, and HTML webpage snapshot attachment cards also offer **Add annotations** in their floating toolbar. Standalone attachments do not need a parent paper. Locally imported files have no Zotero annotation source, so they do not show this action.
- Search annotation text, comments, page labels, and tags at the top of the dialog. Below it, **All** and Zotero icons for all six annotation types remain visible; hover over an icon to see its type name. A tag filter appears when annotations have tags. The dialog keeps the same height when filters change, with an independently scrolling list and a placeholder when no annotations match. Changing filters preserves your selections; click **Add selected** to add them together. Click the palette button to the right of the type filters to select multiple colors present in the source annotations. The button shows the number of selected colors; **All colors** clears the color filter. Results match any selected color, combined with type, tag, and search filters. The palette stays open while selecting colors; click outside it or press Esc to close it. **Select results** selects visible annotations that have not been added, while keeping selections from other filters. **Clear selection** clears all pending selections; the footer shows the eligible selection count.
- New annotation cards are automatically connected to the literature or attachment card you started from. Undo removes the new cards and connections together. Annotations already on the board are marked **Already added**; choose **Focus existing** to find their cards.

Supported types are highlights, underlines, sticky notes, text annotations, image annotations, and ink annotations. Available types depend on the attachment and Zotero reader. A card shows its annotation type at the top left and uses the annotation color as its default fill; a manually chosen fill takes precedence. Sticky notes and text annotations without excerpt text show their comments. Image and ink annotations display Zotero’s cached page crop with its background and marks. The preview is saved with the canvas and shown in the annotation picker and properties panel. If no cache exists, use **Open source**; a temporarily missing cache does not erase an already saved preview.

Use **Open source** to return to the Zotero item; on an annotation card, it opens the attachment at the annotation. The whiteboard stores source references and display information. Removing a card does not delete the original Zotero item or annotation. If source information changes, use **Refresh source** to update the card.

When you drag a Markdown note from your library onto the board, its card renders the beginning of the note (without frontmatter, up to about 8,000 characters). After you edit the note in another tab, the card reads the latest text, including unsaved drafts, when you return to the whiteboard window. This text is not written to the `.canvas` file.

To change the note right on the board, click **Edit note** below the card: the card becomes a text box with the note's full text, including frontmatter. Press `Ctrl/Cmd + Enter` or click **Save** to write it back, or `Esc` / **Cancel** to discard. If the note is open in a tab, the tab shows the change. If the note was changed elsewhere since you started, the card won't overwrite it: your draft stays in the text box so you can copy it, and **Reload** shows the latest text. The card keeps your draft if you zoom out or if the note temporarily becomes unavailable. Notes in read-only libraries and notes longer than 200,000 characters must be opened to edit.

To keep a note or text card as a library note, right-click it and choose **Save as Markdown note**. The text becomes a new Markdown attachment beside the whiteboard (under the same parent item, or in the whiteboard's first collection), titled after its first heading or line. The card then becomes a preview of that note in the same place, keeping its connections; **Undo** restores the original card but leaves the note in the library. Cards with attached files, references, a Zotero note source or pictures dropped into their text don't offer this, because the note would not hold them (dropped pictures are stored in the whiteboard file, where the new note cannot find them). If the card is edited while the note is being created, the card is left as it is and the note is still created.

### Write question, viewpoint, and evidence cards

Open the **Note** menu at the top, choose **Note**, **Question**, **Viewpoint**, **Evidence**, or **Summary**, then click the canvas to place a card. One way to organize your reading is:

1. Use a **Question** to state what you want to understand.
2. Add relevant papers and annotations as source material.
3. Use a **Viewpoint** to explain your interpretation.
4. Use **Evidence** to record material that supports or challenges it.
5. Use a **Summary** to collect agreements, differences, and next steps.

Double-click the body or choose **Edit body** to change a card's contents. Card bodies support Markdown headings, emphasis, lists, code, links, formulas, and footnotes. While editing the body, `Ctrl/Cmd + Enter` applies the edit and `Esc` cancels it.

Titles are optional. Select a card to change its type, or save, apply, and manage custom templates. Custom templates are stored in local plugin preferences and do not sync across computers through Zotero. Cards created from Zotero notes support **Refresh from Zotero**. If a card has local edits, you will be asked to confirm before the refresh replaces them.

### Add images, files, and shapes

Use **File** at the top or right-click empty canvas space to choose local files. You can also drag files from your computer or paste screenshots from the clipboard. Images can be enlarged for viewing, text files can show a summary, and other attachments display information appropriate to their type.

When you resize an image card, the image scales to fit the available space between its title and file details, keeping its proportions without cropping or stretching.

Locally imported files are embedded in the `.canvas` document, with a limit of 15 MB per file and 30 MB per batch. Referenced Zotero attachments remain source references; the original file is not copied again. Zotero attachments that have not been downloaded are not automatically downloaded just to preview them.

Paste an `http` or `https` address on the canvas to add a web link card in the middle of the view. The card shows the site's domain and the full address; click **Open link** to open it in your browser. Double-click the card to change the displayed title; the address stays the same. Web link cards are saved as JSON Canvas `link` nodes, and link nodes from Obsidian canvases open as these cards.

Under **Shapes and drawing**, you can add rectangles, rounded rectangles, diamonds, ovals, lines, arrows, and text. Double-click the relevant content to edit its text. Select an object to adjust its fill, stroke, and text styling.

Manually chosen fill colors stay the same in light and dark modes. If you have not set a text color, the card selects a readable text color based on its fill.

Text in rectangles, diamonds, and ovals automatically adapts to the shape's dimensions and text content by default. Choosing a font size manually makes it fixed; choose **Auto** in the size options to restore automatic sizing. Note cards are better suited to long paragraphs.

### Connect and group cards

Drag from a card's connection point to another card to connect them. Select a connection to change its text, color, line style, arrows, or relationship type, such as **Related**, **Supports**, or **Contradicts**.

Select a frame and click **Details** in the floating toolbar to see its card count, width, and height. The dimensions stay the same when you zoom the canvas.

Select several cards and choose **Group selection** to move and organize them together. You can also add cards to an existing group, remove them from a group, or ungroup them. If no groups exist, **Join group** shows a non-blocking **Create a group first** notice. Otherwise, it opens the group selection list.

Whiteboard notices use icons and subtle colors to distinguish information, success, warnings, and errors. Partially failed imports show a warning. Notices appear below the top toolbar and stack when several are present; format painter instructions stay at the bottom.

While dragging cards, guides help align edges, centers, and spacing. Hold `Alt` while dragging to temporarily disable snapping. With multiple cards selected, you can also use alignment and equal-distribution actions.

**More → Auto layout** arranges the current selection. If no cards are selected, it asks before arranging the entire whiteboard. You can undo the layout.

### Reuse styles with the format painter

1. Select the card or shape whose style you want to copy.
2. Click **Format painter**.
3. Click the target card or shape to apply the style.

Double-click the format painter for continuous use, and press `Esc` to exit. The context menu also provides **Copy style** and **Paste style**, including pasting to multiple selected objects.

The format painter copies compatible appearance properties, without copying text, source references, position, or dimensions. Text styles can be reused between objects of the same type and between different filled shapes. Between different categories of cards, it mainly transfers appearance properties such as fill and stroke. Lines, arrows, and connections between cards do not use this card format painter.

### Move around, find cards, and reuse them

| Key or action                                            | Purpose                                                    |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| Hold Space and drag, or switch to the Hand tool with `H` | Pan the canvas                                             |
| `V`                                                      | Return to the selection tool                               |
| `Shift + 1`                                              | Fit the entire canvas in view                              |
| `Shift + 2`                                              | Focus on the selection                                     |
| Arrow keys                                               | Nudge the selection                                        |
| `Shift + arrow keys`                                     | Move the selection in larger steps                         |
| `Ctrl/Cmd + F`                                           | Search titles and body text on the whiteboard              |
| `Enter` / `Shift + Enter` while searching                | Go to the next or previous result                          |
| `Ctrl/Cmd + C`, `Ctrl/Cmd + V`                           | Copy and paste the selection, including across whiteboards |
| `Delete`                                                 | Delete the selection                                       |
| `Ctrl/Cmd + Z`                                           | Undo                                                       |

On a large board, click **Minimap** among the zoom buttons at the bottom right to show an overview of the whole canvas: drag it to pan and scroll over it to zoom. Click again to hide it; the choice is remembered.

If the board has frames, click **Present frames** among the zoom buttons (or right-click empty canvas) to show the frames one at a time, like slides, ordered top to bottom and then left to right. Arrow keys, Space, Page Up/Down or a click move between frames (click the left third to go back); Home and End jump to the first and last frame; `Esc` ends the presentation and returns to the view you had before. Cards can't be moved or changed while presenting.

To annotate by hand, choose **Pen** from the drawing tools on the toolbar and drag on empty canvas. Each stroke becomes a card you can select, move, resize and delete, and the style panel changes its color, width and dashes; resizing stretches the stroke. The pen stays active so you can keep writing; press `V` or choose another tool to stop. Strokes are saved in the `.canvas` file; other JSON Canvas apps show them as empty rectangles.

Copying a group keeps its member nodes, styles, and internal connections. Copying across whiteboards preserves Zotero source references; it does not copy the original PDFs or automatically transfer images referenced by relative paths in Markdown text. While typing, copy, paste, and similar keys continue to operate on the text being edited.

### Find cards on a whiteboard

Press `Ctrl/Cmd + F` or choose **More → Search canvas**. Results show a type icon, title, and summary. Filter by All, Literature, Quote, Note, or Frame; attachments and shapes remain under All. Keywords match text and available metadata such as authors and tags, excluding binary image data. Click a result to select and focus its card, or use Up/Down and Enter / Shift+Enter in the search field to move between results. Esc closes search.

### Export a whiteboard

Whiteboards can be exported as PNG, SVG, or Markdown.

- **PNG**: useful for sharing the complete view. The default is 2× resolution; right-click empty canvas space to choose 1×, 2×, or 4×. If a large whiteboard fails to export, try a lower resolution.
- **SVG**: useful for retaining vector graphics. Card text uses an SVG export layout that may differ from the Markdown layout in the editor.
- **Markdown**: choose the entire canvas, selected cards, or the current group. Selecting a group includes its members; Current group is available when a group or cards from one group are selected. Partial exports keep only connections between included nodes. By default, content is organized by group, with groups and members ordered top to bottom, then left to right; ungrouped content has its own section. You can also use the existing card-type order. Literature and annotation cards include clickable Zotero source links, with annotations located by their native keys. Export uses the current content without changing the canvas.

Keep the original `.canvas` file if you want to continue editing the layout. Whiteboards use JSON Canvas with Scholar Sketch extension data. Other applications may not support all card types, source information, or embedded files.

## Ask an agent

Install Pi or [Oh My Pi](https://github.com/can1357/oh-my-pi) (OMP) and configure a default model. For OMP, run `omp setup` in a terminal. In **Zotero Settings → Scholar Sketch**, click **Open Settings**. Select **Agent** in the Scholar Sketch sidebar to choose Pi or OMP. Enter an absolute executable path for each program or leave it blank for automatic detection. Click **Done** to save.

Select **MCP** in the same sidebar and authorize a stored Markdown, whiteboard, or slides attachment. Connection changes take effect immediately and remain in place when you close settings. This workflow uses local RPC and requires no additional Skill or HTTP client configuration. It has been tested on macOS with Pi 1.8.0 and OMP 17.2.4.

Right-click the attachment and select **Ask an agent…**. Choose **Pi** or **OMP**. Check the document and connection, enter your request, and choose **Start task**. To change the program, click the settings icon in the top right and enter its absolute path. The plugin remembers the two paths separately and selects the last agent that started successfully. Each task starts read-only. To submit changes, grant write access and select **Allow edits** for that task. A selection points to an area of interest. The configured model can receive the entire saved document, including when using a remote provider.

Follow-up instructions appear below your request once the agent acknowledges them. Closing the panel keeps the task running. Reopen it in the same window to see progress. When the task finishes, choose **Copy answer** to copy the original Markdown. Stopping a task preserves changes already saved. Check review suggestions in the Markdown sidebar. After a conflict, check and save your work before starting a new task.

### Connect another local agent

In **Zotero Settings → Scholar Sketch → Open Settings → MCP**, choose **Copy setup instructions**. Paste them into a local agent to install the matching Skill, configure its MCP client, and run a read-only check. The instructions contain no credentials. Authorize documents yourself in **MCP** and import credentials through the client’s secure input or a private local configuration file. **Never paste credentials or JSON/TOML configuration into chat.** [Setup guide](../README.md#skills-and-mcp)

For standalone OMP sessions, copy the [Skill folder](../skills/scholar-sketch) to `~/.omp/agent/skills/scholar-sketch/` and restart OMP. The Skill alone grants no document access. [OMP 17.2.4](https://github.com/can1357/oh-my-pi/blob/v17.2.4/packages/coding-agent/src/mcp/client.ts#L42) uses MCP `2025-03-26` over HTTP. Use **Ask an agent…** in Zotero to work with your documents until the client supports `2026-07-28`.

## Save, sync, and recover content

### Confirm that your work is saved

Markdown notes and whiteboards support autosave and manual saving. After editing, check for **Saved** or the autosave status. If you see **Save failed**, address the message before closing the document.

Before continuing on another computer, save and finish Zotero sync on the current computer, then finish syncing on the other computer before opening the document. Avoid editing the same file simultaneously on two devices or in two external editors.

### Understand stored attachments and linked files

- **Stored attachments**: Zotero manages the files. With Zotero file sync enabled and correctly configured, they can sync through Zotero. Images saved by the plugin in Markdown attachments are also attachment resources.
- **Linked-file attachments**: files remain at their original paths and are not included in Zotero file sync. You need to manage syncing of those files and their images yourself.

The plugin coordinates local writes during sync. If an attachment has a pending download, an unresolved sync conflict, or file changes made outside the editor, it pauses overwriting and asks you to address the issue. Complete sync and resolve conflicts in Zotero, then reopen the document. If you need to keep the current draft, you can first save a recovery copy from local history.

Autosave does not merge simultaneous edits from multiple devices. For Zotero sync conflicts, compare the actual content and choose or manually combine the versions. Always choosing “local” or always choosing “remote” is not a general solution.

### Recover from local history

In the Markdown editor, choose **More → Local history…**. Alternatively, right-click a Markdown or Canvas attachment in Zotero and choose **Local history…**.

Select a version in the history window, preview it, and click **Save recovery copy…**. The copy uses a new filename and does not overwrite the current file. You can import it back into Zotero to review and organize it.

Local history contains versions from before saves, drafts preserved during sync, and conflicting drafts on the current device. It does not sync through Zotero. History includes Markdown text or Canvas content, but it does not back up separately referenced resources such as images and PDFs, so it is not a replacement for a full backup.

## Customize appearance and shortcuts

In the Markdown editor, open **More → Settings**. You can also select **Scholar Sketch** in Zotero Settings and click **Open Settings**. Links beside the version number open the GitHub repository, releases, and issue tracker.

Under **Settings → Markdown → Top toolbar**, choose **Always show**, **Auto-hide**, or **Always hide** for note tabs and standalone windows. Saving applies the choice immediately, including to notes opened later. Your previous visibility choice is preserved until you change it.

With **Auto-hide**, move the pointer to the top of the editor to fade the toolbar in; it fades out when you leave. It stays visible while a menu is open or a toolbar control has keyboard focus. The fade is disabled when your system requests reduced motion. Click **Show toolbar temporarily** in the bottom bar to reach the controls without changing Auto-hide. With **Always hide**, click **Show toolbar** in the bottom bar to return to Always show. Editing shortcuts remain available in all three modes.

At the bottom of **Settings → Markdown**, choose a style preset. The built-in **Default**, **Paper**, and **Compact** presets are read-only. Click **Save as**, enter a name in the dialog, and confirm to create a custom preset, then edit its CSS, rename it, or delete it. Renaming also opens a separate dialog; **Esc** or **Cancel** closes only that naming dialog. **Restore default** replaces the current custom preset's draft CSS with the default template while retaining its name; it is saved only when you click **Done** in settings.

The CSS editor supports a defined subset. Set typography and color variables in `.markdown`, use rules with `data-theme="light"` or `data-theme="dark"` for each palette, and apply supported text and border decorations to headings, quotes, links, code, and table cells. The generated template and the specification included in **Copy AI prompt** describe the supported syntax. Unknown selectors, properties and variables, external `url()` resources, `@` rules, and arbitrary layout rules produce errors rather than being silently ignored. For example:

```css
.markdown {
  --zmd-style-font: serif;
  --zmd-style-size: 18px;
  --zmd-style-line-height: 1.8;
}

.markdown h1 {
  font-weight: 700;
  text-align: center;
}
```

If you prefer AI assistance, click **Copy AI prompt**. Paste the prompt containing the supported specification, current CSS, and a generic example into your chosen AI service, describe the appearance you want, and paste its generated CSS back into the editor. The button only copies to the clipboard. It does not connect to an AI service or read or include the current note's text or selection.

The fixed-height preview below the editor scrolls independently and offers light and dark previews; the actual editor follows the appearance selected under **General**. Invalid CSS shows a source line and is not applied to the preview. Fix the errors before clicking **Done**: errors in any custom preset block saving, including after switching presets or settings pages. **Done** applies the preset to open Markdown tabs, standalone windows, and the PDF sidebar; closing settings discards unconfirmed adjustments. Switching presets preserves the text, selection, and undo history without changing the Markdown file. Older presets based on individual appearance controls are converted to CSS templates while preserving their appearance.

Preset CSS is stored in the plugin configuration on this computer and does not sync through Zotero or WebDAV. Live preview and reading preview use the same preset. HTML exports use the selected preset; printing and PDF use its light palette. Word exports retain their separate `.docx` template. Per-note preset assignments are not supported.

Settings also let you choose system, light, or dark appearance and configure YAML frontmatter for new notes, whiteboard color schemes, and shortcuts. The **About** page shared by Markdown and whiteboards shows the plugin version, build information, and current release highlights, with links to the full release notes, user guide, and GitHub repository. If the plugin helps your work, you can use the GitHub link to give the project a Star and support its development.

**Settings → About → Help and support** always includes **Feedback**. When Garden is not detected, clicking it shows a dialog explaining that the Garden plugin is needed to post feedback on the forum. Choose **Download Garden** to open the [Garden download page](https://ftp.zotero-chinese.com/addons/Garden-for-Zotero/), or cancel without opening a web page. Both actions keep settings changes intact. After enabling Garden, **Feedback** opens a question draft with the Scholar Sketch and Zotero versions. Add the issue, reproduction steps, and operating system, then enter a title, choose a category, and publish in Garden. Nothing is published automatically, and note contents, logs, and file paths are not collected. An existing pending draft is reopened without overwriting its contents. Save or discard any settings changes before opening feedback. Older Garden versions without the draft API prompt you to update.

## Find help and discover new features

Go to **Zotero Settings → Scholar Sketch → Open Settings → About** to see **What’s new** and the full release notes. Choose **Open user guide** here or on the **General** page. The guide follows Zotero's interface language: Chinese interfaces open the Chinese guide, and other languages open this English guide. Use the language links at the top of the repository guides to switch languages.

![General settings with appearance options and the Open user guide button](screenshots/settings-general.webp)

After an update, feature highlights appear once when a Markdown note or whiteboard is first successfully opened and displayed. Both editors share the seen-version record: viewing the highlights in a whiteboard means they will not appear again when you open Markdown, and vice versa. They do not take editing focus or block your work.

## Frequently asked questions

### Double-clicking a Markdown attachment does not open Scholar Sketch

In Scholar Sketch settings, first check that **Open .md attachments with the Markdown editor** is enabled. Then confirm that the attachment has been downloaded and can be read on this computer. To create a new note, use the Scholar Sketch button in Zotero's toolbar.

### Typing two opening brackets does not find the item I want

Try typing part of the title, then check the selected filter and library. **Regular items** excludes notes and attachments. **Open tabs** only includes items associated with open tabs in the current Zotero window. Searches generally match titles; author information helps you identify a result and does not imply an author-search feature.

### Clicking a link in the editor does nothing

While editing, use `Ctrl/Cmd + click`, or switch to read-only preview and click directly. If the target attachment has not been downloaded, the source has been deleted, or the heading no longer exists, check the target first.

### Markdown opens on another computer, but its images are missing

First check that the Markdown file is a Zotero stored attachment and that Zotero file sync has finished. Remote images also require network access. Images referenced by absolute paths, and local images in linked-file attachments, do not automatically sync with the note.

If the note refers to `assets/image.png` but the attachment directory contains `assetsimage.png`, opening the note silently repairs images that can be clearly matched. If problems remain, open **More → Check and repair images…** in the Markdown editor to inspect missing files or conflicts. Automatic repair waits while sync is running, text is being composed, or a draft is unsaved. After saving and completing sync, refocus or reopen the note to retry. Repair restores the image filenames and directory and marks the attachment for upload again. Complete Zotero sync on this computer, then sync the other computer. Every computer that will continue editing these notes should use a plugin version containing this fix, so the older Windows packaging behavior does not produce malformed paths again.

If the check cannot find an original image, the tool cannot recreate it. Check the original images and attachment resources on the source computer, and preserve your existing documents and local history while resolving the sync issue. When reporting a problem, include the plugin version, Zotero version, operating system, sync method, and steps to reproduce it. You do not need to share your entire private library.

### Can I use these links directly as references in a paper?

Links inserted with `[[` are for navigating your reading materials and connecting ideas. For formatted citations and a bibliography, use Zotero's citation tools and the integration for your writing application.
