---
name: scholar-sketch
description: Work with research manuscripts, slide decks and whiteboard questions through a user's authorized Scholar Sketch MCP connection to Zotero.
---

# Scholar Sketch

Use `resources/list` to find the user's authorized objects and `tools/list` to discover the operations available to this connection. Read `research_capabilities` for format and size limits. Keep the returned URI with its library and object kind. When the service is unavailable, check that Zotero is running and the local HTTP service is enabled in Zotero.

## Review

- At task start, on resume, and before submitting a feedback-related change, pull `feedback_list` for each relevant manuscript or deck. New comments do not wake an idle client.
- Keep a completed `feedbackRevision` per target and connection. Reuse the same `sinceRevision` while following all `nextCursor` pages. If a cursor returns `WRITE_CONFLICT`, discard the incomplete pull and restart from the last completed baseline.
- When `feedback_ack` is available, explicitly acknowledge received, submitted human messages using the returned `threadId`, `messageId` and `publicationId`. Skip receipts already acknowledged by this connection. Record the new baseline after finishing the pull and its receipts. A read-only connection can finish the pull without sending receipts. An acknowledgment means received. The researcher and agents can still divide the work.
- Use `feedback_reply` for a response to a specific publication. Preserve the human author’s draft and the other reviewers’ replies. Researchers close threads in Zotero.

## Write research content

Use `research_read` to read the current content and revision before changing it. Pass that revision as `expectedRevision`. After a conflict, read and reconcile the latest human edits. Keep existing block and slide IDs so annotations retain their anchors. Identify contributions with an honest `source` containing `agent`, `sessionId` and an ISO timestamp in `at`.

- **Manuscript.** `markdown_edit` uses an exact quote and UTF-16 offsets in LF-normalized text. In human-authored mode the change becomes a suggestion. Reference an uploaded candidate image with `![Figure](review/fig-1)` where `fig-1` is the asset ID.
- **Slide deck.** Create with `slides_create` under a presentation parent. A minimal deck is `{"schemaVersion":1,"title":"Findings","slides":[{"id":"summary","layout":"content","blocks":[{"id":"body","type":"text","text":"Summary"}]}]}`. With a PNG named by the default asset ID `fig-1`, an image block uses `{"id":"figure","type":"image","asset":"assets/fig-1.png"}`.
  When changing semantic content, keep stable slide and block IDs. Omit manual placements and overlays that you are not editing so the user’s visual arrangement carries forward. Inline and display math use `$…$` and `$$…$$`. Code uses a fenced block; add `{2,4-5}` after the language to focus lines. A `mermaid` fence draws a diagram. To reveal content step by step in a talk, set a page's `steps`, for example `{"finding":1,"figure":2}`.
- **Whiteboard.** Use `canvas_selection` for a live selection or `canvas_questions` for a stored question. To discover editable IDs and positions, call `research_read` with `canvasOffset: 0`, then continue with `nextCanvasOffset` and the same revision until it is null. Each call returns up to 64 node summaries and 64 edge summaries. Editable-size notes include their complete `content`. Other cards return a short `excerpt`; do not treat an excerpt as the entire note.
- Send a complete proposed batch to `canvas_preview` with `expectedRevision`, `source`, `sequence` and `operations`. Send `operations: null` to withdraw it. Commit the same operations through `canvas_edit`. Both tools accept optional `stepTitle` and `progress` (0–100). Each batch accepts up to 64 operations: `addFrame`, `addNote`, `updateNote`, `moveNodes`, `addConnection` and `removeConnection`. Supply stable IDs for created nodes and edges. References to earlier additions in the same batch are supported. Inspect the returned revision, created and affected node IDs before preparing the next batch. After a write conflict, read the board again and preserve the user’s changes.

### Turn observations into a presentation

