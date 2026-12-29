# Architecture

Scholar Sketch is a Zotero chrome plugin with isolated `chrome://bamboo` CodeMirror and
whiteboard iframes. The active iframe owns its canonical document; Zotero-side
code owns sessions, files, chrome UI, and all access to Zotero data.

```
Main window shell (toolbar / status / preview)
  └─ SessionView (typed DOM refs)
SessionRegistry (window → itemID → Session)
  └─ SaveCoordinator (revision + single write queue)
     ├─ persistSession (Zotero.File + title + image cleanup)
     └─ Image asset helpers
EditorHandle (postMessage client, cached value)
  ║ postMessage
  ▼
iframe CM6 (decorations, widgets, commands)
```

The research canvas follows the same host/iframe split:

```text
Zotero Items / Notes / Attachment Annotations
  -> Academic Source Gateway (native-key lookup, validation, snapshots)
  -> Progressive Source Scheduler (priority, cache, cancellation)
  ║ typed postMessage protocol v2
  ▼
whiteboard iframe (canonical Zotero-free canvas + transient source state)
```

## Boundaries

- `editor-protocol.ts` and Markdown parse helpers stay pure: no Zotero or chrome DOM.
- `src/editor/` talks only to DOM + CodeMirror. It must not call Zotero APIs.
- The whiteboard package is also Zotero-free. Academic source descriptors and
  protocol payloads store portable native keys and display snapshots, never
  Zotero objects or local integer item IDs.
- The host academic source gateway is the single owner of user/group library
  mapping, native-key resolution, item-kind and parent-chain validation, Note
  conversion, annotation listing, snapshot creation, and source navigation.
- Iframe packages under `packages/*/src` never import host runtime modules
  (`src/addon`, `src/hooks`, `src/index`, `src/utils/{locale,ztoolkit,prefs,shutdown}`).
  Slides reuse whiteboard controls only through `packages/whiteboard/src/chrome`
  (also exported as `./chrome`). ESLint `no-restricted-imports` enforces both;
  `test/iframe-bundle-isolation.test.ts` checks the built bundles.
- File writes go through `SaveCoordinator`. UI code requests a save; it does not call `Zotero.File.putContentsAsync` directly.
- Sessions are isolated per window. Closing a window flushes only that window's editors.

## Save model

Each session has `currentRev` / `savedRev`. Typing increments `currentRev`. Autosave, Ctrl+S, and tab close enqueue a write. The writer snapshots the latest editor value; if a newer rev appears during I/O, another write follows. `flush()` waits until the queue is empty.

## Markdown reference index

Startup migrates the legacy `scholar-canvas` directory and SQLite basename to
`scholar-sketch` before exposing editor, history or index consumers. The storage
module owns both canonical paths. SQLite recovers its journal and leaves WAL
mode before its connection closes and names change. A completed directory move
with a legacy database name resumes on the next startup. An empty destination directory can be replaced during migration. Conflicting
nonempty directory or database names preserve both sides and keep initialization pending with an
error notification. Shutdown awaits an in-flight migration before teardown.

`NoteIndex` owns the existing local SQLite cache at
`<Zotero.DataDirectory>/scholar-sketch/scholar-sketch.sqlite`. Its `notes` table
stores note metadata, file stamps and saved text; `links` stores each parsed
reference and its source range. Markdown files remain authoritative. The cache
can be rebuilt and is not part of Zotero file synchronization. Saves update the
index; library scans reconcile metadata and read changed files. Backlinks match
parsed references in the in-memory library cache populated from this index.
They are not yet a direct SQL query by target key.

The host reference sidebar uses saved content in both directions. Incoming
references cover Markdown notes in the same library. Outgoing references read
only the current note and resolve explicit Zotero keys in metadata batches for
type, icon and first creator; title-only legacy links resolve through the normal
link chooser when clicked. Categories and repeated-reference groups are derived
from that result, without another document scan on filter changes. Source ranges
remain per occurrence, and outgoing destinations retain their headings or PDF
locations. Direction, filters, group expansion and width belong to the mounted
view; stale asynchronous responses cannot replace a newer view result.
PDF links use the current Zotero process's native URI handler, preserving page
and annotation locations. Dispatch does not imply the asynchronous file open
succeeded; Zotero owns that operation and its error feedback.

