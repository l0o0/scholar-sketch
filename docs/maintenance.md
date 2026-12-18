# 持续维护试点

本文件维护试点阶段与操作流程；长期协作约束在 [AGENTS.md](../AGENTS.md)，发布操作在 [releasing.md](releasing.md)。规则发生长期变化时更新唯一来源，不复制到多个提示词。

## 当前阶段：周期审核与经验归档（交付试点 3/3）

已完成三项独立任务：测试执行清单与 CI 门禁、设置关于页的更新与帮助入口、缺失 Markdown 附件的原生下载与反馈。第三项及后续引用侧栏优化已随 v0.2.18 交付，试点计数达到目标。2026-11-11 维护者授权增加周期审核 subagent 与经验归档，范围见下文“周期审核”；未扩大自动修复、合并或发布权限。同一基础设施任务拆成多个 PR 不重复计数；交付计数不代表所有宿主场景均已验证，限制随各项任务记录。

本阶段记录（2026-10-26）：

- 任务：[L0O-43](https://linear.app/l0o0/issue/L0O-43)；测试与规则基础：[PR 31](https://github.com/l0o0/scholar-sketch/pull/31)；候选发布工程：[PR 32](https://github.com/l0o0/scholar-sketch/pull/32)。实时交付状态以对应任务及 PR 为准。
- PR 31 已合入 `b714e55784b325757d271d81fdcbbd6365183de8`，对应 [main CI](https://github.com/l0o0/scholar-sketch/actions/runs/40060974083) 全部通过。后续任务须查询自身提交的 CI，不能把这次结果当作最新版本的验收。
- [反向演练](https://github.com/l0o0/scholar-sketch/actions/runs/40059315570) 证明文件名行为回归会使 unit 与汇总检查失败，而 lint/build 仍通过；临时错误已撤销。真实未知测试文件也被归属检查拒绝。
- 首次线上候选推广已随 [v0.2.16](https://github.com/l0o0/scholar-sketch/releases/tag/v0.2.16) 完成，开发模式宿主证据见发布记录与 [发布流程](releasing.md#真实宿主验收)；该次未覆盖候选 XPI 安装验收，不能与临时扩展验收混同。
- 第二项任务：[L0O-46](https://linear.app/l0o0/issue/L0O-46)；[PR 42](https://github.com/l0o0/scholar-sketch/pull/42) 经独立审查后合入 `26a600540f7161744f3975294154efd2d6d0b676`，[main CI](https://github.com/l0o0/scholar-sketch/actions/runs/40248801698) 通过；经用户明确授权，[推广工作流](https://github.com/l0o0/scholar-sketch/actions/runs/40249097505) 成功发布 [v0.2.17](https://github.com/l0o0/scholar-sketch/releases/tag/v0.2.17)。
- 本次 About 功能由用户确认测试正常，用户未报告宿主版本。最终 0.2.17 在隔离 Zotero 10.0.3 中仅观察到启动完成；computer use 无法可靠区分并行实例，未完成最终提交的 UI 验收。此前 Zotero 7.0.30 的 UI 观察低于插件最低支持版本 9.0，仅作补充证据。启动时附件图标 redraw 触发的 itemTree 未就绪异常已记入 L0O-46，待独立复现；这些限制不记作通过。
- 第三项任务：[L0O-48](https://linear.app/l0o0/issue/L0O-48) / [PR 45](https://github.com/l0o0/scholar-sketch/pull/45)；后续引用侧栏优化：[L0O-49](https://linear.app/l0o0/issue/L0O-49) / [PR 46](https://github.com/l0o0/scholar-sketch/pull/46)、[PR 47](https://github.com/l0o0/scholar-sketch/pull/47)。最终提交 `2c33eb6ba8f5e06ee33630ba8bf8dc4cb05557b6` 的 [main CI](https://github.com/l0o0/scholar-sketch/actions/runs/40277435884) 通过，经用户授权由 [推广工作流](https://github.com/l0o0/scholar-sketch/actions/runs/40278440759) 发布 [v0.2.18](https://github.com/l0o0/scholar-sketch/releases/tag/v0.2.18)。已重新下载线上 XPI，SHA512 与验收候选一致；稳定及 beta 更新清单均指向 0.2.18，下载地址和哈希核对通过。
- 最终候选原始 XPI 已在 macOS 27.0.1 / Zotero 10.0.3 安装，安装包 SHA512 核对一致，AddonManager 确认 `active=true`、`temporary=false` 及对应 XPI 路径，插件初始化成功。computer use 验证全部/文献/笔记/附件数量为 3/1/1/1、类型与作者信息、MD 双向引用定位、刷新保留展开、宽度 300→316→300、长摘录不重叠，以及 PDF 在同进程直接打开第 2 页。详细宿主证据见发布记录。
- 候选验收先发现原生按钮高度导致摘录重叠、PDF 链接走系统外部路由两项问题，PR 47 修复并经独立审查；相关 27 项测试通过，其中 2 项确认修复前失败。最终 CI unit 为 1796 通过、7 跳过（1 项 macOS 专属、6 项未配置真实 translator），Fake Zotero 为 42 通过、无跳过。反复开发热安装曾残留旧面板 paneID，禁用后重新启用恢复正常；历史空白重复标签问题未独立修复。未测试 Windows、Zotero 9/11 或远端成功下载。人工审查时间与模型成本未测量。

目前自动执行确定性检查，并允许周期审核提出候选问题、归档已核实经验；修复任务由维护者明确接受后交给 Agent。合并、宿主验收和正式发布保留维护者决策。尚未启用周期 AI 领取修复任务、自动合并或自动发布。

三个任务都需要有目标、提交、验证、独立审查和交付状态，且没有未解决的基线失败；达成后由维护者决定是否开启周期反馈分流。启用时先只自动读取反馈、去重和提出候选任务；自动修复仍只领取已经接受的任务，同仓最多一个在途交付任务。不得仅因时间到了自动升级权限。

## 周期审核

审核角色配置在 [maintenance_auditor](../.codex/agents/maintenance_auditor.toml)，长期经验只维护在 [lession.md](../lession.md)。定时运行由 Codex Automations 管理，频率和启停以应用中的实际任务为准；仓库内的 subagent 文件本身不提供定时器。也可手动要求“使用 maintenance_auditor，按周期审核流程检查本项目”。

### 范围与分工

- 每轮结合近期改动、历史缺陷和上轮未覆盖范围，选择一条业务链路；首轮优先“编辑 → 保存 → 关闭 → 重开”，之后轮换异步生命周期、host/iframe 协议及维护复杂度。重大保存、迁移或协议变更可提前专项审核。
- 主 agent 负责确定范围、委派、复核与写入。审核 subagent 只收集证据并返回发现及候选经验，不修改仓库。若当前工具无法按名称选择自定义 agent，主 agent 读取 TOML 的 `developer_instructions` 并连同本轮范围传给普通 subagent，不声称已加载原生角色。指令约束不等于独立的只读沙箱，权限仍继承父会话。
- 本流程授权新增本轮 `docs/reviews/` 报告及更新 `lession.md`；不自动修改生产代码、测试、依赖、AGENTS.md 或其他规则，不提交、推送、创建或修改外部任务、合并或发布。已接受修复另按“领取与交付”执行。

### 每轮步骤

1. 检查 `git status`，记录分支、完整 HEAD、审核日期及所用基线。对照近期合并的 PR 和后续修复，查找返工、遗漏的验收路径和过期的交付状态，再与上轮报告、现有经验及在途任务去重。用 PR、提交和发布链接核对事实。区分工作区内容与提交内容，保留所有已有改动；不能取得远端状态时说明只审核本地版本。
2. 从真实入口追踪相关实现、调用方、状态所有者与失败路径，检查现有保护和兼容义务。基线优先用上次完成的相关审核；首次或基线不可用时写明实际选择与覆盖限制。报告缺失或检查失败不能记为“没有问题”。
3. 对具体疑点运行最小必要验证。测试有构建、临时文件等副作用时先检查脚本，使用测试自有目录；不安装依赖、修改用例或制造生产故障。真实 Zotero 验收单独安排，遵循现有隔离流程；未执行就标未验证。
4. 主 agent 独立复核候选发现的代码证据；涉及数据安全或架构调整的结论再交另一 subagent 尝试反证。查找遗漏的保护、动态消费者、兼容义务与重复报告。无法证实的项目降为待调查，不用多 agent 一致意见替代证据。
5. 主 agent 串行新增 `docs/reviews/YYYY-MM-DD-HHMM-maintenance-audit.md`（北京时间；重名时追加序号，不覆盖旧报告），再将已核实且有复用价值的经验合并到 `lession.md`。写入前重读目标文件；已有未提交编辑或并发变化无法可靠合并时，将报告或经验建议返回聊天，说明尚未落盘，不覆盖他人内容。
6. 汇报实际范围、重要发现、报告位置、经验更新及未验证部分。下轮核验已接受问题的实际处理状态；没有新证据时不重复生成同一项整改要求。修复待办沿用 Linear，审核报告只链接已有任务或列待接受候选。

### 报告与评估

每份报告包含：

- 日期、完整提交、比较基线、工作区差异、主题和明确未覆盖范围。
- 每项发现的具体位置、真实入口及触发条件、违反的契约或维护成本、可观察后果、现有保护为何不足、最小建议和验证方式。
- 严重程度（数据安全/功能故障/维护负担）与可信度（已复现/调用链证实/待验证）分别记录；个人偏好单列，不作为必须整改项。
- 实际执行的命令及结果，区分 Node、Fake Zotero、真实宿主和候选包证据；历史通过记录不能充当本轮结果。
- 对旧发现的处理、经反证保留的设计及理由、候选经验是否入库；无实质发现也可正常完成，检查受阻则记录未完成部分。

突出最值得处理的问题，不设发现数量配额。每月复盘已有报告中的同类缺陷复发、已接受高风险问题的存续时间、相近任务的人工审查时间和返工、审核发现的证实情况及投入成本。未知数据标未知；不用代码行数、测试数量或覆盖率合成健康总分，也不为记录这些指标另建平台。运行时间和频率需要调整时，更新应用中的自动化任务。

## 领取与交付

1. 读取 Linear 中已接受任务及现有 PR，避免重复领取。当前聊天可提供明确授权，但持久任务状态仍回写原任务，不另建一套 GitHub issue 待办。
2. 检查工作区、远端基线、相关实现与现行准则。有实际冲突时按 AGENTS.md 说明来源、适用阶段、后果与替代方案。用户明确调整的决定优先；不把普通新需求默认为撤销旧规则。
3. 用可观察行为确定范围。局部修复可以直接在任务描述中写触发条件、预期结果和非目标；跨模块变更才补充设计。数据迁移、Obsidian 同步、大范围白板重构应先提醒当前试点范围并厘清实施顺序，不能偷偷缩成原型。
4. 按下方[单线开发](#单线开发)选择检出目录，保留其他在途工作。复现缺陷，选择最小有效测试，完成实现；不要用重写测试期望掩盖失败。
5. 执行相关检查，记录实际结果。独立 Agent 按 [AGENTS.md 的验证标准](../AGENTS.md#验证与完成标准) 检查主要行为、实际风险及不必要的复杂度。要求新增测试、防御分支或回退机制时，须指出具体触发路径、受影响契约和可观察后果；无依据的假想情况不构成阻塞项，不因审查建议而自动扩大实现。其报告不等于维护者批准票。
6. 建立 PR，附任务、验证和剩余限制。审查后若又推送了提交，复核新增差异并重跑受影响的检查。合并获授权后，核对当前 PR 的 `Sketch checks`，用 `gh pr merge <PR 编号> --merge --match-head-commit <已审查的 SHA>` 或等效接口绑定刚审查的提交。需要分发时继续执行发布流程，用实际合并提交或发布链接更新交付状态。

已通过的检查只在改动影响其结论时重跑。首次实现后最多两轮针对性修复；相同失败反复出现且没有新证据时停止自动修复，留下复现、诊断和所需帮助。范围扩大到真实用户 profile、数据迁移或超出约定预算时，暂停受影响步骤，继续不受影响且已授权的工作。

### 单线开发

- `main` 用于集成和发布，日常任务复用 `codex/dev`。先用 `git worktree list` 和 `git status --short --branch` 核对检出目录和未提交改动，再检查在途 PR。任务开始及合并后，先获取最新远端状态，再将没有待交付改动的 `codex/dev` 用 `git merge --ff-only origin/main` 同步。
- 同一检出目录一次只交给一个实现者写入。独立审查可并行读取；需要锁定历史提交、隔离迁移或保护其他任务的改动时，才另用临时 worktree。跨任务交接沿用原任务或 PR 中的目标、已验收的提交和剩余检查。
- 验收结束先关闭该轮启动的 Zotero 测试实例。清理临时 worktree 前，确认目录已停用，核对提交已合入或有可追溯的等效提交，并检查未提交文件和被忽略的验收材料。保留有价值的证据，再用 `git worktree remove` 清理干净的检出目录。

## 检查入口

使用仓库锁定的 pnpm 9.15.9 和 CI 的 Node 22（至少 22.16.0，SQLite 测试依赖该版本提供的 FTS5 与 statement metadata 支持）：

```sh
pnpm install --frozen-lockfile
pnpm run verify
```

`verify` 顺序执行归属检查、lint、unit、fake、build。unit 和 fake 各自调用 `test:prepare` 构建依赖，因此可以单独执行，不依赖旧的 dist。CI 拆为并行 job，但调用同一入口命令；`Sketch checks` 仅在全部 job 成功时通过，job 失败、取消、跳过都不能冒充成功。main 已配置 PR 与最新 `Sketch checks` 门禁，限定 GitHub Actions 来源，对管理员同样生效；不要求第二人的批准票。仓库设置可能变化，执行合并前仍须核对实际规则，不能通过绕过检查推进任务。

单测允许既有的条件性跳过，报告须单列跳过数量与原因。目前 Linux CI 不执行 macOS 专属快捷键用例；未配置 `ZOTERO_NOTE_MARKDOWN_TRANSLATOR` 时，真实 Zotero Markdown translator 用例跳过。这些能力不能仅凭汇总绿色声称已验证，也不能把新失败随意改成 skip。

| 命令                         | 证明范围                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm run test:suites:check` | `test/` 与 `packages/fake-zotero/test/` 下每份测试恰有一个归属，且 runner 类型匹配 |
| `pnpm run test:unit`         | Node 中的局部与集成行为                                                            |
| `pnpm run test:fake-zotero`  | 先构建 fake 包，再执行 fake 包及根目录集成测试                                     |
| `pnpm run build`             | 类型与插件打包                                                                     |
| `pnpm test`                  | 真实 Zotero runner，需要本机宿主；不由 Node suite 代替                             |

测试清单唯一维护在 `scripts/test-suites.mjs`，不能只在命令里添加通配符。Node 测试显式导入 `node:test`；原生 Mocha/Zotero 测试归入宿主组。新增测试目录或 runner 时同时扩展发现范围和对应执行入口，并证明漏归属/错分会失败。归属检查不证明测试断言本身充分。

UI 与 iframe 交互可使用 [Fake Zotero](fake-zotero.md)。原生窗口、启动/卸载、真实文件保存、关闭重开仍需隔离 Zotero profile 验收。Fake localStorage 的成功不能记录为真实文件落盘。

## 一次任务要留下什么

直接使用 PR 模板，不另建记录系统：

- 原任务链接、用户目标、验收标准和非目标。
- 固定提交、执行的命令/CI run；失败与未测部分分开写。
- 对重要修复，记录修复前失败、修复后通过的证据；新增可执行门禁用代表性负例证明会拒绝对应错误。新增测试或防御的依据不明显时，在现有任务或 PR 中简述触发条件及后果，不另建逐项审批表。
- 独立审查结论、必要宿主证据、已知限制与回退方式。
- 例外的理由、范围和结束条件；普通低风险任务无需编造例外或另写审批表。
- 实际人工审查时间、返工轮次、环境失败与可获得的任务成本；未知就标未知，不编造指标。

Linear 状态按实际结果更新：实现中、待审查、待验收、待发布、已发布可以写入任务正文；沿用团队已有状态字段，不为了试点擅自改整个团队工作流。仅有基础设施改动无需插件版本发布，合并并确认 main 上的检查生效后即可完成该任务。

## 可复用的任务交接

在新聊天中提供任务链接和仓库即可。Agent 应自动读取本仓库规则；以下短指令可用于交接，不能替代实际授权：

> 按 AGENTS.md 与 docs/maintenance.md 执行此已接受任务。先检查是否已有在途 PR、当前阶段与规则冲突，保留已有改动。实现最小完整改动，执行相关验证并安排独立审查，建立可审查 PR，回写原任务的证据与实际状态。最多两轮针对性修复；遇到需要用户决定的范围或真实数据问题，说明依据并暂停受影响部分。不要自动合并、发布或向第三方发送消息。

## 测试与防御准则的参考

以下经验用于解释 [项目验证标准](../AGENTS.md#验证与完成标准)，不整体照搬外部框架，也不据此判断某份现有测试多余：

- [Anthropic：减少过度设计](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices#overeagerness)：约束改动范围，在系统边界验证，避免为不可能发生的场景添加防御和回退。
- [Google Testing Blog：Change-Detector Tests Considered Harmful](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)：测试应发现行为错误，避免只跟随实现变化而机械维护断言。
- [Martin Fowler：Yagni](https://martinfowler.com/bliki/Yagni.html)：尚无需求的能力也带来构建与维护成本，不提前为假想用途扩展；这不意味着放弃重构或测试。
- [OpenAI：Harness engineering](https://openai.com/index/harness-engineering/)：规则入口保持简短，深入说明留在项目文档中，避免不断堆叠指令。
- Magpie 将验收绑定到审查过的提交，并用返工记录判断哪些经验值得固化。[审查标准](https://github.com/yetone/magpie/blob/main/docs/code-standards.md) · [复盘记录](https://github.com/yetone/magpie/blob/main/LESSONS.md)
