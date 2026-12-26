# 用本机 MCP 客户端协作

在 Zotero 设置的 Scholar Sketch 面板打开「本机 MCP 连接」。为每个客户端创建一份授权，选择允许访问的稿件、演示稿或白板。选择受支持的父条目时，也授权其现有及以后创建的受支持附件。每份授权默认可以读取，审阅或修改需要勾选相应权限。

复制该连接的 HTTP 配置到客户端的**用户级配置**。设置页提供通用 JSON 和 Codex TOML 两种格式，后者可粘贴到 `~/.codex/config.toml`。客户端需要支持 MCP `2026-07-28` Streamable HTTP。URL 使用 Zotero 当前实际监听的端口，通常为 `http://127.0.0.1:23119/scholar-sketch/mcp`。Zotero 须开启本机 HTTP 服务。每个配置名包含授权 ID，可在同一客户端使用多份授权。

HTTP MCP 需要 Zotero 10 或更高版本。宿主验收以最新稳定版为准。更改 Zotero 的监听端口并重启本机 HTTP 服务后，在插件设置页重新复制客户端配置。

**客户端兼容性。** 已实测官方 Go SDK 1.9.0 和 Python SDK 2.3.0。Codex CLI 0.142.2 能解析设置页生成的 TOML，但其 MCP 库最高支持 `2025-11-25`。使用 Codex 时需选择支持 `2026-07-28` 的客户端版本。[Codex 0.142.2 依赖](https://github.com/openai/codex/blob/rust-v0.142.2/codex-rs/Cargo.lock#L10824) · [该依赖支持的协议版本](https://github.com/modelcontextprotocol/rust-sdk/blob/rmcp-v1.7.0/crates/rmcp/src/model.rs#L146)

## 安装与更新 Agent Skill

插件内置 HTTP MCP 服务和一份 [`scholar-sketch` Skill](../skills/scholar-sketch/SKILL.md)。MCP 负责授权和读写，Skill 告诉 Agent 如何审阅稿件、整理白板证据、编辑幻灯片和展示草稿。两者分别配置，单独复制 Skill 不会获得文库访问权限。

- **从插件安装**。进入 Zotero 设置 → Scholar Sketch → 本机 MCP 连接，点击「复制 Agent Skill」。在客户端的技能目录下新建 `scholar-sketch/SKILL.md`，将剪贴板内容保存为 UTF-8 纯文本。重新加载客户端的技能列表。
- **从仓库安装**。将 [`skills/scholar-sketch/`](../skills/scholar-sketch/) 整个目录复制到客户端的技能目录。要与已安装的插件版本一致，可从对应版本的 Git 标签取文件。使用开发版时，从同一提交取文件。
- **更新**。升级插件会更新设置页可复制的内容。已复制到客户端的文件由用户管理，保留本地定制后，更新原位置的文件并重新加载。不要同时保留多个同名副本。只更新 Skill 无需重建 MCP 授权。

可以先请 Agent 列出当前连接获准访问的文件，再让它预览一处修改并撤回，检查编辑器里的草稿是否消失、正文是否保持不变。只读授权只能验证读取。

## 批注与写入

1. 用 `resources/list` 选择授权目标，`tools/list` 查看本连接可用的操作。用 `research_read` 显式读取整份文稿或演示稿，`resources/read` 读取审阅或容器摘要。
2. 在任务开始、恢复和提交反馈相关修改前，按目标调用 `feedback_list`。休眠期间新增意见将留到下次拉取。沿用上次完整读取的 `sinceRevision`，跟随 `nextCursor` 读完所有页。翻页期间目标变化时，从原基线重新拉取。
3. 具备审阅权限的连接用 `feedback_ack` 确认收到已提交的人类意见，再保存新的 `feedbackRevision`。每条回执由 `threadId`、`messageId` 和 `publicationId` 标识。是否认领、修改、回复由各 Agent 决定。只读连接可以直接保存读完的版本。研究者可在已激活的审阅连接都确认收到后关闭线程。服务关闭或尚未激活的授权不会阻塞关闭。
4. 写入时用正文或演示稿的 `revision` 作为 `expectedRevision`。Markdown 返回 `kind: "suggestion"` 时，建议已送达，正文仍待审阅。若写入回包丢失，先读回目标确认结果，正文未变也不能据此重复提交建议。
5. 完成后可用 `research_finish_batch` 为已修改的 Markdown 和幻灯片附件申请原生同步，遵从 Zotero 的自动同步设置。白板由 `canvas_edit` 处理保存和同步登记。

## 看 Agent 编辑

在 **Scholar Sketch 设置 → Agent 光标** 中选择或输入状态栏里的名称（`source.agent`），点选图标后点「完成」。名称忽略大小写和首尾空格。共用连接的 Agent 用不同名称就能分别设置。图标只标记草稿或操作目标，不影响系统鼠标。选择「隐藏」仍可查看进度，「恢复默认」只重置当前名称。自定义选择保存在本机。

Agent 可以在正式提交前连续发送草稿。打开文档就能看到最近一次预览。

- **Markdown** 用下划线标出草稿中的新增文字，用删除线标出原文中被替换或删除的文字。只读预览遇到格式复杂、无法准确定位的原文时，只标出所在段落。连续改稿时，光标跟随最近改动的位置。
- **白板** 用虚线框标出待修改的卡片，当前目标的边框会短暂亮起。
- **幻灯片** 标出正在编辑的内容块，开启「跟随 Agent」可自动切到相应页面。

系统开启「减少动态效果」后，仍能看到改动标记，光标直接切换位置。

调用方使用 `markdown_preview` 或 `slides_preview`，需要目标文档的写入授权。一次预览针对一个文字范围、一页或一个内容块，每次发送该处的完整草稿。两分钟内没有后续更新，预览会自动消失。预览不进入文件或修订历史；正式变更分别通过 `markdown_edit` 和 `slides_update` 提交。只调用正式提交工具的客户端不会显示中间草稿。

在第一段草稿出现前，Agent 可以调用 `research_status`，传入 `uri`、`source`、递增的 `sequence` 和 `state`。例如在 `working` 时传入 `title: "梳理第 2 页证据"` 和 `progress: 25`。从零创建时先在演示或手稿父条目上报步骤，选中父条目即可查看。创建完成后改用返回的附件 URI。Markdown、幻灯片和白板预览也可附带 `stepTitle` 与 `progress`。同一文档、连接、会话中的状态与草稿共用序号，即使提交、撤回或失败，下一次也继续递增。可选 CLI 挂钩通过 `advisory: true` 使用独立的状态序号，优先显示同一授权发起的正式编辑。

需要研究者决定时，先用 `research_question` 提交问题，再上报 `blocked`、`kind: "question"` 及相同目标。等待授权或登录时使用 `permission` 或 `auth`。提交成功显示完成，失败显示异常；也可主动上报 `done` 或 `error` 并附简短摘要。终态保留约 15 秒，可手动关闭。工作和等待状态在最后一次更新的两分钟后过期，撤销授权会立即清除状态。

点击演示稿活动栏中的页码，可跳到 Agent 正在处理的页面。要持续查看后续操作，点击「跟随 Agent」。开始本地编辑、选择或拖动时会停止跟随。白板暂停预览也会停止跟随，恢复预览后可手动重新开启。演示稿用蓝色标出预览，保存后用绿色短暂标出改动。Markdown 在 Agent 主笔模式下短暂高亮正式修改，在人主笔模式下将修改放入审阅建议。

白板可用 `research_read({uri, canvasOffset: 0})` 查看卡片和连线 ID、位置及文字摘要，后续用同一修订和返回的 `nextCanvasOffset` 继续读取。Agent 可以先用 `canvas_preview` 显示虚线轮廓和新增或修改的笔记摘要，再用 `canvas_edit` 提交。打开的白板通过编辑器保存，一次撤销可收回整批修改；关闭的白板先核对磁盘修订再写入。[白板操作与参数](canvas-api.md#mcp-editing-and-live-previews)

允许使用客户端挂钩时，可让 Codex 或 Claude Code 在工具执行、等待许可和轮次结束时自动上报状态。示例在独立进程中发送请求，使用当前连接显式授权的文档。[客户端 Hook 配置与示例](../examples/mcp/README.md)

## 从研究问题到演示稿

白板上已有问题卡时，可以在同一批次添加证据、观点和连线。新笔记省略 `x` 和 `y` 即可自动排列。只有材料明确支持或反驳某个观点时才填写 `relation` 的 `supports` 或 `contradicts`。普通关联可用 `related`。在白板空白处右键选择「从白板提纲创建幻灯片…」，即可把连线完整的简短双证据对照转为一页可编辑的幻灯片。

Agent 通过 `slides_create`、`slides_preview` 和 `slides_update` 提交完整页面时，可以把 `layout` 设为 `"auto"`。系统按内容选择一次版式，保存后可手动调整。只改文字时优先使用单块补丁。整页替换要带回仍需保留的讲者备注、内容块和原有 ID。

## 工作目录与文件

在连接中选择允许读取的工作目录。将工具支持的 `assets[].path` 指向目录中的绝对路径，或用 `base64` 提交字节。宿主为目标创建副本，工作目录中的原文件保留。请使用可见的输出目录（如 `~/Documents/Research/out`），隐藏目录不接受导入。使用 `research_capabilities` 返回值中的 `mcp.workspaceFileImport` 确认路径导入是否可用。macOS 和 Linux 提供本机路径读取，Windows 及无共享目录的远程客户端使用 base64。

添加工作目录时，插件会先尝试列出其内容。若 macOS 拒绝读取「文稿」或外接磁盘，请到「系统设置 → 隐私与安全性 → 文件与文件夹」检查 Zotero 的访问权限，再重新选择目录。

例如给同一张 PNG 指定 `id: "fig-1"`，演示稿图片块可使用默认路径 `assets/fig-1.png`，文稿候选正文使用 `![图](review/fig-1)`。待审图片在接受建议后才进入文稿的正式资源目录。位图导入会校验文件头。文件类型、数量及总量受目标格式限制。单文件上限为 15 MiB，单个修订内的总上限为 60 MiB。HTTP 请求的整体预算是 24 MiB，base64 编码后的正文也计入预算。

## 从旧版连接迁移

将旧的 Node 命令配置替换为设置页复制出的 HTTP 配置。首次成功请求后，该连接激活。迁移保留原授权 ID 和审阅回执；已移除的产物类型不再提供访问，其余授权范围保持原样，只清理可确认属于这份授权的旧配置文件。旧明文凭据缺失时，可在设置里轮换该连接的凭据，再更新客户端的用户级配置。轮换会使旧凭据失效，已激活状态和其他连接保持可用。

各连接使用 Bearer 凭据，用户级客户端配置含有密钥，请保存在本机。插件在 profile 对应的私有目录保存授权与回执。Zotero 宿主先接收并解析请求，再交给插件校验授权和处理大小限制。Zotero 10.0.9 的 5 级调试日志会记录请求头和部分正文，分享日志前请移除 Bearer 凭据及私密内容。
