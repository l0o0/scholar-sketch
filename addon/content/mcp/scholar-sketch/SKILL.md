---
name: scholar-sketch
description: Work with research manuscripts, annotated reports, slide decks and whiteboard questions through a user's authorized Scholar Sketch MCP connection to Zotero.
---

# Scholar Sketch

Use `resources/list` to find the user's authorized objects and `tools/list` to discover the operations available to this connection. Read `research_capabilities` for format and size limits. Keep the returned URI with its library and object kind. When the service is unavailable, check that Zotero is running and the local HTTP service is enabled in Zotero.

## Review

- At task start, on resume, and before submitting a feedback-related change, pull `feedback_list` for each relevant manuscript, report or deck. New comments do not wake an idle client.
- Keep a completed `feedbackRevision` per target and connection. Reuse the same `sinceRevision` while following all `nextCursor` pages. If a cursor returns `WRITE_CONFLICT`, discard the incomplete pull and restart from the last completed baseline.
- When `feedback_ack` is available, explicitly acknowledge received, submitted human messages using the returned `threadId`, `messageId` and `publicationId`. Skip receipts already acknowledged by this connection. Record the new baseline after finishing the pull and its receipts. A read-only connection can finish the pull without sending receipts. An acknowledgment means received. The researcher and agents can still divide the work.
- Use `feedback_reply` for a response to a specific publication. Preserve the human author’s draft and the other reviewers’ replies. Researchers close threads in Zotero.

## Write and place research content

Use `research_read` to read the current content and revision before changing it. Pass that revision as `expectedRevision`. After a conflict, read and reconcile the latest human edits. Keep existing block, row and slide IDs so annotations retain their anchors. Identify contributions with an honest `source` containing `agent`, `sessionId` and an ISO timestamp in `at`.

- **Manuscript.** `markdown_edit` uses an exact quote and UTF-16 offsets in LF-normalized text. In human-authored mode the change becomes a suggestion. Reference an uploaded candidate image with `![Figure](review/fig-1)` where `fig-1` is the asset ID.
- **Report.** Create under an authorized report parent with `artifact_create`. A report body can contain `{"blocks":[{"id":"intro","type":"markdown","markdown":"Findings"},{"id":"figure","type":"image","assetId":"fig-1"}]}`. Use stable IDs for table rows and chart data. Use `assetIds` when a revision retains published assets.
- When editing an existing artifact, call `artifact_preview` as you compose. Send the current passage in `text` (up to 16,384 UTF-16 code units), the saved `expectedRevision`, the same `source.sessionId`, and a `sequence` starting at 1 and increasing with each snapshot. Include the stable `blockId` when editing a report block. Each update replaces the previous preview. Call `artifact_revise` once with the completed content to publish. To withdraw a preview, send the next sequence with `text: null`. Previews and their sequence numbers expire two minutes after the last accepted preview request, including a withdrawal. If you resume after a withdrawal or failed commit within that window, use a higher sequence for the same session and base revision. After expiry, start at 1 again.
- **Slide deck.** Create with `slides_create` under a presentation parent. A minimal deck is `{"schemaVersion":1,"title":"Findings","slides":[{"id":"summary","layout":"content","blocks":[{"id":"body","type":"text","text":"Summary"}]}]}`. With a PNG named by the default asset ID `fig-1`, an image block uses `{"id":"figure","type":"image","asset":"assets/fig-1.png"}`.
- **Whiteboard.** Use `canvas_selection` for a live selection or `canvas_questions` for a stored question. Create the answer as an artifact, then pass its URI, the board revision and the question ID as `answerTo` to `canvas_place`. Read access to the artifact is required in addition to board write access.

## Files and completion

For tools advertising `assets[].path`, provide the absolute path to a file in a workspace folder approved for this connection in Zotero. Supply exactly one of `path` or `base64`. The source path belongs only in the asset descriptor. Use the target format's asset reference in the document. For unshared or unsupported filesystems, use base64 within the published per-file, batch and HTTP request limits. If a folder is outside the grant, the user can authorize it in Zotero settings.

Use the same idempotency key and identical contents to replay an uncertain `artifact_create` or `canvas_place`. For operations such as `slides_create`, inspect the authorized parent before retrying an unknown result. Once the requested edits are complete, use `research_finish_batch` for each affected attachment when available. It requests native synchronization under the user's Zotero preferences.
