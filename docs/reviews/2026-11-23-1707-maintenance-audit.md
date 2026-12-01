# 周期维护审核：Markdown 保存与关闭

- 时间：2026-11-23 17:07（Asia/Shanghai）。
- 分支：`codex/all-shortcut-settings`。
- 审核提交：`4449a657e6a02cc0aec6c1b34310a3f3f34d628a`。
- 比较基线：`4924acfe504bfd02003e4b36ca356102e1c9149f`，即周期审核配置建立时的提交。本轮是首份周期报告，该基线不是上次已完成的代码审核。
- 结论：确认一项保存失败后的草稿丢失风险，待维护者接受修复。标签关闭已在生产入口配合宿主边界替身复现；侧栏换附件由调用链证实。没有修改产品代码或测试。

## 2026-12-01 复查与处理

在 `7f052074cdcdd990dd8a199de580c9c8a8c8291a` 复查，普通标签关闭和侧栏换附件仍有上述草稿丢失路径。已修复 MA-20261123-01。Zotero 原生标签页在最终保存成功后关闭，保存失败保留标签与编辑器。侧栏保存失败后保留原编辑器并显示「重试保存」，保存成功后再切换附件。

两项生产入口回归在修复前失败、修复后通过。macOS 上通过 `pnpm run start` 启动隔离 Zotero `11.0-beta.6+c672babc8`，仅让测试笔记的历史目录不可写。两条路径均保留磁盘原文和未保存草稿，恢复权限后重试并重开，核对草稿正文正确。侧栏切换还核对了目标附件未被写入。

直接退出应用和宿主强制销毁窗口仍由 Zotero 管理，本次未验证这些路径的草稿保留，也未进行候选 XPI 安装验收。

## 范围与版本限制

沿 Markdown 编辑、保存、关闭、重开链路检查标签页、侧栏与独立窗口，包含保存协调器、持久化入口、文件历史及正文恢复归属；抽查近期 PDF 批注插入和快捷键是否接入正常编辑链。

未执行真实 Zotero、候选 XPI、跨平台或跨设备验收，未深入白板、迁移、所有快捷键及性能。重开读取旧文件的后果由生产读取路径核对；没有把边界替身中的关闭复现表述为真实 Zotero 重开验收。

本地 `src/`、`test/`、`packages/` 没有未提交差异。开始时已有 `AGENTS.md`、`docs/maintenance.md` 修改，以及未跟踪的 `.agents/`、`.claude/`、`.codex/`、`.cursor/`、`.gemini/`、`lession.md`、批注模板设计文档、宣传素材、`sites/`、`skills-lock.json`，均保留；本轮仅新增本报告并增补 L-001。

