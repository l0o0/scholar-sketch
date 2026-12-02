# Agent 研究产物

从外部程序创建报告、订阅反馈及提交修订，见[本机 MCP 连接](research-mcp.md)。

## 在 Zotero 中试用

1. 在 Scholar Sketch 创建菜单中选择「导入产物包…」，选取[示例目录](../examples/artifacts/study-comparison)中的 `artifact.json`。请将同目录的 `assets/` 和 `files/` 一起保留。导入后可从 Zotero 条目树双击附件，或从创建菜单的「最近保存的产物」打开。
2. 在示例表格中输入 `120` 筛选记录，点击列名排序。行尾的「+」把意见绑定到该行。保存草稿后可以继续编辑，点击「提交反馈」后 Agent 才能读取。研究者可以定位已有意见、查看回复并将其标为已解决。
3. 在白板中添加库中已有的产物，或从白板导入产物包。打开卡片查看完整报告，使用「返回画布」继续整理。移除卡片只移除这张白板上的引用。另一张白板仍可引用同一份报告。
4. 在阅读器中选择历史修订。阅读期间有新修订时，可以读完当前版本再切换。「导出产物包…」会将当前查看的修订、来源和资源写入所选目录下的新文件夹，可再次导入为一份独立产物。普通产物包不包含私密草稿。
5. 在审阅侧栏点击「导出反馈…」，可将当前修订已提交的意见、问题、回复和解决状态保存到单独的 JSON 文件。切换修订即可导出其他版本的反馈。

### 整理历史修订

在产物阅读器的修订选择器旁点击「清理修订历史…」，勾选希望整理的版本，然后预览。预览列出能释放的字节及需要保留的版本。可编辑文库中的研究者确认后，释放的空间会体现在这个 Zotero 附件的下一次同步中。相同图片或数据被多个版本引用时，只保存一份，最后一个引用仍存在时会保留该文件。

清理会保留白板固定卡、已提交意见及本机草稿引用的版本。打开的白板中仍可通过撤销或重做恢复的固定卡，也会保留对应修订。请先让其他设备同步，特别是群组中的其他成员。清理会在操作设备上保留恢复副本，可在同一窗口恢复到原产物，旧卡片继续使用原来的修订 ID。其他设备上的私有草稿和未同步改动只有该设备可以看到。

## 容量实测

在 macOS、Zotero 11.0-beta.6 的隔离资料中，使用 `pnpm run start` 加载开发版，创建一张 2 列、2,000 行的报告表，随后打开报告、筛选末行，再通过 `putAsset` 暂存一个 15 MiB 二进制文件。一次本机采样中，创建用时 33 ms，打开至表格行挂载用时 29 ms，筛选用时 4 ms，暂存文件用时 154 ms。其他设备、表格宽度及附件同步耗时需分别测量。

在同一版本的 Zotero 测试实例中，另一项实测创建了 20 个修订，包含跨修订共用的 PNG 和旧版专用的 CSV。界面默认勾选最近 10 个版本以外的修订。其中两个旧版因白板固定或反馈受到保护，确认后保留 12 个修订。附件目录从 43,625 字节降到 10,772 字节，预览用时 24 ms，确认到界面刷新用时 58 ms。本机恢复副本单独占用磁盘，不计入上述附件目录大小。

## 对接 Agent

接口位于初始化完成后的 `Zotero.ScholarSketch.api`，聚合版本见 `api.version`。Zotero 插件或已安装的进程内桥接工具可以调用。独立程序也可直接生成开放目录包，由研究者导入。支持的媒体类型、报告组件、锚点和当前大小上限可通过 `await api.capabilities.get()` 获取。

[可执行的分步示例](../examples/artifacts/workflow.js)演示如何创建报告、放入画布、读取提交的反馈和回写新修订。来源字段 `agent`、`sessionId`、`at` 由调用方提供，`model` 可选。保留创建时返回的 `ref` 以供下次会话使用。

```js
const api = Zotero.ScholarSketch.api;
const report = await api.artifacts.create({
  title: "Protocol comparison",
  kind: "report",
  source: {
    agent: "Research assistant",
    sessionId: "protocol-comparison-01",
    at: "2026-12-01T00:00:00Z",
  },
  idempotencyKey: "protocol-comparison-01:create",
  content: {
    blocks: [
      {
        id: "summary",
        type: "markdown",
        markdown: "Three protocols compared.",
      },
    ],
  },
});
```

