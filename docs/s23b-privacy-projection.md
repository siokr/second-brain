# S23B 锁定态隐私投影实施规格

> D51 的实现清单；产品决定见 [`decisions-m2-statistics.md`](decisions-m2-statistics.md)。投影指主进程在向界面发送数据前，按保险库状态生成可见结果。此文档不表示各项已实现。

## 统一边界

- 主进程读取当前锁定状态，仓储仍保存完整数据；只读 IPC 在返回前统一裁剪。公开和 `shared` 条目为可见条目，`encrypted` 和 `strict` 为敏感条目。解锁后沿用原有结果。不得把敏感条目的总数、ID 列表或逐条占位发送给渲染进程。
- 锁定态的精确数值只表示可见条目，界面须标明“可见”。任何包含敏感条目的聚合不能以原值或原值减去可见值的形式返回。缓存必须在锁定、解锁时重取；事件期间清掉上次的统计和图谱结果。
- 显式备份与恢复流程的包摘要是 D51 唯一例外；普通导出完成提示不使用此例外。

## 已实施片段的补充约定（2026-12-15）

- 条目列表与旁支列表 IPC 返回 `{ items, hasLocked }`：锁定态 `items` 只含 `public` / `shared`，`hasLocked` 只是一个布尔值，不携带数量或标识符；可见过滤在分页 LIMIT 之前执行。解锁后 `items` 恢复完整列表、`hasLocked` 为 false。
- 锁定态用已知 `entryId` / `refId` / 附件 sha 读取历史、附件、引用，或修改、删除条目/附件/引用与访问计数，都由主进程拒绝；公开与 `shared` 条目的同类操作不受影响。`ATTACHMENTS_BYTES` 在锁定时要求该 sha 至少属于一条可见且未删除的附件记录。
- 渲染层在从未锁切到已锁时清空已打开的编辑标签、详情与历史旧视图，避免锁前缓存的敏感内容继续显示；已锁状态下的其他变更事件不得误清公开草稿。
- 搜索与导出只保留布尔式缺口：搜索结果去掉 `skippedBranches` / `skippedEntries`，只留 `complete` 与固定文案；锁定分支连条数都不查，也不计入「搜索了 N 条」。导出删除逐条 `skipped[]`，分支摘要改成 `hasSkipped` 布尔，JSON schema 升到 2 并删掉 `counts.skippedLocked` / `counts.skippedUnreadable`；完成提示与 `incompleteReason` 只说明「不完整、解锁后重新导出」。收集阶段的 `skippedCount` 仅 `.vault` 包内摘要可读。
- 关系图（新 `graph:query` 与 legacy `graph:layout`）：锁定时敏感条目（`encrypted` / `strict` 或读不出来）不成为逐条节点、不产生引用连线，合并进所属分支占位；`counts` 改为 `visibleOnly` 与 `hasLocked` 两个布尔并去掉 `lockedEntries`，分支 `entryCount`、节点 `referenceCount` 与 `references` 只统计可见内容；legacy 的 `lockedBranches` 数量改为 `hasLockedBranches` 布尔，提示不报数字。
- 分支删除影响（`data:branches:impact`）：锁定时 `entries` / `sideRefs` 只统计 `public` / `shared` 条目，返回 `visibleOnly` 与 `hasLocked` 两个布尔，不再返回敏感条目数量；`childBranches` 属明文分支结构照常返回。锁定时删除报错只说「还挂着条目 / 还被旁支引用」，不报数量；门禁仍用全量计数，锁定时不把「可见 0」当空分支，界面遇 `hasLocked` 改为「解锁后才能确认能不能删除」。空分支在锁定态仍可删除。
- 只读镜像（`main/mirror/sync.ts`）：`MirrorSyncResult` 改为 `visibleEntries` / `filesWritten` / `filesRemoved` / `hasHidden`，去掉 `entries` 与 `encryptedBranches`；`visibleEntries` 只数真正写进镜像的明文条目，锁定与解锁结果一致，`hasHidden` 只说有没有占位、不报数量。判定不只是分支密级：明文分支里 `entry.security` 高于分支、或内容读不出来（`entry.locked`）的条目一律不写明文、不复制附件，只在所属目录留一份 `.encrypted-notice.md` 条目级占位；这正是原先解锁态把敏感标题正文原样落盘的缺陷。设置面板显示「可见 N 条 / M 个文件（有占位）」，配文补「明文分支里密级更高的条目同样只留占位」。`mirror:status` 在锁定状态与上次同步不同时重算，不返回上次的结果。
- 明文 Markdown 的条目数必须标注「只含本次导出成功的部分」，不能读成全库总数。

