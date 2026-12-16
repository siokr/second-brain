# S19.1 · 体验优化交付记录

> 状态：2026-12-10 已实现、实拍并通过总验收；收尾提交后打 `s19.1` tag。

## 交付范围

### 关系视图与通用控件

- 矮窗口中的下拉框按真实浮层尺寸约束到可见视口，完整显示并可选择全部选项。
- 2D、真 3D 和四种结构布局共享服从画布明暗的节点与标签颜色。
- 3D 紧凑、标准、大三档整体缩小，屏幕命中热区与可见球体尺寸解耦。
- 2D 力导向节点拖放后实体尺寸稳定；选择状态只使用独立外圈表达。
- 纵向树、横向树、径向树和思维导图禁用 3D，并清理无效的显式 3D 偏好。
- 显示设置的维护操作和记忆列表排序控件已适配窄、矮窗口。

### 编辑器与工作台

- 编辑态附件图片即时预览，可选原始、25%、50%、75% 或 100% 显示宽度；受限尺寸语法写回未保存 Markdown 草稿并保持宽高比。
- 外部图片拖入正文，普通文件进入附件列表；混合拖入同时处理两类文件，均不绕过用户保存。
- 功能侧栏、固定检查器和关系工作栏共用可持久化宽度分隔条；支持鼠标、键盘、边界和复位，窄屏自动降级且不产生横向溢出。

## 验收与变异

- 总验收：`npm run verify` 已完整通过。
- 专项验收：`verify:s19:3d-sizes`、`verify:s19:2d-drag-size`、`verify:s19:structure-3d`、`verify:s19:maintenance-actions`、`verify:s19:memory-sort`、`verify:s19:editor-image`、`verify:s19:editor-drop`、`verify:s19:panel-widths`。
- 对应 `mutate:s19:*` 脚本覆盖旧尺寸、颜色、拖放、禁用状态、布局持久化与窄屏保护；短窗口浮层另由 `scripts/mutate-s19-popover.mjs` 证明旧行为会失败。

## 实拍证据

关系视图：

- `assets/s19-popover-short-window.png`
- `assets/s19-graph-colors-3d-dark.png`
- `assets/s19-graph-colors-structure-dark.png`
- `assets/s19-3d-size-compact.png`
- `assets/s19-3d-size-normal.png`
- `assets/s19-3d-size-large.png`
- `assets/s19-2d-drag-stable.png`
- `assets/s19-structure-3d-disabled.png`
- `assets/s19-maintenance-actions.png`

记忆与编辑器：

- `assets/s19-memory-sort-control.png`
- `assets/s19-editor-image-preview.png`
- `assets/s19-editor-external-drop.png`
- `assets/s19-workspace-widths.png`

上述证据图均来自真实 Electron，单张小于 100 KB。

> 2026-12-16 修订：编辑态图片改为在编辑框内直接显示；宽度由八向导柄自由拖成任意 10–100% 百分比（原四档按钮与缩略图条已移除）。规格见 `decisions-ux-workbench.md` 的 D39 修订。
