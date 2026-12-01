# 项目能力：技能来源

## 左栏开关实施进度（最新）

左栏单项和分组已接入项目 settings 批量接口；同锁规划，冲突拒绝并不写入，五项起确认。仅手动技能按已加载计数，调用权限不变。详情与左栏共享写入 busy。专项服务、API 和组件基线测试通过，但确认取消、失败不伪成功等完整交互覆盖及 UI 验收仍待补充；以下历史只读描述不再适用于左栏。

## 当前补充：单项项目加载操作（2026-11-30）

以下旧阶段的「没有项目开关」描述仅适用于左栏和批量规划；技能详情现通过 `ProjectSkillLoadingControl` → `/api/miro/project-skills` 修改官方项目 `.pi/settings.json`，不写私有 overrides、全局设置或技能文件。完整写入边界见 [settings-ui.md](agents/settings-ui.md#project-skill-loading-detail-2026-11-30)。

- 「本项目加载」只控制 SDK 加载，不改变 `disable-model-invocation`。已加载/仅手动/配置排除展示保持；左栏组控件和批量技能操作仍只读。
- 直接来源用普通绝对路径与精确 `+/-` 配对；全局 npm 包用 `autoload:false` 增量，不替换整包。单独 `+/-` 不能覆盖全局直接来源。
- 恢复继承移除对应精确组合；现有 glob、普通路径声明、普通项目包配置及同名遮蔽等不确定情况拒绝写入并显示原因。首版不支持非 npm 包来源的操作。
- 保存后读取 SDK 事实并刷新列表，详情显示项目选择与 `/reload` 提示；不自动重载任何会话，不撤销历史消息。项目定制聚合摘要尚不统计该详情选择。
- 新回归：`node --experimental-strip-types --test lib/miro-project-skills-settings.test.mjs`。已有三态/只读树测试继续保留；桌面 UI 验收另行委派。

### 实施进度与电脑验收交接

- T1 配置/API：完成隔离 SDK 纵向验证，含跨进程并发与 API 权限拒绝；T2 详情接入：代码与类型检查通过，实际 UI 待验收；T3 自动回归/文档：专项及相邻 30/30、`tsc --noEmit --incremental false`、`git diff --check` 通过。定向 ESLint 无错误，Dialog 原有 effect 警告 1 条。没有 build、重启、提交或操作电脑 UI。
- 电脑验收请使用隔离、已信任的测试项目：打开项目能力 → 技能 → 选择全局直接来源技能，详情关闭「本项目加载」，确认出现配置排除态；再次加载、恢复继承，刷新页面仍符合 SDK 配置。检查只有该测试项目 `.pi/settings.json` 改变。
- 对仅手动技能重复上述流程，加载后仍显示「仅手动调用」，不能变成模型可见。对 npm 包技能操作一项，确认兄弟技能和其他包资源不变；恢复继承后精确增量被清理。
- 检查复杂 glob 配置、未信任项目、遮蔽技能：明确拒绝且无文件变化；桌面和窄屏详情按钮可键盘操作，左栏蓝/橙/灰三态及组禁用行为不变。
- 保存后应出现显式 `/reload` / 新建会话提示；已有空闲会话须手动重载才读取新设置，忙碌会话不自动中断，其他会话不自动重载。保存后如目录刷新报错，重开详情核实事实，不假定保存回滚。

项目能力左栏和子代理技能选择器共同使用 `CapabilityTreeList` 的技能布局及 `DiffFilterBar`，不再分别渲染分组。角色选择器显示「全部 / 已选」而非项目加载状态；检索或「已选」临时展开匹配路径，回到无检索的「全部」后还原折叠状态。组开关显示未选 / 半选 / 全选，作用于整组可选项（含筛选隐藏项），不更改被排除、不可用的已选名称或组外名称。开关只改当前角色草稿，不写项目技能加载配置。明确清空与恢复默认／恢复继承仍是独立操作。全局技能设置仍使用其 [独立的目录树](skills-grouping-plan.md)。

## 历史设计记录：仅展示阶段（不代表当前详情能力）

下文保留当时的设计与三态背景。其中「没有项目开关」「单个与批量都拒绝」「没有写 settings.json 的代码」均为历史语义：当前详情已有上文的官方项目配置控件；只有左栏行/组和批量操作继续只读。以顶部当前补充为准。

- 先保留 SDK 的项目、全局或额外路径作用范围。已知 npm 包直接显示包名，包内已加载技能全部直属该包，不显示 `vendor` 等包内目录，也不把包计作真实目录。
- 非 npm 技能最多分一层：使用最近的有效父目录。跳过 `name/SKILL.md` 的单技能包装目录和 `.pi`、`.agents`、`skills`、`node_modules` 等容器。不跨已确认的来源根向上猜；没有有效父目录时，技能直属作用范围。
- 仅按实际父路径合并。同一作用范围下同名、不同路径的目录用最短可区分的上级后缀，例如 `alpha/review`、`beta/review`。不推断业务类别。右侧技能详情仍显示完整路径。
- 按已加载技能路径去重，优先生效记录。目录总数是当前筛选内独立的有效父目录；范围、包和容器不计入。目录内所有可见技能都已启用才算已开，有部分启用以 `◐` 表示。没有目录不显示 `目录 0/0`。未生效来源单列，不推断目录。
- 左栏各组默认只显示标题，直属技能可单独展开。搜索临时显示匹配技能，清空后恢复此前的折叠状态。技能没有项目级开关，组开关对技能组为禁用并说明原因。角色选择器继续使用自己的角色选中与批量规则。

## 技能只走 Pi SDK（没有第二套启闭）

技能是否加载、是否对模型可见，完全由 Pi 自身决定，与 pi CLI 完全一致：`settings.json` 的 `skills` / `packages` 过滤、包内技能、项目信任，以及 `SKILL.md` 的 `disable-model-invocation`。Web 宿主不再在 SDK 之上做任何按名称的启闭过滤：`lib/miro-project-runtime.ts` 的 `projectSkillsHook` 只是把子代理角色 `skills:` 命名投影（`lib/subagent-skills.ts`）组合在内，本身不增删技能；主会话（`lib/rpc-manager.ts`）与子代理会话（`lib/subagent-runtime.ts`）都经它，所以角色命名限制保持不变。

- 「仅手动调用」（`disable-model-invocation: true`）的技能已加载但不进模型目录，只能用 `/skill:name` 展开；Web 不会自动打开它们，也不会替用户把某技能强制对模型可见。
- `.pi/miro-project-overrides.json` 的 `skills` 表是旧版私有开关，**保留但不执行**：GET 仍返回它（与 `agents` 表一起），`PATCH kind:"skills"` 返回 410 并说明官方配置位置，不再假装能改。`agents` 表的读写不变。
- 项目能力面板的技能行只展示事实：`已加载 · 模型可见` 或 `已加载 · 仅手动调用`，并标出官方配置位置（项目 `.pi/settings.json`、全局 `~/.pi/agent/settings.json` 或包来源的 `packages` 过滤），提供「在全局设置的技能面板修改」入口；`canToggle` 恒为 false，批量规划跳过技能，不计入项目定制摘要。
- 并发写同一 overrides 文件走 `patchProjectOverridesLocked`：`serializeByKey` 进程内串行 + `proper-lockfile` 跨进程锁，**锁内重读**再合并，原子 rename 落盘（与 `mcp-config-file.ts` 同一模式），不会覆盖其他请求/进程刚写入的键。

回归：`node --experimental-strip-types --test lib/miro-project-overrides.test.mjs app/api/miro/project-overrides/route.test.mjs lib/miro-project-capabilities.skills.test.mjs lib/skills-service.excluded.test.mjs`。

## 已安装但被 Pi 配置排除的技能（第三态）

技能行有三态，全部是 SDK 的事实，面板不推断任何一项：

| 态 | 含义 | 面板 |
|---|---|---|
| 已启用 | 在 `getSkills()` 中，模型可见 | `已加载` |
| 仅手动 | 在 `getSkills()` 中，`disable-model-invocation` | `仅手动调用` |
| **被 Pi 配置排除** | 已安装、已解析，但 `settings.json` 的 `skills` / `packages` 过滤把它挡在有效名单外 | `⊘ 被 Pi 配置排除`（虚线徽标） |

**数据来源**：`DefaultPackageManager.resolve()` 保留被排除的路径并标 `enabled: false`，这是 Pi 唯一记录它们的地方（`getSkills()` 看不到）。`loadExcludedSkills`（`lib/skills-service.ts`）取这些路径，用与 loader 相同的 `loadSkills` 调用解析（名称、描述、`disable-model-invocation` 与启用后完全一致），把 SDK 的路径元数据填进 `sourceInfo`，再跑同一个 `annotateSkillGrouping`——所以**被排除的技能落在它启用后所在的分组里**，来源、作用范围、包分组都与有效名单同一套规则。`GET /api/skills` 以 `excluded` 字段返回，旧调用方不读也不受影响。

**不臆造排除原因**：Pi 不报告是哪条规则匹配的，所以面板只给两件 SDK 确实知道的事——`excluded.source`（`auto` / `local` / `npm:…`）和 `excluded.scope`，并据此指出配置文件（`.pi/settings.json` 或 `~/.pi/agent/settings.json`，`skills 过滤` 或 `packages 条目的 skills 过滤`）。被排除的 `SKILL.md` 由 SDK 命名（frontmatter name，否则目录名），不自己编。

**安全与遮蔽遵从 SDK**：`resolve()` 只读文件系统与 settings，不 import 任何扩展；`onMissing` 返回 `"skip"`（同 `readPlugins`），列表永远不会触发安装。未信任的文件夹不应用项目 settings，排除名单相应为空——`skills-service.excluded.test.mjs` 对此有断言。已在有效名单中的路径（符号链接、同名遮蔽的胜者）不会重复出现在排除名单。

**历史：当时没有详情开关，以及原因（现已由顶部方案替代）**：排除行 `canToggle: false`，单个与批量操作都拒绝且零写入，面板给出只读提示和配置路径。实测 SDK 的定向启用形态是 `["!**", "+skills/<name>/SKILL.md"]`——技术上可行，但有两个真实陷阱：把 `!**` 改写成「枚举兄弟」会在包升级新增技能时**无意放开整组**；`["!**/*", "!**/<name>/**"]` 这种「收窄排除」语义相反，目标技能仍然禁用。另外 Web 目前没有任何写 `settings.json` 的代码（只写 `SKILL.md` frontmatter），新增一个需要原子写、跨进程锁、保留用户条目顺序的 settings 写入器，超出本面板的范围。要启用某个被排除的技能，请在官方配置里调整对应条目。

**统计与检索**：排除行不是 `inactive`（它是已安装、已解析的），所以计入作用范围的总数、可被搜索到、但永不计入「已启用」；「已启用」筛选不含它们；不计为「项目定制」。

`SKILL_SIDEBAR_SCREENSHOTS=/tmp/skill-sidebar-shots bash e2e/capabilities-acceptance.sh --skill-sidebar-ui` 在隔离开发服务中验证桌面分组、搜索开关、390px 手机布局并保存三张截图；不会修改真实项目配置。