| 操作                                                                                                                                                       | 行为                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `artifacts.list({ libraryID? })`、`artifacts.get(ref)`                                                                                                     | 查询摘要、当前修订和未解决的已提交反馈数量。                                                                     |
| `artifacts.getRevision(ref, revisionId?)`、`listRevisions(ref)`                                                                                            | 读取不可变的内容、资源清单和作者来源。                                                                           |
| `artifacts.putAsset(ref, { mimeType, filename?, base64 })`、`getAsset(ref, assetId, revisionId?)`                                                          | 暂存新资源，或按资源 ID 读取字节。资源通过新修订发布。                                                           |
| `artifacts.addRevision(ref, { expectedRevision, content, source, assets?, assetIds? })`                                                                    | 基于明确的版本提交内容。收到 `WRITE_CONFLICT` 时重新读取当前内容与反馈并合并。                                   |
| `artifacts.feedback.list(ref)`、`reply(ref, feedbackId, { expectedRevision, message, source, suggestedRevision? })`                                        | 查询已提交的反馈并逐条回应。回复可关联修订，解决状态由研究者控制。                                               |
| `canvas.listTargets({ libraryID? })`、`canvas.addArtifacts(canvasItemID, [{ target: ref, revisionId? }], { idempotencyKey, frameId?, expectedRevision? })` | 查找画布及分组，将一批产物放入指定画布。传入修订 ID 可固定版本。创建和放置分别使用幂等键，放置失败时可单独重试。 |
| `canvas.getCardSelection(canvasItemID)`、`canvas.listQuestions(canvasItemID)`                                                                              | 读取指定画布的选卡上下文和问题，可在放置回答时用 `answerTo` 关联问题。                                           |

`kind: "report"` 接受 Markdown、Mermaid、位图和表格块。表格的列、行和内容块都有稳定 ID，修改显示文字时应保留这些 ID。`kind: "image"` 可查看放大并选择区域批注。`kind: "file"` 可附带原始数据。网页、脚本及外部 SVG 只作为文件保存和导出。

## 目录包与存储

开放目录包的清单包含 `schemaVersion: 1`、`title`、`kind`、`source`、`content` 与可选的 `assets` 数组。每项资源声明 `id`、`mimeType`、相对 `path` 及可选的 `filename` 和 `sha256`。资源路径形如 `assets/figure.png` 或 `files/observations.csv`。导出的清单包含校验和。导入会在创建 Zotero 条目前验证资源和内容。

导入后的权威副本在 Zotero 的导入附件内。主清单记录修订指针，`revisions/` 保存各修订，`review/` 保存审阅记录，`assets/` 和 `files/` 保存按内容去重的资源。它们随 Zotero 的附件同步。未提交草稿（包括追加意见）、创建幂等记录、尚未发布的资源与恢复历史位于本机插件数据目录。群组报告中的个人文库来源保留文字快照。向另一账号发送产物包时，个人文库来源将相对于导入者的个人文库解释。不同设备读取产物需要该设备已经下载完整附件。

### 附件跨资料验收

2026-12-02 在 macOS 的 Zotero 11.0-beta.6+c672babc8 用 `pnpm run start` 分别启动 A、B 两份隔离资料。A 创建含两次修订和一条表格行反馈的报告，打开旧白板触发资源迁移，再把报告放进白板。样本包括附件卡与便签共用的 PNG 和 CSV，以及迁移为同一父条目下独立附件的 PDF。

| 路径                                  | 元数据如何到达 B                                                                                       | 文件如何到达 B 和返回 A                                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 个人文库 WebDAV（`a75deb1`）          | A 导出父条目和三个附件的 Zotero JSON，B 通过 `Sync.Data.Local.processObjectsFromJSON` 写入空库。       | 原生 WebDAV 客户端向本机 HTTP 服务写入和下载 `.prop`、`.zip`。B 回复反馈后更新 ZIP，A 冷启动后收到回复。                                                                          |
| 群组 Zotero File Storage（`a75deb1`） | A 通过原生数据引擎提交四个对象，B 用原生 API 客户端下载并写入空群组。回环服务模拟群组 API 与对象存储。 | 原生客户端请求上传授权、传输文件并登记。下载经 HTTP 302 跳转到对象。报告和白板使用 ZIP，单文件 PDF 按原样传输。B 的反馈变更进入原生上传队列，A 收到新版元数据后进入强制下载队列。 |

复核时，接收端应从空的附件存储开始。按相对路径核对各文件 SHA-256，并对传输中的 ZIP 检查 CRC。这两条路径的 10 个文件均一致，包括白板主文件和两个共享资源、报告清单及五个附属文件、独立 PDF。B 打开白板和报告时能看到附件图和便签图片，并能读取两份报告修订及原表格行反馈。B 仅回复反馈后，报告清单内容保持原样，A 冷启动下载后的六个报告文件与 B 完全一致。

复核群组引用时，让 B 先创建另一个群组和若干测试条目以错开本地编号。本次同一群组在 A/B 的本地库 ID 分别为 2 和 3，白板为 5 和 46，报告为 4 和 44，PDF 为 6 和 45。白板上的群组 ID、附件 key 和修订指针均解析到接收端对应内容，原生 PDF 阅读器打开了迁移的 PDF，全文接口读到一页文字。此轮覆盖同一台机器上的两个独立资料。真实账号经 Zotero 官方服务跨机器同步、配额与访问控制仍待单独实测。
