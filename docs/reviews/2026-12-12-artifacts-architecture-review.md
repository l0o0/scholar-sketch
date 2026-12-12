# 白板与幻灯片架构评估

- **审核时间**：2026-12-12 00:31（北京时间）
- **审核提交**：`main` `71feb5d79d3e7fde93ae40379af9d1eeaf0cc638`
- **工作区**：`.gitignore`、`lession.md` 已修改；`.agents/`、`.claude/`、`.cursor/`、`.gemini/`、`skills-lock.json` 及四份 12 月审核报告未跟踪。生产源码和测试无本地差异，全部保留。
- **对照**：[PRD v0.2](../prd/scholar-sketch-artifacts-prd-v0.2.md)、[幻灯片 v2 方案](../prd/scholar-sketch-slides-ui-and-style-plan-v2.md)、[架构文档](../architecture.md)、[幻灯片说明](../slides-api.md)、[AGENTS.md](../../AGENTS.md)。
- **与既有报告的关系**：[2026-12-02 产物审核](2026-12-02-artifacts-prd-code-review.md)和 [2026-12-04 幻灯片原型审核](2026-12-04-slides-prototype-review.md)已列出逐项缺陷，并各有修复记录。本报告不重复这些缺陷清单，也未逐项复核其修复状态。本报告关注**模块边界、持久化模型、通信协议和代码组织**，并单列一项新发现的保存阻断问题。
- **范围外**：Markdown 协作、MCP 鉴权、研究产物（已退役的 report）；真实 Zotero 宿主行为、Windows/Linux、跨设备同步。
- **处理状态**（2026-12-12 补充）：AA-01、AA-05 已完成；AA-02、AA-03、AA-04 部分处理；AA-06、AA-07、AA-08 未改。修复过程中另外修复了两个问题：撤销无法恢复图片、孤立图片占满配额。逐项状态见[修复记录](2026-12-12-artifacts-architecture-review-fixes.md)，实现细节见本报告第六至十节。

---

## 一、总体评价

现有架构的主干方向是对的，以下设计应当保留：

1. **宿主与 iframe 分工清楚**：文件、会话和 Zotero 数据只在宿主侧访问。白板与幻灯片 iframe 不依赖 Zotero。最近一次构建产物 `.scaffold/build/addon/content/slides/index.html`（2026-12-06）中没有 `Zotero.`、`ztoolkit` 引用。
2. **幻灯片 iframe 的安全模型较好**：`sandbox="allow-scripts"`、严格 CSP、每个会话一个 `MessageChannel`，协议只有 152 行，使用统一的 request/response 结构。
3. **渲染只有一套实现**：编辑、放映、设置预览、PDF 和 PNG 共用 `page-render.ts` 与 `applySlideStyle`，避免多个渲染器结果不一致。
4. **白板的保存和 Agent 事务经过多轮加固**：`change` 消息只携带 `rev`，保存时才拉取快照。`SaveCoordinator` 按修订号确认落盘。Agent 批量写入按 prepare → protected persist → confirm 三步执行。这一链路已有多轮审核和回归测试。
5. **Agent 活动有共享总线**：`agent-edit-activity.ts` 由 Markdown、白板和幻灯片三类编辑器共用，没有各自实现一套。

主要问题集中在三处：**幻灯片持久化模型与自动保存不匹配**；**包之间没有正式的共享层，依赖方向混乱**；**两个编辑器的核心文件已经过大**。下文按影响排序。

---

## 二、发现（按影响排序）

### AA-01：幻灯片每次自动保存都会生成一个永久修订，200 个之后无法再保存

- **类别**：功能故障，会阻断保存（P1）｜**可信度**：已复现（Node，生产 service 与临时文件系统）
- **位置**：[service.ts `publishSlideChange`](../../src/modules/slides/service.ts) 第 678–866 行、`writeRevision` 第 424–476 行；[research-package/schema.ts](../../src/modules/research-package/schema.ts) 第 8 行 `MAX_REVISIONS = 200`；[editor-state.ts](../../packages/slides/src/editor-state.ts) 第 130 行 800 ms 自动保存。
- **调用链**：编辑后停顿 800 ms → `EditorState.flush()` → 宿主 `workspace.ts:376` 调用 `slidesService.saveEdits()` → `publishSlideChange()` 每次都写一个新的 `revisions/<sha256>.json`。`writeRevision` 发现已有 200 个修订文件时抛出 `LIMIT_EXCEEDED`。代码中没有合并或回收修订的逻辑。
- **复现**：用 `setupSlides` 夹具创建演示稿后循环调用 `saveEdits`。第 **199** 次保存成功（加上创建时的那一个，共 200 个修订），下一次失败，返回 `LIMIT_EXCEEDED: Slides revision limit reached`。
- **可观察后果**：正常编辑半小时到一小时就可能达到上限，之后自动保存、`Cmd/Ctrl+S` 以及关闭前的 flush 全部失败。界面显示保存错误，用户无法自行恢复。外部 Agent 的 `slides.update` 同样被拒绝。另外：
  - 每个修订都是完整的 deck JSON，并随附件目录同步。ZFS/WebDAV 按整个附件打包上传，修订越多，每次上传的包越大（未测量具体体积）。
  - 旧修订仍引用的图片永远不会被清理。反复替换图片会持续占用 `MAX_STORED_ASSET_BYTES`（120 MiB）配额，最终无法再插入图片。
