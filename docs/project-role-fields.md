# 项目角色字段覆盖接入契约

在项目角色（非 `.pi/agents/*.md` 完整副本）的操作区挂载 `ProjectRoleFieldsEditor`（`components/miro/ProjectRoleFieldsEditor.tsx` 的具名导出），传 `cwd`、`name` 和可选 `onSaved` 刷新回调。不要把运行时合并结果传给全局角色保存接口。

`GET /api/miro/project-role-fields?cwd=…&name=…` 返回 `{scope,fields}`；`PUT` 同一路径，JSON `{cwd,name,fields}`，**替换整个稀疏覆盖对象**，不是更新源文件，也不是 PATCH。未指定的字段每次启动时重新取同名胜出源（workspace > global > builtin）；`{}` 全部恢复。名称大小写不敏感。`.pi/agents/` 完整副本优先，存在时 API 返回 409、字段文件休眠。未知角色 404，未授权 403，无效字段或路径 400。

- `model`、`thinking` 遵循现有子代理优先级；显式调用参数仍优先。
- `tools` 接受内置名和 `ext:` 选择器，列出时替换原工具选择，不取消源的 deny。`skills`、`extensions` 选择名单；`[]` 明确选空，不等于缺省。`loadSkills`、`loadExtensions` 是独立开关，选名单不会自动打开开关。
- `codemode: "inherit"` 是跟随父会话；**省略** `codemode` 是跟随角色源。`mcp` 接受 `on/off`。这些字段不绕过子代理 chat-only、工具或 MCP 策略。已有运行不热更新。
- 项目启停沿用原 agents 开关。字段文件固定为 `.pi/role-fields/<小写名>.json`，需允许根内、真实项目路径及有效信任决定；不创建信任，不写角色源。并发 PUT 为最后成功写入者胜。

## 子代理详情布局

项目能力中的角色详情按「系统提示词｜模型｜技能｜MCP｜扩展」排列，默认系统提示词。来源路径、独立派生提示及显示名称/角色说明/提示词编辑区域只在首个 Tab 内；继承角色的高级派生表单也归入该 Tab。高级表单仅编辑角色说明和系统提示词，不重复技能或 MCP 控件；创建独立副本前重新读取已保存的字段覆盖，再合并这两个提示词字段，避免旧 draft 覆盖其他 Tab 的配置。未保存的其他 Tab 编辑不包含在副本中；读取失败时不创建副本。头部标题和项目启停保留原位；保存接口、稀疏覆盖与完整副本的继承语义不变。新建角色表单不改。

回归：`ProjectSubagentDetail.test.mjs` 覆盖两种详情的 Tab 归属与默认选中；`e2e/capabilities-prompt-tab.mjs` 复用 30142，认证后拦截非 GET 请求，在 1440/390px 验证真实角色详情切换和键盘循环，不保存或启停真实配置。截图写入 `/tmp/capabilities-prompt-tab-{1440,390}.png`。本轮相邻组件测试 56/56、`tsc --noEmit --incremental false` 通过；相关 TSX ESLint 无错误（弹窗既有 effect cleanup ref 警告保留）。

## 技能与 MCP 资源树

`RoleResourceList.tsx` 同时用于稀疏微调和项目角色完整编辑，不改变资源可用性、默认发现或保存契约。

- 复用 `CapabilityPrimitives` 的树形样式与 `GroupIcon`；选择专用样式在 `RoleResourceList.module.css`，不再放入字段编辑器样式。
- 分组必须保留真实嵌套的 `role="group"` DOM；状态标签必须是叶子 `<label>` 的兄弟，复选框名称严格等于资源名称。
- 初始全部展开。搜索名称/key，保留匹配路径；切换搜索或状态时展开路径并将列表滚动归零。筛选数字基于搜索结果，已生效指已勾选且可用，不受总开关提示影响。
- 全局快捷操作作用于整个目录；分组批量操作作用于整组及其子组，不受搜索或状态筛选限制。开启跳过不可用项，关闭移除组内所有名单项，保留其他组及目录外的名单项。
- 分组使用不裁剪内容的块级容器，标题按深度设置 sticky top/bottom。嵌套容器会限制原生底部 sticky 越过组起点，因此仅对每层最近的待显示标题补充位移；滚动与尺寸变化时更新，DOM 归属不变。底部槽位须避让所有可见标题（包括跨越槽位的同级标题和其他深度标题）；顶部短组标题被祖先挤压、无法完整显示时整体退场，不显示重叠切片。点击边缘标题先揭示内容，箭头直接折叠。
- 菜单通过 portal 挂在最近的原生 `<dialog>` 内（无 dialog 时回退 body），既脱离列表滚动裁剪，又保留在模态 Top Layer；以实际菜单尺寸定位，约束在弹窗和视口交集内。支持方向键、Esc、失焦/外部点击关闭；列表滚动或窗口变化时关闭，避免位置失联。
- 资源树独立重置标题和菜单按钮的盒模型，避免字段编辑器及弹窗通用按钮规则污染；`⋯` 桌面为 22×22、移动端为 38×38。

回归测试：`node --test components/miro/RoleResourceList.test.mjs`（真实 React + 无头 Chrome，覆盖 DOM/无障碍名称、筛选、递归批量操作和实际双向吸附）。
