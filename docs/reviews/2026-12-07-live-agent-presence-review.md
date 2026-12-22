# Scholar Sketch 实时 Agent 协作可视化与状态感知代码复核报告

- **审核日期**：2026-12-07 00:11（UTC+8）
- **审核分支 / 提交**：`main` `3512811cf6980ff896d1ca85160d9c7471f4b520`
  - Phase 1：`f34db55e61e7bc831f94ca1dac444e507565180a`（`Show agent activity and safely follow saved edits in manuscripts and slides`）
  - Phase 1b：`6e649d33eaf2856840673eabbb831dc4ec7af438`（`Document optional nonblocking Codex and Claude Code status hooks`）
  - Phase 2：`3512811cf6980ff896d1ca85160d9c7471f4b520`（`Apply and preview scoped agent batches in open and closed whiteboards`）
- **比较基线**：`1d61d71e076ec9c39a1c7e65cc1fc27811067441`（共 71 个文件变动，`+5,147 / -589` 行）
- **对照文档**：[实时 Agent 协作可视化与状态感知 PRD（v1）](../prd/scholar-sketch-live-agent-presence-prd-v1.md)、[协作规则](../../AGENTS.md)、[架构文档](../architecture.md)、[经验教训](../../lession.md)（`L-001`、`L-002`、`L-004`、`L-005`）
- **未覆盖与阻塞范围**：未全量重跑未修改的 243 个 Node unit 用例；无网络沙箱下 [mcp-status-hook.test.ts](../../test/mcp-status-hook.test.ts) 因本机 `127.0.0.1` loopback TCP 受限超时、`zotero-plugin build` 因访问 `registry.npmjs.org` 报 `ENOTFOUND` 受阻；尚未在真实 Zotero 10 / 11 宿主中实测明暗主题、Gecko IME、原生焦点与 `ItemPane` 容器状态联动。

---

## 一、总体结论与 PRD 对齐概览

**结论：整体架构、分阶段拆分与安全边界非常扎实，但存在 8 项高优先级缺陷（覆盖状态总线、白板实时跟随/并发死锁、Markdown 跟随/IME 保护与 Hook 会话互斥）以及明显的白板/Markdown 端到端测试盲区，建议修复高优先级问题并补齐回归测试后再发布。**

| 阶段         | 提交      | 对齐情况                                      | 已验证亮点                                                                                                                                                                                                               | 主要遗留问题                                                                                                                                                                   |
| ------------ | --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Phase 1**  | `f34db55` | 核心架构完整落地                              | `research_status` 权限与字段校验严格；`packages/slides` 四语彻底去硬编码（零残留 `lm(`，175 键四语齐平）；`addon.ftl` 四语 1236 键零缺漏；全改动范围零 `innerHTML`（符合 `L-005`）；容器规划态与连续提交合并重载设计干净 | 活动总线撤回/竞态 2 项 High（H6、H7）；Markdown 多步跟随与 IME/表格单元格保护 2 项 High（H4、H5）                                                                              |
| **Phase 1b** | `6e649d3` | 独立外部脚本，无 PTY 侵入                     | 独立子进程 `unref()` 零阻塞；严格限制 `http://127.0.0.1/scholar-sketch/mcp`；完全忽略 `stdin` 防敏感信息泄露                                                                                                             | 按文档启用 Hook 会与同轮次 MCP 写入互相 `WRITE_CONFLICT` 锁死（H8）                                                                                                            |
| **Phase 2**  | `3512811` | 架构边界清晰，`app.tsx` 增量克制（`+119` 行） | `packages/whiteboard/` 保持 Zotero-free；`agent-operations.ts` Schema/资产/不透明节点（`OPAQUE_NODE_EXTENSION_KEY`）保护严谨；`canvas_edit` 单批一次 `Cmd/Ctrl+Z` 可撤销                                                 | 白板跟随在 `canvas_edit` 中失效（H1，不符合 A7）；`agentBatch` 无超时有死锁路径（H2）；落盘失败残留脏改动自动保存（H3）；开放画布 MCP 路径与 `AgentPresenceOverlay` 几乎零测试 |

---

## 二、高优先级缺陷（High，共 8 项，建议发布前必修）