## 出口与验收

| 出口 | 锁定态主进程结果 | 界面/验收 |
|---|---|---|
| 角色统计 | `entryCount` 仅统计可见条目，并带 `visibleOnly` 标志；角色和分支数保持原值 | 显示“可见 N 条”；同角色增加敏感条目不改变 N |
| 分支热度 | 有敏感条目参与或敏感分支的权重不返回可推断数值；安全分支的纯访问权重可保留 | 锁定分支不画热度；解锁重取 |
| 条目列表、旁支列表、详情/历史 | 同一分支范围内敏感条目合并成一个无 ID、无数量的“解锁后可见”占位，禁止详情/附件/历史旁路读取 | 一条和多条敏感内容呈现相同占位；解锁恢复 |
| 关系图新旧路径 | 敏感条目合并为分支占位，不返回逐条节点、边、引用或总数；所有聚合数仅为可见内容 | 展开、过滤、切换锁定态一致 |
| 分支删除影响 | 锁定时 `entries` / `sideRefs` 仅统计可见条目，只带 `visibleOnly` / `hasLocked` 布尔；`childBranches` 照常；`remove()` 报错不报数量，门禁仍用全量计数 | 锁定时提示「解锁后才能确认能不能删除」（不报数字）；空分支仍可删；解锁恢复原数字报错 |
| 搜索与导出 | 跳过记录不含敏感条目数或 ID，仅给“不完整，解锁后重试”提示；明文包内部也裁剪 | 一条和多条敏感内容提示相同；`.vault` 包内摘要仍保留 |
| 只读镜像 | `visibleEntries` 只数写进镜像的明文条目，`hasHidden` 只说有没有占位；条目自身密级更高或内容读不出来的一律不写明文 | 锁定与解锁的可见数、文件集合一致；不留「未命名」空壳；设置面板显示「可见 N 条 / M 个文件」 |

## 分片与测试数据

1. 先改数据 IPC 的角色统计与分支热度，并为锁定状态注入单一 getter；加一条与多条敏感条目、公开条目混合的隔离演示库测试。新断言要证明恢复旧逻辑会红。
2. 再改列表/详情与图谱，然后搜索/导出；每片只动对应出口，最终统一验收 D51。任何单片通过都不宣称全应用隐私已完成。
3. 不接触用户真实库；不在日志、截图或 Git 中写入真实敏感内容。

## 仍未落实（截至 2026-12-18）

- ~~只读镜像的同步结果 `MirrorSyncResult.entries` / `encryptedBranches` 与设置面板「上次同步 N 条 / M 个文件」仍按全量统计，未按锁定态裁剪~~ **已销项（S23B 第六片，2026-12-17）**：改为 `visibleEntries` / `hasHidden` 布尔口径，并按条目自身密级与 `locked` 跳过明文；`verify:s23b:mirror` + `mutate:s23b:mirror` 4/4 为证。
- ~~未重新逐项复核统计页之外的其它日常入口（如 AI 上下文构建、命令面板）是否还有敏感数量~~ **已复核并销项（2026-12-18）**：`main/ai/extract.ts` 与 `main/ipc/ai.ts` 只处理用户当次粘贴的文本与 AI 返回的草稿，不读取既有条目库，不产生全库计数；界面里的 “palette” 是 `RolePalette.vue`（角色配色），不是命令面板，也不显示条目数量。当前没有发现统计页之外仍泄露敏感数量的出口。
