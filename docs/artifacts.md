# 图片与文件

需要在 Zotero 标签页里编辑和放映多页内容时，创建[演示文稿](slides-api.md)。图片、图表截图和数据文件可以作为独立附件保存，在白板上重复引用。[本机 MCP](research-mcp.md) 支持 Agent 创建和更新这些附件。

## 导入与查看

1. 在 Scholar Sketch 创建菜单选择「导入产物包…」，选取[示例目录](../examples/artifacts/study-comparison)中的 `artifact.json`。下载示例时请同时保留 `assets/` 和 `files/`。
2. 在 Zotero 条目树双击附件。示例展示三个研究方案的样本量，可以放大图片，框选区域并提交反馈。文件支持附件级反馈。
3. 在白板中添加库里的附件，或者从白板导入产物包。卡片默认跟随最新修订，也可以固定版本。打开附件后，可用「返回画布」回到原处。
4. 在「更多操作」中导出所选修订的产物包。审阅面板中的「导出反馈…」可单独导出已提交的意见、问题和回复。

### 查看 Agent 的修改

Agent 调用 `artifacts.previewRevision(ref, { expectedRevision, source, sequence, text })` 或 MCP 的 `artifact_preview` 时，打开的附件会显示临时草稿。序号在同一会话和基准修订下递增，每次传入完整预览，最多 16,384 个 UTF-16 代码单元。发送下一序号和 `text: null` 可撤回；撤回或提交失败后，继续递增序号。空闲两分钟后预览消失。只有成功调用修订提交接口才会写入附件。

### 使用旧版创建新修订

在阅读器选择旧修订，打开「更多操作」，点「恢复为新修订…」并确认，就能把该版正文和资源发布为最新版。现有修订及反馈会保留。期间若已有更新，先检查最新修订再重试。此操作由阅读器中的研究者确认，发布的新修订记为人类操作；插件 API 的写入继续使用 `artifacts.addRevision`，调用方提供自己的来源字段。

### 整理历史修订

在产物阅读器的「更多操作」中点击「清理修订历史…」，勾选希望整理的版本，然后预览。预览列出能释放的字节及需要保留的版本。可编辑文库中的研究者确认后，释放的空间会体现在这个 Zotero 附件的下一次同步中。相同图片或数据被多个版本引用时，只保存一份，最后一个引用仍存在时会保留该文件。

清理会保留白板固定卡、已提交意见及本机草稿引用的版本。打开的白板中仍可通过撤销或重做恢复的固定卡，也会保留对应修订。请先让其他设备同步，特别是群组中的其他成员。清理会在操作设备上保留恢复副本，可在同一窗口恢复到原产物，旧卡片继续使用原来的修订 ID。其他设备上的私有草稿和未同步改动只有该设备可以看到。若文件清理或上传登记未完成，重新打开清理窗口可继续处理。恢复一版后，其余版本仍可分别恢复。

## 对接 Agent

`Zotero.ScholarSketch.api.artifacts.version` 为 2，目录包格式仍为 1。

[分步示例](../examples/artifacts/workflow.js)演示创建图片、放入白板、读取反馈和更新图注。文件使用 `kind: "file"`。两种格式的 `content.assetId` 指向主资源，`content.caption` 可选。支持的媒体类型与大小限制可以通过 `Zotero.ScholarSketch.api.capabilities.get()` 查询。

| 操作                                                                                                                                                       | 行为                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `artifacts.list({ libraryID? })`、`artifacts.get(ref)`                                                                                                     | 查询摘要、当前修订和未解决的已提交反馈数量。                                                                     |
| `artifacts.getRevision(ref, revisionId?)`、`listRevisions(ref)`                                                                                            | 读取不可变的内容、资源清单和作者来源。                                                                           |
| `artifacts.putAsset(ref, { mimeType, filename?, base64 })`、`getAsset(ref, assetId, revisionId?)`                                                          | 暂存新资源，或按资源 ID 读取字节。资源通过新修订发布。再次暂存资源时会清除该产物中闲置超过 7 天的暂存资源。      |
| `artifacts.addRevision(ref, { expectedRevision, content, source, assets?, assetIds? })`                                                                    | 基于明确的版本提交内容。收到 `WRITE_CONFLICT` 时重新读取当前内容与反馈并合并。                                   |
| `artifacts.feedback.list(ref)`、`reply(ref, feedbackId, { expectedRevision, message, source, suggestedRevision? })`                                        | 查询已提交的反馈并逐条回应。回复可关联修订，解决状态由研究者控制。                                               |
| `canvas.listTargets({ libraryID? })`、`canvas.addArtifacts(canvasItemID, [{ target: ref, revisionId? }], { idempotencyKey, frameId?, expectedRevision? })` | 查找画布及分组，将一批产物放入指定画布。传入修订 ID 可固定版本。创建和放置分别使用幂等键，放置失败时可单独重试。 |
| `canvas.getCardSelection(canvasItemID)`、`canvas.listQuestions(canvasItemID)`                                                                              | 读取指定画布的选卡上下文和问题，可在放置回答时用 `answerTo` 关联问题。                                           |

在审阅面板中展开「会话」，可以按工具和会话 ID 查看修订、已提交的意见与回复，并复制会话 ID。产物挂在可编辑的文献条目下时，可以选择外部会话文件，作为同一条目下的普通附件保存。群组文库会先提示该文件将随附件同步共享。审阅历史可另存本机副本，阅读器顶部可查看同步状态并请求提前同步。

## 目录包与存储

开放目录包的清单包含 `schemaVersion: 1`、`title`、`kind`、`source`、`content` 与可选的 `assets` 数组。每项资源声明 `id`、`mimeType`、相对 `path` 及可选的 `filename` 和 `sha256`。资源路径形如 `assets/figure.png` 或 `files/observations.csv`。导出的清单包含校验和。导入会在创建 Zotero 条目前验证资源和内容。

导入后的权威副本在 Zotero 的导入附件内。主清单记录修订指针，`revisions/` 保存各修订，`review/` 保存审阅记录，`assets/` 和 `files/` 保存按内容去重的资源。它们随 Zotero 的附件同步。未提交草稿（包括追加意见）、创建幂等记录、尚未发布的资源与恢复历史位于本机插件数据目录。不同设备读取产物需要该设备已经下载完整附件。