- Anchor the question in the user's material. Keep each observation with its actual citation or PDF selection. Put the interpretation and its limits in a separate card. Keep conflicting evidence visible. Ask for verification when the source is missing or ambiguous.
- To arrange a board, omit both `x` and `y` on new unframed `addNote` operations. Reuse the existing question ID. Add one `evidence` note per observation and a `claim` or `summary` for the interpretation. Connect question → evidence → interpretation only where the source supports that structure. Use `relation` on `addConnection` to record `supports`, `contradicts` or `related` when known. A label can accompany the relation. Provide both coordinates for a framed note or a note moved in the same batch.
- Use `layout: "auto"` on a new slide to choose an editable layout at submission. For a comparison, use a heading and two separate short text blocks, each like `"**North**\n\n- 2.4 °C"`. Use a measured heading and a short explanation for a key figure, or a short blockquote and a separate attribution for a quotation. Preserve the original units and uncertainty. Use explicit `title` and `section` layouts for structural pages.
- When revising existing pages, prefer a block patch. A full page replaces the previous wording and speaker notes, so carry over the notes and unchanged blocks. Preserve the existing layout unless the task calls for reflow. Never move speaker notes onto the public slide.

### Show work in an open editor

Before planning or editing, send `research_status` on the authorized document with `state: "working"`, a short `title` and `progress: 0`. For a new deck or manuscript, use the authorized parent URI until the create tool returns the attachment URI. A status describes work in progress and lives only in memory.

Use a single increasing `sequence` across status and preview calls for each document and session, including retries, withdrawals, and subsequent saved revisions. Use `title` (up to 120 characters) for a step and `message` (up to 400) for its outcome. Report progress as an integer from 0 to 100 while working or blocked.

When editing a manuscript or slide deck, use `markdown_preview` or `slides_preview` as you develop a change. Send a complete draft for the current text range, slide or block whenever a meaningful part is ready. Use the same `source.sessionId` and `expectedRevision`, increasing `sequence` for each call. Include optional `stepTitle` and `progress` in a preview. Work paragraph by paragraph or slide by slide, alternating previews and submissions, and use each returned revision as the next baseline. A renderer can replay the latest draft when the researcher opens their document mid-edit. Preview operations are temporary and require write access.

- For Markdown, send `from`, `to`, the exact `quote`, and the current replacement `text`. To abandon it, send `text: null`.
- For slides, send a stable `patch`, for example `{"slideId":"summary","blockId":"body","value":{"id":"body","type":"text","text":"Three trials met the criteria."}}`. To build up several changes on one page, send the complete page with its earlier draft changes included. Use assets already in the saved revision. To abandon it, send `patch: null`.
- Finish with `markdown_edit` or `slides_update` using the same session and baseline. Only that final operation submits the suggestion or saves a revision. A preview expires after two minutes of inactivity. After a withdrawal or failed submission, keep increasing the sequence if retrying in the same session and revision. On a revision conflict, read the latest content again.

If a decision is needed, post a `research_question` on the manuscript or deck, then send `research_status` with `state: "blocked"`, `kind: "question"` and the same Markdown range or slide ID. A slide status accepts `slideId` and an optional `blockId`; omit question pin coordinates. Use `permission` or `auth` for the other waiting states. When the task ends, send `done` with a short summary, or `error` with a safe explanation if it stops early. A terminal status remains visible for 15 seconds. Use `clear` to withdraw your session’s status immediately.

## Files and completion

For tools advertising `assets[].path`, provide the absolute path to a PNG, JPEG or WebP image in a workspace folder approved for this connection in Zotero. Supply exactly one of `path` or `base64`. The source path belongs only in the asset descriptor. Use the target format's asset reference in the document. For unshared or unsupported filesystems, use base64 within the published per-file, batch and HTTP request limits. If a folder is outside the grant, the user can authorize it in Zotero settings.

For operations such as `slides_create`, inspect the authorized parent before retrying an unknown result. Once the requested edits are complete, use `research_finish_batch` for each affected attachment when available. It requests native synchronization under the user's Zotero preferences.