- **根因（架构层面）**：PRD §5.2 把 Revision 定义为“外部工具交付的不可变快照”，这适合 Agent 提交和恢复历史。但幻灯片直接把**人工自动保存**也放进了同一条不可变修订链，缺少“工作副本”这一层。Markdown 和白板的做法是“单个主文件 + 本机历史（每个附件 50 份，超出后滚动淘汰）”，因此不受影响。
- **修复建议**（需要维护者从以下方案中选择）：
  1. **短期止血**：本地保存时，如果当前头修订满足以下条件，就替换它而不是追加新修订：作者是本机人工；创建于同一编辑会话；没有被已提交反馈、`feedbackIds`、审阅锚点或外部读取引用。替换时继承它的 `parentRevision`，并删除被替换的文件。这样可以与现有冲突检测（`expectedRevision`）共存，但要确认 Agent 持有的旧 `expectedRevision` 会得到 `WRITE_CONFLICT`，而不是“修订不存在”。
  2. **中期方案**：分离“工作副本”和“发布修订”。自动保存只覆盖主文件，丢失保护沿用 `file-safety` 的本机历史。只在以下时机创建不可变修订：Agent 写入、恢复历史、绑定主题、关闭标签或会话、用户显式“保存版本”。这需要同步修改 `slides-api.md` 中“每次编辑都生成新修订”的描述。
  3. 无论选哪个方案，都要补一个修订与图片的可达性回收（只删除从头修订不可达、且没有被审阅或反馈引用的文件），并遵守 [file-safety](../file-safety.md) 关于远端替换整个包的约定。
- **验收**：连续本地保存 500 次后仍能保存；Agent 用旧 `expectedRevision` 写入时得到 `WRITE_CONFLICT`；审阅锚点所在的修订仍可读取；替换图片后旧图片按规则回收。

### AA-02：iframe 包、宿主模块和白板内部实现互相深层引用，Zotero-free 只是约定

- **类别**：维护负担 / 边界风险（P2）｜**可信度**：静态调用链证实
- **现状**：
  - `packages/slides/src` 直接以值的方式导入宿主目录：`src/modules/slides/{schema,visuals,styles,page-render,style-settings}`、`src/modules/markdown/paper/citations`、`src/modules/agent-edit-activity`、`src/ui/theme`。
  - 它还绕过白板包在 `package.json` 中声明的 `exports`，导入 `whiteboard/src/whiteboard/icons`、`chrome/{ColorPicker,StyleMenu,FloatingStyleBar,color}` 和 `controls.css`。
  - `packages/whiteboard/src` 反向导入 `src/modules/markdown/{preview-dom,preview-render-core,note-links,shortcut,images/*}`、`src/ui/theme`，`devHost.ts` 还导入了宿主的 `source-gateway`。
  - 宿主 `agent-edit-activity.ts` 导入白板包的 `model/agent-operations` 类型，宿主 `slides/workspace.ts` 导入 `packages/slides/src/protocol`。
  - `eslint.config.mjs` 中没有 `no-restricted-imports` 或类似的边界规则。
- **风险**：沙箱 iframe 能否运行，取决于 `schema.ts`、`page-render.ts`、`visuals.ts` 等**放在宿主目录里的文件**永远不导入 Zotero 或 `ztoolkit`。例如 `style-settings.ts` 已经导入 `utils/locale`（使用 `ztoolkit.getGlobal`），目前只是因为仅在 dev 用的 `browser-workspace.ts` 引用它，才没有进入生产 bundle。今后有人在 `visuals.ts` 中顺手调用 `getString`，类型检查和 Node 单测都能通过，问题只会在真实 Zotero 的沙箱里出现。此外，白板的 UI 组件在没有声明为公共接口的情况下被幻灯片复用，修改白板样式或 props 时，很难预见会影响到幻灯片。
- **建议**：
  1. 新建一个纯净共享层（例如 `packages/shared/`，或 `src/shared/` 加明确约定），把以下模块迁入：幻灯片 schema、visuals、page-render、style-css；Markdown 纯解析器；主题 token；Agent 活动的公共类型。iframe 包只能依赖这一层。
  2. 把白板与幻灯片共用的 chrome 组件（icons、ColorPicker、StyleMenu、FloatingStyleBar、`controls.css`）提取为 `packages/ui-kit`，或至少在白板包的 `exports` 中正式导出。
  3. 在 ESLint 中加入边界规则：`packages/**` 与共享层禁止导入 `src/modules/**`、`src/utils/{locale,ztoolkit,prefs}`；宿主只能经由共享层或包的 `exports` 引用 iframe 包。按 AGENTS.md 的要求，先用一个代表性的违规导入证明该规则能拦截。
  4. 先移动文件、更新导入路径，再单独提交，不与功能修改混在一起。

### AA-03：两套宿主与 iframe 通信模型并存，白板协议校验代码过于庞大

- **类别**：维护负担 / 安全一致性（P2）｜**可信度**：静态证实
- **对比**：

| 维度     | 白板                                                                   | 幻灯片                                         |
| -------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| iframe   | chrome 特权文档中的普通 `<iframe>`，没有 sandbox                       | `sandbox="allow-scripts"` + CSP                |
| 通道     | `window.postMessage` + channel 字符串 + 版本信封                       | 一次性 `MessageChannel`                        |
| 消息形态 | 61 种判别联合消息，各自定义 `requestId`；宿主按类型维护多个 waiter Map | 通用 `request{id, op, args}` / `response`      |
| 校验     | `model/protocol.ts` 2,863 行手写校验器                                 | `protocol.ts` 152 行，业务校验放在宿主 handler |

