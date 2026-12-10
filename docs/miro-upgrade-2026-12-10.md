# 定制补合与 v0.22.0 升级验收

## 第一阶段：已提交的 `miro/main` 补合

获确认后在原目录 `miro/dev` 创建真实双亲 merge `3cc81b3c41d10087e44cd1c38a07feabc3b030fa`，已确认固定 `miro/main` 是其祖先。以下第一阶段结果为当时的核验快照；第二阶段结果见文末。

- 第一亲恢复点：`d6c909a66d8921b714cddc231622662672598d31`。
- 第二亲（固定 `miro/main`）：`0d048424d3b6f9f5519362e562ef99775ee49a55`。
- 两个 merge base：`550533605c3a17f28e99a91251c205da1fb7923b`、`ef517d7c86c6f2fbc66a901d6ff2f2215f905116`。未以任意三点 diff 代替完整功能清单。
- 下阶段官方 v0.22.0：tag object `843212309219f3bb670360a3a3d1f38f22ff3de9`，commit `50ce24a34544d593df951b905930d95175e9096c`；发布时间 `2026-12-10T03:58:58Z`，已 fetch，未 merge。
- 仓库外恢复包、冲突原文、日志：`/tmp/pi-web-main-merge.R3TMTT/`。原 stash `c1ee67cfe2f82a433f52edfdd63394af4df427a6` 仍保留，未重复 apply/pop/drop。

## 合并取舍

1. 完整补回 `0d048424` 的文件标签作用域、侧栏时间/运行状态筛选、全局技能加载管理及源码、入口、三语言文案和回归脚本，不只恢复时间筛选。
2. `SessionSidebar` 保持官方拆分后的结构。main 的快照校验与失败状态移入 `hooks/useSessionCatalog.ts`，不把旧侧栏内联 catalog/poll 复制回来。筛选仅影响显示行；项目与归档菜单操作范围保持原语义。
3. `AppShell` 分离项目清理和文件归属切换，保留 dev 的隐藏 viewer 缓存、编辑草稿、标签关闭顺序及官方长生命周期扩展面板。恢复文件时更新 generation 和 kept tabs；侧聊恢复不得覆盖刚恢复的文件或现存扩展面板；关闭最后一个终端恢复此前活动文件及面板展开状态。
4. 保留 dev 较新的文件管理入口、菜单、Pi 1.8.0、官方宿主和英文资源拆分；恢复的 Fork 文案放进 `forkMessages`，韩语继续沿既有英语回退。没有降回 Pi 1.7 或旧 UI 生命周期。
5. `58d164f6` 的树与第二亲 `55053360` 完全一致，既有能力已在 dev 的祖先中；另核对 `c29378ae` 的 Fork 合并差异和 `eaeb3989` 的测试调整。保留目前隔离信任夹具、子代理枚举/默认类型约束与较新的测试预算，不用旧版测试覆盖新 SDK 适配。
6. 表单、`ChatWindow`、128 Ki 卡片协议和技能概览源码在本阶段未改；未改 `ask_user_web` 或 CLI/headless 取消授权语义。

## 功能保留证据

本表为源码入口与本次自动回归证据，不代表真实 UI 或视觉验收。所有列出的测试均被本次完整 `npm test` 覆盖。