PDF text transfers share one host decoder for Reader's `zotero/annotation` data
and native Note HTML `data-annotation` spans. It resolves runtime attachment IDs
or Zotero URIs to portable library/attachment keys, preserving page index and
text-selection rectangles, including a continuation on the next page. Saved
annotation copies use the annotation's authoritative text and native key.
Markdown stores the excerpt as a blockquote with a source link. Selection links
carry validated, URI-encoded PDF positions, which the host opens through
`Reader.open` because Zotero's ordinary URI handler consumes only page and
annotation parameters. Reference indexing, hover previews and whiteboard links
share that parser and retain the location.

Each ready Markdown iframe owns synchronous native paste/drop listeners. The
host resolves a transfer in the original event, then sends a string CustomEvent
to CodeMirror in the same call stack. CodeMirror applies one undoable transaction
at the current selection or drop coordinates, with read-only and composition
checks. Rebinding and teardown remove the document's listeners. Ordinary text
and image transfers continue through their existing input paths.

Each mounted Markdown surface owns a host-side link-preview controller. Editor
iframes publish only the hovered link and its viewport rectangle; the host
translates coordinates and shares the content loader with reading-preview and
reference-sidebar links. A single running load and one replaceable pending
target bound hover work; generation checks reject stale results. Metadata caches
are bounded and invalidated by item/note updates and window focus. Markdown
snippets are read afresh, preferring a same-window editor snapshot, and selected
and rendered in a surface-owned worker. Worker failure falls back to a bounded
text excerpt. Native PDF previews use Zotero's transient Reader through one
compatibility adapter; closing a card releases its browser and reader, including
late initialization. Hover never invokes document navigation or file download.
The card reserves a placement before loading and bounds its height to the space
on that side, so asynchronous content cannot move it away from the pointer.
Item/index notifications invalidate future cached reads while preserving the
current snapshot. The PDF adapter owns continuous scrolling, its resize handler
and pointer listeners in both reader documents; the controller uses that
ownership to keep internal pointer/key events inside the card.

Reading selections have a separate surface-owned popup shared by Markdown tabs
and standalone windows. Reading-preview selections are scoped to the rendered
article; Live/Source selections are reported by CodeMirror through the owning
iframe channel with canonical text, revision, range and viewport coordinates.
The host maps those coordinates and rejects stale revisions or text that no longer
matches the buffer. Typing, composition
and clearing the editor selection dismiss its popup without changing the buffer.
Clicking the compact translation icon submits a text snapshot to Translate for Zotero's public
custom-text API. The three-dot menu projects sentence-service IDs/names from its
public `getServices()` API; absent names fall back to IDs. A surface-local service
override is captured in each request, while an omitted override follows the
provider default. Language and service credentials remain owned by the provider;
the menu does not change its preferences. Service changes invalidate old results
and replace pending work just like selection changes.
The adapter omits item context because the provider's language inference can
modify item fields. It extracts only successful result text, retaining no provider
tasks or credentials. Results are displayed as plain text. One running request
and one replaceable pending request bound work; selection/session changes and
teardown invalidate late results. The provider exposes no transport cancellation.
Selection popups take precedence over link-hover cards and are excluded from
the exported document.

## Markdown appearance

Named style presets live in the plugin-local `markdownStyles` preference. Version
2 stores the selected ID and each custom preset's name and CSS source; compiled
appearance values are derived, not another persisted authority. Built-in presets
remain in code. Version-1 appearance values, or the older font, size and background
preferences when no preset configuration exists, are converted into editable CSS
templates without writing preferences during loading. Settings edits stay in the
dialog draft until Done; closing the dialog leaves the previous preferences intact.

