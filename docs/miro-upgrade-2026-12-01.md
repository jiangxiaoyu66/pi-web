# PiWeb v0.20.0 / Pi 1.7.0 升级验收

## 固定恢复点与边界

- 稳定恢复点：`58d164f6e333353f1bd21eed39b58494b1c75fcb`（含定制提交 `55053360`）。
- 旧官方基线：`432366bd510c72ce7b678a6cb1220f9cac1ed56c`。
- 本轮候选基线：官方 v0.20.0 `ef517d7c86c6f2fbc66a901d6ff2f2215f905116`，不是后续 main。
- 分支：`sync/0.20.0-20261201`；worktree：`../pi-web-worktrees/upgrade-20261201`。
- 在独立 worktree 以 `git merge --no-commit` 适配；用户已确认最终复核后提交、合入推送 `miro/main` 并更新后台稳定服务。不额外打 tag；全局 CLI 已是 1.7.0，无需升级。私有授权/原型文件不提交。

## 冲突与语义适配

20 个冲突文件逐块合并，不使用整文件 ours/theirs。保留项目能力、项目角色 opt-in、内置角色继承、显式空名单、递归角色目录、MCP/Skills/插件分组及用途归档、下载/复制 JSONL 路径、编辑器协议入口、文件标签菜单、autofocus 和分支展示。

- MCP 路由采用官方共享拒绝/名字解析函数，仍接受 `enabled:null` 恢复继承，且恢复前检查实际生效配置的 Web 密码引用。
- 角色 UI 采用官方 `ConfigField`，保留五个资源 Tab 和可编辑名单；运行时采用官方每次派发重读默认角色及 npm 包根解析，保留可调用角色枚举、提示词可用性约束和空列表不注册 Agent。
- 官方新增包作用域/手动压缩集成测试显式创建隔离项目授权和 opt-in；不能通过恢复全局角色自动可调用来让测试通过。
- 会话菜单同时保留官方“插入聊天”、定制下载与复制路径；测试覆盖实际顺序。
- 文件列表采用官方新建/移动/改名/删除/上传和快捷操作容器，并保留编辑器按钮与键盘/右键选择。文件行右键仍是编辑器选择，官方管理操作从 ⋯ 菜单进入；根目录文件管理器入口保留在官方菜单。侧栏保持下置八键/标签七键（新增文件夹替代原独立文件管理器按钮的位置）。不增加后端授权。
- `mcp-config-helpers` 的共享错误模块改为相对导入，使非 Next 的独立定制模块测试也可加载。
- 外部 SDK 写会话测试总预算从 15s 调整为 60s，避免冷启动超过总预算后影响后续用例；发现外部文件的 3s 断言不变。

## 安装与锁

发布目标已经将全部八个 `@earendil-works/*` 直接依赖精确固定到 `1.7.0`，包括 SDK 的内部包。`package-lock.json` 被跟踪且发布 workflow 使用 `npm ci`，保留官方同步的锁，不忽略或删除它。

最初 `npm install --ignore-scripts --package-lock=false` 解析到新的间接 Markdown 包，触发 Safari lookbehind 契约失败；此安装不作为验收。之后以 `npm ci --include=dev --ignore-scripts --prefer-offline` 按官方锁重新安装，Safari 与 Pi 契约恢复通过。安装前审阅根 postinstall；安装后审阅 node-pty prebuild/post-install 与 protobufjs postinstall，执行当前平台所需 node-pty 检查和根 `prepare-terminal.js`；不运行第三方未知安装代码。

## 验证进度

所有测试/构建使用临时 HOME、`PI_CODING_AGENT_DIR` 和夹具项目；不向真人配置写入。日志在 `/tmp/piweb-020-*`。

- TypeScript `--noEmit --incremental false`：通过（`tsc-final.exit=0`）。
- 全仓 ESLint：通过，0 错误、4 条既有警告。
- Pi pin / SDK internals / Safari loader：13/13 通过。
- 修复后角色包作用域、手动压缩及 MCP host 等专项：33/33 通过。
- 编辑器/角色/侧栏定向回归已执行；侧栏和菜单更新后专项通过。
- 隔离浏览器共享开关样式：桌面/390px、亮暗模式、三态、键盘焦点通过，截图 `/tmp/pi-web-settings-switch-style/`。
- 首轮官方锁全量：4257 项，4233 通过、21 失败、1 取消、2 跳过。新增官方角色测试缺少 Fork opt-in 夹具是主要失败原因，已修复；MCP 启动状态在负载下曾未及时变为 failed，专项重跑通过。受控并发全量和生产 build 的最终结果待下节补充。

## 风险与未验证

- 官方锁 `npm audit`：15 项（5 low / 7 moderate / 3 critical）；critical 为 Windows `cross-spawn <7.1.0` batch command injection（GHSA-ghv9-86vm-4v8m），传播至 Pi MCP / SDK。当前 macOS 验证不代表 Windows 安全；未擅自 audit fix 或 overrides，修复需另行评估。
- 真实桌面 VS Code/Cursor 协议交接、真实手机输入法、真实 MCP/OAuth 和模型调用不在隔离验收范围。
- 用户已授权稳定部署；部署前仍需核对云端产物 SHA 与校验和，并遵守分类/项目覆盖写入锁的全实例停机要求。本文记录提交前验收，不代表已完成部署。

## 最终验收

- 受控全量测试：4255 通过、0 失败、2 项平台相关跳过；隔离生产 build、最终 TypeScript 和 ESLint 均退出 0（4 条既有 lint 警告）。
- Pi 内部接口契约 13/13，通过；八个 Pi 包声明、锁文件和安装树均为 1.7.0。
- 编辑器浏览器回归：上下布局、窄侧栏、桌面/移动菜单、键盘及焦点恢复、下载保留通过，无页面/控制台/HTTP 错误。
- 角色浏览器回归：五资源 Tab、键盘、列表空值、重载和内置只读通过。MCP 浏览器回归：10 项通过，无页面或控制台错误。
- 插件浏览器回归：补齐 `/api/plugins/display` 响应夹具，按现有默认分组视图、在用/弃用分区和详情作用域定位更新测试（未改业务实现）。源/分组切换、创建/移动/重命名/折叠/删除、跨作用域、全局单项开关、项目对话框共享分组全部通过；无未预期写入和页面错误。日志 `/tmp/piweb-020-plugin-final.log`。
- 全部合并冲突已标记解决。未执行真实 OAuth、模型调用等上述未验证范围。
