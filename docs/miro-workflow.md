# PiWeb Miro：定制分支与升级流程

## 分支约定

- `miro/main`：个人定制稳定主线；稳定发布从此分支打包，日常及开机运行独立安装的生产包，不直接运行源码工作区。
- `miro/dev`：长期开发集成分支；功能验证完成后合入 `miro/main`。
- `feat/<功能>`：可选的独立需求分支，从 `miro/dev` 分出，完成后合回。
- `sync/<版本或日期>`：从最新稳定主线分出，合并一个已确认的官方提交，验证后再合入稳定主线，并同步开发分支。
- `origin`：个人 Fork `jiangxiaoyu66/pi-web`；`upstream`：官方 `agegr/pi-web`。
- `upstream/main`：官方跟踪引用，不放个人定制。现有本地及远端 `main` 保留为官方镜像线，仅允许快进，不强推。
- 个人 Fork 的 GitHub 默认分支为 `miro/main`；历史功能分支不自动删除。
- 仓库已有 `.github/workflows/miro-release.yml`：在本 Fork 的 `miro/main` push、`miro-v*` tag push 或手动触发时构建生产包并发布 GitHub Release；不等同于完整回归 CI。当前远端执行结果及凭据权限未核实，不沿用历史权限判断。同步上游本身不创建发布标签，也不向官方 npm 包发布。

## 发布说明

每次发布前更新 [本次发布说明](miro-release-notes.md) 的“本次更新”和“已知限制”，与代码一起提交。打包前会校验非空中文内容，并与原 `miro-latest` 正文记录的提交比较：新提交沿用同一份说明会失败，同 SHA 重跑可复用。Release 自动附版本、完整提交号、安装命令和比较链接；历史打包补录见 [发布历史](miro-release-history.md)。认证、网络或基线读取失败不得跳过门禁。

验证命令：`node --test bin/miro-release-notes.test.mjs`。

## 开发位置确认

- 允许在独立 worktree 开发，但开始开发或升级前，主代理须通过 `ask_user_web` 询问：创建 worktree，还是在现有工作目录的哪条具体分支开发。
- 同一次调用确认待定信息：仓库、工作目录、具体开发分支；创建 worktree 时还需确认基准分支和新目录。已知信息直接列明，本次已通过该工具确认且范围未变时不重复弹窗。
- 方案批准或“开始开发”不代替此确认；取消、跳过或工具不可用时暂停受影响操作。确认前不创建 worktree、不创建或切换分支、不修改业务代码。子代理和工具自动创建的 worktree 同样适用。
- 本节不放宽稳定分支保护、运行目录隔离和服务启停授权；现有目录不适合开发时，说明原因并重新确认，不自动改用 worktree。

## 启动与运行隔离

本节是本机部署事实的维护入口；安装、发布和回滚步骤见 [fork-release](../.pi/skills/fork-release/SKILL.md)。服务检查前先读 `herdr` Skill；服务启停、安装和切换版本须另行明确授权。

| 项目 | 稳定版 | 开发版 |
| --- | --- | --- |
| 目录 | `~/.local/share/pi-web-stable/current` → `releases/<时间戳>` | 经确认的源码仓库或独立 worktree |
| 入口 | `local.pi-web` → `~/.local/libexec/pi-web-start.sh` → `current/node_modules/@agegr/pi-web/bin/pi-web.js` → `next start` | 手动前台 `next dev`（按 Herdr 服务管理约定执行） |
| 地址 | `0.0.0.0:30141` | `127.0.0.1:30142`（或已确认空闲的非 30141 端口） |

开发命令（仅在开发位置及服务启动获准后执行）：

```bash
cd /path/to/confirmed/pi-web
node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p 30142
```

`package.json` 的 `npm run dev`、`dev:lan`、`start`、`start:lan` 仍硬编码 30141，不适用于本机双轨运行。根 `AGENTS.md` 与本节使用显式开发端口命令；脚本默认值尚未修改。独立端口不能避免同目录 `.next/dev/lock` 竞争：同一源码目录只运行一个开发实例，不在活跃开发目录执行 `next build`。

仓库 `bin/miro-start.sh` 是保留的旧源码入口：检查干净的 `miro/main` 后执行 `next dev`，占用 30141；`--check` 只检查分支和工作区。它不是当前 launchd 链路的一环，不用于日常稳定版或双轨开发。不要将后台服务改回源码 `next dev`。

### 本机只读核实（2026-12-07）

