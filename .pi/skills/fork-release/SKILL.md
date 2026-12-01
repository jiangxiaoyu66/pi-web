---
name: fork-release
description: 为 pi-web Miro Fork 执行稳定版打包发版、打 miro-v* 里程碑标签、追踪 GitHub Actions 产物，以及在本机安装、切换、回滚和排查后台生产稳定版（30141 端口），并与开发模式（30142 端口）隔离。用户要求发版、查看/下载 Release 包、更新本机稳定版、回滚历史版本、排查 local.pi-web 后台服务，或协调开发/稳定双轨环境时使用。不用于开发新功能（用 fork-development）或同步合并上游更新（用 fork-upgrade）。
compatibility: 需要 Git、Node.js >= 22.19、已登录的 gh（修改 workflow 时需 workflow scope）；本机守护服务针对 macOS launchd。
---

# Fork 稳定版发布与本机部署

面向：在 `jiangxiaoyu66/pi-web`（Miro Fork）上将**日常稳定使用**与**源码开发调试**彻底分离的维护者。中文输出，先结论后细节，命令可直接复制执行。

## 环境双轨约定

| 维度 | 稳定版（日常使用 / 生产模式） | 开发版（改代码调试） |
| --- | --- | --- |
| **目录** | `~/.local/share/pi-web-stable/current`（独立目录，避开 `~/Documents` 的 macOS TCC 限制） | `~/Documents/我的AI搭子/pi-web`（源码仓库） |
| **分支/来源** | GitHub Release 产物 `pi-web-miro.tgz`（`miro/main` 打包） | `miro/dev` 或独立需求/同步分支 |
| **运行模式** | 打包后的生产模式（`bin/pi-web.js` → `next start`） | 开发模式（`next dev`） |
| **端口** | `0.0.0.0:30141` | `127.0.0.1:30142`（或其他非 30141 端口） |
| **管理方式** | macOS `launchd` 服务 `local.pi-web` 自动守护 | 需要开发时手动在终端启停 |

> 严禁把 `launchd` 后台服务直接指向 `~/Documents` 下的 `next dev`：既会因 macOS TCC 限制报 `Operation not permitted`（exit 126），又会被仓库切分支/改代码触发热重载打断日常会话。

## 边界与授权

- 只读检查（`git status`、`gh run list`、`gh release list`、`lsof`、读日志）可直接执行。
- 涉及以下变更操作前需明确获准，且不相互默认授权：`git commit`、`git push`、打并推送 `miro-v*` tag、切换/重启本机 `30141` 稳定版服务、终止用户终端里的进程。
- 不强推（`git push --force`）、不 `reset --hard`、不在脏工作区或非 `miro/main` 分支上直接打稳定版 tag。
- 打包产物默认由 GitHub Actions（`.github/workflows/miro-release.yml`）在云端构建并发布到 GitHub Releases；仅在离线或应急时使用本地 `npm run build && npm pack` 产物安装。

## Release 与版本命名规范

工作流：`.github/workflows/miro-release.yml`（仅在 `jiangxiaoyu66/pi-web` 运行）。

1. **滚动最新版 `miro-latest`**
   - 触发：`git push origin miro/main`（或 Actions 手动 `workflow_dispatch`）。
   - 行为：自动覆盖更新 `miro-latest` Release，标题包含 `package.json` 版本号与短 SHA（如 `PiWeb Miro Latest (0.18.0 @ 7981642)`），正文附完整 commit SHA 与安装命令。
   - 产物：`pi-web-miro.tgz`、`SHA256SUMS.txt`。

2. **永久里程碑版本 `miro-v*`（推荐合并官方新版本或重要改动时必打）**
   - 命名规则：`miro-v<官方版本号>-<修订号>`
     - 示例：`miro-v0.18.0-1`、`miro-v0.19.0-1`、`miro-v0.19.0-2`
   - 触发：`git tag miro-v<版本>-<修订号> && git push origin miro-v<版本>-<修订号>`。
   - 行为：在 GitHub Releases 创建永久留档版本（不会被后续推送覆盖），额外产出带版本号的文件 `pi-web-miro-<tag>.tgz`，便于一眼区分每个包基于哪个官方版本以及随时回滚。

