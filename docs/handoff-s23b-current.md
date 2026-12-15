# 当前任务交接提示词（2026-12-15）

将下面的提示词复制给接手的智能体。它是截至本文写作时的快照；开始工作前必须重新核对 Git 状态和验收结果。

---

你正在接手 `E:\E\project\second-brain`（Electron + Vue 3 + SQLite）的 M2/S23 工作，使用中文与用户沟通。先读 `AGENTS.md`、`docs/decisions-memory-system.md`、`docs/collaborator-profile.md`，再读 `docs/m2-plan.md`、`docs/m2-status.md`、`docs/decisions-m2-statistics.md`、`docs/s23b-privacy-projection.md`。用户已约定 Subagent-Driven：每项交给独立子代理执行，主代理逐项审查；较大完成点再请用户确认。仓库的硬约定仍是每片完成先交差，用户说“可以”后才提交，且无关功能分开提交。

## 已确认的产品决定

- D50：首页先展示**现存条目按录入月分布**和当前可见总数；`entry.created_at` 是录入/导入确认时间，固定按 `Asia/Shanghai` 归月。软删条目排除，跨角色全局汇总按条目 ID 去重。不能把此图说成历史每月新增数，也不能回算缺失的旧修改/归属历史。
- D51：保险库锁定时，全应用日常浏览、统计、图谱、搜索和普通导出均不能泄露 `encrypted` / `strict` 条目的数量、ID 或逐条占位。同一分支范围的敏感条目合并为一个无数量的“解锁后可见”占位；公开和 `shared` 可精确计数，但须标为“可见”。主进程在 IPC / 明文导出前裁剪，锁定切换清理缓存。**仅显式备份/恢复流程**可保留包摘要逐表数量；加密 `.vault` 包内部数量也保留，普通导出完成提示没有此例外。

## 当前 Git 与实施状态

- 当前分支 `feat/s19-1a-experience-polish`。S23A 决策与数据审计已提交：`ae8f004 docs: define S23 statistics and locked-count privacy`。
- **S23B 第一片已提交**：`0a3fcae feat: hide locked role counts and branch heat`。锁定时角色统计主进程仅返回可见数及 `visibleOnly`，分支热度返回空；锁定切换清理并重取这两项缓存。规格见 `docs/s23b-privacy-projection.md`；隔离演示 Electron 截图 `docs/assets/s23b-visible-role-stats.jpg` 显示“2 分支 · 可见 1 条”。
- **独立 S17 验收稳定性修复已提交**：`5ceb0b9 test: stabilize graph label UI fixtures`。`scripts/fixtures/s17-graph-performance.cjs` 等待 1001 节点降级后标签真正清空；`scripts/fixtures/s18-graph-label-scenario.cjs` 在标签点击场景将 3D 相机拉回可容纳节点的视野。
- 用户已确认 S23B 交差及分别提交。交接文档本身提交后，应先运行 `git status --short`、`git log -4 --oneline` 重新核对状态；若有新的未提交工作，保留原样，不要重置或覆盖。

## 已取得的证据与仍未覆盖的范围

- `npm run verify:s23b:count-ipc` 通过：隔离演示库中一条与两条敏感条目，锁定后均只返回同一个可见计数，热度为空；解锁后恢复原计数。`npm run mutate:s23b:count-ipc` 通过：旧角色计数和旧热度行为分别使断言变红，恢复后变绿。`npm run typecheck`、`git diff --check`、`npm run check:size` 通过。
- 完整 `npm run verify` 曾在 S17 图谱 UI 的 1001 节点标签与 3D 标签场景失败；修正上述两个验收竞态后，图谱专项重复通过，随后完整 `npm run verify` **退出码 0**。原始临时日志在忽略的 `tmp/s17-flake-fix-run1.log`、`tmp/s17-flake-fix-run2.log`、`tmp/s23b-verify-after-graph-fix.log`，日志可能被清理，届时重新运行所需验收。完整验收重拍的无关截图差异已恢复。
- **D51 远未全部完成**：条目/旁支列表与详情历史、关系图新旧路径和聚合、搜索提示、明文导出及普通导出完成 IPC 仍需独立切片裁剪和验证。不要将 S23B 第一片说成“全应用隐私已完成”。统计查询 S23C 与界面 S23D 尚未实现。

## 接手后的动作

1. 核对工作树、上述文档、证据图和三个提交（S23A `ae8f004`、S17 `5ceb0b9`、S23B `0a3fcae`）；不要重复提交已完成切片。
2. 依 `docs/s23b-privacy-projection.md` 继续下一独立隐私切片，优先列表/旁支/详情的锁定态主进程投影，再处理关系图、搜索和导出。每片先定位既有判断，补隔离演示验证和变异证明；界面变化实拍存 `docs/assets/`，单张低于 100 KB。
3. 每片跑专项与 `npm run verify`，只用隔离演示库；绝不读取、记录或提交用户真实记忆库、附件、密钥或备份。交差固定四段：`做了什么 / 验证（命令 + 结果）/ 截图 / 没验证到的`。用户确认后再提交。D51 完整验收后，才推进 S23C 本地统计查询和 S23D 统计界面。

---

此文档是交接提示词，不代表新增产品决策或完成状态；以仓库决策和重新核对的工作树为准。