CSS is an authoring format for a defined subset of shared typography/color
variables and document-element decorations. The compiler consumes the complete
source and rejects unsupported selectors, declarations and values with a source
line. External resources and arbitrary layout CSS are not accepted. Only the
compiled, validated appearance model reaches CodeMirror and the reading/export
renderers; user CSS is never inserted as a stylesheet. Every custom preset in the
draft is validated before saving, including presets other than the selected one,
so switching a preset or settings page cannot bypass an error.

The existing editor refresh registry updates all mounted views via theme
compartment reconfiguration, preserving document and undo state. Reading preview
uses scoped style variables on its existing host, and HTML export embeds those
same generated variables and supported decorations; printing selects the preset's
light palette. Presets do not alter Markdown files, the shared application theme,
or Word templates. The settings preview stays below the CSS editor in a bounded
scrollable region, without changing the settings dialog's dimensions.

The AI-prompt action copies the supported CSS contract, the current CSS source
and a generic example to the clipboard. It does not read note text or editor
selections, submit a network request, or integrate an AI provider. Users paste
the resulting CSS back into the same compiler and draft-validation flow.

## Protocol

High-frequency `change` messages carry `{ rev, changes }` instead of the full document. The parent applies those ranges to its shadow copy. Save/flush calls `requestSnapshot` so the written file is the latest iframe document. Image widgets request a single `resolveAsset`; the parent answers with a cached data URL.

The whiteboard uses a separate, discriminated version-2 protocol. Academic
requests and responses carry the session channel and request ID; source
resolution batches also carry the document generation so results from a closed
or replaced session cannot mutate the active canvas. Protocol payloads contain
validated library references, native keys, and snapshots rather than open-ended
Zotero object bags.

Academic field rules are owned by `packages/whiteboard/src/model/document.ts`.
The protocol reuses those parsers but rejects non-own data, unexpected fields,
and any other normalization at the message boundary. File parsing can still
recover valid nodes from a partially malformed document. The iframe sender
uses the protocol's discriminated message body type; only the bridge adds the
channel/version envelope.

## Academic source workflow

Regular Zotero Items become Literature nodes. Standalone and child Zotero Notes
are imported as source-backed Note nodes; a child Note additionally records its
parent Item key. Zotero file attachments become source-backed Attachment nodes.
Annotation lists can be requested from either a Literature node, aggregating its
supported child attachments, or an Attachment node, scoped to that file. PDF,
EPUB and HTML snapshot attachments are supported, including standalone files
without a parent Literature item. URL-only attachments are not annotatable.

Highlights, underlines, notes, text boxes, image selections and ink annotations
become Quote nodes with their type, tags, color, comment and location metadata.
Text is allowed to be empty; notes and text boxes use their comment as content.
Image and ink annotations retain a type label, comment and source navigation.
The host reads Zotero’s cached PNG crop for these annotations, including the page
background and marks. Bounded safe image data is included in the Quote snapshot
for the picker, card and properties panel and survives saving/reopening. Missing
cache files leave source navigation usable; resolution retains the last saved
preview until a replacement is available. The iframe never reads Zotero cache paths.
Quote snapshots also retain the source attachment title for the compact properties
panel. Older snapshots fall back to their citation or attachment key until resolved.
The panel clamps quotes to five lines; expanding scrolls the content while keeping
source navigation and grouping actions visible.

The host verifies the library and attachment/annotation key chain. Existing
Quotes that record a Literature key also require that parent to remain unchanged.
A Quote imported from a standalone attachment keeps its original attachment-based
identity if that file is later assigned a Literature parent. Picker selection,
already-added detection and focus use the native library/attachment/annotation
identity so reparenting cannot import the same annotation twice.

Picker and drop acquisitions share one batch response (`academicSourcesAcquired`),
including a picker result containing just one item. The runtime correlates that
batch with its pending placeholder and commits successful nodes as one undoable
edit. Failed or cancelled requests do not create history entries.

