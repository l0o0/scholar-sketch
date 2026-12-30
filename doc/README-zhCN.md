<p align="center">
  <img src="../docs/icons/scholar-sketch-logo.png" alt="Scholar Sketch — Read · Organize · Think" width="640" />
</p>

<h1 align="center">Scholar Sketch</h1>

<p align="center"><strong>Markdown &amp; Whiteboard for Zotero</strong></p>

<p align="center">Zotero 中的 Markdown 编辑器与可视化白板</p>

<p align="center">
  <a href="https://www.zotero.org"><img src="https://img.shields.io/badge/Zotero-9%2F10%2F11-green?style=flat-square&amp;logo=zotero&amp;logoColor=CC2936" alt="Zotero compatibility" /></a>
  <a href="https://github.com/l0o0/scholar-sketch/releases"><img src="https://img.shields.io/badge/version-0.2.38-blue?style=flat-square" alt="version" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-orange?style=flat-square" alt="license" /></a>
</p>

<p align="center">
  <a href="https://openai.com/zh-Hans-CN/form/codex-for-oss/"><img src="../docs/icons/codex-for-open-source.svg" width="240" alt="OpenAI · Codex for Open Source" /></a><br />
  感谢 <strong>OpenAI</strong> 对 Scholar Sketch 开源项目的支持。
</p>

Scholar Sketch 为 Zotero 扩展 Markdown 笔记与可视化白板，让文献、PDF 注释和想法在同一工作空间中连接起来。

