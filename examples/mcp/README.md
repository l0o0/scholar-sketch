# 将 CLI 活动显示在 Zotero 中

这个可选的 Node.js 22.13+ 示例把一次专门处理某篇文档的 CLI 会话连接到该文档。启动 CLI 前，在**本次进程环境**中提供以下值。凭据取自 Zotero 的连接设置，请通过本机密钥管理器或私密环境文件注入。

| 环境变量               | 值                                                                       |
| ---------------------- | ------------------------------------------------------------------------ |
| `SKETCH_MCP_URL`       | Zotero 设置中形如 `http://127.0.0.1:23119/scholar-sketch/mcp` 的实际地址 |
| `SKETCH_MCP_TOKEN`     | 对该目标有写入权限的连接的 Bearer 凭据                                   |
| `SKETCH_TARGET_URI`    | 从 `resources/list` 复制的完整文档或父条目 URI                           |
| `SKETCH_AGENT_NAME`    | 例如 `Codex` 或 `Claude Code`                                            |
| `SKETCH_AGENT_SESSION` | 为这次文档任务指定的唯一会话 ID                                          |

将以下配置并入 Codex 的项目级 `.codex/hooks.json`，或 Claude Code 的项目级 `.claude/settings.local.json`。把每条命令中的路径改为脚本的绝对路径。Codex 的 `/hooks` 可以检查和信任已配置的命令。[Codex Hooks](https://developers.openai.com/codex/hooks/) · [Claude Code Hooks](https://code.claude.com/docs/en/hooks)

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^(Bash|Edit|Write|apply_patch)$",
        "hooks": [
          {
            "type": "command",
            "command": "node '/absolute/path/agent-status-hook.mjs' working"
          }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node '/absolute/path/agent-status-hook.mjs' permission"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node '/absolute/path/agent-status-hook.mjs' done"
          }
        ]
      }
    ]
  }
}
```

本例在工具即将执行时显示工作中，需要许可时显示等待，当前轮结束时显示完成。若希望 Claude Code 在权限通知出现时上报，可将 `PermissionRequest` 换成 `Notification`，并使用 `"matcher": "permission_prompt"`。针对研究内容的问题仍由 Agent 调用 `research_question`。这些事件无法推断模型在工具调用前的思考进度或一次文件提交是否成功。[Claude Code 通知事件](https://code.claude.com/docs/en/hooks#notification)

挂钩和直接编辑的 Agent 使用同一授权和目标即可。挂钩以 `advisory: true` 上报，有独立的递增序号；Agent 仍可从 1 开始发送正式状态和预览。正式编辑期间优先显示编辑状态。提交结束后，下一步工作或权限请求会立即显示；迟到的结束通知会保留原来的完成摘要或错误。示例把一个共享计数器保存在 `$XDG_STATE_HOME/scholar-sketch/hook-sequence.sqlite`（默认位于 `~/.local/state` 下），并发调用按分配序号排序，计数器被占用时最多等待 500 毫秒。切换处理对象时用新目标和会话启动 CLI。

脚本只向指定的 IPv4 环回端点发送状态、目标和来源，忽略标准输入，不读取终端、工具参数或会话记录。网络请求在独立进程中执行，1.5 秒超时，失败时静默退出。示例只负责上报，文档的正式保存仍由编辑工具确认。
