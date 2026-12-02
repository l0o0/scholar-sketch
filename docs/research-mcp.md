# 用本机 MCP 客户端协作

在 Zotero 设置中打开 Scholar Sketch，找到「本机 MCP 连接」。输入连接名称，使用 Zotero 条目选择器勾选要授权的附件。选择稿件、演示稿或报告父条目时，权限也覆盖该父条目下当前及以后添加的受支持附件。

默认允许读取。按需勾选「确认接收反馈、提问和回复」或「创建和更新研究内容」，再授权。每个客户端应单独建立连接。复制该连接的客户端 JSON 到支持 stdio 的 MCP 应用，或在应用中将命令设置为 Node 22 或以上版本、参数设置为界面显示的脚本和配置文件路径。Zotero 运行时即可使用。设置中的「撤销」单独停用该连接。已写入的研究内容和反馈仍保存在文库中。

## 从批注到修订

1. 通过 `resources/list` 选择获得授权的资源。URI 由对象类型、个人或群组文库以及 Zotero key 组成，在本机条目改名后仍可用。父条目资源列出其中已授权的研究附件。
2. 使用 `resources/read` 或 `feedback_list` 获取已提交消息、基准修订、位置和上下文。Markdown 支持用先前的正文修订查询人工改动。只有显式调用 `research_read` 才会读取整份已保存的稿件、报告或演示稿。白板资源提供分区和修订摘要。用 `canvas_questions` 读取研究者针对一组卡片提交的问题，或用 `canvas_selection` 读取打开画布中的当前选区。引用报告的预览仅对已获该报告读取权限的连接可见。
3. 对要处理的人类消息调用 `feedback_ack`，传入列表中的 `threadId`、`messageId`、`publicationId`。读过、确认接收和回复分别记录。其他客户端的回执独立保存。用户撤回并再次提交时，使用新的发布标识。研究者可以在已授权的审阅客户端确认线程中的人类消息后关闭线程。
4. 使用 `feedback_reply` 回复具体的已确认意见，写明来源、会话 ID 和基准修订。`research_question` 支持在稿件选段和幻灯片页或块上提问。`markdown_edit` 遵守当前写作模式，`slides_update` 支持按块更新，`artifact_revise` 生成新的不可变修订。遇到版本冲突时重新读取内容和人工变更，核对后再提交。
5. 在获授权的相应父条目中，使用 `markdown_create`、`slides_create` 或 `artifact_create` 新建附件。报告创建和白板放置分别有幂等键。先保存报告，再调用 `canvas_place`，传入目标画布修订和可读取的产物 URI。放置失败后，可用相同参数和键重试。不同连接的键各自独立。回答画布问题时，传入问题 ID 作为 `answerTo`。一批写入完成后可对待同步附件调用 `research_finish_batch`，遵从 Zotero 自动同步设置。

`tools/list` 给出当前授权可用的工具及参数。`research_capabilities` 返回格式、锚点和大小限制。报告中的资源由已发布修订及资源 ID 定位。客户端可以通过 `subscriptions/listen` 订阅指定稿件、报告或幻灯片的已提交反馈变化；旧协议客户端可以使用 `resources/subscribe`。收到通知后按 URI 重新拉取。批注草稿留在本机。

## 传输与本机存储

适配器随插件提供。MCP stdio 支持 2026-07-28 的逐请求元数据和 2025-11-25 的初始化握手。它通过经过鉴权的本机 HTTP 请求访问同一套文档、产物、白板和审阅领域服务。HTTP 只监听 IPv4 回环地址，校验固定 Host、无网页 Origin、请求方法、长度和凭据。应用层单请求正文上限为 24 MiB，Gecko 在应用回调之前接收 HTTP 数据。连接默认关闭，最后一个授权撤销后停止监听。

注册信息与每个客户端的配置保存在 Zotero 数据目录的 `scholar-sketch/` 下。注册表按资料分开，凭据与当前 Zotero 账户绑定。只有对应的客户端配置含有连接密钥，复制的命令和客户端 JSON 使用该配置的路径。POSIX 使用私有目录和 `0600` 配置文件。Windows 依赖 Zotero 数据目录的用户 ACL。回执保存在本机，公开的消息及研究修订随原生附件同步。可由用户指定的工具名称和会话 ID 仅用于显示来源。

协议细节见 [MCP 版本与兼容性](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) 和 [订阅](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions)。