### H1. 白板「跟随 Agent」在 `canvas_edit` 提交期被强制关闭，且从未定位到新落卡（不符合 PRD §5.4 / A7）

- **位置**：[app.tsx](../../packages/whiteboard/src/whiteboard/app.tsx#L4407) / [app.tsx](../../packages/whiteboard/src/whiteboard/app.tsx#L5835-L5848)、[tab.ts](../../src/modules/whiteboard/tab.ts#L1498-L1504)、[agent-presence.ts](../../src/modules/whiteboard/agent-presence.ts#L40-L50)、[canvas-edits.ts](../../src/modules/mcp/canvas-edits.ts#L161-L164)、[AgentPresenceOverlay.tsx](../../packages/whiteboard/src/chrome/AgentPresenceOverlay.tsx#L111-L114) / [L136-L187](../../packages/whiteboard/src/chrome/AgentPresenceOverlay.tsx#L136-L187)
- **触发条件与后果**：
  1. 用户开启「跟随 Agent」后，Agent 调用 `canvas_edit`。iframe 内 `applyCardCommand("agentBatch")` 调用 `bump()` 后立即向宿主发送 `change(rev)`；宿主 `onChange` 置 `saveCoordinator.dirty = true` 并推送 `setAgentPresence({ ..., dirty: true })`；`app.tsx:5844` 把 `agentPresence?.dirty` 接入 `protectedInput`，触发 `AgentPresenceOverlay.tsx:112` 在提交中途直接执行 `setFollowing(false)`。
  2. 即使绕过 `dirty`，`finish(revision, { nodeIds: affected })` 结束时会立即把状态置为 `state: "done"`，而 `AgentPresenceOverlay.tsx:112, 137` 遇到 `state !== "working"` 会直接关闭 `following` 且不执行 `fitBounds`，同时组件从未对新落卡 `landing` 执行视口定位。
  3. 结果：直接 `canvas_edit`（无前置 `canvas_preview`）完全不会移动视口；连续多批操作在第一批结束后跟随按钮被静默关闭。
- **最小修复**：
  1. 宿主在 `coordinator.transact` 执行 Agent 事务期间不将 Agent 自身提交记作面向 `agentPresence` 的人工 `dirty`；
  2. `AgentPresenceOverlay` 在同会话短暂转 `done` 时保留跟随状态（与 Slides [app.tsx](../../packages/slides/src/app.tsx#L619-L635) 一致），并在开启跟随且未受人工保护时对新 `landing` 包围盒执行 `fitBounds`。

### H2. 白板 `requestCardCommand("agentBatch")` 取消超时，遇到隐藏标签 `measured=0` 或消息丢弃将永久死锁

- **位置**：[editor.ts](../../src/modules/whiteboard/editor.ts#L1110)、[canvas-edits.ts](../../src/modules/mcp/canvas-edits.ts#L102-L141)、[document.ts](../../packages/whiteboard/src/whiteboard/document.ts#L161-L170)、[protocol.ts](../../packages/whiteboard/src/model/protocol.ts#L1979-L1993)
- **触发条件与后果**：
  - `canvas_edit` 在同时持有 `whiteboardRegistry.withItemLock(item.id)` 和 `coordinator.transact()`（阻塞 `SaveCoordinator.tail`）的期间等待 `requestCardCommand("agentBatch")`，而 `editor.ts:1110` 专门跳过了超时定时器。
  - 一条具体可达的丢包路径：当白板位于后台标签页或折叠侧栏中时，React Flow `ResizeObserver` 可测得 `node.measured = { width: 0, height: 0 }`；`flowToCanvasDocument`（`document.ts:162, 167`）采用 `node.measured?.width ?? node.width`，`0` 不属于 `nullish`，从而产出 `width: 0`，被 `isCanvasDocument` 拒绝后 `editor.ts:599` 静默丢弃 `canvasCardReply`。
  - **后果**：`SaveCoordinator`（用户无法保存）、`withItemLock`（用户无法关闭白板或正常退出）及 MCP `pending` 槽位（阻塞 `revokeLocalMcp` / `stopLocalMcp`）全部永久挂起。
- **最小修复**：
  1. `flowToCanvasDocument` 仅在 `node.measured?.width` / `height` 为有限正数（`> 0`）时采纳；
  2. `editor.ts:1110` 仍应配置宽裕的兜底超时（例如 `expiresAt` 之后加恢复宽限）并记录协议拒收日志，避免 waiter 永不收敛。

### H3. 已打开白板 `agentBatch` 落入 UI 后若落盘失败，MCP 报错但画布残留脏改动并将在 800ms 后被 autosave 静默写入（`L-001`）

- **位置**：[canvas-edits.ts](../../src/modules/mcp/canvas-edits.ts#L117-L143)、[save-coordinator.ts](../../src/modules/whiteboard/save-coordinator.ts#L89-L108)、[tab.ts](../../src/modules/whiteboard/tab.ts#L1498-L1504)、[app.tsx](../../packages/whiteboard/src/whiteboard/app.tsx#L4384-L4415)
- **触发条件与后果**：
  - `coordinator.transact()` 先向 iframe 下发 `agentBatch`（修改 `nodes`/`edges`、压入撤销栈、调用 `bump()` 触发宿主 `onChange` 挂上 800ms `scheduleAutosave`），随后才执行 `persistCanvasAttachment`。
  - 一旦 `persistCanvasAttachment` 因 `ATTACHMENT_SYNC_CONFLICT`、`FileConflictError` 或 I/O 报错，MCP 返回失败（客户端可能重试），但画布中这批「失败」的卡片仍处于脏态，800ms 后 `autosaveTimer` 会再次尝试把它们自动写盘。
- **最小修复**：在下发 `requestCardCommand` 前先于 `transact` 内预检同步写门禁与磁盘快照，事务期间抑制 autosave；若 `persist` 失败且尚无后续人工编辑（`currentRev === snapshot.rev`），通过带版本校验的回退/撤销命令清理未确认事务，避免「已报失败却静默落盘」。

### H4. Markdown 多步编辑时「跟随 Agent」在第一段提交后自动关闭

- **位置**：[agent-draft-view.ts](../../src/modules/markdown/agent-draft-view.ts#L314-L326)、[agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L436)
- **触发条件与后果**：
  - 用户开启「跟随 Agent」后，Agent 按 `SKILL.md` 逐段编辑：`markdown_preview` → `markdown_edit`（提交后 `beginAgentEditCommit` 将状态置 `done`）→ 同一 `sessionId` 继续第二段 `markdown_preview` / `research_status(working)`。
  - `agent-draft-view.ts:318-322` 检测到 `status.state === "done" && next.state === "working"`，直接执行 `stopFollowing(); paused = false;`。结果每提交一段就关一次跟随，同时也会清掉用户显式设置的 `paused = true`。
- **最小修复**：仅在 `!next || status?.sessionId !== next.sessionId` 时重置 `following`/`paused`（跨同会话的 `done → working` 保持用户选择）。

### H5. Markdown CodeMirror 组合输入（IME）与 Live Preview 表格单元格保护存在三处缺口（`L-002`）

- **位置**：[bootstrap.ts](../../src/editor/bootstrap.ts#L1148-L1165) / [L2221-L2245](../../src/editor/bootstrap.ts#L2221-L2245)、[agent-draft.ts](../../src/editor/agent-draft.ts#L85-L107) / [L172-L194](../../src/editor/agent-draft.ts#L172-L194)
- **触发条件与后果**：
  1. **表格单元格 IME 吞掉停止信号**：`AgentNavigation.follow()` 260ms 滚动动画进行中，若用户在 Live Preview 表格单元格内开始 IME 组合，`runtime.composing = true` 但 `view.compositionStarted` 仍为 `false`；宿主收到 `composition(true)` 后发送 `showAgentRange(null)` 要求急停，但 `bootstrap.ts:2224` 要求 `!runtime.composing && rev === docRev`，导致 `null` 停止信号被丢弃，动画继续改写 `scrollTop` 并 `dispatch(scrollIntoView)`。此外非空 `showAgentRange`/`setAgentDraft` 均未像 `reserveRangeEdit`（`bootstrap.ts:2074`）那样检查 `runtime.activeTableCell`。
  2. **组合态中仍派发空交易**：`bootstrap.ts:2233-2242` 在 `runtime.composing || view.compositionStarted` 为真时仍无条件执行 `view.dispatch({ effects: showAgentDraft(..., null) })`，即便当前本就无草稿装饰。
  3. **提交高亮定时器未在用户编辑后清理**：`agent-draft.ts:88-102` 中用户 1.5s 内开始输入时，`committedRanges` 因 `tr.docChanged` 清空，但 `expireCommittedRange.update` 因无 `commitMark` 直接 `return` 未清 `this.timer`，1.5s 后仍向正在输入/IME 中的编辑器派发 `view.dispatch`。
- **最小修复**：`showAgentRange(null)` 不受 `composing`/`rev` 限制；在 `bindComposition.start` 直接调用 `agentNavigation.stop()`；拦截 `runtime.activeTableCell`；仅在装饰集非空且非组合态时派发清理交易；`expireCommittedRange` 在 `committedRanges.size === 0` 时立即 `clearTimeout`，定时回调内对 `view.compositionStarted` 做保护。

### H6. `withdrawAgentEdit` 在提交终态后静默清空状态却不通知订阅者，导致编辑器横幅永久卡住

- **位置**：[agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L291-L319)（配合 [L189-L209](../../src/modules/agent-edit-activity.ts#L189-L209)）
- **触发条件与后果**：纯预览会话（`stream.explicit === false`）在 `beginAgentEditCommit` 结束后进入 15s `done`/`error` 终态（此时 `stream.preview === null`）；若在 15s 内收到一次 `*_preview(..., null)` 撤回，第 314 行把 `stream.status = null`，但第 315 行 `if (preview || previous)` 为 `false` 跳过通知，第 319 行 `expire()` 又取消 15s 定时器改为 120s；120s 到期时 `hide()` 见 `stream.status` 已为 `null` 仍不通知。最终所有已打开编辑器**永久停留在 `done`/`error` 横幅**。
- **最小修复**：在修改 `stream.status` 前缓存 `previousStatus`，当 `preview || stream.status !== previousStatus` 时触发 `deliver(statuses.get(itemID), stream.status)`。

### H7. 旧版本 `expectedRevision` 的预览撤回可绕过序列号检查，抹掉新版本的活跃草稿

- **位置**：[agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L239-L249) / [L288-L292](../../src/modules/agent-edit-activity.ts#L288-L292)、[previews.ts](../../src/modules/mcp/previews.ts#L72-L75)、[canvas-edits.ts](../../src/modules/mcp/canvas-edits.ts#L81-L82)
- **触发条件与后果**：预览撤回（`text/patch/operations: null`）不校验磁盘版本直接调用 `withdrawAgentEdit`；`assertSequence` 仅判断 `!stream.explicit && base !== stream.base` 即放行 `newBase = true`，导致迟到的旧版撤回（如 `rev1, seq=1`）能够越过 `rev2, seq=5`，直接清掉新版活跃草稿并把 `stream.base`/`stream.sequence` 倒退回旧值。
- **最小修复**：仅在 `preview !== null`（已读盘校验版本）时向 `assertSequence` 传入 `newBase`；撤回路径若 `stream.base && session.expectedRevision !== stream.base` 则直接抛 `WRITE_CONFLICT`。

### H8. 可选客户端 Hook 按文档启用后会锁死 Agent 自身的 MCP 写入，且微秒序列号在时钟回拨下不单调

- **位置**：[agent-status-hook.mjs](../../examples/mcp/agent-status-hook.mjs#L33-L35)、[README.md](../../examples/mcp/README.md#L15-L55)、[agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L211-L226) / [L397](../../src/modules/agent-edit-activity.ts#L397)、[writes.ts](../../src/modules/mcp/writes.ts#L77)
- **触发条件与后果**：
  1. 按 `examples/mcp/README.md` 配置 `PreToolUse` Hook 后，Claude Code / Codex 在执行 `Bash`/`Edit`/`Write`/`apply_patch` 时会以环境变量 `SKETCH_AGENT_SESSION`（如 `"task-1"`）发布 `working` 并将 `sequence` 推高至约 `1.79e15`（微秒级）。
  2. 同一轮对话中模型随后调用 `markdown_edit`/`slides_update`/`canvas_edit` 时，CLI 不会自动把环境变量注入 MCP 的 `source.sessionId`，模型必然使用自己的 `sessionId` → 宿主 `beginAgentEditCommit` → `claim()` 判定“另一会话活跃”并直接返回 `WRITE_CONFLICT`（最长阻塞 120s）；即便强行复用同一 `sessionId`，模型发出的 `sequence: 1, 2` 也会被 `1.79e15` 全部拒绝。
  3. `(performance.timeOrigin + performance.now()) * 1000` 依赖系统墙钟且无持久化，NTP 回拨或并发启动抖动可能产生非递增序列号而被丢弃。
- **最小修复**：在脚本侧持久化按会话单调递增的序列号；同时在总线或文档中明确处理 Hook 与同授权 MCP 写入共存策略（例如允许同 `grant.id` 的显式提交/预览安全接管，或在文档中强约束复用同会话并避免微秒时间戳压垮常规递增序列）。

---

## 三、中优先级缺陷（Medium，共 8 项）

1. **M1 — `writes.ts` 在参数校验前调用 `beginAgentEditCommit`（违反 PRD A5 无副作用拒绝）**
   - [writes.ts](../../src/modules/mcp/writes.ts#L73-L94)：`item.itemType`、`patch`/`deck`、`candidates`、`assets` 校验都在 `beginAgentEditCommit` 之后，非法参数被拒时会顺手清掉当前活跃预览并闪出 15s `error` 条。应先完成全部入参校验再进入 `beginAgentEditCommit`。
2. **M2 — 128 流上限现会阻塞真实保存，且写流墓碑滞留 105 秒**
   - [agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L169-L174) / [L204](../../src/modules/agent-edit-activity.ts#L204) / [L398](../../src/modules/agent-edit-activity.ts#L398)：`beginAgentEditCommit` 新增了 `getStream()`，且第 204 行未判断 `&& stream.sequence`，导致 `sequence === 0` 的纯写流（含 `createdItemID` 子流）在 15s 隐去后仍占槽 105s；满 128 个后会以 `LIMIT_EXCEEDED` 拒掉真实写入。应及时淘汰无序空槽并避免状态总线上限阻塞真实写盘。
3. **M3 — 失联旧会话在新修订上阻塞新会话 120 秒**
   - [agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L211-L226)：相比 `1d61d71` 的回归；会话 A 在 `rev1` 异常退出后，即便磁盘已更新为 `rev2`，会话 B 拿着已校验的 `rev2` 调用编辑/预览仍会被 `claim()` 阻塞 120s。应在 `verifiedRevision` 不同于非写入旧流的 `other.base` 时允许接管。
4. **M4 — 白板挂载失败/取消前泄漏 `agentPresence` 订阅**
   - [tab.ts](../../src/modules/whiteboard/tab.ts#L1716) / [L2051-L2082](../../src/modules/whiteboard/tab.ts#L2051-L2082)：`disposeWhiteboardSession` 显式清理了其它未注册挂载资源，唯独遗漏 `session.agentPresence?.dispose()`。
5. **M5 — 白板 `agentBatch` 未守卫正在编辑的连线标签 `editingEdge`（`L-002`）**
   - [app.tsx](../../packages/whiteboard/src/whiteboard/app.tsx#L4359-L4370)：编辑连线文字后若点击文字样式栏（[ConnectionEditor.tsx](../../packages/whiteboard/src/chrome/ConnectionEditor.tsx#L45-L50) 保持 `editingEdge` 开启但焦点离开文本框），`agentBatch` 仅查 `editingRef` 与 `isEditableTarget`，可能直接删除或覆盖正在编辑的连线。
6. **M6 — 白板并发中断与同步冲突被映射为不可重试的 `OPERATION_FAILED`**
   - [canvas-edits.ts](../../src/modules/mcp/canvas-edits.ts#L127-L152)、[server.ts](../../src/modules/mcp/server.ts#L325-L375)：`requestCardCommand` 在 iframe 销毁/重载时抛出的普通 `Error` 以及 `ATTACHMENT_SYNC_CONFLICT` 不在 `publicErrorCodes` 中，被降级为 `OPERATION_FAILED (retryable: false)`。
7. **M7 — Markdown 编辑器单击即永久暂停预览，且阅读态选区守卫越界检查全局文档**
   - [agent-draft-view.ts](../../src/modules/markdown/agent-draft-view.ts#L125-L135) / [L378-L382](../../src/modules/markdown/agent-draft-view.ts#L378-L382)：编辑器内任意 `pointerdown`（包括拖滚动条）都会把 `paused = true`，松手后不恢复也不重绘草稿；
   - [agent-draft-view.ts](../../src/modules/markdown/agent-draft-view.ts#L89)：`protectedInput()` 检查 `doc.getSelection()?.isCollapsed === false` 时漏掉了第 140 行的 `preview.contains(...)`，导致用户在 Zotero 其它面板选中文本也会锁死 Markdown 阅读态按钮与预览。
8. **M8 — Slides「查看问题」焦点回抢 & Hook 进程容错小缺口**
   - [workspace.ts](../../src/modules/slides/workspace.ts#L644-L653) + [app.tsx](../../packages/slides/src/app.tsx#L871) / [L1389](../../packages/slides/src/app.tsx#L1389)：点击「查看问题」时宿主先聚焦侧栏问题卡，随后 `goTo` 的异步回环在 iframe 内执行 `row.focus()` 把键盘焦点抢回画布，且 `select(id)` 多发了一次不带 `question` 的 `review` 请求。
   - [agent-status-hook.mjs](../../examples/mcp/agent-status-hook.mjs#L36-L63) / [L105](../../examples/mcp/agent-status-hook.mjs#L105)：父分支 `spawn()` 外无 `try/catch`（异常时非零退出）、未在 spawn 前校验 URL 与 `Boolean(url.port)`、`reply.resume()` 未挂 `reply.on("error", () => {})`。

---

## 四、低优先级与细节打磨项（Low）

- **白板暗色对比度与导出隔离（PRD A6）**：
  - [agent-presence.css](../../packages/whiteboard/src/chrome/agent-presence.css#L28) / [L104](../../packages/whiteboard/src/chrome/agent-presence.css#L104) 使用了 `light-dark(...)`，但白板根文档（[addon/content/whiteboard/index.html](../../addon/content/whiteboard/index.html) / [packages/whiteboard/index.html](../../packages/whiteboard/index.html) / `board.css`）未声明 `color-scheme`，暗色模式下 `blocked`/`error`/`done` 图标始终渲染浅色字色。
  - `.zmd-agent-ghost` / `.zmd-agent-landing` 未在 `.zmd-board-host[data-exporting]` 下隐藏，PNG 导出可能将临时 `✦` 徽章截进图片；`undoCanvas`/`loadCanvasSnapshot` 未清空 `agentLanding`；`focusSearchNode`（`app.tsx:1356-1361`）硬编码 `duration: 200` 未检查 `prefers-reduced-motion`。
  - [AgentPresenceOverlay.tsx](../../packages/whiteboard/src/chrome/AgentPresenceOverlay.tsx#L75-L87)：纯 `canvas_edit` 会话（`sequence === 0`）用户关闭一次 `done` 后，`hidden` 键未在进入 `working` 时复位，后续同会话 `done` 横幅不再显示。
- **Slides 交互与文案微调**：
  - [app.tsx](../../packages/slides/src/app.tsx#L636-L638)：用户已处于 `dirty`/选中态时，新到达的 `error` 横幅会立即被自动隐藏；点击「暂停预览」后缺少「恢复预览」入口；`onBlurCapture`（`app.tsx:1081`）未检查 `e.relatedTarget`。
  - [browser-workspace.ts](../../packages/slides/src/browser-workspace.ts#L100-L151)（仅独立开发壳）残留 3 条英文报错字符串；日语中 Slides 用 `エージェントをフォロー` 而 Markdown 用 `エージェントを追跡`，且 [locale.ts](../../packages/slides/src/locale.ts#L665) `keyFigure: "主要な図"` 偏意译为图示而非“关键指标”。
- **总线事件顺序与文档微差**：
  - [agent-edit-activity.ts](../../src/modules/agent-edit-activity.ts#L441-L469) 中 `deliver(views, null)` 晚于 `deliver(commits, ...)`（与 PRD §3.2 #3 顺序相反）；`hideOldTerminal` 先广播一次瞬时 `null` 易引起 UI 闪烁。
  - [tools.ts](../../src/modules/mcp/tools.ts#L144-L150) 的画布 `target` Schema 未加 `minProperties: 1`；[SKILL.md](https://github.com/l0o0/scholar-sketch/blob/3512811cf6980ff896d1ca85160d9c7471f4b520/addon/content/mcp/scholar-sketch/SKILL.md#L39) 建议直接复用 `research_question` 锚点，但 `research_status.target` 不接受 `pin` 锚点；`SKILL.md` 与 [canvas-api.md](../canvas-api.md) 未提及 `canvas_preview`/`canvas_edit` 支持的 `stepTitle`/`progress`。

---

## 五、PRD §7.2 验收用例覆盖与测试盲区（A1–A8）

| 用例                                           | 当前状态                          | 关键测试盲区                                                                                                                                                              |
| ---------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1** 思考期与进度、120s 过期、撤销清理       | 基本满足                          | 缺少 `mcp-server.test.ts` 中 `revoke`/`rotate`/`stop` 清空活跃状态的集成断言，以及 `*_preview` `stepTitle`/`progress` 的 `dispatchMcp` 测试                               |
| **A2** `blocked` / `done` / `error` 15s 与关闭 | 存在缺陷（**H6**）                | **零覆盖**：Markdown `blocked(question)` 与 `review-sidebar.ts:openAgentQuestion`；Slides 侧栏 `args.question` 定位与 `done` 胶囊关闭；撤回终态与失败清理草稿的端到端测试 |
| **A3** Slides 跟随、热更新与高亮淡出           | 基本满足                          | 缺少 1.5s 高亮到期清理测试、缩略图条 `scrollIntoView`（含 reduced motion）测试；Markdown 缺多步 `working → done → working` 跟随测试（漏掉 **H4**）                        |
| **A4** 人工编辑硬保护（`L-002`）               | 存在缺陷（**H5、M5、M7**）        | Markdown 缺 `agentNavigation`/`reportAgentInput`/IME/表格单元格/阅读态选区测试；Slides 缺 `FreeEditLayer` 选中/拖拽自动退跟随测试                                         |
| **A5** 权限与输入边界                          | 存在缺陷（**M1、H7**）            | 缺少 `container` 状态测试、`clear` 多余字段、只读 `read` scope、linked-file 画布拒绝、白板批量上下限/重 ID/自环/`protocol.ts` 校验测试                                    |
| **A6** 四语、暗色与减弱动效                    | 局部缺口（白板暗色 `light-dark`） | 缺少 `prefers-reduced-motion: reduce` 断言与胶囊文本 XSS 转义断言；明暗主题与 Gecko IME 仍需真实 Zotero 宿主验收                                                          |
| **A7** 白板实时落卡、跟随与一次撤销            | **未通过（H1）**                  | **`AgentPresenceOverlay` 零测试**（`setAgentPresence` 从未在任何 DOM 测试中被调用，导致 **H1** 完全漏测）                                                                 |
| **A8** 白板并发与关闭画布一致                  | 存在缺陷（**H2、H3、M4、M6**）    | **`canvas-edits.ts:113-143`（整个开放画布 MCP 写入路径）0% 测试覆盖**；缺少 `withItemLock` 与关闭/切换/重载竞态测试，以及关闭画布 `canvas_edit` 保留不透明节点后重开验证  |

---

## 六、实际执行的检查与未验证边界

### 已执行并通过

- `pnpm run test:suites:check`：通过（`unit: 253`、`fake: 10`、`zotero: 1`，新增测试均已唯一登记于 [test-suites.mjs](../../scripts/test-suites.mjs)）。
- `pnpm exec tsc --noEmit`：通过（0 错误）。
- `pnpm exec prettier --check`（全部 67 个非 `.ftl` 变更文件）与 `pnpm exec eslint`（全部变更 `.ts/.tsx/.mjs/.js` 文件）：通过（0 错误）。
- 四语键位核对：`addon/locale/{en-US,zh-CN,ru-RU,ja-JP}/addon.ftl` 各 1236 键完全一致；[packages/slides/src/locale.ts](../../packages/slides/src/locale.ts) 四语各 175 键一致且 `packages/slides/src/` 零残留 `lm(`。
- 变更涉及的 Node 单元测试（10 个文件）：**94 / 95 通过**。
- `pnpm run test:fake-zotero`：**71 / 71 全部通过**。
- `pnpm run whiteboard:build`（3.07s）与 `pnpm --filter @zotero-markdown/slides build`（813ms）：均构建通过。

### 未验证或受环境阻塞（未计作通过）

1. [test/mcp-status-hook.test.ts](../../test/mcp-status-hook.test.ts)：在无网络沙箱中因本机 `127.0.0.1` loopback TCP 受限超时（1 / 95），未能实际跑通 HTTP 回环断言。
2. `pnpm run build` 中的 `zotero-plugin build`：在无网络沙箱中因 `zotero-plugin-scaffold` 访问 `registry.npmjs.org` 报 `ENOTFOUND` 受阻，未验证最终 XPI 打包产物。
3. 其余未修改的 243 个全仓 `test:unit` 用例未全量重跑。
4. **真实 Zotero 宿主验收（`L-004`）**：尚未通过 `pnpm run start` 在真实 Zotero 10 / 11 隔离 profile 中实测明暗主题对比度、Gecko 中文/日文 IME 组合输入、白板/Slides iframe 原生焦点与 `ItemPane` 容器状态实时联动。

## 七、修复复核（2026-12-07）

以上审查记录对应 `3512811`。复核时对以下三处描述作了限定。

- H2 的隐藏标签路径需要同时出现无效测量和被协议拒收的回复。已分别验证零尺寸测量的序列化、丢失回复的超时和后续保存队列释放。
- H8 可以在挂钩和正式编辑使用不同会话，或共用会话而采用不同序号策略时复现。现在挂钩通过同一授权的独立提示流上报，正式编辑可以正常从序号 1 开始。
- M8 在 Zotero 11 上确实会改变 iframe 内的焦点，并会重复请求审阅。是否连带改变原生键盘焦点取决于窗口状态。修复后在 Zotero 10.0.8 和 11.0-beta.6 跨页查看问题，目标块都已定位，键盘焦点仍在对应问题卡。

| 验收范围                 | 修复与验证                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1、A2、A5 状态与权限    | 撤回终态会通知当前订阅者，旧修订无法清除新草稿。入参、授权与修订检查在写入状态之前完成。已覆盖写入缓存达到上限、修订接管、迟到挂钩、只读授权、linked-file 白板，以及 HTTP 轮换凭据、撤权和停服时清除预览。两版 Zotero 均经真实 MCP 验证父条目侧栏进度及撤回，非法写入和迟到挂钩均保留了现有 Markdown 草稿。 |
| A3、A4 Markdown 与幻灯片 | 保持同会话的跟随或手动暂停，保护当前输入、阅读选区、自由元素拖动和批注问题焦点。真实 Zotero 11 在表格中用 macOS 简体拼音输入「你好」，输入期间收到 Agent 更新，保存后通过 MCP 读回相同文字。Slides 专项覆盖减少动态效果、缩略图定位及高亮到期。                                                             |
| A6 外观、输入法与导出    | 已校正状态颜色、日语标签、按钮恢复预览及工作区错误的四语文案。真实日语暗色白板验证了文字对比度和减少动态效果，Markdown 状态标题覆盖按字面显示格式标记。当前 macOS 没有启用日文输入源，日文候选词组合输入留待具备该配置的环境复测。                                                                          |
| A7、A8 白板事务          | 打开的白板先准备快照，再写盘并确认到画面。失败不会把 Agent 卡片留给自动保存。已覆盖确认丢失、重载、人工竞争和同步冲突，落盘后的显示和上传状态在 MCP 回执中分别说明。真实 Zotero 11 验证直接提交两批、连续跟随屏外落卡、手动退出跟随和整批撤销。                                                             |

本轮在待提交文件的干净副本运行 `pnpm run verify`。测试归属、格式、ESLint、类型检查与插件构建通过。Node 2,442 项和 Fake Zotero 75 项全部通过，均无跳过。插件测试通过 `pnpm run start` 启动隔离实例，验收结束后均已退出。