- **影响**：每增加一个白板功能，都要同时修改消息类型、手写校验器、宿主 waiter、超时和代次检查，这些步骤重复且容易漏改。既有审核中多项缺陷（如 P92-W1/W2：iframe 侧允许的数据被协议边界拒绝，导致 8 秒超时）就源于同一约束在多处各写一遍。白板 iframe 拥有 chrome 权限，这是 PRD §3.2 列出的安全红线；幻灯片已经证明沙箱方案可行。
- **建议**：
  1. 把幻灯片的通用 RPC（request/response/event、错误码、`retryable`、代次和取消）提取为共享模块，并加入超时和迟到响应丢弃。对新的白板请求优先采用这套 RPC，旧消息逐步迁移，不一次性重写。
  2. 每个操作的参数校验仍复用 `model/document.ts` 中的字段解析器，校验器按操作拆分为多个文件，不再集中在一个 2,800 行的文件里。
  3. 白板改用沙箱 iframe 受以下因素制约：原生粘贴命令控制器、Zotero 拖放 MIME 和 Reader 批注拖入都依赖 chrome 文档（见 [架构文档](../architecture.md)“Academic source workflow”）。这不是一个小改动。建议补一份决策记录，说明继续使用特权 iframe 的理由、已经采取的补偿措施（禁止透传 HTML，使用 `mountRenderedMarkdown`）以及未来迁移到沙箱的前提条件。

### AA-04：核心文件过大，状态集中在少数巨型闭包和组件中

- **类别**：维护负担（P2）｜**可信度**：静态度量
- **度量**：

| 文件                                                                       | 行数  | 说明                                                                                                                 |
| -------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------- |
| [whiteboard/app.tsx](../../packages/whiteboard/src/whiteboard/app.tsx)     | 6,733 | `WhiteboardApp` 一个组件约 5,700 行：42 个 `useState`、114 个 `useCallback`、52 个 `useRef`，没有 reducer 或 context |
| [model/protocol.ts](../../packages/whiteboard/src/model/protocol.ts)       | 2,863 | 见 AA-03                                                                                                             |
| [whiteboard/tab.ts](../../src/modules/whiteboard/tab.ts)                   | 2,178 | 混合了学术拖放解码、嵌入文件打开、保存、UI 挂载和会话生命周期；`mountWhiteboardUI` 约 700 行                         |
| [slides/app.tsx](../../packages/slides/src/app.tsx)                        | 1,615 | 30 个 `useState`                                                                                                     |
| [slides/service.ts](../../src/modules/slides/service.ts)                   | 1,116 | `publishSlideChange` 一个函数约 190 行，包含提交、回滚、上传登记和标题同步                                           |
| [slides/workspace.ts](../../src/modules/slides/workspace.ts)               | 989   | `mountSlidesWorkspace` 是一个约 920 行的闭包，保存、草稿、主题、历史、审阅和 RPC 分发都在其中                        |
| [whiteboard/board.css](../../packages/whiteboard/src/whiteboard/board.css) | 3,345 | —                                                                                                                    |

- **影响**：上一轮幻灯片审核已指出，没有直接挂载 `<SlidesApp>`、`<FreeEditLayer>` 等组件的测试，根本原因是这些组件过大、不便单独测试。在巨型闭包中，状态的所有者和清理责任只能靠阅读全部代码来确认。AGENTS.md 关于“共享状态有明确所有者和生命周期”的要求在这种结构下很难被审查。
- **建议**（随功能修改逐步拆分，不做大爆炸式重构，遵守 AGENTS.md 对“大范围白板重构”的提醒）：
  - `WhiteboardApp`：按功能提取 hook 或控制器，例如 `useSourceResolution`、`useAgentPresence`、`useHostSave`、`useClipboardTransfer`、`useExportFlows`、`useFormatPainter`。每个控制器拥有自己的状态和清理逻辑，`App` 只负责组装。可以让 `runtime.ts` 承担更多不依赖 React 的状态。
  - `tab.ts`：把学术拖放与 Reader 数据解码（第 536–800 行）和嵌入文件打开（第 415–535 行）拆到独立模块，`tab.ts` 只保留会话生命周期和挂载。
  - `mountSlidesWorkspace`：把 RPC handler 拆成按领域分组的对象（save/draft、theme、history、review、assets），各自接收显式的会话上下文；闭包只负责组装和 `dispose`。
  - `publishSlideChange`：把“暂存 → 受保护提交 → 回滚判断 → 提交后副作用”拆成几个有名称的步骤，方便单独测试回滚条件。

### AA-05：三种持久化与版本模型并存，缺少统一的产物持久化契约

- **类别**：设计一致性（P2）｜**可信度**：静态证实
- **现状**：
  - **Markdown**：单个主文件 + `SaveCoordinator`（`currentRev`/`savedRev`）+ 不同步的本机历史；协作通过检查点和提交日志实现。
  - **白板**：单个 `.canvas` 文件 + 白板专用的 `WhiteboardSaveCoordinator`（带文档指纹）+ 本机历史；Agent 写入走三步事务。
  - **幻灯片**：iframe 侧 `EditorState` 自带保存队列和代次；宿主在内存中保存草稿；**同步的不可变修订链**；冲突通过 `expectedRevision` 检测。
