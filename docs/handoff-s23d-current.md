# 当前任务交接提示词（2026-12-18 · S23C/S23D 完成后）

将下面的提示词复制给接手的智能体。它是截至本文写作时的快照；开始工作前必须重新核对 Git 状态和验收结果。

---

你正在接手 `E:\E\project\second-brain`（Electron + Vue 3 + SQLite）的 M2 工作，使用中文与用户沟通。先读 `AGENTS.md`、`docs/decisions-memory-system.md`、`docs/collaborator-profile.md`，再读 `docs/m2-plan.md`、`docs/m2-status.md`、`docs/decisions-m2-statistics.md`、`docs/s23b-privacy-projection.md` 与本文。

用户已约定 Subagent-Driven：每项任务交给独立子代理执行，主代理逐项审查；但用户也说过「直接接着做，不用询问我要不要下一步；有重要的需要我确认的再等下来询问」。仓库硬约定仍是：每片完成先交差（固定四段：`做了什么 / 验证（命令 + 结果） / 截图 / 没验证到的`），用户说「可以」后才提交；一个 commit 不混装无关功能；界面改动需真实 Electron 实拍、证据图放 `docs/assets/` 且单张 <100 KB；新断言必须证明旧行为会红；不绕过文件大小钩子（20KB/文件）。

## 当前 Git 状态（2026-12-18 核对）

- 分支 `feat/s19-1a-experience-polish` 与 `main` 同一提交 `1623323`（`feat: S23C 本地统计查询与 S23D 统计界面`）；`origin/main` 已同步。
- tag `s23d` 指向 `1623323`；本地/远端各 35 个 tag 已全部一致。更早：PR #2 已合并（merge commit `adb0ea4`，双亲 `7f37935` + `2539467`）；tag `s23b` 指向 `0a5de71`；远端分支 `feat/s19-1a-experience-polish` 保留未删。
- 本轮后工作区应为干净；若接手时已有新变更，保留原样，不要重置或覆盖。

## 已交付范围

M2 已完成：S19.1 体验优化、S20 条目历史界面、S21 月度备份归档、S22A–S22F 隔离恢复/恢复码/附件/备份路径、S23A 统计口径与数据审计、S23B 六片全应用锁定态数量隐私、S23C 本地只读统计查询、S23D 统计界面。

**S24 语义检索、S25 手机只读尚未开始**（须用户确认 Q25/Q26 的选型后实施，见 `m2-plan.md`）。不要替用户做选型决定。

### S23C（本地统计查询，只读、无云端、不写库）

- `main/repos/stats.ts`：`statsSnapshot(db, visibleOnly?)`，经 `repos.stats.snapshot(visibleOnly)` 暴露。三个指标：现存条目按录入月分布（`created_at` 是毫秒，先 `/1000`，`strftime('%Y-%m', ..., 'unixepoch', '+8 hours')` 北京时间归月）、角色占比、分支热度（只按 `primary_branch_id`，不含旁支引用）。软删除排除；跨角色按 `COUNT(DISTINCT e.id)` 去重；锁定时只计 `public` / `shared`。
- SQL 注意：`branch` 表也有 `security` 列，join 查询必须写成 `e.security`，否则 SQLite 报 ambiguous column name。
- `shared/stats-ipc.ts`：类型 `MonthBucket` / `RoleSlice` / `BranchHeat` / `StatsSnapshot`；`shared/ipc.ts` 加 `IPC.STATS_QUERY='stats:query'`、`BridgeApi.statsQuery()`、`export * from './stats-ipc'`；`preload/index.ts` 加 `statsQuery`；`main/ipc/stats.ts` 的 `registerStatsIpc`；`main/index.ts` 注册。
- 为腾 `shared/ipc.ts` 体积删了 3 个全仓库零引用的 `LegacyGraph*` 别名。该文件现在 **20406B（上限 20480B）**，只剩约 74B，后续新增类型请放到 `shared/stats-ipc.ts` 之类的新文件再 `export *`，别再直接往 `shared/ipc.ts` 塞字段。

### S23D（统计界面）

- `renderer/src/lib/nav.ts` 的 `NavKey` / `NavIconName` / `NAV_ITEMS` / `NAV_WIDTH` 增加 `stats`（label「统计」）；`renderer/src/components/NavIcon.vue` 新增 stats 图标。
- `renderer/src/App.vue`：`isStatsNav`；stats 时 `ResizableSidebar` 隐藏、`ResizableEditorShell :graph="isGraphNav || isStatsNav"`、`<StatsPanel v-else-if="isStatsNav" :vault-locked="vaultLocked" />`。**App.vue 基线 34513B、当前 34453B（只剩 60B），不能再变长**；要加内容先删注释腾字节或抽组件。
- `renderer/src/components/StatsPanel.vue`、`StatsCharts.vue`、`renderer/src/lib/stats-view.ts`：chart.js 4.6.3（按需注册）画月分布柱图 + 角色占比环图，分支热度用 DOM 横条；无记录月补 0 并逐月列出（超 240 个月只画有记录月）；空库「还没有条目」、锁定且仅敏感条目时「当前没有可见条目」+ 隐藏提示且无 canvas；**锁定态标题、副标题、月份卡说明全部为「可见」口径**；`watch(vaultLocked)` 重新取数并用 `loadSeq` 丢弃在途旧响应；`scope` 文案为中性「当前按可见口径统计：…」。
- 依赖：`chart.js@^4.6.3` 已加入 `dependencies`（`package-lock.json` 同步）。构建产物 renderer JS 约 2.3MB。