只读查询确认 [PR 90](https://github.com/l0o0/scholar-sketch/pull/90) 的远端 head 与审核提交相同。它叠加在 [PR 88](https://github.com/l0o0/scholar-sketch/pull/88) 和 [PR 84](https://github.com/l0o0/scholar-sketch/pull/84) 上，三者当时均未合并。因此结论绑定此分支，不代表最新 main 或已发布版本的完整审核。PR 自述的 CI 与宿主结果仅作已有证据，本轮没有重跑或重新认证那些结论。

## MA-20261123-01：历史备份失败后，默认关闭仍销毁未保存正文

- 严重程度：高，数据安全。
- 可信度：标签关闭在 Node + Happy DOM 的生产入口复现；侧栏换附件为调用链证实。
- 状态：待接受；未创建或修改外部任务，未实施修复。
- 历史关系：相关保存核心及侧栏代码在比较基线已经存在，不是本轮批注或快捷键改动引入的回归。

### 触发条件与后果

编辑器持有尚未成功保存的新正文，其他视图或历史中没有这一份内容；当前没有同步等待产生的提前草稿备份。保存前写入本地历史时因权限或空间问题失败，随后关闭普通 Markdown 标签，或在侧栏选择另一个 Markdown 附件。

原文件正确保持不变，但新正文也没有进入恢复历史。消费保存结果的上层吞掉异常，继续销毁编辑器和注销会话。重新打开只能读取旧正文，失去这份未保存编辑。

### 生产证据

1. [file-safety.ts](../../src/modules/file-safety.ts) 第 142 行先归档旧正文。这一步失败时尚未写主文件，也不会进入第 148–157 行主文件写失败时的草稿归档补救。
2. [persist.ts](../../src/modules/markdown/persist.ts) 第 52–59 行的 `preserveFileDraft` 不是无条件执行：[attachment-sync.ts](../../src/modules/attachment-sync.ts) 第 65–74 行仅在同步等待时调用 `onWait`，另一个分支只处理同步冲突。
3. [tab.ts](../../src/modules/markdown/tab.ts) 第 338 行的原生 `onClose` 调用默认 `closeMarkdownSession({ flush: true })`。第 3376 行使用 `requestSave`，而第 3242 行捕获错误后正常返回；之后第 3424 行销毁 editor、第 3431 行注销 session。导出的 `closeMarkdownTab` 使用同一默认关闭路径。
4. [sidebar.ts](../../src/modules/markdown/sidebar.ts) 第 748–750 行在换 Markdown 附件时等待 `flush` 后销毁旧 editor；第 1056–1063 行的 `flush` 吞掉保存错误。第 916 行起注销同步源并清空旧编辑器。此处指换另一 Markdown 附件，切到 Canvas 或其他非 Markdown 视图会保留隐藏编辑器。
5. 正文不由同步注册表、工作区布局或图片暂存兜底保存：这些分别持有活视图访问器、视图状态和图片字节，不能恢复已经销毁的未保存正文。

### 动态验证与反证

主 agent 通过生产 `mountMarkdownEditorSurface` 挂载标签表面，向生产 EditorHandle 发送 change 消息，再调用生产 `closeMarkdownTab`。仅 Zotero、iframe 与 IO 边界使用替身，保存协调器、持久化和文件保护实现未替换。历史目录创建返回 `EACCES`，文件全在内存中，没有接触用户文库。

实际输出：

```json
{
  "closeResolved": true,
  "sessionRegistered": false,
  "iframeConnected": false,
  "diskContent": "Persisted body",
  "recoveryVersions": 0,
  "saveError": "History directory denied",
  "dirty": true
}
```

诊断断言全部成立，表示错误行为已复现，**不表示产品问题已修复**。完整可重复诊断见附录。

审核 agent 与独立反证 agent 均核查了以下现有保护，主 agent 复读关键路径并运行对应检查：

- 主文件写失败且历史仍可写时，会保存冲突草稿；已有磁盘失败测试通过。不能泛称任何 I/O 失败都会丢稿。
- 普通独立窗口关闭使用 `throwOnSaveError: true`；现有挂载行为测试确认失败后仍保留会话和 UI。侧栏 API 删除前的 `closeItemSession` 也直接等待会拒绝的保存结果。这些入口不纳入本发现。
- `SaveCoordinator` 正确保留 dirty 和 lastError；失败在上层转成可继续销毁的结果，不能靠重写协调器修复。
- 现有 `file-safety.test.ts` 已覆盖历史失败阻止覆盖并允许重试，但测试继续持有草稿，没有走关闭入口。`markdown-window.test.ts` 的源码顺序断言不能证明默认关闭分支的失败语义。
- 八月报告修复的队列竞态和侧栏“不等待保存”与本项不同；未找到接受丢弃失败草稿的设计决定。查询现有开放 PR、GitHub issue 和 Linear 的相关关键词，没有确认到同一问题的既有任务；关键词搜索不等于穷尽所有历史记录。

### 最小处理方向

可取消的视图切换应消费会拒绝的保存结果，失败保留可读取、可重试的草稿及原编辑器。Zotero 原生标签关闭能否取消尚未验证，不能假定只需重抛异常；若关闭不可取消，需要完成明确的正文恢复交接，且确认保存成功。历史目录本身不可写时，不能声称再调用同一备份入口就已安全。

接受修复后，优先通过真实挂载入口覆盖“历史归档失败 → 关闭/换文档 → 草稿仍可读取或已核验恢复副本”，再恢复写入并保存、重开核对正文。原文件和无关文档应保持正确。无需机械枚举所有普通 I/O 错误。

## 本轮保留的设计

PDF 批注工具栏与快捷键汇入 `insertSessionAnnotations`。生产 `pdf-selection.ts` 使用普通 CodeMirror transaction，继续经过 bootstrap change、EditorHandle onChange、`session.save.markChanged()` 和既有 autosave。初始读取、最终提交检查 session/editor 身份、closing、活动状态与权限，同步编辑器提交边界还检查 `expectedValue`。

未找到需要新增保存入口、通用取消框架或另一份正文缓存的证据。批注相关测试源码分段覆盖插入、一次撤销和迟到结果，但本轮未运行它们，也未重新验证原生“插入 → 保存 → 重开”。没有把这一覆盖限制列成生产缺陷。

## 实际验证

环境：Node `v24.18.0`，本地已有依赖；不同于 CI 的 Node 22。本轮未安装依赖或重新构建。

| 检查                                                                                                                                                | 本轮结果与证明范围                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `node --import tsx --test --test-reporter=spec test/save-coordinator.test.ts test/markdown-sync-persist.test.ts test/markdown-export-flush.test.ts` | 38 通过，0 失败、0 跳过；队列、生产持久化与导出保存。文件用例使用并清理自有临时目录。 |
| `node --import tsx --test --test-reporter=spec test/file-safety.test.ts test/reading-selection-integration.test.ts`                                 | 14 通过，0 失败、0 跳过；文件历史与冲突、独立窗口关闭失败保留表面等。                 |
| 附录的 `node --import tsx --input-type=module` 标准输入诊断                                                                                         | 复现默认标签关闭在历史失败后注销会话、移除 iframe，且无新正文恢复副本。               |
| 真实 Zotero / 候选包 / 完整 verify / Fake Zotero 总套件                                                                                             | 未执行；本轮限定只读审核及最小必要验证。                                              |

52 项既有测试通过不消除上述生产入口复现。没有新增永久测试文件或修改测试期望。

报告的 Prettier 检查、`git diff --check` 和报告/经验文件的本地链接目标检查通过。`lession.md` 在本轮修改前已有 Prettier 警告，保留既有条目格式，本轮仅追加 L-001 的两条记录，没有声称全文件格式通过。最终独立复核未发现报告夸大证据或遗漏已知保护。

## 经验与下一步

将“展示错误后正常返回的保存适配器不能作为销毁成功依据；主文件写失败与历史自身失败的保护不同”合并到 [L-001](../../lession.md#l-001一次写入完成不代表最新内容已经保存)，没有增加新强制规则或重复条目。

建议维护者接受 MA-20261123-01 为独立修复任务；本轮不自动领取、提交、合并或发布。下一轮先复核此项处理，再按近期改动选择跨 iframe 异步生命周期主题。首次周期审核尚无复发、修复周期或成本趋势；人工审查时间和模型成本未知。

## 附录：生产标签关闭诊断

本段记录修复前的复现方式，应在历史审核提交执行。IO 全为内存替身，Happy DOM 窗口在结束时清理；不安装依赖，不写生产文件。iframe 仅模拟消息边界，不代表真实 Zotero 或真实 CodeMirror 输入验收。

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict';
import path from 'node:path';
import { Window } from 'happy-dom';
import { mountMarkdownEditorSurface, closeMarkdownTab, closeMarkdownSession } from './src/modules/markdown/tab.ts';
import { sessionRegistry } from './src/modules/markdown/session-registry.ts';
import { clearNoteLibraries } from './src/modules/markdown/note-library.ts';
import { EDITOR_MESSAGE_SOURCE, EDITOR_PROTOCOL_VERSION, computeStats } from './src/modules/markdown/editor-protocol.ts';
import { readFileVersions } from './src/modules/file-safety.ts';

const initial = 'Persisted body';
const draft = initial + '\nUnsaved edit';
const target = '/audit-fixture/note.md';
const disk = new Map([[target, initial]]);
const diagnostics = [];
const win = new Window({url:'https://audit.example/', settings:{disableIframePageLoading:true}});
const frameWin = new Window();
const item = {id:92701,key:'AUDIT001',libraryID:1,attachmentFilename:'note.md',attachmentContentType:'text/markdown',attachmentLinkMode:2,isAttachment:()=>true,isRegularItem:()=>false,isNote:()=>false,isEditable:()=>true,isStoredFileAttachment:()=>false,getField:()=> 'note.md',getFilePathAsync:async()=>target};
function uiElement(doc,tag,options={}) {
  const node=doc.createElement(tag);
  node.classList.add(...(options.classList||[]));
  Object.assign(node.style,options.styles);
  Object.assign(node,options.properties);
  for(const [key,value] of Object.entries(options.attributes||{})) node.setAttribute(key,String(value));
  for(const child of options.children||[]) node.append(uiElement(doc,child.tag,child));
  return node;
}
Object.assign(globalThis, {
  __buildVersion__:'0.2.28',__buildTime__:'2026-11-23T09:02:27Z',
  addon:{data:{config:{addonRef:'bamboo',addonName:'Scholar Sketch'}}},
  ztoolkit:{log:(...args)=>diagnostics.push(args),UI:{createElement:uiElement},getGlobal:key=>win[key]},
  PathUtils:{join:path.join,parent:path.dirname,filename:path.basename},
  IOUtils:{exists:async p=>disk.has(p),getChildren:async p=>[...disk.keys()].filter(k=>k.startsWith(p+'/')),readUTF8:async p=>disk.get(p),makeDirectory:async()=>{throw Object.assign(new Error('History directory denied'),{code:'EACCES'});},writeUTF8:async(p,value)=>{disk.set(p,value);}},
  Zotero:{locale:'en-US',debug(){},logError(){},getMainWindow:()=>win,DataDirectory:{dir:'/audit-data'},Prefs:{get:key=>key.endsWith('featureUpdatesSeenVersion')?'0.2.28':key.endsWith('markdownToolbarMode')?'always':undefined,set(){}},Libraries:{userLibraryID:1},Items:{get:()=>item,getAll:async()=>[item]},Attachments:{LINK_MODE_LINKED_FILE:2,LINK_MODE_LINKED_URL:3},File:{getContentsAsync:async p=>disk.get(p)},Notifier:{registerObserver:()=>1,unregisterObserver(){}}}
});
let session;
try {
  const host=win.document.createElement('main');
  win.document.body.append(host);
  session=mountMarkdownEditorSurface({sessionID:'audit-close-failure',surface:'tab',item,path:target,content:initial,storageLabel:'linked',win,container:host,isActive:()=>true,updateTitle(){}});
  const iframe=session.view.editorHost.querySelector('iframe');
  Object.defineProperties(iframe,{contentWindow:{configurable:true,value:frameWin},contentDocument:{configurable:true,value:frameWin.document}});
  const message=(type,payload)=>win.dispatchEvent(new win.MessageEvent('message',{data:{source:EDITOR_MESSAGE_SOURCE,v:EDITOR_PROTOCOL_VERSION,channel:`${session.tabID}:${item.id}`,type,...(payload?{payload}:{})},source:frameWin}));
  frameWin.postMessage=command=>{if(command.type==='requestSnapshot') message('snapshot',{requestId:command.payload.requestId,rev:1,value:draft,stats:computeStats(draft)});};
  message('ready');
  await session.editor.ready;
  message('change',{rev:1,changes:[{from:initial.length,to:initial.length,insert:'\nUnsaved edit'}]});
  assert.equal(session.editor.getValue(),draft);
  assert.equal(session.save.dirty,true);
  const result=await closeMarkdownTab(session.tabID);
  const versions=await readFileVersions(item);
  const evidence={closeResolved:result,sessionRegistered:!!sessionRegistry.get(session.tabID),iframeConnected:iframe.isConnected,diskContent:disk.get(target),recoveryVersions:versions.length,saveError:session.save.lastError?.message,dirty:session.save.dirty};
  console.log(JSON.stringify(evidence));
  assert.equal(result,true);
  assert.equal(sessionRegistry.get(session.tabID),undefined);
  assert.equal(iframe.isConnected,false);
  assert.equal(disk.get(target),initial);
  assert.equal(versions.length,0);
  assert.equal(session.save.lastError?.message,'History directory denied');
  console.log('REPRODUCED: production tab close resolves after history failure, removes the editor, and leaves no persisted draft. Host/iframe/file boundaries are in-memory substitutes.');
} finally {
  if(sessionRegistry.get(session?.tabID)) await closeMarkdownSession(session.tabID);
  clearNoteLibraries();
  await frameWin.happyDOM.close();
  await win.happyDOM.close();
}
JS
```
