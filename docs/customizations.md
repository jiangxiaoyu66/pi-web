# Fork 定制清单

分支、数据目录、启动及同步约定见 [Miro 工作流](miro-workflow.md)；本 Fork 的稳定主线是 `miro/main`，开发集成为 `miro/dev`。首次整理与 PiWeb 0.18.0 / Pi 1.6.0 升级的完整验收见 [升级记录](miro-upgrade-2026-11-25.md)：3820 项通过、0 失败、2 项原有跳过，并完成隔离真实 HTTP 重启与全部定制浏览器回归。下列各功能小节保留其阶段性专项证据，正式服务状态以部署回执为准。

## 会话停靠卡片

上游 [命令卡片 #1885](https://github.com/agegr/pi-web/pull/1885) 必须先执行命令；[通用插槽 #911](https://github.com/agegr/pi-web/pull/911) 未合入。Miro 仅增加会话内的 `pi-web/v1/dock-card` 事件，不修改 `ctx.ui`。插件在 `session_start` 同步提交 `{ command, entry, placement, label, props, onMessage }`，其中 `command` 是已注册的命令名（不带 `/`），`placement` 为 `top` 或 `bottom`，后三项为函数。另可传 `width`（像素，默认 420，不超过聊天区宽度）和 `layout`：`overlay` 覆盖内容，`push`（默认）挤开内容。拖动面板右边缘调宽，拖动横条调高（默认 280px，最高 640px 且不超过视口的 70%）。宽高按命令名分别记忆，双击对应拖动条恢复默认。聊天区变窄只限制显示宽度，不覆盖用户偏好。卡片填满可用高度，由插件控制内部滚动。命令用于定位模块根目录，不用于打开面板。

`lib/web-docks.ts` 和 `app/api/web-plugins/route.ts` 按运行中的会话注册并处理消息；`components/useDockCards.tsx`、`DockCard.tsx` 复用沙箱，右键按命令名记忆位置。收起保留 iframe，重载使旧注册失效。插件调用 `ctx.ui.setStatus("command:/命令名", text)` 时刷新对应卡片数据；已注册的面板替代同键状态按钮和同键文本组件，未注册时仍显示原入口。验收：在 `!sleep 60` 期间打开、勾选、切换上下位置，确认会话无新增命令；`/reload` 后重新打开。上游支持不经命令的同等入口时移除本定制。

## 宿主浮动 Web 卡片调节宽高

浮动 Web 卡片右侧和底部提供拖拽条，居中调整宽高；浏览器持久记住选择，重开面板、刷新页面后仍生效。默认 920×760px，宽 320–1600px、高 240–1600px，实际不超出聊天区域；小屏临时收窄压低，回到大屏恢复偏好。≤640px 隐藏拖拽条。标题栏 24px 恢复图标仅在任一首选尺寸非默认时出现，点击后同时恢复并保存默认宽高；默认尺寸仅因视口受限而变小时不显示图标。方向键微调、双击或 Enter 恢复所选轴。拖动屏蔽 iframe 命中，不重挂载卡片或清空答案；TUI 回退保持原有自然尺寸。

接入：`ExtensionCustomPanel`、`hooks/useResizablePanel.ts`、`app/globals.css`。复用宿主现有分栏缩放，不增加插件 API、协议字段或设置项；扩展本身无法调整外层宿主容器。2026-12-11 检索到相关 [#947](https://github.com/agegr/pi-web/issues/947) 和未合并的移动弹窗 [#1212](https://github.com/agegr/pi-web/pull/1212)，未确认存在等价已发布的浮动卡片调宽能力；上游提供后可移除此接入。回归：`hooks/useResizablePanel.test.mjs`，并在 30142 真实表单验证宽高拖拽、草稿保留、关闭重开与整页刷新记忆、条件重置按钮、键盘、收起展开及窄屏边界；截图位于 `.pi/artifacts/extension-panel-resize/`。生产包尚未核验。

## 浏览历史不启动 Agent，停止可撤回未发送的请求

[上游 #737](https://github.com/agegr/pi-web/pull/737) 串行加载扩展，但不能阻止浏览历史时触发初始化。`useSessionEventStream` 仅在运行状态、已有实例或用户命令需要时连接；`useSessionCatalog` 前台每秒刷新状态。`useSessionModels` 浏览时仅检查目录和缓存，打开模型或推理菜单时再加载完整目录。这些请求由 Web 客户端发起，扩展无法拦截。

`useAgentSession` 在提交前停止时恢复草稿，提交后仍等实际中断，`ChatInput` 显示等待状态。回归见 `hooks/{session-event-stream,hidden-page-stream,model-loading,bash-command,send-recovery}.test.mjs`；手测跨项目切换、启动中撤回和运行中停止。上游提供等价的延迟加载和取消机制后移除对应改动。

## 会话切换优先加载正文并复用预取

`lib/session-view-prefetch.ts` 的预取沿用挂载读取的 `force=1` 磁盘新鲜度检查；本次导航可一次接用进行中或刚完成的完整响应，不再重复请求同一份历史。消费或导航变化后清理，后续挂载仍校验新鲜度；失败预取走正式读取与错误提示，已有分页缓存保持原逻辑。

`hooks/useAgentSession.ts` 在卸载时取消页面历史与状态读取，不停止后台代理。自动模型读取、新 cwd 的工作树和文件树等正文历史加载结束后再启动；同 cwd 已挂载的文件树保留上传与展开状态，显式文件操作不被阻塞。`useWorktreeListing` 和 `FileExplorer` 取消过期列表请求，避免占用 HTTP/1.1 连接。

这是 [Web 历史加载链路](https://github.com/agegr/pi-web/blob/main/lib/session-view-prefetch.ts) 的局部缺陷修复，扩展接口不能协调内置请求。本轮未检索上游 Issue/PR；上游提供等价请求复用后可移除补丁。回归：`lib/session-view-prefetch.test.mjs`、`hooks/session-view-cache.test.mjs`、`hooks/model-loading.test.mjs`、`hooks/useWorktreeListing.test.mjs`、`components/AppShell.history-ready.test.mjs`、`components/SessionSidebar.reads.test.mjs`、`components/FileExplorer.requests.test.mjs`，覆盖预取消费与失效、失败回退、分页缓存、卸载取消与 StrictMode 重挂载、正文优先及同目录文件树保留。

## 文件标签按项目或会话归属

设置 → 常规 →「文件标签跟随」选择项目（默认）或会话。浏览器保存选择并跨标签页同步；两种模式各自保留文件、活动项与阅读位置，刷新清空页内文件状态，不迁移另一模式的标签。会话模式以主会话为归属；首条发送将草稿工作区升格为正式 ID，迟到结果不切走当前聊天。终端、侧聊与扩展面板仍使用原生命周期。

接入：`hooks/useFileTabsScope.ts`、`components/AppShell.tsx`、`components/file-tab-state.ts`、`SettingsPanel.tsx`。保留官方隐藏文件 viewer 缓存和编辑草稿；generation 隔离跨工作区迟到状态，移动/删除仍更新暂存工作区。回归：`components/AppShell.file-scope.test.mjs`、`hooks/useFileTabsScope.test.mjs`、`e2e/file-tabs-scope-live.mjs`。

Web 文件面板没有扩展插槽。此前核对的 [#1107](https://github.com/agegr/pi-web/pull/1107) 仅提供项目恢复；上游提供等价双模式归属后再移除此接入。历史浏览器证据不视为本次合并验收。

## Sidebar conversation filters

The sidebar toolbar's filter button opens Last active (All, Today, Last 3 days) and AI status (All, Running, Ended). Both conditions must match. Calendar boundaries use the viewer's local timezone; Ended means not running, not task completion. Clear filters removes the saved browser preference.

`SessionSidebar`, `SessionSearch`, and `lib/session-tree.ts` filter project, recent, pinned, archive, and search rows only; bulk actions retain their original scope. Main search hits follow family activity/status; side-chat hits use their own. Filtered views wait for catalog details and a valid running snapshot; a failed first poll is not an empty running set. The current catalog hook owns that availability state.

Tests: `lib/sidebar-session-filters.test.mjs`, `components/SessionSidebar.test.mjs`, `components/SessionSearch.test.mjs`. This Web list has no extension slot; remove the customization once upstream offers equivalent filters. The prior Issue/PR search failed with TLS, so upstream plans are unknown.

## 会话技能概览

- 顶部「技能」显示当前分支去重后的技能数；本轮结束后，最终回答的 Token / 费用统计行提供「已读技能 · N」入口，运行中不显示独立计数行。面板沿用「工具 / 系统」的顶部下拉布局，左侧按真实来源、目录分组，搜索和范围切换固定，目录与右侧正文独立滚动；右侧复用 Markdown 渲染和现有 IDE 按钮，不提供源码编辑。
- `lib/session-skill-reads.ts`、`GET /api/sessions/[id]/skills` 从完整分支提取 `read` 对 `SKILL.md` 的调用，不受聊天分页和压缩窗口影响。文件路径用于技能去重，调用 ID 用于读取次数去重，保留跨轮及同轮重复读取；显式失败、已终止且无结果的调用不计入。统计表示读取，不表示完整执行技能。运行时尚未写入 SessionManager 的流式调用暂不计入。
- `hooks/useSessionSkillReads.ts` 隔离会话/分支切换和迟到结果；`SkillsOverviewPanel` 复用技能目录、正文 API 与目录元数据。历史已读但不再可用的路径保留统计，正文仍受原加载目录白名单约束，不扩大读取权限，不写设置、不启动会话。`AppShell`、`ChatWindow` 接入入口与深层历史跳转，`MessageView` 提供精确工具卡定位。
- 上游 [PR #1158](https://github.com/agegr/pi-web/pull/1158) 已提供技能正文 API，本次直接复用。2026-12-09 检索 skill usage / skill panel / skill tracking 未确认等价的会话与单轮统计面板；Web 顶栏和过程统计没有扩展插槽，因此只做客户端接入，不改 Pi 扩展协议。上游提供等价概览后可移除。
- 回归覆盖提取、完整分支、同轮/跨轮重复、分支切换、失败结果、异步隔离、目录分组与独立滚动结构。真实开发版 `/api/sessions/[id]/skills` 已返回 200；浏览器验收被通知权限提示阻塞，待用户处理后继续，不据静态测试宣称视觉验收通过。

## 独立问题表单（测试版）

- **用途**：新增 `ask_user_form`，与原 `ask_user_web` 并存；不替换旧工具、不修改原工具规则。AI 可用 `mode: "form" | "wizard"` 选择整组表单或逐题向导，用户可切换模式、前后跳题且保留答案。支持单选、多选、单行、多行、是/否、内联其他、题数及已答计数、必答校验；标题、说明、选项复用 Markdown 渲染，普通段落换行保留。
- **接入（v0.21.0）**：扩展通过官方 ADR 0008 的 `pi-web/v1/tool-card` 注册 `web/card.mjs`，在 `ctx.ui.custom()` 工厂内同步 `claim-ui`，答案由官方 `done(value)` 返回并重新校验。`ChatWindow` 已移除本工具专属解析，通用 ANSI/custom 生命周期保留。私有 frame 是临时 UI 输出，不是持久化会话格式，因此不保留旧 frame 回退。
- **浏览器模块**：`node extensions/ask-user-form/build-card.mjs` 只重打扩展单文件，不构建 Next。表单组件及样式位于 `extensions/ask-user-form/web/MiroQuestionForm.tsx`；Markdown 渲染、JSON 容量检查、Safari 16.2 的 GFM 邮箱兼容 loader 和构建依赖声明均收在插件目录，不引用主项目的 `components/` 或 `lib/`。构建仍使用 Next 包内的 webpack，但不依赖 Pi Web 源码；React、Markdown 和样式全部打入 `web/card.mjs`，沙箱内无外部导入或网络请求。容量检查与宿主的 128 Ki 协议上限保持一致，宿主仍独立校验。
- **结果与回退**：仍返回 `{ answers, notes: {}, skipped }`；多选返回 `string[]`，内联其他作为字符串/数组项，明确“均不选择”返回 `[]`，未答则 skipped；confirm 不预选，明确否为 `false`。`required` 默认为 false。取消整组不提交部分答案；无 UI 不虚构默认值。普通 RPC 使用标准逐题交互；`tui` 模式先打开可被 Web 卡片接管的 custom，CLI/卡片加载失败时可按 C 明确切回标准逐题交互、Esc 取消。Stop 异常继续抛出，不因取消或 Stop 再弹向导。未提交草稿仅在当前组件内保留，刷新会丢失；多行 placeholder 是提示，不是默认答案。
- **体验**：将整个 `extensions/ask-user-form/` 目录放入 agent 的 `extensions/`，在新会话或空闲会话 `/reload` 后使用。开发网页为 `http://127.0.0.1:30142/`，输入 `/ask-user-form-demo` 或 `/ask-user-form-demo wizard`。演示不调用模型、不执行提交/发布等操作；为便于查看，将演示结果写成当前会话的 custom 消息。本次未更新或重启 30141 稳定版。用户已确认最新布局：五题型、官方 iframe、外层唯一标题、固定取消/提交与进度模式栏、中间题目独立滚动；此确认不代表全部上游功能或其他端到端项目已验收。
- **通用卡片唯一的 Fork 协议差异**：沿用官方 v1 消息和生命周期，将答案、命令卡片消息及 props 的通用容量从 64 Ki 提升到 128 Ki UTF-16 码元，按 `JSON.stringify(payload).length` 计量（含 JSON 转义，不含消息外壳）。表单服务端仍独立执行原 128 Ki 总量和每字段校验；超限保留草稿、不发送、不生成授权。
- **依据与移除条件**：2026-12-09 检索未确认可复用的完整整组表单实现；[Issue #2010](https://github.com/agegr/pi-web/issues/2010) 与已合并 [PR #2021](https://github.com/agegr/pi-web/pull/2021) 涉及 TUI/custom 兼容，不等同于原生多题表单。官方标准对话框无法同时呈现整组问题和多选，故仅新增专用客户端渲染；上游提供等价模式、题型和兼容生命周期后可移除。
- **验证**：`lib/miro-question-form.test.mjs` 覆盖协议、参数/答案校验、独立工具名、AI 模式选择、无 UI、明确否、重复提交、取消/不支持的区别与 Stop 异常；相邻 custom/队列/尺寸回归沿用原测试。真实开发版经安装的独立扩展打开演示，验证五题同窗、两模式保留草稿、前后跳题、必答及空自填校验、Markdown/普通换行、多选自填和 `false`、多行结果提交。390px 模拟确认表单本体不横向溢出并完成提交，但截图被已展开侧栏遮挡，不算手机视觉验收通过。后续浏览器刷新、取消、Stop 与向导初始模式验收遇通知权限提示而暂停，未宣称通过；协议及生命周期自动测试不替代这些浏览器项。未构建 Next 或调用付费模型。最新 fill 布局通过 `MiroQuestionForm` 与 iframe 入口传递高度，入口测试同时检查唯一标题与样式清理；扩展单文件已重打包。

## 输入框提示词优化

- **用途**：主聊天输入框旁提供魔法棒图标，只优化并替换草稿、不发送。成功后可撤回本次优化；人工继续编辑即清除撤回快照。编辑、发送、切换会话/模型/目录及卸载会取消请求并丢弃迟到结果，失败保留原文。
- **设置与模型**：设置 → 常规 → 提示词优化，编辑全局优化指令，默认跟随当前会话模型，也可选固定模型；不改变会话默认模型。配置作为本 Fork 经用户批准的配置例外，保存在 agent dir 的 `settings.json` 的 `promptOptimize` 下，复用全局设置锁并保留其他键；不写项目配置。固定模型不要求会话已选模型。
- **接入**：`hooks/usePromptOptimize.ts`、`components/ChatInput.tsx`、`components/PromptOptimizeSettings.tsx` 和 `SettingsPanel.tsx`；`/api/prompt-optimize`、`/api/prompt-optimize/settings` 及独立 `lib/prompt-optimize*.ts`。复用 SDK `ModelRuntime.completeSimple()` 和凭据处理，只发送指令与当前草稿，不带历史或附件、不创建 AgentSession、不写聊天记录。请求同源/体积校验，60 秒截止、无自动重试，截断或空回复不替换草稿；等待配置锁后再次检查取消信号，避免取消后的延迟写入。
- **官方边界**：Pi 1.6.0 的扩展可以调用 `setEditorText`，但没有 Web 输入框行内按钮和设置小节的插槽，因此最小接入 Web UI，不修改扩展协议。2026-12-04 检索上游 Issues/PR 的 prompt optimize / prompt optimizer / prompt enhancement / prompt optimization：未确认同等功能；[PR #960](https://github.com/agegr/pi-web/pull/960) 为其他前端增强合集，已关闭、未合并，不能视为官方交付。上游提供等价按钮、撤回和模型/指令配置后可移除此定制。
- **回归**：`lib/prompt-optimize.test.mjs`、`app/api/prompt-optimize/route.test.mjs`、`hooks/usePromptOptimize.test.mjs`、`components/PromptOptimizeSettings.test.mjs` 及 ChatInput/global settings/i18n 相邻测试。整合 120 项通过（含 UI `auto` 推理档位不直接传给 SDK 的契约回归），TypeScript 通过，全仓 ESLint 0 错误、4 条范围外既有警告。`e2e/prompt-optimize.mjs` 复用授权的 30143 临时服务，模型调用/会话使用隔离夹具，配置仅写临时 agentDir 并先用唯一标记核验服务目标；9 项浏览器检查通过，含撤回、迟到响应、真实配置保存、固定/跟随切换及 390px 布局，页面错误/非预期写入为空，产物在 `/tmp/pi-web-prompt-optimize-qa/`。原 `.next` 的 HMR 重载循环经备份缓存、重启本次临时服务解决，未改 30141/30142 服务。未据此宣称全量测试、真实付费模型调用或真机软键盘通过。

## 新会话顶部显示当前分支

- 新会话上下文栏只要有分支就显示，包含仓库子目录；没有分支（非 Git、detached HEAD 或尚未取得有效列表）则隐藏。子目录仅显示文本，不提供 worktree 菜单。
- `SessionSidebar.tsx` 从匹配当前 cwd 的响应读取服务端 `currentBranch`（旧响应可从对应 checkout 推得）；`lib/new-session-context.ts` 独立传递展示信息并纳入变化签名，切换目录不沿用旧分支；`ProjectWorktreePicker.tsx` 仅调整 inline 展示。原文件区切换器、`isTopLevel` 和项目身份规则不变，不增加接口、授权或配置。
- 验证：`lib/new-session-context.test.mjs`、`components/ProjectWorktreePicker.test.mjs`、`hooks/new-session-switch.test.mjs` 共 29/29 通过，含子目录只读展示、无分支隐藏、桌面/手机渲染、跨目录旧分支隔离及既有 #1289 身份回归；`tsc --noEmit --incremental false`、改动代码 ESLint、`git diff --check` 通过。未运行浏览器交互、全量测试或构建，未启动服务。
- 此展示属于 Web UI，扩展没有对应栏位插槽。上游提供等价展示后可移除此定制；本轮未进行网络调研。

## 全局技能：加载与隐藏分离

设置 › Skills 的「全局加载」控制 Pi 是否加载这个全局资源；不改技能文件。原有提示词可见性、组开关仍编辑 `disable-model-invocation`，隐藏时手动命令可用。仅管理视图补回可恢复的全局禁用项；若当前项目显式加载该技能，命令、正文读取和手动调用仍按项目实际加载结果判断。同名资源按 Pi 优先级加载。新会话和 `/reload` 读取设置，浏览器刷新不能重载已有会话。

`lib/global-skill-loading.ts` 复用 SDK 资源发现与精确 `-path` 过滤；按来源写全局 `skills` 或包条目的 `skills`。按 SDK 预演后加锁保存；若会连带修改其他技能，不写入。`app/api/skills/route.ts` 和 `components/SkillsConfig.tsx` 提供管理视图；不扩展 Pi 运行时。上游 [#1021](https://github.com/agegr/pi-web/pull/1021) 只有分组开关，提供等价可恢复的加载管理后可移除此接入。回归：`lib/global-skill-loading.test.mjs`（真实 SDK 会话）、`e2e/global-skill-loading.mjs`（隔离目录、真实 HTTP 写入）。

## 复制会话 JSONL 文件路径

普通、置顶或归档会话行的右键 / ⋯ 菜单提供“复制 JSONL 文件路径”。复制的是服务器上**所点会话**的 `SessionInfo.path` 原值，不拼接文件名、不读取正文、不切换会话；远程浏览器得到的仍是服务器路径。未落盘的临时会话不提供此操作。

`lib/sidebar-actions.ts` 和 `components/SessionSidebar.tsx` 接入内置菜单，复用 `copyText` 和侧栏提示报告成功或失败；现有下游右键事件可替换菜单，但不能向内置菜单插入一项。[上游](https://github.com/agegr/pi-web)提供等价操作后可移除。回归：`lib/sidebar-actions.test.mjs`、`lib/clipboard.test.mjs`、`e2e/session-navigation.mjs`。

## 文件标签右键关闭

右键右侧面板的文件标签，可关闭此项、其他、左侧、右侧或全部文件标签；左右按拖动后的显示顺序判断，没有目标的项禁用。操作只移除预览，不修改磁盘文件，不关闭终端、子代理或侧聊。

扩展不能向 Web 标签栏插入菜单。`components/TabBar.tsx` 复用 `SidebarMenu`，`lib/file-tab-close.ts` 计算目标，`components/AppShell.tsx` 一次更新文件列表并沿用单项关闭的选中回退规则。回归见 `lib/file-tab-close.test.mjs`；若[上游标签栏](https://github.com/agegr/pi-web/blob/main/components/TabBar.tsx)提供等价的文件限定操作，可移除本定制。

## 侧栏会话下载

- 在会话菜单下载 Markdown（当前分支可见问答）或 JSONL（磁盘原始记录，可能含其他分支、工具输入输出等敏感数据）。导出所点会话，不切换聊天。
- 保存到浏览器所在设备，不开放服务端任意路径写入。在支持的浏览器使用同一个原生另存为目录记忆标识；回退模式先确认，再按浏览器下载设置保存。
- 接入 `components/SessionSidebar.tsx` 与 `/api/sessions/[id]/download`；侧栏菜单由 Web 客户端管理，不是扩展命令。若[上游](https://github.com/agegr/pi-web)提供等价双格式下载和保存交互，复核后移除此定制。

## URL 启动时聚焦输入框

- **用法**：v0.22.0 桌面默认聚焦。手机或粗指针设备仍需显式打开 `/?autofocus=1`，或在已有 `?cwd=…` / `?session=…` 地址后追加 `&autofocus=1`；其他值不视作移动端 opt-in。
- **实现**：`AppShell.tsx` 在初始导航时保留参数；主 `ChatWindow.tsx` 加载完成、消息框挂载且没有扩展对话框时报告就绪，再调用现有 `ChatInputHandle.focus()`。每次页面加载只尝试一次，不在后续会话切换、轮询或手动失焦后重复聚焦；已有其他控件焦点或模态框时放弃，不抢焦点。
- **边界**：仅聚焦，不发送消息、不请求麦克风、不启动豆包语音；移动端是否弹出当前输入法由实际浏览器和系统决定，PWA 无豁免。
- **验证**：`AppShell.autofocus.test.mjs` 与原 `ChatInput.focus.test.mjs` 共 24 项通过；TypeScript 与改动文件 ESLint 通过。独立无头 Chrome 验证桌面及 393px 手机模拟下参数开/关、聚焦后直接输入、手动失焦后不重抢，均无页面错误；未使用真实 OPPO 验证软键盘。

## 设置与项目能力开关视觉对齐

- 按用户确认的项目能力截图，统一为紧凑描边外壳、灰/蓝/橙轨道与白色滑块；全局开关与 `CapabilitySwitch` 共用 `app/settings.css` 的 `.config-switch`，模块 CSS 仅保留位置与手机命中区域。计数右对齐，既有角色基础信息保持在 Tab 外。不改启停、加载、权限及写入接口。
- Web 设置控件无扩展样式插槽，因此直接复用共享组件视觉，不新增 SDK 配置。上游关联 <https://github.com/agegr/pi-web>；前序 settings consistency / switch settings 检索无明确对应结果，不代表不存在。上游采用等价共享样式时可移除此定制。
- 验证：19 项相关 Node 测试、TypeScript、定向 ESLint、差异空白检查通过；`e2e/settings-switch-style.mjs` 使用隔离的生产 SettingsUi 标记和 CSS 验证 1440/390px、亮/暗模式、三态尺寸及键盘焦点，截图 `/tmp/pi-web-settings-switch-style/`。未进行真实页面全流程或写接口验收。

## 全局子代理配置 Tab 对齐

- **目的**：全局子代理与项目角色编辑器复用 `RoleSettingsTabs`，提供系统提示词、模型、技能、MCP、扩展五个 Tab；技能与扩展名单可编辑，区分默认全部与显式空列表。保留原保存作用域、内置只读、MCP chat-only 限制，不改运行时权限。
- **接入与边界**：`components/AgentsConfig.tsx`、`components/miro/AgentRoleResources.tsx`；技能复用 `RoleResourceList`，目录沿用既有 skills/plugins API，全局角色不列出项目专属资源。Web 设置表单没有扩展注入接口，故复用 Fork 的现有共享组件，不新增 SDK 字段或配置格式。
- **保存与验证**：`lib/subagents.ts` 对扩展名单补齐与技能一致的更新契约：省略保留、`[]` 显式空、`null` 删除，保留未知 frontmatter 和未修改名单原拼写。`components/AgentsConfig.lists-api.test.mjs` 在临时目录验证真实 API；子代理完成 83 项专项测试及 30142 无头浏览器回归，主代理复跑 8 项表单/API 测试、TypeScript 与 `git diff --check` 通过。浏览器写请求使用 mock，不修改真人角色文件；LSP 未确认干净，以实际类型检查为准。
- **移除条件**：上游检索未发现直接对应实现（不代表确定不存在），关联仓库 <https://github.com/agegr/pi-web>；上游提供等价 Tab 与名单编辑后可移除此接入。

## 插件双视图与用途分组

- **目的与范围**：插件设置和项目能力的插件页都有「按来源」「按分组」。按来源保留原列表；按分组把文件型独立扩展和已安装的 npm/git/local 插件包混排，标记全局或项目来源，支持创建、改名、删除、折叠、移动以及未分组。即使只有独立扩展也能新建分组。未安装包及 SDK 的 `builtin:` 伪路径保持只读列表行。分组只整理；仅全局插件包详情保留原单包开关，项目包和独立扩展没有新开关。旧批量 API 保留兼容，页面不再调用。单包禁用覆盖资源过滤的原有风险不变。
- **官方边界**：核对当前 Pi 1.6.0 的 `docs/settings.md`、`docs/packages.md` 和 `docs/extensions.md`：packages 对象仅控制资源加载与过滤，扩展 UI/资源发现没有 Web 管理列表分组插槽，不能用配置表达纯展示分组。本次不修改 SDK 或扩展协议。上游 plugin group / plugin categor 已由前序检索，无直接结果，不推断官方排期；关联仓库 <https://github.com/agegr/pi-web>。
- **复用与数据**：`PluginCategoryViews` 复用通用 `CategoryList`。`/api/plugin-groups/categories?cwd=…` 先校验项目访问权限，读写只返回该 cwd 的分类；成员键区分作用域、包或扩展、原始包来源或 SDK 路径。首次编辑在锁内从原 `plugins-categories.json` 的全局及当前项目桶继承，同名分类合并且保留包归属；之后按 cwd 独立保存在 `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-web/plugin-groups-categories.json`，包括全局条目在此项目视图里的归属。原文件和旧 API 不变，不写资源配置，不 reload。每次打开默认「按来源」。
- **安全维护**：复用 MCP 有界读取、校验、锁和原子写入；崩溃遗留锁按 `docs/agents/mcp-settings.md` 的人工恢复流程，只处理确切的 `plugin-groups-categories.json.lock`，绝不自动删锁。不改变 Pi 信任及资源发现，不读写 MCP/Skills 分类。
- **验证与移除**：`lib/plugin-group-model.test.mjs` 覆盖旧数据继承、同源身份冲突、持久化和跨项目隔离；`e2e/plugins-categories.mjs` 使用隔离模拟数据覆盖只有扩展、同组混排、两个入口及开关边界。上游提供等价展示分组和服务端持久化后，可移除此接入而保留原插件管理行为。

## MCP 展示分类

项目能力面板的 MCP 摘要按服务器名称计数，同名来源中有生效且启用的条目才算已启用。来源树仍按文件列出；详情分别展示文件开关（override 为合并值）、本项目启用状态和最近连接记录。历史记录不是项目 opt-in。

- **目的**：复用现有 MCP 窗口，按项目 / 全局分层，自定义一层分类，支持折叠、新建、改名、删除和移动 Server。
- **为何不只用扩展**：扩展管理 MCP 工具，不能替代 Web 管理页列表布局；本实现不修改扩展 API 或 Pi SDK。
- **独立模块**：`lib/mcp-categories.ts`（版本化结构/增量操作）、`lib/mcp-categories-file.ts`（服务端文件）、`lib/mcp-categories-client.ts`（共享客户端）、`hooks/useMcpCategories.ts`、`components/McpCategoryList.tsx`、`app/api/mcp/categories/route.ts`。
- **接入位置**：`components/McpConfig.tsx` 的作用域列表；`SidebarMenu` 增加可选 Settings 模态层（默认行为不变）；局部样式、三语言文案及类覆盖测试。
- **数据边界**：唯一真源为 `getAgentDir()/pi-web/mcp-categories.json`，即 `$PI_CODING_AGENT_DIR/pi-web/mcp-categories.json`，默认 `~/.pi/agent/pi-web/mcp-categories.json`。这是用户明确批准的个人 fork 配置特例，不是上游 CONTRIBUTING 允许的通用方案。版本 1 保留 global / 精确 cwd 桶、分类、服务归属与折叠；不写 `mcp.json` / `settings.json`，不启停/重连 MCP。删除分类不删除 Server，外部改名视为新 Server。
- **一致性与迁移**：GET 只读；POST 增量操作经进程内队列、跨进程文件锁、锁内重读和原子替换保存。拒绝损坏/未知版本/非普通文件，不覆盖原数据；文件上限 256 KiB，请求体流式上限 512 KiB。多个浏览器通过 focus / visibility / 刷新读取同一服务端文件。读取成功前禁止操作，写失败不冒充保存成功，保留最后确认视图并提示刷新重试。旧 `pi-web:mcp-categories` 仅在服务端不存在时条件迁移；是否导入由服务端锁内判定，已有数据永不被迁移覆盖。空浏览器不创建文件占位；旧 key 原样保留备份，只在导入成功后写 `:migrated` 标记，失败可重试。损坏旧数据可手动修复，或经单独确认跳过当前页面的浏览器导入（不改备份、不创建空文件，确认前重读服务端；服务端读失败不能跳过）。确认后服务端保存/刷新不再依赖 localStorage；仍无文件时重新加载页面会再次询问。迁移标记仅作提示，不保证永不重复迁移：手动删除服务端文件后可能重新导入较旧备份。文件级符号链接被明确拒绝；文件和请求均严格 UTF-8 解码，拒绝非法字节而非替换后覆盖，所有分类字符串边界拒绝孤立代理码元。
- **验证**：本轮 node:test 分类数据/文件/API/hook 与 MCP/菜单/移动布局专项回归 **168/168 通过**，含临时目录、重建 store、独立进程重启读取、跨进程并发、SIGSTOP 超过 11 秒不接管、独立客户端、严格 UTF-8、孤立代理码元渲染回归、空/已有/损坏数据迁移与失败重试，以及 SecurityError 显式恢复。所有文件写测试隔离 `PI_CODING_AGENT_DIR`。`e2e/mcp-categories.mjs` 通过 `PI_WEB_E2E_PORT` 选择已有服务（默认 30141，base/lsof 校验同步），本轮复用 30141、source 私有 autostart 环境并使用共享认证 helper，密码环境不记录 trace，拦截所有分类及配置请求，**10/10 通过**（含 SecurityError 恢复确认按钮）：独立浏览器共享 mock 服务端、折叠重载、键盘焦点及 320/390/768/1440px 布局；浏览器错误为空。`tsc --noEmit`、`npm run lint`、`git diff --check` 通过。LSP 检查 10 个相关 TS 文件，新增错误/警告为 0；`McpConfig.tsx` 的 24 条 Next 71007 回调 props 警告已通过内存文档与 HEAD 对照确认既存，未修改其 API。
- **锁的明确取舍 / 部署要求**：分类文件使用 `proper-lockfile@4.1.2` 的 `stale: Infinity, update: 1000`（有限获取重试），禁止按时间自动接管，以免暂停写入者恢复后覆盖已成功的更新。升级包必须重验 Infinity 契约；部署必须先停止所有使用旧有限 stale 策略的写入进程，再启新版本。SIGKILL/崩溃/断电可能永久遗留 `.lock`，不是无限等待请求；请求会报 `locked`。只有在禁用自动拉起、确认所有相关实例（含暂停进程/共享主机）已退出后，才可备份原 JSON 并 `rmdir` 精确的空锁目录，不能凭 mtime 或默认 `check()` 判死锁，也不能递归删锁或删 JSON。完整安全恢复步骤见 `docs/agents/mcp-settings.md`；本代理不执行停服务或清用户锁操作。
- **回归边界**：本轮未执行构建或全量 `npm test`。额外执行 `lib/i18n/registry.test.mjs` 时，当时既存 zh-TW 六个编辑器键缺失导致全语言键集合检查失败；分类键三语言对齐专项通过，无关编辑器文案由另一代理处理，最终全仓结果以主代理统一复测为准。上游合并后需重跑专项；当前只调用现有 `writePrivateFileAtomicSync`，未修改 `lib/atomic-file.ts`。
- **上游调研**：2026-11-20 对上游 Issues/PR 的分类/group 搜索因 GitHub GraphQL EOF 失败，未据此声称无同类方案或官方排期。
- **可删除条件**：上游原生提供同等作用域隔离、分类操作与安全删除、持久化能力时，移除本地分类模块及列表接入。

## 同机编辑器入口（VS Code / Cursor）

- **目的**：从当前工作目录、文件树行内按钮、文件树右键菜单、聊天中实际写入的文件标签右键菜单，以及文件预览工具栏，打开本机编辑器。支持 VS Code 与 Cursor，首次选择后按浏览器保存偏好；右键或 Shift+F10 / 菜单键可重新选择。
- **边界**：仅通过用户操作在浏览器客户端请求 `vscode://file/…` / `cursor://file/…`。浏览器、pi-web 服务端文件与编辑器须在同一电脑；不检测安装、不执行服务端 shell、不提供远程连接，也不宣称打开成功。浏览器可能拒绝协议或要求用户许可。
- **窗口策略**：文件链接保持编辑器原有窗口定位逻辑；文件夹和工作区链接附加 `?windowId=_blank` 请求新窗口，避免替换当前项目。不增加后端接口；协议是否被具体编辑器版本遵守，仍需本机验收。
- **为何不能仅用扩展**：这些入口属于 pi-web 的文件树、侧栏、聊天标签及预览器 UI；现有扩展 UI 接口不提供这些组件的行内操作插槽。本次仅增加客户端链接，不修改 pi 扩展协议或文件访问授权。
- **接入位置**：`components/OpenInEditor.tsx` 统一选择菜单及用户激活；`lib/editor-links.ts` 统一路径解析与逐段编码；`hooks/useEditorPreference.ts` 统一偏好、同页及跨标签同步。核心接入仅在 `FileExplorer.tsx`、`SessionSidebar.tsx`、`TurnWrittenFiles.tsx`、`FileViewer.tsx`；样式在 `app/globals.css` 与 `app/sidebar.css`，文案在 `lib/i18n/messages/en.ts`、`zh-CN.ts` 与 `zh-TW.ts`。侧栏入口使用 `sidebar-tool-button`，不套用预览工具栏尺寸；下置布局八键（13px 图标、17–26px 按钮），标签布局七键（14px 图标、18px 最小按钮、4px 间距），顺序为终端、文件管理器、编辑器、上传、刷新、忽略文件、变更，下置布局另有末尾搜索。
- **路径语义**：根目录入口使用当前 `explorerCwd`（含当前 worktree），相对文件使用所属 cwd，聊天标签使用已解析的真实绝对路径，不使用显示名或回复中的任意文本。文件和目录明确区分，中文、空格、`#?%:` 单独编码。无 cwd 的相对路径、协议字符串、UNC、控制字符、无效 Unicode、越过相对 cwd 的路径禁用；删除文件的 diff 不提供有效目标。此校验只决定链接是否可构造，不证明文件存在或同机。
- **回归测试**：`lib/editor-links.test.mjs`（路径和协议）；`hooks/useEditorPreference.test.mjs`（SSR、存储不可用、偏好同步）；`components/OpenInEditor.test.mjs`（实际 hook 事件、菜单状态、目标切换、不冒泡、错误提示、五类入口接线及文案）。配合既有 `components/FileViewer.test.mjs`、`lib/turn-written-files.test.mjs` 回归预览及实际写入路径。`e2e/open-in-editor.mjs` 复用已运行的 dev server，通过独立无头 Chrome 和拦截的目录/文件/会话夹具验证真实 UI，不修改用户会话或调用模型。
- **补齐回归**：两个 FileExplorer 测试使用真实 `I18nProvider`，保留原隐藏项及链接授权断言；两种侧栏测试逐个检查所有按钮的顺序、禁用状态、侧栏样式和图标，不再用会漏掉编辑器按钮的属性顺序正则。zh-TW 补齐六个编辑器键，文案测试覆盖三语言。`web-auth.test.mjs` 在同步、可恢复的环境隔离中检查密码未设、空值和非空值，以及省略参数 / 显式 `undefined` 的环境默认语义；保留用户名、错误密码、UTF-8、冒号、非法编码及签名过期断言，不修改生产认证。
- **本轮实测**：专项 77/77、相邻文件树/会话树/i18n/认证安全回归 54/54；认证专项在外层环境密码未设、空值和夹具值三种情况下均 6/6。`tsc --noEmit --incremental false`、全仓 `npm run lint` 通过；改动的三个 TS/TSX 文件经原生 tsserver 语言服务检查，语法和语义诊断均为空。未据此宣称全量测试或 Pi 1.6.0 已验证。
- **浏览器实测**：`e2e/open-in-editor.mjs` 复用 30141，使用 `LC_ALL=en_US.UTF-8` 与服务实际环境凭据；通过共享 `local-server-auth.mjs` 在每个隔离 context 安装路由夹具前登录，不记录 trace。Chrome 两种侧栏布局各验证 260px 默认宽度及 180px 最小宽度：按钮等尺寸、图标一致、不重叠、不裁剪、菜单可用及取消后恢复焦点；保留 1440px 桌面与 375px 手机菜单、行内不冒泡、键盘/右键、下载和各类预览工具栏检查。`pageerror` 与非预期写请求均为空，截图及尺寸记录在 `/tmp/pi-web-editor-e2e/`。媒体内容是夹具，不代表解码通过；桌面协议交接、真实编辑器打开结果及聊天标签的浏览器实测仍待手工验收（聊天标签已有接线测试）。
- **上游关联**：仓库 <https://github.com/agegr/pi-web>；本轮为已批准功能的接续实现，未重复检索 Issue/PR，暂无可确认的对应上游链接，不据此断言上游没有相关计划。
- **可删除条件**：上游提供等价的五类入口、VS Code/Cursor 选择及偏好、同机协议提示、当前 cwd/worktree 与特殊字符路径处理后，删除独立模块及上述接入，改用上游实现。

### 手动验收

1. 在文件区两种布局打开根目录入口，确认首次出现两个编辑器及同机提示；取消应恢复焦点。
2. 悬停文件/目录行，检查编辑器按钮、提及和下载不重叠；Tab 聚焦能显示按钮；点击编辑器不打开预览、不折叠目录。右键、Shift+F10 和菜单键均可选择编辑器。
3. 在真实写入文件标签上右键，确认目标是实际文件而非标签名；普通点击仍打开 pi-web 预览。
4. 检查文本（含 source/preview/diff/binary）、图片、音频、视频、PDF/Word 工具栏。切换项目/worktree/文件后旧菜单不应作用于新目标。
5. 用中文、空格和 `#?%:` 文件名检查请求链接。协议请求无法自动证明桌面应用已打开；最终唤起由用户在本机确认。

## 子代理按来源与目录分组

- **目的**：Agents 设置侧栏按内置、全局、项目及已发现配置目录分组，可折叠，并批量启用/停用组内全部后代；保留单条开关，workspace 来源仍只读。分组 UI 不移动配置文件，不新增自定义分类存储。递归发现补全见下条。
- **接入**：`components/AgentProfileTree.tsx`、`lib/agent-profile-tree.ts`、`components/AgentsConfig.tsx` 及 `/api/subagents/profiles` PATCH 批量入口。复用 Skills 层级样式、共享分组开关和原有配置写入；批量逐项报告失败，写操作在单服务进程内串行化，不承诺跨进程互斥。
- **边界**：Web 设置列表没有对应扩展插槽；递归目录也没有可复用的发现/写路径扩展钩子。`lib/subagents.ts` 补全同 scope 递归发现及既有 profile 原路径编辑/开关/删除，保持信任与跨 scope 优先级；同 scope 根文件优先，其后按相对路径字典序首个有效名称胜出。拒绝符号链接、限制扫描深度/条目/字节；详见 `docs/agents/subagents.md`。不改变 Pi 子代理协议。真实配置迁移必须等所有运行中消费者加载新实现，并在扫描范围外备份后单独执行。
- **递归回归**：`lib/subagent-recursive.integration.test.mjs`、`app/api/subagents/profiles/recursive.integration.test.mjs` 覆盖真实临时目录与 API 原路径写入；上游提供等价递归及原路径 mutation 语义后可移除此补丁。
- **回归**：分组模型、组件及 profiles API 专项测试；浏览器验收结果另记交付摘要。上游查询未完成（本轮环境无 `gh`），不据此判断官方计划；[上游](https://github.com/agegr/pi-web)提供等价分组及批量语义后可移除此定制。

## Skills 按来源与目录分组

- **目的**：按全局/项目/插件来源及目录层级展示技能，减少长列表定位成本；同名但来源不同的插件不合并。
- **边界**：展示层分组，不改变 Pi 的技能发现与执行协议；批量启停复用已有 API，仅更新状态发生变化的叶节点。
- **接入点**：`components/SkillsConfig.tsx`、`components/SkillGroupTree.tsx`、`lib/skill-grouping.ts`、`lib/skill-tree.ts`、`app/settings.css`。
- **回归**：相邻模块 Node 测试及 `e2e/skills-grouping.mjs`。本轮浏览器 8/8 检查通过，覆盖来源隔离、折叠后详情、键盘操作、批量操作互锁/部分失败提示及 1440–320px 响应式布局；没有修改真实技能文件。
- **上游关联**：以 `docs/skills-grouping-plan.md` 的调研为准；本轮合并目标尚未替代此定制。
- **可删除条件**：官方提供等价来源分组、目录层级和批量操作语义时，核对用例后再移除。

## 项目技能加载详情

- **目的与接入**：项目能力技能详情可单项加载、不加载、恢复继承；`components/miro/ProjectSkillLoadingControl.tsx` 接入 `ProjectCapabilitiesDialog.tsx`，通过新 `/api/miro/project-skills` 调用 `lib/miro-project-skills-settings.ts`。扩展无法替换 Web 配置详情控件，因此仅增加这一 UI/API 接入，不修改 SDK 或运行时过滤。
- **配置边界**：只写目标项目 `.pi/settings.json`，直接路径使用普通路径与精确 `+/-` 配对，npm 使用 `autoload:false` 增量；全局配置、SKILL.md、旧私有 overrides 不变。复杂配置拒绝，不做组批量。详情展示加载与仅手动权限区别、显式重载提示；现有会话不自动重载。
- **安全与测试**：canonical/allow-list cwd、SDK 资源身份、信任、普通文件及大小检查，锁内重读、冲突保护、原子替换。锁禁止超时接管，崩溃可能遗留锁。`lib/miro-project-skills-settings.test.mjs` 使用临时 HOME/agent/project，覆盖直接路径、npm 增量/继承、手动权限、兄弟规则、并发及拒绝，断言全局与技能文件字节不变。专项及相邻 Node 回归 30/30、tsc 通过；定向 ESLint 0 错误（既有 Dialog effect 警告 1 条）。没有运行桌面/浏览器验收或全量测试。
- **已知限制**：技能定制汇总暂不统计项目加载选择；非 npm 包及复杂用户规则需手动编辑。左栏支持单项及原子批量加载控制，含不可操作项时整组拒绝；保存后刷新失败应重读核实，运行中会话须手动 /reload。
- **上游依据**（2026-11-30 查询）：[Pi #12550](https://github.com/earendil-works/pi/issues/12550) 维护者确认普通路径和负向路径必须配对；[Pi #11701](https://github.com/earendil-works/pi/issues/11701) 说明过滤作用域；[PR #10688](https://github.com/earendil-works/pi/pull/10688) 未合并，包 manifest 边界仍需防回归。不宣称官方计划交付新能力。
- **可删除条件**：上游 Web 提供同等项目单项官方配置编辑、安全恢复继承与重载提示后移除这些接入，保留官方 settings 数据。

## 插件用途与归档展示

- 在既有插件分组上增加在用/弃用层级、用途说明与只读归档；实际加载状态独立展示。来源视图保留原有管理入口，不修改 SDK 协议或插件配置。
- 新增 `lib/plugin-display-file.ts`、`app/api/plugins/display/route.ts`、显式迁移脚本 `bin/import-plugin-display.mjs`；增量接入 `PluginCategoryViews.tsx` 和 `PluginsConfig.tsx`，复用既有类别列表与安全写入设施。
- 数据：`getAgentDir()/pi-web/plugin-display.json`；用途类别继续在独立 `plugin-groups-categories.json`。不写 settings.json、不移动插件、不修改归档/备份。一次性读取固定 manifest，禁止扫描归档源码/递归 backups。项目说明按 cwd 隔离且检查信任；同名不同来源不合并。
- 本轮专项 Node 测试 21/21、`tsc --noEmit --incremental false`、改动文件 ESLint、`git diff --check` 通过；全仓 lint 0 错误、5 条其他既有文件警告。未运行全量测试或构建。真实一次性迁移导入 43 条种子，加当前展示默认值后 55 条；33 条 archive-only，其中配套 Skill 有独立标识。未将真实清单或个人路径提交到仓库。
- 桌面/390px 手机只读浏览器验收脚本 `e2e/plugins-purpose.mjs` 阻断真实写入；归档无恢复或启用操作。当前说明使用列表内原生折叠详情，尚未接入手机全屏详情层级；已有分组桶经显式迁移锁内增量补齐，仅缺失成员/类别补入，已有分类名、归属及折叠保留；重复运行字节幂等。真实已有桶核验 43/43 弃用种子均有用途归属。新增 `PluginBulkActions.tsx` 独立全局范围入口，只对在用可操作包批量启停，排除归档/弃用/项目/缺失，停用保护 filtered；确认具体清单后复核标签，复用原 API。浏览器批量启停使用 mock，无真实插件写入。上游提供等价展示与安全持久化时可移除此定制。

## 稳定分支启动门禁

- `bin/miro-start.sh` 只启动干净的 `miro/main`，不会自动 checkout 或拉取代码；5 项启动器测试覆盖主线、开发分支、游离 HEAD、脏工作区及依赖缺失。
- 本机 launchd 入口转调用仓库启动器，私有密码配置仍留在仓库外。
- 独立 npm 全局包不承载 Miro 的代码；详细操作与回退要求见 `docs/miro-workflow.md`。