## 标准流程

### 场景 A：发版并触发云端打包

1. 确认当前在 `miro/main` 且工作区干净，已完成测试与 `fork-upgrade` / `fork-development` 验收：
   ```bash
   git status -sb
   git branch --show-current
   ```
2. 推送 `miro/main`（自动更新 `miro-latest`）：
   ```bash
   git push origin miro/main
   ```
   > 若推送修改了 `.github/workflows/*.yml` 且提示缺少 `workflow` scope，先执行 `gh auth refresh -h github.com -s workflow` 再推送。
3. （推荐：合并官方大版本或重要节点时）打永久里程碑 tag 并推送：
   ```bash
   git tag miro-v<官方版本>-<修订号>
   git push origin miro-v<官方版本>-<修订号>
   ```
4. 查看打包进度与 Release 产物：
   ```bash
   gh run list --repo jiangxiaoyu66/pi-web --limit 5
   gh release list --repo jiangxiaoyu66/pi-web --limit 10
   ```
   - Actions：https://github.com/jiangxiaoyu66/pi-web/actions
   - Releases：https://github.com/jiangxiaoyu66/pi-web/releases

### 场景 B：本机（或其他机器）安装 / 升级稳定版

- **本机一键更新到最新 `miro-latest` 并重启后台 `30141`**：
  ```bash
  ~/.local/libexec/pi-web-install-release.sh
  ```
- **本机安装指定历史版本或本地 `.tgz`**：
  ```bash
  ~/.local/libexec/pi-web-install-release.sh miro-v0.18.0-1
  # 或本地应急打包后的 tarball：
  ~/.local/libexec/pi-web-install-release.sh /path/to/pi-web-miro.tgz
  ```
- **其他电脑像普通 npm 包一样全局安装启动**：
  ```bash
  npm install -g https://github.com/jiangxiaoyu66/pi-web/releases/download/miro-latest/pi-web-miro.tgz
  pi-web --hostname 0.0.0.0 --port 30141
  ```
- **安装后验证**：
  ```bash
  lsof -nP -iTCP:30141 -sTCP:LISTEN
  curl -sI http://127.0.0.1:30141/ | head -n 5
  ```

### 场景 C：快速回滚

1. **本机秒回滚**（安装脚本默认保留最近 3 个版本在 `~/.local/share/pi-web-stable/releases/`）：
   ```bash
   ls -lt ~/.local/share/pi-web-stable/releases/
   ln -sfn ~/.local/share/pi-web-stable/releases/<目标目录> ~/.local/share/pi-web-stable/current
   launchctl kickstart -k "gui/$(id -u)/local.pi-web"
   ```
2. **从 GitHub Releases 回滚更早版本**：
   ```bash
   ~/.local/libexec/pi-web-install-release.sh miro-v<目标tag>
   ```

### 场景 D：开发调试与故障排查

- **启动开发模式**（不占 `30141`，不碰稳定版）：
  ```bash
  cd ~/Documents/我的AI搭子/pi-web
  npx next dev -H 127.0.0.1 -p 30142
  ```
- **排查 `30141` 无法访问或未切换**：
  1. 检查 `30141` 监听进程与工作目录：`lsof -nP -iTCP:30141 -sTCP:LISTEN`（如果被手动终端进程占用，`pi-web-start.sh` 会礼貌等待而不强杀，停掉手动进程后 15 秒内后台会自动接管）。
  2. 检查 `launchd` 状态：`launchctl print "gui/$(id -u)/local.pi-web"`。
  3. 检查日志：
     - `~/Library/Logs/pi-web/stdout.log`
     - `~/Library/Logs/pi-web/stderr.log`

## 关键文件清单

- 云端打包工作流：`.github/workflows/miro-release.yml`
- 本机安装/升级脚本：`~/.local/libexec/pi-web-install-release.sh`
- `launchd` 启动脚本：`~/.local/libexec/pi-web-start.sh`
- `launchd` 服务配置：`~/Library/LaunchAgents/local.pi-web.plist`
- 密码等私密环境变量：`~/.config/pi-web/autostart.env`
- 稳定版安装目录：`~/.local/share/pi-web-stable/`（`current` 指向当前生效的 `releases/<时间戳>`）