- **影响**：三种模型对“已保存”“冲突”“可恢复”的定义各不相同，修一个模型的问题时很难确认其他模型是否有同样问题。例如 L-001 关于保存队列的教训需要分别在三处核对；AA-01 也正是因为幻灯片没有沿用其他两种模型的“工作副本 + 本机历史”分层。
- **建议**：在 [architecture.md](../architecture.md) 中补一节“产物持久化契约”，统一定义：工作副本、本机恢复历史、同步发布修订三层分别保存什么、在什么时机写入、冲突以什么为基准。iframe 侧共用一个保存状态机（`dirty/saving/saved/conflict/failed` 及代次）。宿主侧可以保留不同的写入实现，但对外语义要一致。

### AA-06：幻灯片每次编辑都把整个 deck 发给宿主，每次保存都重复读取并哈希全部图片

- **类别**：性能（P3）｜**可信度**：调用链证实，并在 Node 中做了部分测量
- **位置**：[editor-state.ts](../../packages/slides/src/editor-state.ts) 第 119–124 行 `change()`；[service.ts](../../src/modules/slides/service.ts) 第 706、468、782 行；[repository.ts](../../src/modules/research-package/repository.ts) 第 325–340 行。
- **现状**：
  - 每次 `commit`（包括逐字输入）都会立即发送 `draft` 请求，通过结构化克隆传送整个 `SlideDeck`。白板的 `change` 消息只携带 `rev`。
  - 每次保存时，`publishSlideChange` 先校验当前修订的全部图片，`writeRevision` 再校验一遍，提交回调中又校验一遍。每次校验都会读取完整字节并计算 SHA-256，并且还会 `stat` 整个 `assets/` 目录。
- **测量**（Node 24，本机 APFS，生产 service + 临时目录，5 次保存取中位数）：没有图片时 1.8 ms；10 张 2 MB 图片时 44 ms；12 张 4 MB 图片时 88 ms，大致与图片总大小成线性关系。Gecko 的 `IOUtils` + WebCrypto 下的耗时**尚未测量**。逐字发送 `draft` 的开销也未测量。
- **建议**：`draft` 改为与自动保存相同的节奏发送，或在宿主请求时再拉取（与白板一致）；同一次提交中，已校验过的图片按 `hash` 缓存结果，不再重复读取。优先级低于 AA-01；改动前后需要有可复现的测量数据。

### AA-07：幻灯片界面文案自成一套本地化机制

- **类别**：维护负担（P3）｜**可信度**：静态证实
- **现状**：宿主和白板使用 Fluent `.ftl`（白板的文案由宿主通过 `labels` 传入）。幻灯片 iframe 的文案则写在 [locale.ts](../../packages/slides/src/locale.ts) 中（752 行，硬编码 en/zh/ru/ja 四种语言），不在 `addon/locale` 体系内，也不在现有的三语键一致性检查范围内。
- **建议**：参照白板，在 `init` 消息中由宿主通过 Fluent 解析并下发文案。dev 工作台保留英文默认值即可。如果暂时不迁移，至少把 `locale.ts` 的键完整性加入现有的本地化检查。

### AA-08：命名与归属的遗留问题

- **类别**：维护负担（P4）
- report 产物退役后，幻灯片和 Agent 活动仍在使用 `ArtifactError`、`research-package/*` 等带有旧 Artifact 语义的命名。`MAX_REVISIONS` 等限额从通用包 schema 继承，语义上属于幻灯片自己。建议在 AA-02 迁移时一并改名，并把幻灯片限额收归到 `SLIDES_LIMITS` 中自行定义。
- 白板包 `package.json` 中的 `whiteboard:build`（vite build）和插件生产构建（esbuild）是两条管线；幻灯片同理，另外还有 HTML 模板占位符替换。上一轮审核已建议在候选包校验中补齐 `slides/index.html` 的检查，本报告不再重复。

---

## 三、建议的处理顺序

| 顺序 | 事项                                                              | 依据                                   |
| ---- | ----------------------------------------------------------------- | -------------------------------------- |
| 1    | AA-01 幻灯片修订合并或工作副本分层，并补回收与回归测试            | 正常使用即可触发保存阻断，影响用户数据 |
| 2    | AA-02 第 3 步：先加 ESLint 边界规则，对现有违规导入逐项列出豁免   | 改动小，能立即阻止边界继续被破坏       |
| 3    | AA-05 在 architecture.md 中写明持久化契约                         | 纯文档工作，也是 AA-01 中期方案的前提  |
| 4    | AA-02 第 1、2 步：提取共享层与 ui-kit                             | 只移动文件、不改行为，单独提交         |
| 5    | AA-04 / AA-03：随后续功能逐步拆分巨型文件，新白板请求采用共享 RPC | 避免大规模重构，与功能修改同步推进     |
| 6    | AA-06、AA-07、AA-08                                               | 低优先级，先测量再改                   |

以上均为候选整改项，不代表维护者已接受修复。按 [维护流程](../maintenance.md)，是否立项由维护者决定。

---

## 四、本轮实际执行

