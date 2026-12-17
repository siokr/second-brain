# M2 状态与后续排期

当前项目交接入口：[`handoff-2026-12-13.md`](handoff-2026-12-13.md)。
后续切片的已确认推进框架和决策门槛见 [`m2-plan.md`](m2-plan.md)；本文件只记录实施状态。

## 已实施

- **分支引用并发一致性（D39）**：单独验收。两个 SQLite 连接争用写锁时，先删除再挂载应拒绝挂载，先挂载再删除应拒绝删除。拒绝后检查子分支、条目、历史、旁支引用和权重无额外写入。
  覆盖条目移动时的无效源分支、分支并发移动和编辑、条目移动后删除，以及旁支引用重复删除时的权重。
  仓储实现已接入总验收，单跑用 `verify:s16:branch-race`，变异用 `mutate:s16:branch-race`。保险库首次写入失败后的回滚与重试由 `verify:s16:move` 验收。
- **S15 条目版本历史（数据层）**：迁移新增 `entry_history`；手动保存且内容变化时留旧版；敏感条目历史保持加密。
- **S20 条目版本历史（界面层）**：检查器新增历史标签，支持预览、键盘选择、脏草稿阻断、二次确认恢复与可撤回反馈；锁定的敏感版本只显示占位。
- **S16 桌面工作台 UX 重整**：已完成浏览分支与编辑目标解耦、紧凑编辑器、可折叠导航、统一控件、纸白 / 中性暗色主题、跨标签草稿安全与独立 Electron UI 验收。

## 当前状态