1. `~/Library/LaunchAgents/local.pi-web.plist` 的入口为 `/bin/bash ~/.local/libexec/pi-web-start.sh`，工作目录为用户 home，`RunAtLoad`、`KeepAlive` 均为 true；日志路径为 `~/Library/Logs/pi-web/{stdout,stderr}.log`。
2. 启动脚本从独立安装目录加载生产包，参数为 `--hostname 0.0.0.0 --port 30141 --no-open`；30141 已被占用时每 15 秒等待，不强杀占用者。脚本引用私有配置，但本次未读取该配置、认证存储或密钥。
3. `current` 实际指向 `~/.local/share/pi-web-stable/releases/20261202-182230`。`launchctl print` 显示 `local.pi-web` 为 running、PID 1785；`lsof` 显示其子进程 PID 2211 监听 `*:30141`，cwd 为该 release 的 `node_modules/@agegr/pi-web`；检查时未见 30142 监听。已安装入口源码使用 `next start`，与上述生产路径一致。
4. 安装脚本默认下载 `miro-latest` 的 `pi-web-miro.tgz`，通过 `npm install --prefix <release> --omit=dev` 安装后切换 `current`，保留最近 3 份并对已加载服务执行 `launchctl kickstart -k`。因此它是安装、切换和重启操作，不能当作只读检查；脚本未自动核验 `SHA256SUMS.txt`。

以上是检查时的本机快照，不代表远端 Release 来源 SHA、产物校验和、HTTP/API 健康或浏览器验收已确认。本次未检查这些项目，也未安装、启停或切换服务。全局 `pi-web update` 不更新定制仓库；本 Fork 稳定版使用 Release 安装流程，不用全局更新替代。

## 数据目录

MCP 分组是个人 Fork 的明确特例，不修改 Pi 扩展协议，也不作为提交给上游的新配置标准：

```text
${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-web/mcp-categories.json
```

默认实际路径为 `~/.pi/agent/pi-web/mcp-categories.json`。全局与项目分组都在此文件，项目按 cwd 隔离。实际连接配置仍在原有 `mcp.json`，不会因分类增删而启停服务。

浏览器 localStorage 的 `pi-web:mcp-categories` 仅作为旧数据迁移来源；没有旧浏览器数据时不能自动恢复此前的分类。服务端文件不存在且旧数据非空时条件导入，不覆盖已有服务端配置；原浏览器数据保留备份。以后同一服务的浏览器/地址共享文件内容，刷新或重新聚焦后读取最新数据。

`.pi/mcp.json`、`.pi/pi-cast/`、私有环境文件与运行数据不上传 GitHub；`.pi/skills/` 中的 Fork 工作流规范可以跟随代码版本管理。

## 项目角色开关

`.pi/miro-project-overrides.json` 是私有运行数据，不提交为仓库默认值。`lib/subagents.ts` 用角色 frontmatter 的 `name`（缺省为文件名）按大小写不敏感匹配项目开关；旧 key 不会自动重命名或按角色前缀继承。项目须显式信任才应用这些开关，显式 true 可以覆盖角色自身或内置禁用状态，因此本项目将 `plan` 明确设为 false。

本次按已有启用意图，将产品、前端、协调、后端、架构、测试、运行的旧模型后缀 key 分别合并为真实名称 `product`、`frontend`、`coordinator`、`backend`、`architect`、`tester`、`runtime`；`explore` 规范为当前全局定义的 `Explore`（匹配身份不变）。无现存独立定义的 `software-architect` 旧 key 删除；不据此创建或启用其他角色。其余已启用角色及 `skills` 表保持原值，不改模型、工具或其他权限字段。旧 `skills` 表只保留兼容数据，不是当前 Skill 加载开关（见 `lib/miro-project-runtime.ts`）。

## 一次升级的检查点

