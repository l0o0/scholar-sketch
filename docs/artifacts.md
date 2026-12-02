# Agent 研究产物

## 在 Zotero 中试用

1. 在 Scholar Sketch 创建菜单中选择「导入产物包…」，选取[示例目录](../examples/artifacts/study-comparison)中的 `artifact.json`。请将同目录的 `assets/` 和 `files/` 一起保留。导入后可从 Zotero 条目树双击附件，或从创建菜单的「最近保存的产物」打开。
2. 在示例表格中输入 `120` 筛选记录，点击列名排序。行尾的「+」把意见绑定到该行。保存草稿后可以继续编辑，点击「提交反馈」后 Agent 才能读取。研究者可以定位已有意见、查看回复并将其标为已解决。
3. 在白板中添加库中已有的产物，或从白板导入产物包。打开卡片查看完整报告，使用「返回画布」继续整理。移除卡片只移除这张白板上的引用。另一张白板仍可引用同一份报告。
4. 在阅读器中选择历史修订。阅读期间有新修订时，可以读完当前版本再切换。「导出产物包…」会将当前查看的修订、来源和资源写入所选目录下的新文件夹，可再次导入为一份独立产物。普通产物包不包含私密草稿。
5. 在审阅侧栏点击「导出反馈…」，可将当前修订已提交的意见、问题、回复和解决状态保存到单独的 JSON 文件。切换修订即可导出其他版本的反馈。

## 容量实测

在 macOS、Zotero 11.0-beta.6 的隔离资料中，使用 `pnpm run start` 加载开发版，创建一张 2 列、2,000 行的报告表，随后打开报告、筛选末行，再通过 `putAsset` 暂存一个 15 MiB 二进制文件。一次本机采样中，创建用时 33 ms，打开至表格行挂载用时 29 ms，筛选用时 4 ms，暂存文件用时 154 ms。其他设备、表格宽度及附件同步耗时需分别测量。

## 对接 Agent

接口位于初始化完成后的 `Zotero.ScholarSketch.api`，聚合版本为 4。Zotero 插件或已安装的进程内桥接工具可以调用。独立程序也可直接生成开放目录包，由研究者导入。支持的媒体类型、报告组件、锚点和当前大小上限可通过 `await api.capabilities.get()` 获取。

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