[English](../README.md) | [简体中文](README-zhCN.md) · [下载安装](https://github.com/l0o0/scholar-sketch/releases/latest) · [Skills 与 MCP](#skills-与-mcp)

## 功能

- **Markdown 编辑**：Live 即时预览、源码编辑与阅读预览，支持表格、图片、公式和脚注。
- **MD 流程图**：使用 Mermaid 在笔记中编写流程图、时序图和思维导图，支持实时预览、深浅主题及 HTML/PDF 导出。
- **双链笔记**：`[[笔记]]` 链接、目录、反向链接侧栏与文库全文搜索。
- **研究白板**：组织文献、注释、笔记和附件，通过分组与连线梳理想法，支持批量样式和自动布局。
- **稿件审阅与协作**支持选段批注、本机草稿和改写候选方案，可在「建议模式」和「自动起草」之间切换。[Markdown 审阅](../docs/markdown-api.md#document-review)
- **演示文稿**可从白板大纲创建。在 Zotero 标签页内直接编辑文字、图表和公式，拖动图形标注，使用演讲备注放映，并导出 PDF、逐页 PNG 或可编辑的演示文稿包。[幻灯片说明](../docs/slides-api.md)
- **交给 Agent** 可在 Zotero 中启动本机 Pi 或 Oh My Pi（OMP），处理一份授权的笔记、白板或演示稿。默认只读，运行中可补充指令或停止。[使用说明](../docs/research-mcp.md#从-zotero-启动-pi-或-omp)
- **本机 MCP** 可授权客户端读取、审阅或编辑指定研究文件。随插件提供的 [Scholar Sketch Skill](../skills/scholar-sketch/SKILL.md) 指导 Agent 修订 Markdown、整理白板证据和编辑幻灯片，并实时展示草稿。[连接与更新说明](../docs/research-mcp.md)
- **Zotero 联动**：将文献拖入白板，浏览 PDF 注释，或从文字批注生成 Markdown 笔记。
- **便携文件**：使用 `.md` 与 JSON Canvas `.canvas` 格式；笔记可连同图片导出到 Obsidian 等工具，白板可导出 PNG、SVG 或 Markdown。
- **保存与恢复**：自动保存、本地历史与文件冲突检查，支持标签页和独立窗口。

## 安装

支持 **Zotero 9 / 10 / 11 桌面版**。

插件界面跟随 Zotero 的语言设置，支持简体中文、英语、俄语和日语。Zotero 使用日语时，幻灯片编辑器显示英文。

1. 从 [Releases](https://github.com/l0o0/scholar-sketch/releases/latest) 下载 `scholarsketch-v{version}.xpi`。
2. 在 Zotero 中打开 **工具 → 插件 → 齿轮 → 从文件安装插件…**，选择下载的文件。

### 从 0.2.x 升级到 0.3.0 及以后版本

0.2.38 是旧插件 ID 的最后一次更新。部分用户更新 Zotero 后，旧版会从插件列表消失。新版更换了插件 ID，需要手动安装一次。

1. 先从 [发布页](https://github.com/l0o0/scholar-sketch/releases/latest) 下载 **0.3.0 或更高版本**。如果目前只有 0.2.x，请保留当前版本，等新版发布。
2. 保存工作，关闭 Scholar Sketch 标签页和窗口。在 **工具 → 插件** 中移除 0.2.x 旧版。如果旧版已消失，跳过移除。重启 Zotero。
3. 按上方步骤安装下载的 XPI。如果列表里已有 0.3.0 或更高版本，保留它即可。继续使用原来的 Zotero 配置和文库，文档与设置保留在原处。

## Skills 与 MCP

[Scholar Sketch Skill](../skills/scholar-sketch/SKILL.md) 教 Agent 如何整理笔记、白板和演示稿。**MCP 决定它能访问哪些文档。** 插件已内置 MCP 服务，单独安装 Skill 不会授予文库访问权限。

### 让 AI 助手安装 Skill

**推荐使用插件生成的安装指令。** 在 **Zotero 设置 → Scholar Sketch → 打开设置 → MCP** 中点击「复制安装指令」，直接粘贴给能安装 Skill 的本机 Agent。指令包含与当前插件匹配的 `SKILL.md`、插件版本和本机回环地址，不含凭据。HTTP 服务离线时，指令会说明地址暂不可用。

Agent 会安装 Skill，协助配置客户端以连接插件内置的 MCP 服务。新建连接时，请亲自在「MCP」页选择文档和权限，通过客户端的安全输入框或本机私密配置文件导入凭据。**请勿把凭据或 JSON/TOML 配置粘贴到聊天中。** 连接后，Agent 会做只读验证并给出上手示例。

也可以直接把下面这段话发给 Agent。

```text
请从以下官方目录读取 SKILL.md，按其中的安装步骤为当前客户端安装
scholar-sketch Skill 并连接 Zotero 内置的 MCP 服务。
https://github.com/l0o0/scholar-sketch/tree/main/skills/scholar-sketch
优先使用与我的插件版本匹配的文件。覆盖本地修改前先问我。
请勿在聊天中索要或展示凭据。完成后只做只读验证，说明结果并给出使用示例。
```

**手动安装 Skill。** 在 GitHub 打开 [Skill 目录](https://github.com/l0o0/scholar-sketch/tree/main/skills/scholar-sketch)，切换到与插件版本匹配的标签，将整个目录复制到客户端的用户级技能目录，保留 `scholar-sketch/SKILL.md` 路径。也可以用 Node.js 和 [Skills CLI](https://github.com/vercel-labs/skills) 执行以下命令，按提示选择客户端，再重新加载技能列表。

```sh
npx skills add l0o0/scholar-sketch --skill scholar-sketch -g
```

### 连接本机 MCP 客户端

请使用 Zotero 10 或更高版本，保持 Zotero 运行并开启本机 HTTP 服务。同一台电脑上的客户端须支持 MCP `2026-07-28` 的 Streamable HTTP。

1. 在 **Zotero 设置 → Scholar Sketch → 打开设置 → MCP** 中填写连接名称，点击「选择 Zotero 条目…」。首次建议只选一份测试文档，仅保留「读取」，再点「授权连接」。选择父条目会同时授权其现有和今后新增的受支持附件。
2. **复制的配置含有访问凭据，请勿发到聊天、Issue 或代码仓库。** 点击「复制 HTTP 配置（JSON）」，将 `mcpServers` 下的新连接合并到客户端的用户设置。使用兼容的 Codex 客户端时，可点「复制 Codex 配置（TOML）」，将该配置段合并到 `~/.codex/config.toml`。支持读取配置格式并不代表协议版本兼容。
3. 重新加载客户端，将下面这段话发给 Agent 做只读验证。

```text
请只使用 Scholar Sketch 连接，调用 resources/list、tools/list 和 research_capabilities，
只列出授权文档标题和可用工具。不要读取正文，不要修改任何内容。
```

确认列表中只有预期的文档，且 Zotero 显示「HTTP 连接已激活」。[查看兼容性、排错和授权说明](../docs/research-mcp.md)

## 界面预览

**研究白板：连接文献、注释与想法。**

![Scholar Sketch 研究白板：文献、注释、问题、观点与总结卡片](../docs/screenshots/research-whiteboard.jpg)

**Markdown：实时编辑与双链引用。**

![Scholar Sketch Markdown 编辑器：表格、双链笔记、目录与引用侧栏](../docs/screenshots/markdown-linked-notes.jpg)

<details>
<summary>批量调整卡片和连线样式</summary>

![Scholar Sketch 多选样式菜单](../docs/screenshots/canvas-batch-styles.jpg)

</details>

## 快速开始

- **写笔记**：选择 **Scholar Sketch → 新建 Markdown 笔记…**。先选中文献可创建其附属笔记；取消选择则在当前文库或分类下创建独立笔记。之后双击 `.md` 附件即可继续编辑，输入 `[[` 可链接其他笔记。
- **斜杠菜单**：在空白段落输入 `/`，筛选命令后用 ↑/↓ 和 Enter 插入。检索关键词默认跟随 Zotero 语言，也可在 Markdown 设置中改为英文或拼音。
- **转换原生笔记**：选中 Zotero 原生笔记，右键 → **Scholar Sketch → 将笔记转换为 MD**。新附件保留受支持的图片与来源链接，原笔记不变。
- **引用文献**：输入 `[[` 后按标题检索，候选列表显示 Zotero 条目类型图标，并可切换 **全部**、**常规条目**、**笔记/附件**、**已打开**。其中“已打开”包含当前 Zotero 窗口所有已打开标签页中的附件及其父条目。Tab 立即循环切换分类，Shift+Tab 反向切换，↑/↓ 选择条目，Enter 插入，Esc 关闭弹窗；切换分类后仍可直接继续输入。
- **建白板**：选择 **Scholar Sketch → 新建白板…**，拖入文献、添加卡片并连接想法。按住 **空格** 拖动可移动画布。
- **复用样式**：选中卡片或图形，点击 **格式刷** 后再点击目标；双击格式刷可连续使用，按 **Esc** 退出。右键菜单也支持 **复制样式** 和 **粘贴样式**，多选粘贴可一次撤销，并保留目标的内容、文献引用和尺寸。
- **重新打开文档**可用 **Scholar Sketch → 最近打开**。Markdown 笔记、白板和幻灯片按最近打开时间排列。要把一个分类整理为白板，可选择 **Scholar Sketch → 从分类新建白板…**。
- **试用示例**：选择 **帮助 → Scholar Sketch：创建示例白板**。

存储附件可随 Zotero 文件同步；链接附件需自行同步。本地历史仅保存在当前设备。

### 在 MD 笔记中绘制流程图

直接在 `.md` 笔记中用 Mermaid 描述节点和连接，即可生成流程图、时序图或思维导图，适合记录研究步骤、实验流程和知识结构。图表源码保存在笔记中，可随时修改，无需先绘图再插入图片。

将下面的代码块粘贴到笔记中，即可创建一个从阅读文献到连接想法的流程图：

````markdown
```mermaid
flowchart LR
  A[阅读文献] --> B[整理笔记] --> C[连接想法]
```
````

- **查看与编辑**：在实时预览中将光标移出代码块即可显示图形，点击图形可重新编辑源码；阅读预览也会显示图形，源码模式则保留代码。
- **主题与导出**：图表适配浅色和深色主题，导出 HTML/PDF 时会嵌入图形。
- **离线使用**：渲染器随插件提供，按需加载，无需联网。语法错误或图表过于复杂时，会保留源码并显示提示。

## 文档

- [完整使用指南：Markdown、文献链接、白板与快捷键](../docs/user-guide.md) · [English](../docs/user-guide.en.md)
- [双链与导出](../docs/obsidian-links.md)
- [保存与历史恢复](../docs/file-safety.md)
- [功能使用说明](../docs/markdown-canvas-release-features.md)

<details>
<summary>开发与插件集成</summary>

先读[协作与 Agent 规则](../AGENTS.md)、[维护流程与试点进度](../docs/maintenance.md)，涉及发行时再读[候选验收与发布推广](../docs/releasing.md)。

使用与 CI 一致的 Node.js 22（至少 22.16.0）和 pnpm 9.15.9。

```bash
pnpm install --frozen-lockfile
pnpm run verify      # 测试归属、lint、unit/fake 测试及构建
cp .env.example .env  # 配置 Zotero 开发环境
pnpm start           # 构建并启动 Zotero
pnpm run build       # 生成 XPI
```

[浏览器测试](../docs/fake-zotero.md) · [Markdown API](../docs/markdown-api.md) · [Canvas API](../docs/canvas-api.md)

真实 Zotero 验收独立于 Node/fake 检查。CI 生成候选包，由维护者明确验收并推广同一份包。

</details>

欢迎通过 [Issues](https://github.com/l0o0/scholar-sketch/issues) 反馈问题或提交 PR。

基于 [Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template) 与 [markdown-it](https://github.com/markdown-it/markdown-it) 构建。

[AGPL-3.0-or-later](../LICENSE)
