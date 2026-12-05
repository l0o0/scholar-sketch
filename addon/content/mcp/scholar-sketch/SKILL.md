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
  When changing semantic content, keep stable slide and block IDs. Omit manual placements and overlays that you are not editing so the user’s visual arrangement carries forward. Inline and display math use `$…$` and `$$…$$`.
- **Whiteboard.** Use `canvas_selection` for a live selection or `canvas_questions` for a stored question.

### Show work in an open editor

When editing a manuscript or slide deck, use `markdown_preview` or `slides_preview` as you develop a change. Send a complete draft for the current text range, slide or block whenever a meaningful part is ready. Use the same `source.sessionId` and `expectedRevision`, increasing `sequence` for each call. A renderer can replay the latest draft when the researcher opens their document mid-edit. Preview operations are temporary and require write access.

- For Markdown, send `from`, `to`, the exact `quote`, and the current replacement `text`. To abandon it, send `text: null`.
- For slides, send a stable `patch`, for example `{"slideId":"summary","blockId":"body","value":{"id":"body","type":"text","text":"Three trials met the criteria."}}`. To build up several changes on one page, send the complete page with its earlier draft changes included. Use assets already in the saved revision. To abandon it, send `patch: null`.
- Finish with `markdown_edit` or `slides_update` using the same session and baseline. Only that final operation submits the suggestion or saves a revision. A preview expires after two minutes of inactivity. After a withdrawal or failed submission, keep increasing the sequence if retrying in the same session and revision. On a revision conflict, read the latest content again.

## Files and completion

For tools advertising `assets[].path`, provide the absolute path to a PNG, JPEG or WebP image in a workspace folder approved for this connection in Zotero. Supply exactly one of `path` or `base64`. The source path belongs only in the asset descriptor. Use the target format's asset reference in the document. For unshared or unsupported filesystems, use base64 within the published per-file, batch and HTTP request limits. If a folder is outside the grant, the user can authorize it in Zotero settings.

For operations such as `slides_create`, inspect the authorized parent before retrying an unknown result. Once the requested edits are complete, use `research_finish_batch` for each affected attachment when available. It requests native synchronization under the user's Zotero preferences.