1. 记录当前定制 HEAD、官方旧基线、依赖版本、工作区状态；保存仓库外备份，排除密钥后再提交。
2. 在 `miro/dev` 完成定制和测试，验证通过才合入 `miro/main`。保留一份升级前的稳定提交。
3. `git fetch upstream`，区分发布标签与最新 main；选择并固定目标 SHA，不让实施过程跟随新提交漂移。
4. 先按「开发位置确认」通过 `ask_user_web` 确认 worktree/工作目录及升级分支，再从 `miro/main` 建已确认的 `sync/<版本或日期>`，merge 目标 SHA，不 rebase 已共享的定制历史；逐项检查定制语义，不只看文本冲突。
5. 检查安装脚本后按官方 lock 安装；如有 Pi 升级，所有 `@earendil-works/*` 包保持一致的精确版本。运行 pin/SDK 内部适配测试。
6. 运行完整 Node 测试、TypeScript、ESLint、定制浏览器回归和隔离目录持久化测试。不向真实 MCP、会话或分组文件写测试数据。
7. 记录结果、已知限制和回退点；获准后合入并推送 `miro/main`，同步 `miro/dev`。官方镜像 `main` 仅快进到已经验证的目标。
8. 从已验证的 `miro/main` 发布生产包；取得安装、版本切换及重启授权后，按 `fork-release` 安装到独立稳定目录，再检查页面、API、日志及实际依赖版本。不从源码工作区重启稳定服务。当前聊天可能随服务重启中断，重启前将进度写入交接记录。

## v0.21.0 整合与验证（2026-12-10，本地提交、未部署）

### 提交与恢复点

- 工作目录和分支保持本仓库 `miro/dev`。升级前 HEAD 为 `205498272daca805c3c9720bd92f3ba83e2e6b29`，旧官方基线为 `432366bd510c72ce7b678a6cb1220f9cac1ed56c`，目标 v0.21.0 为 `0b010e2df52dfedc249a9b573190c46cd7048efb`。
- `07fab2eb` 是真实双亲 merge：第一亲为升级前 HEAD，第二亲为目标官方提交。官方 UI 生命周期改动与表单迁移有耦合，本提交一并保留官方卡片迁移、128 Ki 容量和用户确认的布局，不伪称已独立拆分这些功能；同时包含既有定制的 SDK、类型、侧栏和验收夹具适配。
- `41e145f7` 单独提交技能总览、会话/回合读取统计、历史跳转及对应测试（17 个文件）；`b5c84d69` 单独提交原有 Fork Skill 的测试/Review 节奏约定。本节所在后续提交记录最终验收。
- 拆分只构造仓库外 index/树对象，再通过正常 merge commit 保留 ancestry；没有切分支、改写共享历史或暂时覆盖业务工作文件。拆分后的 merge 基线另做 TypeScript 和 49 项表单专项检查。
- 原 stash `c1ee67cfe2f82a433f52edfdd63394af4df427a6` 此前已恢复，本轮未再次 apply/pop/drop，继续保留。完整初始 tracked/index/unstaged 补丁、非忽略 untracked 文件、Git 恢复元数据及私有运行文件备份在 `/tmp/pi-web-finalize.DbOiwW/`；含私有数据，不上传。初始文件核对无丢失，只有本轮明确记录的必要修复发生变化。
- 八个 Pi 包精确固定为 1.8.0。此前已执行获准的 `npm ci` / `npm ci --include=dev`，安装脚本策略未放行；本轮未再次安装。已知安装审计曾报 14 项漏洞，本轮未重新联网审计、未执行 `npm audit fix` 或扩大依赖升级。

### 最终检查

完整命令、退出码及诊断日志在 `/tmp/pi-web-finalize.DbOiwW/logs/`，命令索引为备份根目录的 `checks.txt`。

| 检查 | 结果 | 日志 |
| --- | --- | --- |
| 完整 `npm test -- --test-concurrency=2` | 退出 0：4571 通过、0 失败、0 取消、2 项既有跳过 | `test-verified.log` |
| 全仓 `npm run lint` | 退出 0：0 错误、保留 10 条警告；最后修改的测试另做定向 lint 通过 | `lint-clean.log`、`final-selector-lint.log` |
| `tsc --noEmit --incremental false` | 当前最终源码和拆分 merge 基线均退出 0 | `tsc-final.log`、`merge-baseline-tsc.log` |
| 隔离持久化回归 | 退出 0：52/52，涵盖分类/插件展示、项目技能配置和会话 UI 状态，含跨进程读取、并发和暂停锁持有者 | `persistence.log` |
| 拆分 merge 的表单/桥接专项 | 退出 0：49/49，含入口 fill/标题/清理、128 Ki 边界、取消与 Stop | `merge-baseline-form.log` |
| 升级兼容专项 | 退出 0：33/33，含授权角色、资源作用域、重开和手动压缩 | `compatibility-isolated.log` |
| 扩展单文件打包、diff 空白检查 | 均退出 0；未运行 Next build | `card-build.log`、最终 Git 检查 |