| 定制 | 入口/源码 | 回归 |
| --- | --- | --- |
| 文件标签项目/会话双模式 | Settings → General；`AppShell`、`file-tab-state`、`useFileTabsScope` | `AppShell.file-scope`、`AppShell.side-tabs`、`useFileTabsScope`、`file-tab-state` |
| 时间和 AI 状态筛选 | 侧栏时钟右侧漏斗；`SessionSidebar`、`SessionSearch`、`session-tree`、`useSessionCatalog` | `sidebar-session-filters`、`SessionSearch`、`SessionSidebar`，含初次失败不判为空闲 |
| 全局技能加载与隐藏分离 | Settings → Skills；`SkillsConfig`、`global-skill-loading`、skills GET/PUT | `global-skill-loading`（真实 SDK）、`skills-service.excluded`、`SkillsConfig.dormancy` |
| 会话/回合技能概览 | 顶栏与回合入口；`SkillsOverviewPanel`、`session-skill-reads`、session skills API | 面板、hook、分支读取与 route 测试 |
| 五题型、双模式、官方 iframe 表单 | `MiroQuestionForm`、`extensions/ask-user-form` | 表单组件、协议、入口、卡片集成、Web plugins 测试；原布局未改 |
| 输入框提示词优化 | `ChatInput`、`PromptOptimizeSettings`、prompt-optimize API/hook | prompt-optimize、hook、设置与 route 测试 |
| 新会话分支、URL autofocus | `NewSessionContextBar`、`ProjectWorktreePicker`、`AppShell` | new-session-context、picker、autofocus 与 focus 测试 |
| JSONL 路径复制、MD/JSONL 下载 | 侧栏菜单、`sidebar-actions`、session download API | sidebar-actions、clipboard、session-download 集成测试 |
| 文件标签右键关闭、同机编辑器 | `TabBar`、`file-tab-close`、`OpenInEditor` 和五类入口 | file-tab-close、editor-links、OpenInEditor、viewer 与写入文件标签测试 |
| MCP 分类、插件分组/用途/归档 | MCP/Plugins/项目能力面板；独立分类与展示文件 | category、plugin-group/display/identity/inheritance/seed/bulk 测试；另复跑隔离持久化 |
| 技能来源目录、项目加载控制 | `SkillGroupTree`、项目技能详情和 API | skill-grouping/tree、miro-skill-sidebar、project-skills-settings 与 API 测试 |
| 项目能力、角色 opt-in/提示词/资源 | `components/miro/*`、`lib/miro-project-*`、project APIs | 项目能力交互/浏览器夹具、定义、提示词 A/B、role fields、trust 测试 |
| 子代理目录/五 Tab/批量开关 | `AgentProfileTree`、`AgentsConfig`、profiles API、`subagents` | recursive、tabs、lists-api、资源作用域与信任集成测试 |
| 共享开关、字体及启动门禁 | SettingsUi/CapabilitySwitch、CSS、`miro-start.sh` | group-switch、mono-font、miro-start 测试 |

## 检查结果

日志和退出码位于恢复目录 `logs/`，命令记录在 `checks.txt`。

| 检查 | 结果 |
| --- | --- |
| 完整 `npm test -- --test-concurrency=2` | 退出 0：4660 通过、0 失败/取消、2 跳过；隔离 HOME/USERPROFILE/agentDir，PI_OFFLINE unset |
| 全仓 lint | 退出 0：0 错误，10 条既有警告 |
| `tsc --noEmit --incremental false` | 退出 0 |
| 隔离分类/插件展示/项目技能/UI 状态持久化 | 退出 0：52/52；含跨进程与暂停锁持有者 |
| 修正后的文件作用域/侧聊/侧栏专项 | 退出 0：44/44；其余新增专项同时在完整测试通过 |
| 开发入口 | `curl http://127.0.0.1:30142/` HTTP 200，curl 退出 0；监听 PID 79921 |

中间失败保留：首轮专项 88 通过/5 失败（旧 helper 已删除、提取测试缺少依赖与新增扩展常量）；修正夹具后 44/44。首轮 tsc 发现新增文案未纳入韩语既有 Fork 回退，已修复。一次并行全量/tsc/lint 调用被 120 秒工具期限终止，没有 shell 退出码，不计为完成；后续三项分别完整重跑并保存退出码。

## 使用与未验收项

时间筛选最短路径：打开 `http://127.0.0.1:30142/` → 侧栏顶部时钟右侧漏斗 →「最后活跃」选择今天或最近 3 天；可叠加 AI 状态，点「清除筛选」恢复。今天/最近 3 天按浏览器本地日历计算。

本阶段未做真实页面浏览器交互/截图，HTTP 200 不等于时间筛选视觉或端到端通过。`e2e/file-tabs-scope-live.mjs` 已恢复，涉及真实 HTTP 写入的全局技能脚本不得对真人 agentDir 运行。保持既有 14 项依赖漏洞风险，未 audit fix。本阶段未安装依赖、Next build、切分支、建 worktree、启停服务或修改 30141。

## 第二阶段：官方 v0.22.0（等待提交确认）