| 命令或操作                                                                                                        | 结果                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `git status --short`、`git rev-parse HEAD`、`wc -l`、`grep` 导入关系与 hook 数量                                  | 结果见各节                                                                      |
| 检查 `.scaffold/build/addon/content/slides/index.html`（2026-12-06 构建）                                         | 没有 `Zotero.` 或 `ztoolkit` 引用；构建时间早于 HEAD，不代表当前提交            |
| 临时测试 `test/zz-scratch-slides-limit.test.ts`（复用 `test/helpers/slides-fixture.ts`，循环 `saveEdits` 260 次） | 第 199 次后失败，`LIMIT_EXCEEDED`；复现 AA-01。文件已删除                       |
| 临时测试 `test/zz-scratch-slides-perf.test.ts`（0、10×2 MB、12×4 MB 图片，各保存 5 次）                           | 中位数分别为 1.8、44.0、88.1 ms；20×5 MB 超过 60 MiB 包上限，被拒绝。文件已删除 |

- **未执行**：`pnpm run verify`、lint、全仓 unit、Fake Zotero、构建、真实 Zotero 宿主验收。两项临时测试的结论只代表 Node 环境下生产 service 的行为，Gecko 的 IO 与哈希耗时未测量。
- 本轮仓库写入只有本报告，没有修改生产代码、测试或其他文档。

## 五、候选经验（未写入 lession.md）

> **自动保存不能产生有上限或永久保留的记录。** 高频人工保存如果写入不可变或会同步的记录（修订、日志、回执），必须同时设计合并或淘汰规则，并且要覆盖达到上限时的情况。限额检查本身不算保护措施，因为它把“存储增长”变成了“无法保存”。证据：AA-01。

`lession.md` 当前有未提交的修改。为避免覆盖，本轮没有合并这条经验。维护者确认 AA-01 后，再按 L-001 的结构合并即可。

---

## 六、修复记录：AA-01（2026-12-12）

维护者要求修复 AA-01。本次采用第一节“短期止血”的方案，没有改动修订文件格式，也没有改变 Agent 写入、主题绑定或历史恢复的行为。

- **行为**：阅读器标签页的本地保存（`saveEdits`）会检查当前头修订。如果它由**同一个标签会话**写入（`source.agent` 与 `source.sessionId` 都相同），不是历史中的第一个修订，没有 `feedbackIds`，也没有被已提交的审阅线程或本账户的私有草稿作为 `baseRevision` 引用，新修订就替代它：新修订直接以它的父修订为父，提交成功后删除被替代的文件。其他情况仍然追加新修订。因此，修订历史从“每次自动保存一条”变为“每个编辑会话一条”，外加 Agent 写入、主题绑定和恢复各自产生的修订。
- **失败语义**：
  - 无法读取审阅数据时，不替代头修订，按原逻辑追加，保存不会因此失败。
  - 删除旧文件发生在发布之后。删除前会重新读取主文件，确认当前头修订仍是本次发布的那个；如果包已被远端替换，就不删除。删除失败只会留下一个不再被引用的文件。
  - 持有被替代修订 ID 的客户端：写入时得到 `WRITE_CONFLICT`（附带当前修订），读取时得到 `REVISION_NOT_FOUND`。
- **改动文件**：[service.ts](../../src/modules/slides/service.ts)（`isReplaceableEditorHead`、`removeReplacedRevision`，以及 `writeRevision` 统计上限时排除将被替代的文件）、[review.ts](../../src/modules/slides/review.ts)（`slideRevisionHasReview`）、[slides-api.md](../slides-api.md)（界面说明与 API 说明）。
- **回归测试**（[slides-domain.test.ts](../../test/slides-domain.test.ts)）：
  - “autosaves within one editing session…”：修复前在第 200 个修订处失败，报 `LIMIT_EXCEEDED`；修复后连续 250 次保存全部成功，历史中只有创建修订和最新修订，旧 ID 的读取和写入分别得到 `REVISION_NOT_FOUND` 和 `WRITE_CONFLICT`。
  - “autosave keeps revisions from other sessions…”：用于防止过度合并（其他会话、已提交提问、私有草稿引用的修订都必须保留）。把审阅检查临时改为恒真后，该测试失败，说明它能发现这类回归。
- **本次执行**：

| 命令                                                                                                 | 结果                                                                               |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `node --import tsx --test test/slides-domain.test.ts`                                                | 18 通过，0 失败                                                                    |
| `node --import tsx --test test/slides-*.test.ts test/mcp-*.test.ts test/agent-edit-activity.test.ts` | 106 通过，0 失败，0 跳过                                                           |
| `pnpm run test:unit`                                                                                 | 2,454 项：2,448 通过，0 失败，6 跳过（平台或环境相关的已有跳过项，与本次改动无关） |
| `pnpm run test:fake-zotero`                                                                          | 75 通过，0 失败，0 跳过                                                            |
| `npx tsc --noEmit`；对改动文件运行 `eslint`、`prettier --check`；`pnpm run test:suites:check`        | 均通过                                                                             |

- **未验证**：没有运行 `pnpm run build`，没有在真实 Zotero 宿主中编辑演示稿，也没有验证跨设备同步时替代修订的表现。
- **仍未解决**：200 个修订的上限仍然是整份演示稿生命周期内的上限，只是增长速度从“每次自动保存”降为“每个编辑会话或每次 Agent 写入”。长期使用的演示稿最终仍可能达到上限，需要维护者另行决定保留策略（例如回收无引用的早期修订并截断历史，或采用第一节中的“工作副本分层”方案）。被替代修订单独引入的图片目前不会回收，这一点与修复前相同。

