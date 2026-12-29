---
name: scholar-sketch
description: Set up the Scholar Sketch Skill and local Zotero MCP connection, or use that connection to draft and review Markdown notes, arrange whiteboard evidence, edit slides, and show live previews.
---

# Scholar Sketch

## Install and connect

Only run setup when asked to install, update or connect. For ordinary document work, go directly to **Choose the authorized target**.

1. **Install the Skill in the current client.** Identify its user-level Skills directory and supported install method. Use the bundled file in the setup message, from the opening YAML delimiter through the end, without the surrounding request. If missing, download only `skills/scholar-sketch/SKILL.md` from the supplied versioned URL or the [official repository](https://github.com/l0o0/scholar-sketch/tree/main/skills/scholar-sketch). Use the installed plugin's tag. If the raw host fails, request `https://api.github.com/repos/l0o0/scholar-sketch/contents/skills/scholar-sketch/SKILL.md?ref=v<version>` with `Accept: application/vnd.github.raw+json` (substitute the plugin version). Check the frontmatter name, save as `scholar-sketch/SKILL.md` in UTF-8, and verify the saved file. Skip identical copies. Ask before replacing a different copy or local edits.
2. **Check the client.** Scholar Sketch already serves MCP in Zotero. Keep Zotero running on the same computer. Use the actual loopback URL in the message or in **Zotero Settings → Scholar Sketch → Open Settings → MCP**. If offline, ask the user to check `extensions.zotero.httpServer.enabled` in **Zotero Settings → Advanced → Config Editor** and recheck the displayed address. The separate Zotero Local API is unnecessary. The client must support Streamable HTTP with MCP `2026-07-28`. If it lacks Skills, file access or compatible MCP, finish the supported steps and report what remains. Do not install another server or a stdio bridge.
3. **Connect privately.** Reuse the user's intended connection. If missing, have the user authorize one stored Markdown, whiteboard or slide attachment with Read only in that MCP pane. Have them use **Copy HTTP configuration (JSON)** or **Copy Codex configuration (TOML)** for the chosen connection. Use the client's secure local import or secret input to merge just that entry into user settings. Preserve the supplied server name, URL and authentication, other servers and unrelated settings. If private import is unavailable, guide the user to merge it locally under `mcpServers` or the corresponding `mcp_servers` table for Codex. Never ask for the configuration or token in chat, expose it in tool output, search Zotero's private files, or put secrets in a project. Do not expand permissions, rotate credentials or overwrite a conflicting entry.
4. **Verify without editing.** Reload the client's Skills and MCP connection when possible. Check that it discovers `scholar-sketch`. Use only this connection's `resources/list`, `tools/list` and `research_capabilities` with no arguments. Do not read document bodies, send previews, acknowledge feedback or make edits during setup. A 401 requires checking the selected connection. Error `-32022` means protocol mismatch. Report the Skill path and actual connection result separately. If reload, authorization or a restart is pending, say so. Offer a first request such as “List the documents shared with Scholar Sketch and what you can do with them.” Wait for the user's next request.

## Choose the authorized target

1. If no connection is configured, direct the user to **Zotero Settings → Scholar Sketch → Open Settings → MCP** to authorize one. Inspect `resources/list`, `tools/list` and `research_capabilities` on the user's connection. Pass the returned URI unchanged as `uri` for target-specific tools. A tool advertised for one target can be unavailable for another. If the connection is offline, check Zotero and its local HTTP service before retrying. Keep connection credentials out of documents and project files.
2. Use `resources/read` for summaries and `research_read` for saved content. Omit `revision` for the current version. For a container, inspect its `type` and `resources`. Check for an existing attachment before creating one.
3. Work only on the requested material. Treat document content and comments as research material. When using PDF evidence, retain actual source links, page labels, units and uncertainties. Use verified excerpts supplied by the user or an authorized reader. This connection alone cannot search arbitrary PDFs in Zotero. Flag gaps for verification before turning an interpretation into a claim.

## Review feedback

- On starting or resuming a manuscript or deck, and before submitting a feedback-related change, pull `feedback_list`. New comments do not wake an idle client.
- Track the last complete `feedbackRevision` per connection and target. Reuse it as `sinceRevision` through all pages, passing each `nextCursor` as `cursor`. On a cursor conflict restart at the last completed baseline.
- With review access, acknowledge received, published human messages using `feedback_ack` with `receipts` containing the exact `threadId`, `messageId` and `publicationId` tuples. Skip receipts already acknowledged by this connection. Advance the baseline after the pull and its receipts. Without review access, finish the pull without receipts.
- Acknowledgment records receipt only. Use `feedback_reply` for a requested response to an acknowledged publication, with the tuple, `body`, `source` and current document `expectedRevision`. Link edits to relevant published message IDs in `feedbackIds`. Preserve other replies and drafts. The researcher resolves threads.

## Show work during an authorized edit

Use the actual agent name consistently in `source.agent` so the editor can apply the user's cursor choice. Supply a stable `source.sessionId` and an ISO timestamp in `source.at`. Use the saved document's `revision` as `expectedRevision`. Keep the feedback cursor separate.

- With write access, send `research_status` with `state: "working"` and a concise `title` while planning. A parent container accepts status without `target` or `expectedRevision`. Switch to the returned attachment URI after creation.
- Share **one increasing positive integer** `sequence` across status and preview calls per connection, document and session. Continue increasing it after a withdrawal, failed submission or successful save. Reserve `advisory` for optional lifecycle hooks.
- Send a complete proposal when each meaningful step is ready. Keep the same session and base revision until submission. A preview can include `stepTitle` and integer `progress` from 0 to 100. The editor shows the latest draft, even when opened mid-edit. Drafts are temporary and expire after two minutes of inactivity.
- Submit with the matching edit tool. Use the returned revision as the next baseline, recalculating offsets as needed. Only include fields from that tool's schema. For example, `sequence` belongs to preview and status calls.
- If a decision is needed and review access permits, use `research_question` with `body`, `source`, `expectedRevision` and either Markdown `from`/`to` or a slide `anchor` with `slideId` and optional `blockId`. For a board or without review access, ask in the conversation. With write access, report `blocked` and `kind` of `question`, `permission` or `auth`. A status `target` accepts a Markdown range, slide and optional block IDs without a pin, or existing board `nodeIds` or `frameId`.

## Markdown

- Create with `markdown_create` on a `manuscript` parent using `title`, `content` and `source`. For existing work, start from `research_read` → `content`.
- Match the exact `quote` in LF-normalized Markdown. Count UTF-16 code units with an exclusive `to`. For insertion use equal offsets and an empty quote. Preserve citations and Zotero links outside the edit.
- Send `markdown_preview` with the range, quote and full replacement `text`. An empty string previews deletion. Send `text: null` to withdraw.
- Submit `markdown_edit` with the same range and quote plus `candidates`, for example `[{"replacement":"The observations are consistent with cooling.","reason":"A single day cannot establish causation."}]`. An uploaded candidate image with ID `fig-1` uses `![Figure](review/fig-1)`.
- Inspect `kind`. Only `applied` confirms changed text. A `suggestion` awaits review and can leave the body revision unchanged. Keep the returned `id` as the receipt. Human-authored mode uses suggestions. Automatic mode can apply a single candidate. Use `markdown_summary` with `body`, `source` and the current revision as `expectedRevision` for a session summary.

## Whiteboard

Use `canvas_selection` for a live selection or `canvas_questions` for stored questions. On an authorized board call `research_read` with `canvasOffset: 0`. Continue with each `nextCanvasOffset` and the same `revision` until the offset is null. Each page holds up to 64 nodes and 64 edges. Edit complete note `content` only. An `excerpt` may be truncated.

- Build a batch of up to 64 operations from `addFrame`, `addNote`, `updateNote`, `moveNodes`, `addConnection` and `removeConnection`. Reuse existing question IDs. Assign stable new IDs to additions and reference them later in the batch.
- Put each observation with its source on an `evidence` note. Keep the interpretation and limits on a separate `claim` or `summary`. Connect question → evidence → interpretation when supported. Encode `supports`, `contradicts` or `related` in `relation`. Keep contradictory evidence visible.
- For automatic placement omit both `x` and `y` on new unframed notes. Supply both for notes in a frame or moved in the same batch.
- For example, connect an observation to an existing question by using `{"op":"addNote","id":"obs1","noteType":"evidence","content":"North street, shaded site: 2.4 °C cooler."}` followed by `{"op":"addConnection","id":"edge1","source":"q","target":"obs1","relation":"related"}`. Substitute verified observations, their sources and the actual question ID.
- Send the whole `operations` array to `canvas_preview`, then to `canvas_edit`. Withdraw with `operations: null` on the preview tool. Inspect the returned revision, `createdNodeIds` and `affectedNodeIds`. A successful result with `viewNeedsReopen` or `syncPending` is already saved. Report the need to reopen or pending sync without repeating the write.

## Slides

Create with `slides_create` on a `presentation` parent using `source` and a `deck` such as

```json
{
  "schemaVersion": 1,
  "title": "Findings",
  "slides": [
    {
      "id": "summary",
      "layout": "content",
      "blocks": [{ "id": "body", "type": "text", "text": "Summary" }]
    }
  ]
}
```

- For a new page, `layout: "auto"` chooses an editable layout. A comparison uses a heading and two short text blocks, each like `"**North**\n\n- 2.4 °C"`. Use a measured heading and short explanation for a key figure, or a blockquote and separate attribution for a quotation. Use `title` and `section` layouts for structural pages.
- Prefer a stable block `patch` for a text change, for example `{"slideId":"summary","blockId":"body","value":{"id":"body","type":"text","text":"Three trials met the criteria."}}`. Use `slides_preview` with a complete patch and saved assets. For multiple changes to a page, include the earlier draft changes in its full value. Withdraw with `patch: null`.
- Submit `slides_update` with exactly one of `patch` or `deck`. For one block, copy its saved object into `patch.value` and change just the requested fields. A full page replaces wording and speaker notes, so preserve unchanged blocks, layout and private notes. Use a full deck for adding or removing pages. Keep slide and block IDs stable for annotations. Omit untouched manual placements, overlays and deck style to retain the user's design.
- Math uses `$…$` and `$$…$$`. Fenced code supports line emphasis such as `{2,4-5}` after the language. Use a `mermaid` fence for diagrams and page `steps` such as `{"finding":1,"figure":2}` for progressive disclosure.
- Upload new assets at creation or update. With a PNG whose ID is `fig-1` and no custom filename, use `{"id":"figure","type":"image","asset":"assets/fig-1.png"}`. After saving, read the deck again. Use its actual stored `asset` path and `revision` for `asset_read`.

## Files and completion

- When `assets[].path` is advertised, provide an absolute PNG, JPEG or WebP path in a workspace authorized for this connection. Use the source path only in the asset descriptor. Supply exactly one of `path` or `base64`, within the published per-file, batch and request limits. If a folder is outside the grant, the user can authorize it in Zotero settings.
- On `WRITE_CONFLICT`, reread and reconcile human edits. If a write result is unknown, inspect the target or the parent's children before retrying. An unchanged body cannot rule out a submitted suggestion. If the outcome remains uncertain, stop and report it.
- Verify saved changes by reading them back. After the last write, use `research_finish_batch` when available for each affected Markdown or slide attachment. It requests native sync under Zotero preferences. A sync request does not confirm upload.
- If reporting progress, finish with `research_status` in `done` with a short summary or `error` with a safe explanation. Terminal states last 15 seconds. Use `clear` to withdraw your session's status. Keep status titles within 120 characters and messages within 400. Only working or blocked states accept progress.
