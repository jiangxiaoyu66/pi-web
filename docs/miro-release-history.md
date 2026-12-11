# Miro 历史打包说明

按已成功的 GitHub Actions 构建及对应提交补录，日期采用 UTC。仓库目前只有滚动 Release `miro-latest`，旧产物已被覆盖；以下记录不表示旧安装包仍可下载，也不表示每个构建都做过完整功能验收。

## 2026-12-11 · 0.22.0 · 7e144e00

- 慢预取在会话挂载时共享进行中的历史读取，减少重复请求。
- 修复问题表单模式切换、选中、悬停、禁用及提交按钮的状态样式。
- 不包含后续 `0e694135` 的正文优先、过期读取取消及已完成预取消费优化。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/48718782006) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/50e8ff93907cb26e24b8f0c9e5af5be23f48538d...7e144e007d50ec204cb06c1179b2b519d410ab6e)

## 2026-12-10 · 0.22.0 · 50e8ff93

- 合入官方 Pi Web 0.21.0、0.22.0，保留 Miro 定制。
- 加入独立多模式问题表单、会话已读技能概览与跳转，以及可撤销的草稿提示词优化。
- 修复侧栏回调保留会话历史的内存问题。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/48512510823) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/0d048424d3b6f9f5519362e562ef99775ee49a55...50e8ff93907cb26e24b8f0c9e5af5be23f48538d)

## 2026-12-02 · 0.20.0 · 0d048424

- 整合文件范围切换、侧栏会话筛选和全局技能加载。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/46854637985) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/eaeb3989a6ace6609b60e510d081e037399f23c1...0d048424d3b6f9f5519362e562ef99775ee49a55)

## 2026-12-01 · 0.20.0 · eaeb3989

- 合入官方 Pi Web 0.20.0、Pi 1.7.0，并整合已验证的 Miro 能力与插件定制。
- 更新隔离角色回归支持及分类文案校验。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/46670907901) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/77ad788234983662bcfd5d0cb3644b436290ecc4...eaeb3989a6ace6609b60e510d081e037399f23c1)

## 2026-11-26 · 0.18.0 · 77ad7882

- 增加文件标签关闭菜单和会话 JSONL 路径复制。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/45767304767) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/623cb4ee0c3a12f1ee3267ab5bcef74d84f61bdf...77ad788234983662bcfd5d0cb3644b436290ecc4)

## 2026-11-26 · 0.18.0 · 623cb4ee

- 增加会话只读 Markdown、JSONL 下载。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/45733467270) · [相较上一包](https://github.com/jiangxiaoyu66/pi-web/compare/798164211e34a60b5fce0f8ae2c4e2c172df5b0e...623cb4ee0c3a12f1ee3267ab5bcef74d84f61bdf)

## 2026-11-25 · 0.18.0 · 79816421

- 建立 Miro Release 工作流，云端构建并发布生产 tarball 与 SHA-256 校验文件。
- [构建](https://github.com/jiangxiaoyu66/pi-web/actions/runs/45554495136)