---

## 七、第二轮处理记录（2026-12-12）

### AA-02：iframe 构建产物隔离门禁（已完成门禁部分）

- **新增**：[iframe-bundle-isolation.test.ts](../../test/iframe-bundle-isolation.test.ts)，归入 unit 套件。从 `zotero-plugin.config.ts` 读取除宿主入口 `src/index.ts` 之外的全部构建（编辑器、白板、幻灯片 iframe，预览 worker，Mermaid），用发布构建所用的同一份 esbuild（`zotero-plugin-scaffold` 的依赖）打包，然后检查两项：
  1. 输出中不得出现对 `Zotero`、`ztoolkit`、`Services`、`ChromeUtils`、`Components`、`IOUtils`、`PathUtils` 的属性或下标访问，也不得出现对 `Zotero`、`ztoolkit`、`addon` 的 `typeof` 探测；
  2. `src/{addon,hooks,index}.ts` 与 `src/utils/{locale,ztoolkit,prefs,shutdown}.ts` 在输出中的字节数必须为 0。
- **为什么检查产物而不是加 ESLint 规则**：`no-restricted-imports` 只检查直接导入。实测编辑器和幻灯片的打包输入中都包含 `src/utils/locale.ts`，只是被 tree-shaking 全部移除了。而 `getString` 本身设计为在没有 Zotero 时不抛错（用 `typeof Zotero` 和 `Zotero[...]` 回退），所以在沙箱里一旦被调用，表现是界面显示原始文案 ID，而不是报错。最初只匹配 `Zotero.x` 的版本漏掉了这种情况，因此加入了下标、`typeof` 和模块字节两项检查。
- **能否拦截违规**：在 `src/modules/slides/visuals.ts` 的 `blockPlacement` 中临时加入一次真实的 `getString` 调用后，幻灯片构建的检查失败（检出 `typeof Zotero`、`Zotero[`）；撤销后全部通过。
- **未做**：没有提取共享层或 `ui-kit` 包，也没有调整深层相对导入。这属于只移动文件的重构，需要单独提交。

### AA-05：持久化契约（已完成）

