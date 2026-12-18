# AGENTS.md

本文件是本仓库对 AI agent 的硬性约定。项目细节以 `docs/` 为准。

## 0. 项目一句话

个人记忆管理系统：随时间演化的记忆、给 AI 的个人上下文、关系可视化。
Electron + Vue 3，本地 SQLite 真源，敏感内容字段级加密；AI 只出初稿，用户确认后才入库。

## 1. 动手前先读

- 必读：`docs/decisions-memory-system.md`、`docs/collaborator-profile.md`。
- 按需：`docs/architecture-draft.md`（架构）、`docs/m1-plan.md`（状态与验收）。
- 关系视图：`docs/decisions-graph-experience.md` 与 S17/S18 规格。
- 与决策冲突或未覆盖：停下来问；确认后先更新决策和相关状态文档。
- 不用推断替代用户原话。

## 2. 实施与存档

小功能必须能独立运行、演示、回滚。完成后先给用户确认，得到“可以”再提交；一个 commit 不混装无关功能。
手上有未提交改动时不开始跨文件大改；需要中间提交就使用分支。

- 写新函数或规则前先搜索现有实现；同一业务判断只保留一个出处。
- 改表结构必须带迁移，不允许通过重建库代替迁移。
- 提交被文件大小钩子拒绝时，按功能拆分；禁止 `--no-verify` 绕过。
- 界面改动需实拍，证据图放 `docs/assets/`，单张不超过 100 KB。
- 交差前运行与风险相称的测试；切片完成时运行 `npm run verify`。
- 新断言必须做变异证明：放回 bug 会红，恢复后会绿。

交差固定四段：`做了什么 / 验证（命令 + 结果）/ 截图 / 没验证到的`。

## 3. 关键规则与拦截

完整规则见 `docs/enforcement.md`；这里仅保留高频入口。

| 规则 | 拦截方式 |
|---|---|
| 总验收 | `npm run verify` |
| 断言会红 | `npm run mutate:*` 对应脚本 |
| 控件、图标、表格与布局约束 | `npm run check:layout` |
| 加密实现约束 | `npm run check:crypto` |
| 分支关联并发一致性 | `verify:s16:branch-race` + 对应 mutate |
| 单文件不超过 20 KB | `.githooks/pre-commit` → `scripts/check-file-size.mjs` |

重复犯过的错误应加静态守卫或测试，不在本文件继续堆提醒。

## 4. 数据与媒体

- 真实记忆库、附件、备份、密钥和本地配置永不入 Git、永不写日志。
- 图片、音频、视频默认不入 Git；只有 `docs/assets/` 的小型证据截图例外。
- 附件使用内容寻址存储，位于 Git 之外；演示数据与真实数据分离。
- 不碰用户的 `记忆库/`；临时输出放 `tmp/` 并保持忽略。

## 5. 隐私与不可协商约束

- AI 产出永不直接入库，必须经过可编辑界面和用户确认。
- `encrypted` / `strict` 分支不调用云端 AI。
- 加密分支在只读镜像中不出现明文，只留占位说明。
- 明文导出必须二次确认，并标注导出文件不再受保护。
- 备份必须验证可还原；只备份不验证等于没备份。
- API key 只存本地加密配置。

## 6. 当前状态

- 已交付并验证至 S25（S23B 六片、S23C 本地统计查询、S23D 统计界面、S24 本地语义检索、S25 手机只读包）；状态、tag 与验收口径以 `docs/m1-plan.md` 为唯一入口，逐片记录见 `docs/m2-status.md`。
- 当前主题为纸白默认 + 中性暗色；旧暖金方向已废止。
- 关系视图已具备真 3D / 2D 力导向、四种结构布局、右侧工作台与会话拖动；边界以 S17/S18 规格和决策为准。
- S20 已补齐条目版本预览 / 恢复界面；S21 已补齐最近 12 个成功月份的月末备份归档，专项边界分别见 `docs/decisions-m2-history.md` 与 `docs/decisions-backup.md`。
- S22 已补齐隔离恢复演练、隔离还原工作流、恢复码还原与附件入备份；S23B 已把锁定态数量隐私投影到角色统计、分支热度、列表与侧栏、搜索与导出、关系图、只读镜像与设置面板同步计数，出口清单见 `docs/s23b-privacy-projection.md`。S23C / S23D 已交付本地只读统计查询与「统计」页（现存条目按录入月分布、角色占比、分支热度，chart.js），口径见 `docs/decisions-m2-statistics.md`；S24 已交付本地语义检索（`entry_embedding` 持久化索引仅 public/shared，bge-small-zh-v1.5 本地嵌入，搜索面板「关键词 / 语义」切换，口径见 `docs/decisions-m2-search.md`）；S25 已交付手机只读包（导出面板「手机只读」生成单文件 HTML，只含 public / shared，无服务端与写入入口；Q26 已确认，见 `docs/decisions-m2-mobile.md`）。
- 本机若 Electron GPU 因 Low 完整性标签启动失败，按决策 D26 处理。

## 7. 不确定时

1. 查决策记录。
2. 查架构与当前模块规格。
3. 仍无答案就问用户，不猜。
4. 得到答案后先更新文档，再实现。