固定目标 `50ce24a34544d593df951b905930d95175e9096c`，当前 `MERGE_HEAD`；第一亲仍为 `3cc81b3c…`。恢复包、原冲突、命令及退出码：`/tmp/pi-web-v022-merge.ixxM3A/`。12 个冲突均已解决；第二次 merge 尚未提交，因此目标暂不是 `HEAD` 的祖先。

### 实际取舍与回归

| 范围 | 合并结果与证据 |
| --- | --- |
| 问卷、Close 与头尾 | 继续用新版官方 iframe 宿主，保留 128 Ki 序列化码元、五题型/八题/双模式、宿主唯一标题、无整体蓝框、中间滚动/上下栏固定。卡片 Close 走无值取消；TUI fallback Close 发 Esc，实测 SDK 取消不提交答案、不进入后续逐题流程；Stop 单独测试。未改 `ask_user_web` 或 CLI/headless 授权语义。官方 header/footer 的建立、更新和清理由 `extension-frame`、`ExtensionStatusBar` 及 wrapper 回归覆盖。 |
| 子代理 | 保留项目显式信任/角色 opt-in、空角色不注册 Agent、既有资源选择；合入父级 `stop_subagent`、重复报告抑制、子代理工具排除及继承最近对话。拒绝跨父会话由单测覆盖，SDK 集成验证实际停止及继承；只给测试夹具加 `probe` opt-in。 |
| 全局技能与链接 | `PUT` 仅变更 SDK 已验证的全局资源设置；官方 `PATCH` 编辑有效 cwd 已加载技能的提示词可见性，支持链接和只读诊断。两套开关不互换，项目覆盖、目录分组及会话/回合技能概览保留。 |
| 侧栏与文件作用域 | 保留项目/会话文件作用域、终端覆盖后的还原，并兼容官方终端编号及重启；保留时间/状态筛选，依赖有效运行快照。未读清理改用官方 hook，实际 React 重放测试覆盖；批量归档继续用未筛选输入。 |
| 文件安全与分支 | 子目录只加 `currentBranch` 展示字段，不返回 enclosing checkout 路径或列表、不增授权，继续拒绝子目录的 worktree 写操作。route 夹具验证普通/linked 子目录与同一权限边界。保留同机编辑器入口。 |
| 输入框 | 保留官方快速输入、手机 Enter、列对齐和桌面首次聚焦；复用同一受扩展 UI、模态框和焦点保护的入口承载移动端 `autofocus=1`。提示词优化及技能入口保留。 |

第一阶段逐项证据所列其他既有定制仍保留，并由第二阶段完整套件复核。问卷 bundle 重打成功且字节未变，无需提交生成物。

### 实测与边界

| 检查 | 结果 | 日志（`logs/`） |
| --- | --- | --- |
| `npm ci --include=dev` | 0；8 个 Pi 包均为 1.9.0，undici 8.12.4；未放行 node-pty、protobufjs、unrs-resolver 安装脚本 | `npm-ci.log` |
| 完整隔离 `npm test -- --test-concurrency=2` | 0；4798 通过、0 失败/取消、3 跳过 | `full2.log` |
| 定制与新版宿主专项 | 0；341/341 | `targeted.log` |
| 独立目录持久化 | 0；52/52 | `persistence.log` |
| ESLint、TypeScript | 均为 0；lint 0 错误、10 条保留警告 | `lint-final.log`、`tsc-final.log` |
| 单文件卡片构建 | 0；未执行 Next build | `card.log` |
| `curl` 30142 | 0、HTTP 200，复用 PID 79921 | `http.txt` |

首轮全量 4792 通过、6 失败、3 跳过：官方未读夹具继承生产 React 因而没有 `act`（2 项）；新 SDK 继承对话测试缺本 Fork 的角色 opt-in（3 个子测试与父测试）。修复仅限测试环境和夹具，补跑 11/11 后全量重跑通过。

依赖审计仍报 14 项（6 低、7 中、1 高）；未执行 audit fix。30142 HTTP 200 只证实监听/页面入口，不代表加载到最终依赖、筛选实操或问卷视觉验收。时间筛选最短路径见上；未启动、重启或停止服务，未动 30141，也未部署、推送、切分支或新建工作树。原 stash 保留。若需真实 UI 验收，先授权使用 30142 的隔离浏览器样例；只有确认服务仍加载旧代码且无法通过刷新恢复时，才另请批准重启该 dev 实例。