- **条目版本历史界面已完成验证（2026-12-10）**：查看 / 恢复入口、恢复前保留当前版本、锁定态不泄漏均由 `verify:s20:history-ui` 覆盖；脏草稿恢复守卫有对应变异证明。决策见 [`decisions-m2-history.md`](decisions-m2-history.md)。
- **S21 / S22A 备份已完成验证（2026-12-11）**：月度归档与隔离灾难恢复演练均已验收；演练覆盖源库不可用、全新目录恢复、逐表计数、普通内容、`vault.json`、解锁后敏感内容及源包字节不变。专项入口为 `verify:s22a:restore-drill`，变异入口为 `mutate:s22a:restore-drill`；规则见 [`decisions-backup.md`](decisions-backup.md)。
- **S22B 恢复入口已完成验证（2026-12-12）**：设置的数据页提供备份包、全新隔离目录、执行前摘要与完成标记结果；不覆盖或切换当前库，不包含附件。专项入口为 `verify:s22b:restore-entry`、`verify:s22b:restore-ui`，变异入口为 `mutate:s22b:restore-entry`；证据图为 [`assets/s22b-restore-entry.png`](assets/s22b-restore-entry.png)。
- **S22C 恢复码入口（2026-12-12）**：恢复入口按包内钥匙槽提供备份密码或恢复码，恢复码格式与校验位只在主进程复用既有解析器；凭据不持久化、不回显，仍只恢复到全新隔离目录。专项入口为 `verify:s22c:recovery-restore`、`verify:s22c:recovery-ui`，变异入口为 `mutate:s22c:recovery-restore`。
- **S22D1 附件灾备已完成验证（2026-12-13）**：加密包只收集有效附件记录引用的内容寻址字节，按 SHA-256 与大小双向验证并恢复到隔离目录；旧包继续按 0 个附件兼容。专项入口为 `verify:s22d1:attachments`，变异入口为 `mutate:s22d1:attachments`；界面摘要与结果展示留给 S22D2。
- **S22D2 附件恢复反馈已完成验证（2026-12-13）**：按 D47 在选包摘要与认证成功态分别展示附件数量、容量和隔离目录；真实 Electron 演示覆盖有附件、0 附件、缺失附件失败、短窗口长路径与凭据清空。专项 `verify:s22d2:restore-ui`，变异 `mutate:s22d2:restore-ui`；实拍见 [`assets/s22d2-restore-preview.png`](assets/s22d2-restore-preview.png) 和 [`assets/s22d2-restore-success.png`](assets/s22d2-restore-success.png)。
- **S22E 用户副本隔离恢复演练已完成（2026-12-13）**：用户在应用中将 `.sbbak` 副本恢复至全新隔离目录；源包与副本 SHA-256 一致，完成标记记录 10 个附件 / 100,276,239 B，数据库 `integrity_check=ok`、外键违规 0，逐表数量与界面摘要一致；10 个附件逐一通过大小和 SHA-256 核验。另用独立 `userData` 启动恢复副本，用户在本机输入原主密码并确认敏感条目标题、正文可读取；该项依据用户现场反馈，未采集敏感内容。规则见 D48；真实数据和截图不入仓库。
- **S22F 备份路径反馈已完成验证（2026-12-13）**：按 D49 在手动备份结果中展示 `.sbbak` 绝对路径，重新打开保险库仍能定位最新可识别包；长路径在窄面板内换行。真实 Electron 演示实际创建并验证临时包，专项 `verify:s22f:backup-path` 通过，`mutate:s22f:backup-path` 2/2 先红后绿；截图见 [`assets/s22f-backup-path.png`](assets/s22f-backup-path.png)、[`assets/s22f-backup-reopen.png`](assets/s22f-backup-reopen.png)。
- **S23A 统计口径与数据可用性已完成文档审计（2026-12-15）**：用户选定现存条目按录入月分布、固定北京时间；演示库已核对月界与软删除，旧数据无法完整回算修改和归属趋势。锁定时日常视图统一隐藏敏感数量，逐条锁定行和匿名图节点合并占位；显式备份/恢复摘要保留。D51 已覆盖旧图谱数量展示边界，见 [`decisions-m2-statistics.md`](decisions-m2-statistics.md)。统计查询尚未实施。
- **S23B 第一片：角色统计与分支热度（已验证并提交，`0a3fcae`）**：锁定时角色统计主进程只返回可见条目数和范围标记，分支热度不返回数值；锁定切换清理并重取这两个界面缓存。实际 Electron IPC 演示库覆盖一条与两条敏感条目同样的锁定返回，变异证明旧计数与旧热度均会报错；`npm run verify` 已通过。实施规格见 [`s23b-privacy-projection.md`](s23b-privacy-projection.md)，截图见 [`assets/s23b-visible-role-stats.jpg`](assets/s23b-visible-role-stats.jpg)。列表、图谱、搜索和导出尚未裁剪，不能声称全应用 D51 已完成。
- **S23B 第二片：条目列表、旁支列表与详情/历史锁定投影（已验证并提交，`6377a96`）**：锁定时条目列表与旁支列表只返回可见项和单个布尔 `hasLocked`，不发送敏感条目的 ID、逐条占位或数量；界面显示不可点击的“解锁后可见”占位，条目列表、顶栏、设置与旁支计数都标“可见”，一条与多条敏感内容呈现同一结果。锁定态用已知 `entryId` / `refId` / 附件 sha 读取或修改历史、附件、引用、条目及访问计数的旁路均被主进程拒绝；从未锁切到已锁时清空已打开的编辑标签、详情与历史旧视图。隔离 IPC 验收 `verify:s23b:list-ipc` 通过，`mutate:s23b:list-ipc` 18/18；真实 Electron 验收 `verify:s23b:lists-ui` 通过，`mutate:s23b:lists-ui` 8/8；受 D51 影响的 S20 锁定历史断言已更新为锁定列表占位投影。截图见 [`assets/s23b-locked-entry-list.jpg`](assets/s23b-locked-entry-list.jpg)、[`assets/s23b-locked-side-list.jpg`](assets/s23b-locked-side-list.jpg)。关系图新旧路径与聚合、`BRANCHES_IMPACT` 等计数出口尚未裁剪，不能声称全应用 D51 已完成。
- **S23B 第三片：搜索提示与明文导出锁定投影（已验证并提交，`29744bd`）**：搜索结果的 `SearchResult` 去掉 `skippedBranches` / `skippedEntries`，只留布尔 `complete` 与固定文案；锁定分支不再查条数、不计入「搜索了 N 条」，一条与多条敏感内容提示逐字相同。导出删除逐条 `skipped[]` 记录，分支摘要改为 `hasSkipped` 布尔，Markdown / JSON 只说「这份导出不完整」不报数量，JSON schema 升到 2 并删掉 `counts.skippedLocked` 与 `counts.skippedUnreadable`，导出完成提示与不完整原因同样不带数字；`.vault` 包内摘要仍保留精确数量（D51 例外）。隔离验收 `verify:s23b:search-export` 通过、`mutate:s23b:search-export` 6/6；真实 Electron 验收 `verify:s23b:search-export-ui` 通过、`mutate:s23b:search-export-ui` 5/5，一条与两条敏感条目的界面文字逐字相同。截图见 [`assets/s23b-locked-search.jpg`](assets/s23b-locked-search.jpg)、[`assets/s23b-locked-export.jpg`](assets/s23b-locked-export.jpg)。关系图新旧路径与聚合、`BRANCHES_IMPACT`、只读镜像三类出口尚未裁剪，不能声称全应用 D51 已完成。
- **S23B 第四片：关系图锁定投影（已验证并提交，`a79269e`）**：锁定时敏感条目不再成为逐条节点或引用连线，统一合并为所属分支占位；`counts` 只保留 `visibleOnly` / `hasLocked` 两个布尔并去掉 `lockedEntries`，分支 `entryCount`、节点 `referenceCount` 与 `references` 只算可见内容；legacy `graph:layout` 的 `lockedBranches` 数量改成 `hasLockedBranches` 布尔、提示不报数；`GraphPanel` 在锁定/解锁切换时立即重取，标题在锁定时标「可见」。隔离 IPC 验收 `verify:s23b:graph-ipc` 通过、`mutate:s23b:graph-ipc` 5/5；`verify:s17:graph-data`、`verify:s17:graph-ui`、`verify:s12` 的锁定期望已按 D51 更新。`BRANCHES_IMPACT` 与只读镜像尚未裁剪，不能声称全应用 D51 已完成。
- **S23B 第五片：分支删除影响锁定投影（已验证并提交，`a79269e`）**：`data:branches:impact` 锁定时 `entries` / `sideRefs` 只统计可见条目并只回 `visibleOnly` / `hasLocked` 布尔，`childBranches` 照常；锁定时删除报错不报数量（只说明还挂着条目 / 还被旁支引用），门禁仍用全量计数，`App.vue` 遇 `hasLocked` 改为「解锁后才能确认能不能删除」，空分支锁定态仍可删。隔离 IPC 验收 `verify:s23b:impact-ipc` 通过、`mutate:s23b:impact-ipc` 5/5；`verify:s16:controls` 的影响统计期望同步加了两个布尔。全量 `npm run verify` 已通过（3895 行 / 0 ✗）；只读镜像 `main/mirror/sync.ts` 的 `entries` / `encryptedBranches` 与设置面板「上次同步 N 条」仍未裁剪，属另一片，不能声称全应用 D51 已完成。另：全量重跑时 2D 像素/稳态采样偶发抖动，已把 `s19-graph-feedback` 的稳态判定改成 `data-label-phase` 连续 3 次 `dom`、`s19-2d-drag-size` 连抓两帧一致才采用（各自变异仍红）。
- **S17 已完成验证**：编辑器控件收尾；真 3D 力导向探索、WebGL 失败时 2D 降级、纵向 / 横向 / 径向 / 思维导图。确定性 100/500/1000 节点覆盖初始化、收敛、交互、帧、内存和 DOM；1000 节点为初始阈值，超阈仅减少标签/效果并提示，不自动切模式。
- **S18 已完成验证（2026-12-01）**：默认 `constellation / balanced / normal`；显示设置与节点详情统一在右侧工作台，顶栏仅保留刷新和显示设置。3D 拖动只写会话位置，用户显式“固定位置”才持久化；2D 运动期间由 Canvas 画标签，稳定后切换可交互 DOM 标签。综合变异 `11/11`；真实 Electron 截图见 `assets/s18-graph-workbench-paper.png`、`assets/s18-graph-constellation-dark.png`、`assets/s18-graph-high-contrast.png`。
- **S18 性能实测（18/18，2026-12-01 复核）**：1000 节点 2D `ready 173.2ms / idle 1527.0ms / interaction 20.3ms / frame P95 12.7ms / max 14.8ms / memory 75,821,056 bytes`；1000 节点 3D `ready 207.2ms / idle 1515.2ms / interaction 8.4ms / frame P95 10.1ms / max 17.1ms / memory 108,347,392 bytes`。3D 卸载后 geometry/material/instance active 均为 `0`，glow 为 `false`。残余风险：≤1000 节点的 3D 命中仍为 O(n)，900px 以下未做专项布局验证。
- **S19.1 体验优化已完成验证（2026-12-10）**：短窗口与图谱视觉、编辑器图片和外部拖入、工作模块宽度调整均已交付；总验收 `npm run verify` 完整通过。详细范围、专项验收、变异证据与截图索引见 [`s19-1-experience.md`](s19-1-experience.md)。
- **S19.1 使用反馈修订（一）：关系图三处显示问题（已验证并提交，`0d3f49f`）**：2D 力导向拖动节点松手后不再把整张图重新热开（其他节点位置保持不动）；3D 深色画布选中节点的标签继续用画布的暗底浅字（不再借应用面板变成亮底）；3D 三种节点外观下选中都有同一个正对的选中环，不再只是「稍微放大」。真 Electron 验收 `verify:s19:graph-feedback` 通过，`mutate:s19:graph-feedback` 4/4 先红后绿；截图见 [`assets/s19-graph-feedback-3d.jpg`](assets/s19-graph-feedback-3d.jpg)。
- **S19.1 使用反馈修订（二）：编辑框内嵌图片与八向自由缩放（已验证并提交，`d50e4cd`）**：编辑态图片不再放缩略图条，直接显示在正文原位；选中后四角四边共八个把手拖拽缩放，宽度为 10–100 的任意百分比、宽高比不变，写回 `{width=N%}`，渲染器接受任意 1–3 位数字并夹在 10–100。`verify:s19:editor-image`、`verify:s19:editor-drop` 通过，`mutate:s19:editor-image` 2/2、`mutate:s19:editor-drop` 2/2；截图见 [`assets/s19-editor-image-preview.png`](assets/s19-editor-image-preview.png)。规格见 `decisions-ux-workbench.md` 的 D39 修订。
- **S19.1 使用反馈修订（三）：编辑框一张纸、3D 更小更清晰、保险库列表不再整包读（已验证，待用户确认）**：编辑态 `.inline-body` 统一底色与边框、textarea 用 `bare` 透明；`ForceGraph3D` 节点半径系数 `.48 → .29`（三档屏幕直径 5/9/12px，与 2D 同档）、球面细分 `24×16`、微光收紧、3D 标签坐标取整；`listEncryptedBackups` 只读包首尾片段解 header（整包读 5.9ms → 0.9ms；真 Electron 里 12 个备份 `backupStatus` 约 930ms → 约 30ms）。验收：`verify:s19:editor-image`（+`CHECK_IMAGE_SHARED_SURFACE`，变异 3/3）、`verify:s19:3d-sizes`（+`CHECK_3D_NOT_OVERSIZED` / `CHECK_3D_LABELS_CRISP`，变异 4/4）、`verify:s10:list`（变异 2/2）。截图见 `docs/assets/s19-editor-image-preview.png`、`s19-3d-size-normal.png`。

## 后续排期

- 按统计图、语义检索、手机只读的顺序推进；S23B 先完成全应用锁定态数量隐私，再做统计查询与界面。切片及验收边界见 [`m2-plan.md`](m2-plan.md)；检索选型和手机形态仍须分阶段确认。
- 后续体验边界与原报告剩余项见 [`decisions-ux-s14c.md`](decisions-ux-s14c.md)。