## 验收命令（已跑过，接手时抽查/重跑）

- `npm run verify` 完整链：**退出 0，3919 行 / 0 ✗**（本轮跑于代码完成态；之后只改过 `AGENTS.md` 文本和 `shared/ipc.ts` 末尾空行，`tsc` 重跑通过）。
- `npm run verify:s23c:stats`：**65 项断言**；`npm run mutate:s23c:stats`：**10/10** 先红后绿。
- `npm run verify:s23d:stats-ui`：真实 Electron 四轮隔离库，**238 项检查**（含 paper/neutral-dark 主题、760px 窄窗、一条 vs 三条敏感条目 DOM/画布哈希一致、解锁→再锁定无残留）；`npm run mutate:s23d:stats-ui`：**6/6**。
- `npm run check:layout` 13 条通过；`npx tsc --noEmit -p tsconfig.json` 通过；`npm run build` 通过。
- 6 张证据图：`docs/assets/s23d-stats-paper.jpg`、`s23d-stats-dark.jpg`、`s23d-stats-locked.jpg`、`s23d-stats-narrow.jpg`、`s23d-stats-empty.jpg`、`s23d-stats-locked-empty.jpg`（均 <102400B）。
- **跑完整 `npm run verify` 会重写 12 张既有证据图，跑完必须 `git checkout -- docs/assets` 还原**（新提交的 6 张 s23d 图不会被还原覆盖，因为内容相同且已被跟踪）。
- `verify:s23d:stats-ui` **不在总 `verify` 链**（Electron 较慢，与 S23B UI 一样），需要时单独跑，且需先 `npm run build`。

## 已知边界与坑

- `verify:s16:navigation` 当前 **21/22**：唯一失败 `20 层路径在侧栏 240px … name.width 44.05 < 60` 是 S23B 列表切片（`EntryList.vue` / `MemorySidebar.vue` 最后改动 `aca8804`）遗留，本轮未碰；该脚本不在 `verify` 链里。本轮已把它的 `NAV_LABELS` 更新为 6 项含「统计」、「五个」→「六个」、keys 5→6；后续改导航标签要同步它。
- `main/index.ts` 给各 IPC 的 `isVaultLocked: () => Boolean(vault && !vault.unlocked)`：全新未设主密码的库里 `unlocked=false`，所以主进程按可见口径返回，而渲染层 `useVaultStatus().vaultLocked`（`initialized && !unlocked`）为 false。这是全应用既有口径；本轮只把 stats 的 scope 文案改成中性表述，未改该谓词。若统一改需评估 Graph/Search/Export 影响。
- `statsHasHidden(db)` 返回是否存在任意敏感条目（不看锁定）；`statsSnapshot` 中 `hasHidden = visibleOnly && statsHasHidden(db)`，与既有 `hasLocked` 口径一致。
- 20KB 文件大小钩子只查已暂存文件（`node scripts/check-file-size.mjs`）。`App.vue` 在基线内放行；新文件都 <20KB。
- 环境：跑 npm/Electron 前 `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`；PowerShell 内联 `node -e` 带中文/引号会 ParserError，复杂脚本写 `tmp/`（已 gitignore）；`git commit -F tmp/文件`；绝不跑 `tmp/bench-*.cjs` / `bench-backup-*.cjs`；绝不碰真实 `记忆库/`、附件、备份、密钥；验收只用 `mkdtemp` 临时库或 `SECOND_BRAIN_USER_DATA` 隔离目录。
- 本轮 S23D 实拍时发现并修了锁定态静态副标题、月份卡说明仍写「现存条目」的矛盾（已加断言 + 一条变异），并收窄了角色图例宽度。

## 还没验证 / 可继续

- stats-error 错误态、刷新按钮点击未单独覆盖；>240 个月长跨度、极小占比舍入、UI 缩放未测。
- S24A 语义检索选型（用户确认 Q25）→ S24B 检索数据闭环 → S24C 检索入口；S25A 手机只读形态（Q26）→ S25B。规格/门槛见 `docs/m2-plan.md`、`docs/m2-status.md`。
- 真实库/真机同步链路等仓库内不可验的项目保持之前边界；导出面板 1–2 秒卡顿未复现等见前几份交接。

## 接手第一步

1. 读 `docs/m2-status.md`（最新状态）、`docs/decisions-m2-statistics.md`、`docs/s23b-privacy-projection.md`、`docs/m2-plan.md`。
2. 运行 `git status --short`、`git log --oneline -5`、`git rev-parse HEAD`、`git tag --list 's23*'` 核对：`s23d` 应指 `1623323`，HEAD 应是 `1623323` 或其后的文档提交。
3. 抽查 `npm run verify:s23c:stats`、`npm run verify:s23d:stats-ui`（需先 `npm run build`）。
4. 下一片选型/实施前先和用户确认（Q25/Q26 是用户决策门槛）。

---

此文档是交接提示词，不代表新增产品决策或完成状态；以仓库决策和重新核对的工作树为准。
