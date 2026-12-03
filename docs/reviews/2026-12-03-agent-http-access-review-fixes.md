# MCP HTTP 接入审核复核

原报告审核的是 `codex/agent-http-access` 的 `3f48d25`。复核时在该分支运行了测试，其中两项静态判断经真实 Zotero 验证后需要修正。

- **HA-02**　在 macOS 的测试卷上，用另一种大小写或 Unicode 拼写传入**授权根目录名**会误报 `FILE_OUTSIDE_WORKSPACE`。只改变根内子目录或文件名的拼写，原版就能导入。修复点在宿主识别授权根的步骤，原生 worker 继续核对实际打开的文件。
- **HA-03**　报告附件支持 HTML、SVG 和通用二进制。对真正未登记的 MIME，原版返回 `INVALID_ARGUMENT`。空 CSV 在真实宿主中返回 `FILE_TYPE_NOT_ALLOWED`，在替身测试中返回 `LIMIT_EXCEEDED`。修复后的路径导入分别返回 `FILE_TYPE_NOT_ALLOWED` 和 `INVALID_ARGUMENT`。[附件类型定义](../../src/modules/artifacts/schema.ts) · [导入测试](../../test/mcp-workspace-assets.test.ts)

其余条目可从以下入口复查。

- **HA-01、HA-06**　修改工作目录时在途读取继续完成。移除目录后，新请求立即使用新范围，已开始的路径导入可以完成并清理暂存。测试还覆盖带暂存的导入遇到停服，以及两个审阅连接按默认分页读完 21 条意见、分别回复并确认接收后关闭线程。[请求生命周期](../../test/mcp-server.test.ts) · [批注与回执](../../test/mcp-feedback.test.ts)
- **HA-04**　用户文档注明 HTTP MCP 的最低 Zotero 版本。监听端口、预检、请求大小、日志和目录访问权限的实测结果及系统权限弹窗的验证范围见[宿主验收记录](../research-acceptance.md#zotero-本机-http-服务与工作目录)。
- **HA-05、HA-07**　候选包校验会拒绝包含旧 stdio 适配器的 XPI。设置页按当前插件配置读取随包提供的 Agent Skill。[候选包校验](../../test/release-candidate.test.ts) · [设置页测试](../../test/mcp-prefs.test.ts)

在 Node 22.23.5 和 pnpm 9.15.9 上执行 `pnpm run verify`，2,408 项 Node 测试和 72 项 Fake Zotero 测试全部通过，跳过 0 项。构建出的 0.2.33 XPI 通过候选包校验。macOS 的 Zotero 10.0.9 开发实例完成 11 次合法导入，均从保存的报告读回相同的 CSV 字节。