完整测试在临时 HOME、USERPROFILE 和 `PI_CODING_AGENT_DIR` 下执行，不使用真实用户会话目录；只运行测试夹具，不启动应用服务或为本仓库创建 worktree。完整测试自带的离线 Chromium 组件夹具不算真实开发页面验收。插件包作用域夹具另自行隔离 HOME，避免 SDK 自动发现本机 `.agents/skills`。

### 失败归因与必要修复

- 首轮完整测试退出 1：4534 通过、35 失败、2 取消、2 跳过。新增官方子代理测试未满足 Fork 的信任/逐角色启用规则；现已仅补临时夹具授权，不放宽运行策略。两个旧夹具补齐上游新依赖需要的 `@/` 别名，卡片入口补 DOM 夹具与 fill 回归。
- 第二轮完整隔离测试退出 1：4564 通过、6 失败、1 取消、2 跳过。外层 `PI_OFFLINE=1` 阻止了更新检查的 mock 路径；最终全量取消该外层变量。会话目录回归在负载下超过整个测试的 15 秒预算，单独运行 2/2 通过；只将包含三个独立 SDK 启动的总预算改为 45 秒，磁盘通知的 3 秒验收期限不变。
- 第三轮完整测试退出 1：4570 通过、1 失败、2 跳过。项目技能拒绝测试存在重复 alert 定位歧义，升级前 HEAD 的同一用例也复现失败（使用当前安装依赖，非完整旧版依赖基线）；现限定分组拒绝提示，仍检查无 PATCH。升级前两组相邻浏览器夹具 36/36 通过；不将其余初轮超时一概断言为既有失败。最终无并行编译负载的完整复跑通过。
- ESLint 首次扫描生成 bundle 耗时异常，终止该检查得到 143；仅排除生成的 `web/card.mjs`，源码仍检查。后续完整 lint 报两个错误：同步 CommonJS loader 的规则冲突、上游新增 `return-await` 规则下分类 GET 重试缺少 await，均已最小修复。生成 bundle 的尾随空格由打包脚本统一去除。所有中间失败、环境参数被 Node 拒绝的尝试和定向诊断均保留，不用最终通过覆盖历史日志。

### 验收边界

- 问卷迁移及容量口径见 [定制清单](customizations.md#独立问题表单测试版)。**用户已确认最新布局**：五题型、官方 iframe、外层唯一标题、固定取消/提交与进度模式栏、中间题目独立滚动。这不代表全部上游功能、手机真机、刷新/重连/Stop 等真实端到端项目都已验收。
- 技能总览的真实浏览器验收仍未补做；不把静态/集成测试或历史 HTTP 200 当作视觉通过。本轮没有新增真实页面浏览器验收、付费模型调用、Next build、push、部署或服务启停；稳定安装未改动。
- 开发地址 `http://127.0.0.1:30142/` 已用 curl 验证 HTTP 200；交付前再次只读复核，不重启服务。私有 `.pi/mcp.json`、`.pi/pi-cast/`、项目运行配置和临时产物不提交。

## 当前升级候选（2026-12-01，尚未提交/部署）

`sync/0.20.0-20261201` 从 `58d164f6` 合并固定官方 v0.20.0 `ef517d7c86c6f2fbc66a901d6ff2f2215f905116`，Pi 全包精确 `1.7.0`。仓库跟踪 `package-lock.json`，发布 workflow 使用 `npm ci`；本轮按该锁安装（包括 devDependencies）验证，不再假设仓库不带锁。恢复点、保留定制、测试和未验证项见 [升级记录](miro-upgrade-2026-12-01.md)。此候选不代表 `miro/main` 或本机服务已升级。

## 本次迁移起点（2026-11-25）

- 原工作分支：`feat/open-in-editor`，HEAD `28b594718e23a3a1c3653be3aaebfa8dd29e6519`；大量定制此前未提交。
- 原版本：PiWeb `0.17.0` / Pi SDK `1.5.2`。
- 原始代码、工作区补丁与 Git bundle：`~/.pi/backups/pi-web/20261125-100346/`；包含本机数据的备份保持私有，不上传。
- 本次候选官方目标：`432366bd510c72ce7b678a6cb1220f9cac1ed56c`，包版本 `0.18.0` / Pi SDK `1.6.0`；它包含 `v0.18.0` 发布标签之后的修复，不能与 npm 发布包视为完全相同代码。
- 最终提交、测试及重启验收另记于 `docs/miro-upgrade-2026-11-25.md`；本文件中的流程描述不代表这些步骤已经完成。
