# 问题表单插件

使用 Pi Web 官方 Web Cards 展示整组问卷或逐题向导，CLI/RPC 保留标准交互回退。标题、提交/取消按钮、题目和样式由插件实现；Pi Web 只承载卡片与消息通信。

## 构建

在本仓库中运行：

```bash
node extensions/ask-user-form/build-card.mjs
```

也可将完整插件目录复制到独立开发目录，安装 `package.json` 声明的依赖后运行 `npm run build`。构建使用 Next 包内的 webpack，不执行 `next build`，不生成 `.next`。运行时使用已打包的 `web/card.mjs`，无需 Next 服务或主项目源码。

`web/MiroQuestionForm.tsx` 包含表单和样式，`web/markdown.tsx` 提供沙箱 Markdown；`protocol.ts` 校验题目与结果。`web/card-json.ts` 的 128 Ki UTF-16 码元容量检查与当前 Miro 宿主保持一致；宿主仍执行自己的限制。`web/gfm-autolink-email-loader.cjs` 保留 Safari 16.2 兼容处理，升级 Markdown 依赖时需核对目标正则。

## 使用

把完整目录放到 agent 的 `extensions/ask-user-form/`，在新会话或空闲会话 `/reload` 后使用 `ask_user_form`。预览命令为 `/ask-user-form-demo` 或 `/ask-user-form-demo wizard`，演示不构成任何操作授权。

修改仓库源码或重新构建不会同步已安装插件，也不会更新正在运行的稳定版。部署与浏览器验收需另行执行。