在 [architecture.md](../architecture.md#产物持久化契约) 新增“产物持久化契约”一节，内容包括：三类产物在工作副本、发布修订、本机恢复三层各保存什么，编辑器修订号与写入基准各是什么，以及共同规则（已保存的定义、`writeProtectedFile` 冲突保护、本地历史 50 份、同步发布记录的增长要求、AA-01 的替代规则和仍然存在的生命周期上限）。

### AA-06：本轮不改

- 每次保存都重复读取并哈希图片：三次校验中，后两次（`writeRevision` 写入后一次、提交前一次）用于确认包在准备期间没有被同步下载替换，[slides-domain.test.ts](../../test/slides-domain.test.ts) 中有多项并发替换回归依赖它们。已测量的成本不高（48 MB 图片每次保存约 88 ms，Node 环境），Gecko 下尚未测量。为此削弱数据保护不划算。
- 每次编辑都把整份草稿发给宿主：宿主用这份暂存草稿处理关闭、写入失败和恢复。改为按节奏发送会改变关闭边界的语义，而开销尚未测量。按 AGENTS.md 的要求，先在真实宿主中测量再决定。

### AA-07：更正

`packages/slides/src/locale.ts` 用 `SlidesMessages = typeof en` 声明 zh、ru、ja 三张表，TypeScript 已经强制四种语言的键完全一致。第二节中“不在三语键一致性检查范围内”的说法不准确。剩下的问题只是它与 Fluent 是两套机制、翻译需要在两处维护，优先级维持 P3。

### 验证

| 命令                                                            | 结果                                                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `node --import tsx --test test/iframe-bundle-isolation.test.ts` | 6 通过；注入违规后幻灯片一项失败，撤销后恢复                                                               |
| `pnpm run test:unit`                                            | 2,460 项：2,454 通过，0 失败，6 跳过（与上一轮相同）                                                       |
| `pnpm run test:suites:check`                                    | 通过                                                                                                       |
| `pnpm run lint:check`                                           | 失败，原因全部来自未跟踪的 `.agents/` 等用户目录（prettier 82 个文件、eslint 66 个错误）；已跟踪文件均通过 |

### 仍未处理

- AA-01：修订数的生命周期上限和回收策略，等待维护者决定。（已在第八节处理，图片配额见第十节。）
- AA-02：共享层与 `ui-kit` 包的提取。
- AA-03、AA-04：通信协议收敛和巨型文件拆分，计划随功能修改逐步推进。
- AA-06：等待真实宿主中的测量结果。
- AA-07：迁移到 Fluent。
- AA-08：命名清理，计划与 AA-02 的提取一起做。

---

## 八、AA-01 第二步：达到上限时回收旧修订（2026-12-12）

维护者选择了“回收最旧的无引用修订”方案。行为与限制见 [architecture.md](../architecture.md#产物持久化契约) 和 [slides-api.md](../slides-api.md)。

- **实现**（[service.ts](../../src/modules/slides/service.ts)）：
  - `planRevisionPrune` 在修订文件即将超过 200 个时生成计划：一次腾出约 20 个位置，先选不在当前链上的文件，再选链上最旧的部分。被审阅引用或带 `feedbackIds` 的修订、头修订、新修订的父修订都不删除。
  - `retireRevisions` 在发布成功、并确认头修订仍是本次发布的那个之后执行：先写 `revisions/history-start.json`，再删除文件。
  - `sourceRevisions` 遍历到 history-start 标记的修订就停止。
  - 合并（第一步）不再替代已经作为 history-start 的头修订，因为它的父修订已被删除，替代后新修订会指向一个不存在的文件。
  - 历史列表返回每项的 `parentRevision`；如果最旧一项仍有父修订，历史对话框会显示“较早的修订已移除”，新增文案 `revision-history-truncated` 已覆盖四种语言。
- **测试**：
  - [slides-domain.test.ts](../../test/slides-domain.test.ts) 用 230 个不同会话连续保存。修复前在第 200 个修订处报 `LIMIT_EXCEEDED`；修复后每一步修订文件都不超过 200 个，历史列表是最新的连续一段，被提问引用的创建修订仍可按 ID 读取，已删除的修订返回 `REVISION_NOT_FOUND`，列表中最旧的一个可以恢复。
  - 两项变异检查都让该测试失败：不保留被审阅引用的修订；遍历时忽略 history-start 标记。
  - [fake-zotero-slides-recovery.test.ts](../../test/fake-zotero-slides-recovery.test.ts) 检查历史对话框：截断后显示提示，普通演示稿不显示。修复前该测试失败。
- **本次执行**：
  - `pnpm run test:unit`：2,461 项，2,455 通过，0 失败，6 跳过（与之前相同）。
  - `pnpm run test:fake-zotero`：76 通过。
  - `tsc --noEmit`、对改动文件的 eslint 和 prettier 检查均通过。
  - `pnpm run build` 通过。构建时重新生成的 `typings/i10n.d.ts` 还重排了与本次无关的 `markdown-agent-*` 键，这是此前就存在的顺序漂移，已撤回，只保留新增的一行。
- **未验证与限制**：
  - 没有在真实 Zotero 中验证，也没有验证跨设备同步。
  - 旧版插件读取截断后的历史时会报告历史无效，但仍能打开和保存演示稿；文档已提示需要升级所有设备。
  - 被删除修订单独引用的图片仍然不会回收，会继续占用 120 MiB 的图片配额。

## 九、AA-04 第一步：从白板 tab.ts 拆出纯逻辑（2026-12-12）

本步只移动代码，不改变行为，单独提交。

- `src/modules/whiteboard/tab.ts` 从 2,178 行减到 1,867 行。
  - 新增 `native-drop.ts`：Zotero 原生拖放的类型优先级、条目 ID 解析，以及注释和条目来源的解析（`parseDroppedItemIDs`、`resolveNativeAcademicDrop`）。这部分只有类型导入，不依赖宿主运行时，可以直接单测。
  - 新增 `embedded-file-open.ts`：嵌入文件的临时路径生成和打开或另存流程（`openEmbeddedFile`）。
  - 新增 `toast.ts`：`tab.ts` 和 `embedded-file-open.ts` 都用到的提示框。
- 函数体逐行比对，与原代码一致，只有 import 列表不同。[whiteboard-save-integration.test.ts](../../test/whiteboard-save-integration.test.ts) 改为从 `native-drop.ts` 导入这两个函数。
- **本次执行**：
  - `pnpm run test:unit`：2,461 项，2,455 通过，0 失败，6 跳过。
  - `pnpm run test:fake-zotero`：76 通过。
  - `tsc`、eslint、prettier 检查和 `pnpm run build` 均通过。
- **后续可选**：
  - 学术来源的获取和刷新处理（`handleDropAcademicSources`、`handleRefreshZoteroNote`、`handleListLiteratureAnnotations`）以及 `mountWhiteboardUI` 仍在 `tab.ts` 中。
  - 下一步可以把会话生命周期（挂载、转移、关闭）和消息处理表分开，需要先补充针对 surface 转移的行为测试。

## 十、第三轮处理记录（2026-12-12）

### 回归修复：撤销无法恢复已被替代修订中的图片

- **问题**：由第六节的合并提交（42ce3de）引入。幻灯片工作区记录每张图片最后出现在哪个修订中，撤销时从该修订读取图片。同一会话中，如果先保存了带图片的修订 R1，再删除图片并保存，新修订会替代并删除 R1。之后撤销会报 `REVISION_NOT_FOUND`，图片无法恢复，保存也随之失败。修订回收（第八节）删除旧修订后也会出现同样的问题。
- **修复**：
  - [workspace-assets.ts](../../src/modules/slides/workspace-assets.ts) 遇到 `REVISION_NOT_FOUND` 时，改为调用新增的 `slidesService.readStoredImage`。
  - 该方法只接受 `assets/<sha256>.<ext>` 形式的路径，按文件名中的哈希、文件大小和图片格式校验字节。它只供宿主工作区使用，没有加入 MCP 或 `slides.*` 公共接口，`getAsset` 的语义没有变。
- **测试**：
  - [fake-zotero-slides-recovery.test.ts](../../test/fake-zotero-slides-recovery.test.ts) 复现了“改标题、删除图片、撤销”的流程，修复前失败。
  - [slides-domain.test.ts](../../test/slides-domain.test.ts) 检查非内容寻址路径、不存在的哈希和被篡改的字节都会被拒绝。
  - 两项变异检查都让对应测试失败：去掉哈希校验；去掉工作区的兜底读取。

### 图片配额：回收只被已删除修订引用的图片

- **问题**：第六节的合并和第八节的回收会删除修订文件，但只被这些修订引用的图片仍然留在 `assets/` 中，并计入每份演示稿 120 MiB 的图片配额。孤立图片攒满后，任何带新图片的保存都会报 `LIMIT_EXCEEDED`，问题类型与 AA-01 相同。
- **修复**（[service.ts](../../src/modules/slides/service.ts) `removeUnreferencedImages`）：
  - `writeRevision` 判断本次新增的图片会超出配额时，才删除不被任何现存修订文件引用的内容寻址图片，然后重新计算配额。现存修订包括本次将退役、但还没删除的修订，以及正在写入的修订。
  - 任一修订文件不可读时不删除任何图片，按原逻辑报告超限。
  - 只在配额不足时回收，是为了让上一节的撤销兜底在平时继续有效。配额不足时回收之后，打开中的标签页撤销已删除的图片会失败。这一限制已写入 [slides-api.md](../slides-api.md) 和 [architecture.md](../architecture.md#产物持久化契约)。
- **测试**：
  - [slides-domain.test.ts](../../test/slides-domain.test.ts) 中，另一会话的修订持有一张 14 MiB 图片，本会话连续 8 次各换一张 14 MiB 图片。修复前第 8 次保存失败；修复后图片目录不超过配额，当前修订和另一会话修订的图片都可读。
  - 变异检查：忽略其他修订的引用后，保留的图片被误删，测试失败。

### AA-03 第 3 步：白板特权 iframe 决策记录

[architecture.md](../architecture.md) 新增“决策记录：白板继续使用 chrome 特权 iframe”，内容包括：

- 依赖同源文档访问的两项功能：原生拖放、PDF 选区读取，以及粘贴命令控制器。
- 现有补偿措施：消息来源和通道校验、`html: false`、宿主独占数据访问、产物隔离测试。
- 已知不足：`mountRenderedMarkdown` 不做清理，白板页面没有 CSP。
- 三个重新评估的条件，以及一个需要在真实 Zotero 中验证的 CSP 候选方案。

所有事实都核对过 `editor.ts`（`attachDropListeners` 使用 `iframe.contentDocument`）、`protocol.ts`（`readWhiteboardToParentMessageEvent`）和 `nodes/markdown.tsx`。本步没有修改代码。

### AA-02 第 2、3 步：白板控件的公共入口和导入边界规则

- **公共入口**：新增 [packages/whiteboard/src/chrome/index.ts](../../packages/whiteboard/src/chrome/index.ts)，导出图标、`ColorPicker`、`colorPalette`、`StyleMenu`、`StyleOption` 和 `useFloatingStyleBar`。白板包的 `exports` 声明了 `./chrome` 和 `./chrome/controls.css`。幻灯片的 6 个文件改为只从这个入口导入。
- **ESLint 边界**（[eslint.config.mjs](../../eslint.config.mjs)）：
  - `packages/*/src` 不得导入 `src/{addon,hooks,index}` 和 `src/utils/{locale,ztoolkit,prefs,shutdown}`。
  - 幻灯片包另外不得深层导入白板的其他内部文件。
  - 加规则前，注入的 3 个违规都没有报错；加规则后 3 个都被拦截：幻灯片导入 `utils/locale`、幻灯片深层导入 `chrome/FloatingStyleBar`、白板导入 `utils/prefs`。当前代码没有违规。
- **行为不变**：改动前后各构建一次，`slides/index.html` 都是 1,238,787 字节，白板 `whiteboard.js` 字节数也相同。幻灯片产物的哈希不同，原因是模块顺序变化导致压缩后的变量名不同，没有新增组件。
- **没有做**：第 1 步，把 `src/modules/slides/{schema,visuals,page-render,style-css}` 等迁入共享层。幻灯片包仍有约十处值导入宿主目录下的纯模块，迁移会改动几十个导入路径，构建产物隔离测试已能拦截这条边界上的实际风险。迁移最好和 AA-08 的改名一起在一次专门的提交中完成，按目录逐个移动，并在每次移动后跑全量测试。

### AA-04：拆分 `publishSlideChange`（只移动代码）

- [service.ts](../../src/modules/slides/service.ts) 中的 `publishSlideChange` 从 228 行减到 162 行，拆出三个有名称的步骤：
  - `visualReviewSlides`：纯函数，计算哪些页需要视觉复查。
  - `withdrawUnpublishedFiles`：提交失败后，把本次新建的文件撤回 staging 目录。
  - `registerPublishedRevision`：发布后登记上传、同步标题，失败只记日志。
- 撤回逻辑只把嵌套的 `if` 改成提前返回，判断条件与原来相同。暂存、受保护提交、退役修订和通知的顺序都没有变。
- **验证**：
  - 幻灯片与 MCP 测试 96 项全部通过。
  - `test:unit`：2,463 项，2,457 通过，0 失败，6 跳过。
  - `test:fake-zotero`：77 项全部通过。
  - 把 `withdrawUnpublishedFiles` 改成空操作后，现有两项回滚测试失败，说明拆出的路径有测试覆盖。