Reader annotation drag and copy use Zotero's native `zotero/annotation` data.
The host resolves each saved annotation's attachment ID and native key to a
validated Quote source; clipboard text and other display fields are not treated
as authoritative content. Unsaved PDF text selections use the shared transfer
decoder and become ordinary Note cards with quoted text and a region source
link in their Markdown content. A typed host message carries the insertion and
its paste/drop location. When editing a Note, the runtime verifies the captured
node, draft revision, value and selection before replacing that selection;
stale responses are discarded. Empty-canvas insertion is one undoable edit, and
normal canvas persistence/export preserves the content and source URL. Quote acquisition rechecks the source chain
and includes cached image/ink previews. Annotation paste uses the same batch
flow with an explicit paste interaction so the iframe can respect text editing,
modal, and read-only state before creating cards. Because Gecko disables the
default paste command on non-editable chrome documents, each editable iframe
owns a paste command controller while its canvas has focus. It delegates to the
original native controller to preserve trusted clipboard events and custom MIME
decoding; text inputs keep their native command handling. The host binds native
listeners and the controller to the loaded document on the validated `ready`
handshake, replacing previous bindings after a reload and removing them on
disposal. Initial iframe `readyState` and `load` events do not determine this
ownership. Raw Zotero IDs do not enter saved canvas data.

Opening a canvas parses and renders every persisted snapshot before scheduling
Zotero lookups. Selected and visible sources take priority over idle sources,
with at most four host lookups active. Resolution failures affect only the
transient availability of that node: its snapshot, geometry, styling,
connections, export, and editing behavior remain usable. Availability,
resolution generations, scheduler state, local Zotero IDs, and caches are
runtime-only and are never serialized.

Imported Note text is an independent canvas copy. Background resolution cannot
overwrite it, and canvas edits never write back to Zotero. **Refresh from
Zotero** requires an overwrite confirmation and replaces the local content as
one undoable edit. A cancelled or failed refresh leaves the local Note intact.

Literature and Quote snapshots may be refreshed from their verified native-key
chain. Importing annotations from the annotation picker creates new Quote nodes
and connections to the selected source card in one undoable edit. Background
snapshot and availability updates add no undo entry
and do not independently dirty the document; explicit source refreshes persist
changed snapshots without altering graph geometry or semantic relationships.
Saving serializes only the canonical schema-v2 canvas.

## First-run tutorial

After locale, menus, windows, and the sidebar are initialized, startup checks
local tutorial records without waiting for them. The host inspects a bounded set
of recent Regular Items from the user library, while the pure whiteboard model
builds the tutorial from localized labels and an optional validated sample.

The tutorial consists of ordinary Markdown and Canvas attachments in the
user-library root. The local `tutorialAttachments` preference stores only each
asset's item key and tutorial version. `TUTORIAL_VERSION` changes when the bundled
tutorial changes, independently of the plugin version. Resolve the saved key in
the personal library first: deleted or missing items are not automatically
recreated. If both assets still exist, reuse the same or newer version; a known
older version creates a new pair and preserves the old content. Attachment
metadata awaiting file download is not considered deleted.

Automatic initialization and the Help menu share an in-flight operation.
Without local records, `Zotero.Search` discovers examples by automatic tags, then
exact Chinese/English titles including previous product names. A recognized
Canvas's portable Markdown reference takes precedence over a title match.
Unknown-version examples are adopted unchanged at the current tutorial version.
An unsuccessful search aborts creation. Each successfully created asset's key is
remembered before the next asynchronous step, so a partial retry can reuse it.
A legacy machine-local Markdown link may be repaired through the revision-checked
Canvas API without replacing the remaining cards. Existing duplicates are never
automatically deleted or merged.

