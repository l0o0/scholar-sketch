<p align="center">
  <img src="docs/icons/scholar-sketch-logo.png" alt="Scholar Sketch — Read · Organize · Think" width="640" />
</p>

<h1 align="center">Scholar Sketch</h1>

<p align="center"><strong>Markdown &amp; Whiteboard for Zotero</strong></p>

<p align="center">
  <a href="https://www.zotero.org"><img src="https://img.shields.io/badge/Zotero-9%2F10%2F11-green?style=flat-square&amp;logo=zotero&amp;logoColor=CC2936" alt="Zotero compatibility" /></a>
  <a href="https://github.com/l0o0/scholar-sketch/releases"><img src="https://img.shields.io/badge/version-0.2.38-blue?style=flat-square" alt="version" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-orange?style=flat-square" alt="license" /></a>
</p>

<p align="center">
  <a href="https://openai.com/form/codex-for-oss/"><img src="./docs/icons/codex-for-open-source.svg" width="240" alt="OpenAI · Codex for Open Source" /></a><br />
  Thank you, <strong>OpenAI</strong>, for supporting Scholar Sketch.
</p>

Scholar Sketch extends Zotero with Markdown notes and visual whiteboards, connecting papers, PDF annotations, and ideas in one workspace.

[English](README.md) | [简体中文](doc/README-zhCN.md) · [Download](https://github.com/l0o0/scholar-sketch/releases/latest) · [Skills & MCP](#skills-and-mcp)

## Features

- **Markdown editing**: Live preview, source editing, and reading preview, with tables, images, math, and footnotes.
- **Flowcharts in Markdown**: write Mermaid flowcharts, sequence diagrams, and mind maps directly in `.md` notes, preview them as you write, and include them in HTML/PDF exports.
- **Linked notes**: `[[Note]]` links, an outline, backlinks, and library-wide full-text search.
- **Research whiteboards**: organize papers, annotations, notes, and attachments with groups, connections, batch styling, and auto layout.
- **Manuscript review and collaboration** supports comments on passages, private drafts, candidate edits, and the Suggestions and Auto-draft modes. [Markdown review](docs/markdown-api.md#document-review)
- **Slide decks** can start from a whiteboard outline. Edit slides directly in a Zotero tab, arrange figures and annotations, present with speaker notes, and export PDF, PNG or the editable slide package. [Slide decks](docs/slides-api.md)
- **Ask an agent** runs Pi or Oh My Pi (OMP) on one authorized note, whiteboard, or deck. Start read-only, send a follow-up while it works, or stop the task. [Using Pi or OMP in Zotero](docs/user-guide.en.md#ask-an-agent)
- **Local MCP** connects compatible clients directly to Zotero over HTTP. The bundled [Scholar Sketch Skill](skills/scholar-sketch/SKILL.md) guides agents through Markdown reviews, evidence boards, and slide editing with live previews. [Connect a client and update the Skill](docs/research-mcp.md)
- **Zotero integration**: drag papers onto a board, browse PDF annotations, or turn text annotations into Markdown notes.
- **Portable files**: native `.md` and JSON Canvas `.canvas` files; export notes with images for Obsidian and other tools, or boards as PNG, SVG, and Markdown.
- **Saving and recovery**: autosave, local history, and file conflict checks, with tabs and standalone windows.

## Install

Markdown and whiteboard features support **Zotero 9 / 10 / 11 for desktop**. The HTTP MCP integration targets the latest stable Zotero release.

The interface follows Zotero’s language and supports English, Simplified Chinese, Russian, and Japanese. The slide editor uses English when Zotero is set to Japanese.

1. Download `scholarsketch-v{version}.xpi` from [Releases](https://github.com/l0o0/scholar-sketch/releases/latest).
2. In Zotero, open **Tools → Plugins → gear → Install Plugin From File…** and select the downloaded file.

### Moving from 0.2.x to 0.3.0 or later

Version 0.2.38 is the last update under the old plugin ID. Some Zotero updates can make a 0.2.x installation disappear from the plugin list. Changing the ID fixes this, but requires one manual install.

1. First download **0.3.0 or later** from [Releases](https://github.com/l0o0/scholar-sketch/releases/latest). If only 0.2.x is available, keep your current installation until the new release is available.
2. Save your work and close Scholar Sketch tabs and windows. In **Tools → Plugins**, remove the 0.2.x entry if listed, then restart Zotero.
3. Install the downloaded XPI using the steps above. If a 0.3.x or later entry is already present, keep it. Use the same Zotero profile and library. Your documents and settings stay in place.

## Skills and MCP

The [Scholar Sketch Skill](skills/scholar-sketch/SKILL.md) teaches an agent how to work with notes, whiteboards, and slides. **MCP controls which documents it can access.** The plugin includes the MCP server. Installing the Skill alone grants no access.

### Ask your AI agent to install the Skill

**Recommended** — Go to **Zotero Settings → Scholar Sketch → Open Settings → MCP → Copy setup instructions**. Paste the instructions into a local agent that can install Skills. They include the matching `SKILL.md`, your plugin version, and the current loopback URL, with no credentials. If Zotero’s HTTP service is offline, the instructions say the URL is unavailable.

The agent installs the Skill and helps connect its MCP client to the plugin’s built-in server. For a new connection, choose the documents and permissions yourself in **MCP**. Import the credentials through the client’s secure input or a private local configuration file. **Never paste credentials or the JSON/TOML configuration into chat.** Once connected, the agent runs a read-only check and suggests a first task.

You can also paste this request directly into your agent.

```text
Read SKILL.md in the official folder below. Follow its setup steps to install
the scholar-sketch Skill for this client and connect to Zotero's built-in MCP server.
https://github.com/l0o0/scholar-sketch/tree/main/skills/scholar-sketch
Prefer the file matching my plugin version. Ask before replacing local changes.
Never request or display credentials in chat. Run read-only checks, report the
results and give me a sample request.
```

**Manual Skill installation** — On GitHub, open the [Skill folder](https://github.com/l0o0/scholar-sketch/tree/main/skills/scholar-sketch), select the tag matching your plugin version, and copy the folder into the client's user Skills directory. Keep the path `scholar-sketch/SKILL.md`. Alternatively, use the [Skills CLI](https://github.com/vercel-labs/skills) with Node.js, choose your client, and reload its Skills.

```sh
npx skills add l0o0/scholar-sketch --skill scholar-sketch -g
```

### Connect a local MCP client

Use Zotero 10 or later and a client on the same computer that supports Streamable HTTP with MCP `2026-07-28`. Keep Zotero running with its local HTTP service enabled.

1. In **Zotero Settings → Scholar Sketch → Open Settings → MCP**, name the connection, choose one test document, keep **Read** only, and click **Authorize connection**. Selecting a parent also shares future supported attachments.
2. **The copied configuration contains a secret.** Keep it out of chat, issues, and repositories. Use **Copy HTTP configuration (JSON)** and merge the new entry under `mcpServers` in your client's user settings. For a compatible Codex client, use **Copy Codex configuration (TOML)** and merge the table into `~/.codex/config.toml`. The configuration format alone does not guarantee protocol support.
3. Reload the client and try this read-only check.

```text
Use only the Scholar Sketch connection. Call resources/list, tools/list and
research_capabilities. List authorized document titles and available tools.
Do not read document bodies or make changes.
```

Check that only the intended document appears and Zotero shows **HTTP connection active**. [Connection details and troubleshooting (Chinese)](docs/research-mcp.md)

## Screenshots

**Connect papers, annotations, and ideas on a research whiteboard.**

![Scholar Sketch research whiteboard with literature, annotation, question, viewpoint, and summary cards](docs/screenshots/research-whiteboard.jpg)

**Write Markdown with live preview and linked mentions.**

![Scholar Sketch Markdown editor with tables, linked notes, outline, and backlinks](docs/screenshots/markdown-linked-notes.jpg)

<details>
<summary>Batch styling for cards and connections</summary>

![Scholar Sketch multi-selection style menu](docs/screenshots/canvas-batch-styles.jpg)

</details>

## Quick start

- **Write a note**: choose **Scholar Sketch → New Markdown Note…**. Select a paper first to attach the note to it, or clear the selection to create a standalone note in the current library or collection. Double-click its `.md` attachment to continue editing. Type `[[` to link another note.
- **Insert with slash commands**: type `/` in a blank paragraph, filter commands, then use ↑/↓ and Enter. Search keywords follow Zotero’s language; override English or pinyin in Markdown settings.
- **Convert existing Notes**: select native Zotero Notes, then right-click → **Scholar Sketch → Convert Notes to MD**. The new attachments keep supported images and source links; originals are retained.
- **Reference literature**: type `[[` and search by title. The picker shows Zotero item icons and filters for **All**, **Regular items**, **Notes/attachments**, and **Open tabs**. Open tabs includes attachments from every open tab in the current Zotero window and their parent items. Tab cycles filters immediately, Shift+Tab cycles backward, ↑/↓ selects a result, Enter inserts it, and Esc closes the picker. You can continue typing without leaving the editor.
- **Create a whiteboard**: choose **Scholar Sketch → New Whiteboard…**, drag in papers, and connect cards. Hold **Space** and drag to pan.
- **Reuse a style**: select a card or shape and click **Format painter**, then click a target. Double-click the brush for continuous use; press **Esc** to exit. The context menu also offers **Copy style** and **Paste style**, including pasting to multiple selected nodes with one undo step. Contents, references, and dimensions stay intact.
- **Reopen a document** with **Scholar Sketch → Open Recent**. The list includes Markdown notes, whiteboards and slide decks, most recent first. To make a board from a collection, choose **Scholar Sketch → New Whiteboard from Collection…**.
- **Explore an example**: choose **Help → Scholar Sketch: Create Example Whiteboard**.

Stored attachments follow Zotero file sync; linked attachments need separate syncing. Local history stays on the current device.

### Inline HTML formatting

Markdown notes render attribute-free `sup`, `sub`, `u`, `mark`, `kbd`, `b`, `strong`, `i`, `em`, `s`, `del`, `small`, and `code` tags, plus `br` line breaks. For example, `Reference<sup>9</sup>` displays a superscript and `H<sub>2</sub>O` displays a subscript. Formatting tags require a matching closing tag and can contain Markdown or nested supported tags.

Live preview renders tags within the same line, including table cells. Move the cursor onto the line to edit its source. Reading preview and HTML/PDF exports share the same supported tags. Code examples, unsupported tags, and tags with attributes display as text.

### HTML tables with formulas

Standalone HTML table blocks render in Live preview, reading preview, and HTML/PDF exports. Cells support Markdown, inline HTML formatting, and math, including `$g_1$` and multiline display formulas. Both single-line and multiline table source are supported.

Supported structure includes `table`, `caption`, `thead`, `tbody`, `tfoot`, `tr`, `th`, and `td`. Positive integer `colspan` and `rowspan` values up to 1000 are rendered. Other table attributes are omitted from the rendered output. Incomplete tables remain visible as source.

Click a rendered table cell or focus the table and press Enter to edit its HTML source. Moving the cursor outside the table restores the preview. The original HTML remains in the Markdown file.

### Flowcharts in Markdown

Write flowcharts, sequence diagrams, and mind maps directly in your `.md` notes using Mermaid—no need to draw and import a separate image. Add a fenced `mermaid` block:

````markdown
```mermaid
flowchart LR
  A[Read papers] --> B[Take notes] --> C[Connect ideas]
```
````

Diagrams render in both live preview and reading preview. In live preview, move the cursor outside the block to see the diagram; click it to edit its source. HTML/PDF exports embed the rendered diagram, while the `.md` file keeps the editable Mermaid source.

Mermaid is bundled for offline use and loaded when needed. Invalid or overly complex diagrams retain their source with an explanation.

## Documentation

- [Complete user guide: Markdown, literature links, whiteboards, and shortcuts](docs/user-guide.en.md) · [简体中文](docs/user-guide.md)
- [Links and export](docs/obsidian-links.md) (Chinese)
- [Saving and recovery](docs/file-safety.md) (Chinese)
- [Feature guide](docs/markdown-canvas-release-features.md) (Chinese)

<details>
<summary>Development and plugin integration</summary>

Start with [contributor and agent rules](AGENTS.md), the [maintenance workflow and pilot progress](docs/maintenance.md), and [candidate verification and release promotion](docs/releasing.md).

Use Node.js 22 (at least 22.16.0) and pnpm 9.15.9, matching CI.

```bash
pnpm install --frozen-lockfile
pnpm run verify      # Test ownership, lint, unit/fake tests, and build
cp .env.example .env  # Configure your Zotero development environment
pnpm start           # Build and launch Zotero
pnpm run build       # Build the XPI
```

[Browser testing](docs/fake-zotero.md) · [Markdown API](docs/markdown-api.md) · [Canvas API](docs/canvas-api.md)

Native Zotero acceptance is separate from Node/fake checks. CI builds candidates; maintainers explicitly approve and promote the verified package.

</details>

Feedback and contributions are welcome through [Issues](https://github.com/l0o0/scholar-sketch/issues) and pull requests.

Built with [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) and [markdown-it](https://github.com/markdown-it/markdown-it).

[AGPL-3.0-or-later](LICENSE)