The legacy `whiteboardTutorialCreated` marker prevents recreating deleted
examples from older installations. The Help command explicitly restores or opens
the tutorial; startup opens only newly created examples. On another computer,
sync library metadata before installation: local search cannot discover items
that have not arrived yet or coordinate offline first creation. Sample discovery
never mutates source literature Items. Tutorial state is local, not a Zotero
synchronized setting; obsolete fingerprints are disposable and are removed as
specified in [file safety](file-safety.md#旧版同步设置迁移).

## Note templates

Note remains the persisted user-authored academic node kind. Its optional
`noteType` records Note, Question, Viewpoint (`claim` for compatibility), Evidence,
or Summary. A missing type is interpreted from recognized legacy badges, otherwise
as Note; custom badges serve as optional titles. Switching type preserves body,
source, geometry, and explicit styles. Default appearance and localized prompts
follow the type, with prompts never stored as body text.

Built-in templates create typed Notes. Custom templates can retain a type, title,
style, dimensions, and optional starter body. Applying a custom template is a
one-time action, not an ongoing binding, and never replaces existing body text.

The iframe owns selection and editing UI, while a host repository stores custom
templates as JSON in the local `noteTemplates` plugin preference. These templates
do not sync across computers. Template messages cross the validated version-2
protocol. Open sessions subscribe to the shared repository and release that
subscription when closed. The startup migration completes before any template
consumer initializes. It transfers existing custom templates into local preferences
and verifies the saved value before removing the unsupported legacy synced setting.
On failure the original templates remain available for a retry; an error notification
is shown while Markdown and Canvas initialization continues.

Canvas nodes never reference the registry at render time: creation and Apply
template both materialize final values into canvas JSON. Applying a template is
undoable and preserves existing content, Zotero source identity, position,
frame membership, connections, and extensions.

**Open source** resolves the complete key chain in the host. Literature selects
its Zotero Item, while Quote navigation asks the Zotero Reader for the exact
annotation. If exact navigation is unavailable, PDF Quotes fall back to the
resolved page; EPUB and HTML Quotes open their attachment without claiming a PDF
page location. This workflow does not provide Reader **Add to current canvas**
commands or cross-tab annotation drag-and-drop.

## Follow-ups

Preview is a read-only HTML document page, not an editor mode. The same `buildStandaloneDocument()` renderer feeds the in-app preview, HTML export, and print-to-PDF. Parser unification (Live decorations vs markdown-it export) remains open.

## Experimental manuscript export

The Markdown host owns citation selection, portable user/group citation identities,
CSL data access and local Pandoc execution. Group manuscripts and slide decks
resolve citations only in their own group library, including previews and exports.
`markdown/paper/export.ts` prepares the Pandoc document through explicit
file/process/image/reference ports. It retains
native math and citations, normalizes existing image syntax and rejects unsupported
raw content. Only display metadata is retained. The host reuses the image resolver
and Mermaid renderer, converts vector/WebP figures when necessary, and publishes a
complete DOCX after session and destination checks. Temporary workspaces and
subprocesses belong to the export operation and are cancelled on session close.
Markdown remains authoritative; Word citations are static. See the
[accepted trial design](superpowers/specs/2026-10-29-paper-writing-design.md).

## 产物持久化契约

Markdown、白板与幻灯片的数据分三层保存。新增保存入口或修改其中一层时，按本节核对另外两层，不要另起一套语义。

| 层                 | Markdown                       | 白板                                  | 幻灯片                                                 |
| ------------------ | ------------------------------ | ------------------------------------- | ------------------------------------------------------ |
| 工作副本（同步）   | `.md` 主文件                   | `.canvas` 主文件                      | 主 JSON，指向当前修订                                  |
| 发布修订（同步）   | 无；协作检查点与提交日志另存   | 无                                    | `revisions/<sha256>.json` 不可变链，图片按内容摘要共享 |
| 本机恢复（不同步） | 本地历史：保存前版本与冲突草稿 | 同左                                  | 同左；保存失败时另存草稿                               |
| 编辑器修订号       | iframe `rev`，宿主影子副本     | iframe `change {rev}`，保存时拉取快照 | iframe `editRev`；每次编辑把整份草稿交给宿主暂存       |
| 写入基准           | 加载时原文                     | 加载时原文；指纹只用于跳过无变化保存  | 原文加 `expectedRevision`                              |

共同规则：

- **已保存**指磁盘已写入某个确定的修订号或修订；只发出请求不算已保存。写入期间又产生的新修订，要继续排队保存（见 [Save model](#save-model)）。
- 三者的主文件写入都经过 [`writeProtectedFile`](file-safety.md)：先比较磁盘原文，再把旧内容存入本地历史，然后写入。磁盘已被他人修改时不覆盖，把草稿存为冲突版本。
- 本地历史每个附件最多保留 50 份保存前版本和 50 份冲突草稿，只存在本机，可以丢失，不能作为唯一的发布记录。
- 同步的发布记录必须有上限内的增长方式：高频人工自动保存不能每次都产生一条永久记录。幻灯片的本地保存会替代**同一标签会话**上一次写入的头修订，但以下修订保留：历史中的第一个修订、带 `feedbackIds` 的修订、被审阅线程（含本账户私有草稿）作为 `baseRevision` 引用的修订，以及其他会话、Agent、主题绑定或恢复历史产生的修订。持有已被替代修订 ID 的客户端，读取时得到 `REVISION_NOT_FOUND`，写入时得到 `WRITE_CONFLICT`。
- 幻灯片最多保留 200 个修订文件。达到上限时，任何发布路径都会先回收约 20 个：先删除不在当前链上的文件，再删除链上最旧的部分。被审阅线程引用或带 `feedbackIds` 的修订保留为可按 ID 读取的独立文件，但不再出现在历史列表中；头修订和新修订的父修订不会被删除。链被截断时，先写入同步的 `revisions/history-start.json`，指明最旧的保留修订，然后才删除更早的父修订。历史遍历到该修订即停止；没有这个标记时，缺失的父修订仍然视为包下载不完整。读取审阅数据失败时不回收，按原逻辑报告已达上限。旧版插件仍能打开和保存截断后的演示稿，但无法列出其历史。图片按内容寻址存放，被替代或回收的修订单独引用的图片不会立即删除，打开中的编辑器撤销时仍可按哈希读回。只有在一次保存会超过 120 MiB 图片配额时，才删除不被任何现存修订文件（含本次将退役的修订和正在写入的修订）引用的图片；任一修订文件不可读时不删除。见 [架构评估 AA-01](reviews/2026-12-12-artifacts-architecture-review.md)。

## 决策记录：白板继续使用 chrome 特权 iframe（2026-12-12）

**状态**：已采纳，并写明了重新评估的条件。来源：[架构评估 AA-03](reviews/2026-12-12-artifacts-architecture-review.md)。

**背景**：幻灯片 iframe 使用 `sandbox="allow-scripts"`、CSP 和一次性 `MessageChannel`，iframe 内的代码拿不到 chrome 权限。白板 iframe 加载 `chrome://…/content/whiteboard/index.html`，没有 sandbox 属性，页面也没有 CSP。白板里一旦出现脚本注入，代码就以 chrome 权限运行，这是 PRD 列出的安全红线。

**决定**：白板暂时继续使用特权 iframe。以下功能要求宿主能直接访问同源的 iframe 文档，沙箱 iframe 的不透明源做不到：

- 宿主在 `ready` 握手后，直接在 `iframe.contentDocument` 上绑定拖放监听，读取 Zotero 原生拖放类型 `zotero/item` 和 `zotero/annotation`（见 [native-drop.ts](../src/modules/whiteboard/native-drop.ts)），以及 Reader 中未保存的 PDF 选区。
- Gecko 在不可编辑的 chrome 文档上禁用默认粘贴命令。宿主在 iframe 文档上安装粘贴命令控制器，转交给原生控制器，以保留受信任的剪贴板事件和自定义 MIME 解码（见上文 Academic source workflow）。

**现有补偿措施**：

- 消息：宿主只接受来源窗口为本 iframe、通道为本次挂载随机生成、且符合版本信封的消息（`readWhiteboardToParentMessageEvent`）。每类消息的载荷在协议边界逐字段校验，Zotero 对象和本地整数 ID 都不进入 iframe。
- 渲染：Markdown 卡片使用 `markdown-it` 的 `html: false`，链接只允许 `http(s):` 和 `mailto:`。学术卡片只通过 `mountRenderedMarkdown` 挂载渲染器输出，不透传原始 HTML。
- 数据：所有 Zotero 数据访问、文件写入和源链校验都在宿主一侧完成，iframe 只拿到快照和可移植的原生键。
- 构建：`test/iframe-bundle-isolation.test.ts` 保证白板产物中没有宿主运行时代码，因此 iframe 不会通过宿主模块获得 Zotero 能力。

**已知不足**：`mountRenderedMarkdown` 本身不做清理，安全依赖上游渲染器的配置。白板页面没有 CSP，无法作为第二道防线。

**重新评估的条件**，满足任一项即应重新评估：

1. Zotero 或 Gecko 提供在沙箱 iframe 中接收原生拖放类型、受信任粘贴事件的方式，或者这两项可以改由宿主读取后，通过消息转发而不丢失信息。
2. 白板需要渲染不受信任的富文本或 HTML，例如网页快照或第三方插件内容。
3. 出现一个白板脚本注入漏洞。

**下一步候选**（需要在真实 Zotero 中验证，暂未实施）：在白板页面加入只允许本包脚本和样式的 CSP。先确认 Gecko 对 chrome 文档中的 `<meta http-equiv>` CSP 是否生效，并确认它不影响 React、xyflow 的内联样式和 `data:` 图片。

## JSON 幻灯片

演示文稿父条目下的导入附件保存当前幻灯片，历史修订通过内容摘要引用同附件的图片。Zotero 标签页通过独立的 `packages/slides` iframe 展示和编辑幻灯片。宿主与 iframe 为每个会话建立专属消息通道，按当前修订提交内容、共享图片和读取审阅。批注按页、块标识和可选的画布坐标定位。磁盘写入、审阅草稿与已提交消息沿用附件写入队列、文库权限和本机私有存储约定。文件格式、白板入口、PDF 导出与修订接口见[幻灯片说明](slides-api.md)。

普通阅读、全屏演示、演讲者视图、设置预览、PDF 与 PNG 共用 1280 × 720 的页面渲染器和离线数学字体。阅读器缩放整张页面。导出服务在 Zotero 的独立浏览器内等待字体和图片就绪，检查同一页面是否溢出，按页生成矢量 PDF 或 2 倍分辨率的 PNG。

标签页独立持有临时试看主题。演示稿附件保存绑定主题的 CSS 快照，修订、历史恢复与离线包沿用该快照。本机偏好保存预设库及默认选择，跟随默认的标签页订阅偏好变更。受控 CSS 编译器限定可用变量和装饰规则，设置预览、阅读和打印共用其输出。

## Markdown 审阅与协作

Markdown 文件保存正文。宿主按正文修订和文本范围定位审阅，分开保存本机草稿与已提交的审阅。人工模式将 Agent 改动保存为候选；自动模式使用检查点与提交日志。文本提交、关联图片和日志的恢复共享附件写入队列。详见[Markdown 接口](markdown-api.md)。

## Agent 接口与本机 MCP

插件的 `api.version = 7`。客户端通过 `capabilities.get()` 查询支持的操作、格式和限制，用 `sync.finishBatch(itemIDs)` 为有待上传文件的批次请求一次 Zotero 同步。

Scholar Sketch 主设置窗口的 [MCP 页面](../src/modules/mcp/prefs.ts)直接管理本机连接。授权、撤销、轮换凭据和文件导入目录变更立即生效，关闭设置时丢弃草稿不会回滚这些操作。

宿主在 Zotero 的本机 HTTP 服务上注册 MCP 端点，每次请求独立鉴权，按授权的文库、目标和操作范围调用领域接口。已激活连接的审阅回执分别保存在本机。详见[本机 MCP](research-mcp.md)。

## 决策记录：产物访问与 Agent 调度分开（2026-12-26）

**现状。** 外部客户端可以独立发起任务，通过本机 MCP 编辑产物。Sketch 已将产物标识与 Zotero 授权拆开。[任务模块](../src/modules/agent-runner/host.ts)还可以从 Zotero 启动本机 Pi 或 Oh My Pi（OMP）。仅在打开任务面板时查找程序，用户点击开始后才创建进程。未安装本机 Agent 时，人工编辑和原有 MCP 连接仍可独立工作。

### 产物由 Sketch 管理

- [产物标识](../src/modules/research-package/target.ts)只描述类型、个人库或群组库、条目键，以及它们与 `scholar-sketch://` URI 的转换。URI 在授权连接的文库上下文中解析。个人库 URI 中的 `user` 不包含账号身份，切换账号后须重新确认目标。跨进程引用产物无需传递 Zotero 对象、本机条目编号或附件路径。
- [宿主授权](../src/modules/mcp/target-access.ts)负责识别支持的条目、父子关系和授权覆盖范围。[MCP 分发](../src/modules/mcp/dispatch.ts)按请求检查操作权限和目标。持有 URI 不授予访问权。PDF 选区可作为带原文位置的输入，不能由此推断客户端有权读取整份 PDF。
- 预览、审阅、冲突处理和保存继续复用各文档的现有入口。外部项目引用文档时保留连接上下文、URI 和基准修订号。新建笔记或幻灯片时只指定父容器 URI，容器没有正文修订。创建成功后改用返回的文档 URI 和修订号。人工修改后，客户端需重新读取并核对差异，避免两个项目各自维护一份可写正文。

### 调度模块负责一次运行

- **窗口与任务。** [调度器](../src/modules/agent-runner/runner.ts)为每个宿主窗口管理一项运行。面板订阅进度，可以关闭后重开。停止仅取消本次任务，待进程退出和清理结束才确认停止。关闭宿主窗口、卸载插件或撤销对应授权也会取消任务。停止不会回滚已经提交的修改。
- **文档与权限。** [产物工具](../src/modules/agent-runner/artifacts.ts)将一次任务限制在一个授权文档，默认只读。授权由宿主管理，沿用 MCP 的权限校验和提交入口，无需启动 HTTP 客户端。启动时确定源窗口、目标、已保存修订和可用选区。任务内只有成功提交能推进基准修订，切换标签页不会改变目标。宿主在工具结果中区分建议和落盘，文档中的预览与光标继续由[编辑活动](../src/modules/agent-edit-activity.ts)管理。
- **执行器。** [AgentExecutor](../src/modules/agent-runner/types.ts)接收指令、受限工具及调用回调、流式输出回调和取消信号。可执行文件路径和运行中补充指令均为可选能力。[命令行宿主](../src/modules/agent-runner/cli-host.ts)分别保存程序路径，负责子进程和临时目录。[RPC 公共逻辑](../src/modules/agent-runner/rpc.ts)处理消息流、工具调用和中止。[Pi](../src/modules/agent-runner/pi.ts) 通过临时扩展注册工具，[OMP](../src/modules/agent-runner/omp.ts) 通过 `set_host_tools` 注册工具，各自识别任务结束事件。工具不接受文档 URI、授权标识、修订号、工作目录或来源身份覆盖。
- **隔离范围。** 发送指令前核对已启用的工具。OMP 使用临时主目录和进程级配置关闭原生工具发现、项目 MCP 与记忆，保留模型和账号配置目录。只向模型暴露单文档读、预览及获准的提交操作。子进程按本机用户权限运行，须使用可信的本机程序。每次启动使用独立会话，结束后清理临时目录，插件不保存会话历史。

### Scholar Agent 接入顺序（待联调）

优先验证 Scholar Agent 的本机后端作为 MCP 客户端读取指定产物，再验证显式授权下的预览与提交。这条路径无需 Sketch 启动 Scholar Agent。联调时区分后端直接调用和向外部 CLI 共享工具，后者会筛选明确声明只读的 MCP 工具。当前 Sketch 工具目录未声明 `readOnlyHint`，须逐项核实只读语义，写入操作单独授权。

如果以后需要从 Sketch 给 Scholar Agent 派任务，再由适配器连接其任务接口。会话历史、模型选择和执行器生命周期仍由 Scholar Agent 管理。两个项目各自发布，不相互导入源码，也不共用数据库。
