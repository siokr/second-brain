# AGENTS.md

本文件是这个仓库对 AI agent（以及未来的我）的**硬性约定**。与任何临时指令冲突时，以本文件为准。

---

## 0. 项目一句话

个人记忆管理系统：不是"更好用的笔记"，而是「随时间演化的记忆 + 给 AI 的个人上下文 + 关系可视化」。
桌面端 Electron + Vue3，本地 SQLite 真源，分支级加密，AI 只出初稿、用户确认后才入库。

## 1. 动手之前先读 `docs/`

**任何代码改动之前，必须先读 `docs/decisions-memory-system.md`**（所有已定结论 + 理由都在里面）。
同时读 `docs/collaborator-profile.md`——我的水平、习惯，以及**「不要用推断替代我的原话」**。

按需再读：`docs/architecture-draft.md`（数据模型 / 加密 / AI / 导入导出）、
`docs/m1-plan.md`（现在该做哪一块、那块怎么算做完）。

- 要做的事和决策记录冲突 → **停下来问**，不要自作主张改设计
- 决策记录没覆盖 → 先问，再把结论追加进去
- 追加决策后，回头同步 `architecture-draft.md` 的待定区与 `m1-plan.md` 的状态

## 2. 每完成一个小功能，先让我确认，再存档

**"小功能"** = 能自己跑起来、能演示、能回滚的改动（粒度参考 `docs/m1-plan.md` 的切片，子项也算）。

三步：① 做完 → 跑起来给我看 ② **我说「可以」之后**才 `git add` + `git commit`
③ commit message 写清「做了什么 + 为什么」。

**交差前必须做两件事**（做了才算出完，不能只在回复里说"已通过"）：

- **跑通测试**：`npm run verify` 全绿，原始输出贴进回复
- **附截图**：改到界面的，给实拍，存 `docs/assets/`，命名 `<切片>-<内容>.png`

**两件容易忘的事**：

- 提交被钩子拒了（`✗ 提交被拒绝：以下文件超过 20KB`）→ 照报错把那个文件按功能拆开，
  再提交。**不要用 `--no-verify` 绕过**。
- 写新函数、新规则之前，**先搜项目里有没有现成的**（`grep` 关键词 / 看同目录）。
  同一个判断写了两遍，改的时候必漏一处——S14 之前「敏感分支」被手写了 4 遍就是这样，
  最后靠 `isSensitiveLevel()` 收成一处。

**交差格式固定四段**：`做了什么 / 验证（命令 + 输出）/ 截图 / 没验证到的`（没有就写"无"）。
判据按 `prove-it` 的口径：**测试执行可以委托，但「这个断言守不守得住」必须证明**——
把 bug 放回去跑一遍确认它红，改回来确认它绿。从来没红过的断言等于没写。

**不许**：做完直接 commit、一个 commit 塞多个不相关功能、攒一堆改动最后一起提交。

### 规则与拦截方式对照

> 加规则时同步这张表。**有规则却没东西拦住 = 迟早重犯**，那就往强的一端提一档。
> 完整 38 条在 `docs/enforcement.md`；这里只留最容易被违反的。

| 规则 | 由什么拦住 |
|---|---|
| 交差前跑通测试 | `npm run verify`（2 个静态守卫 + 24 个切片验收） |
| 界面改动要实拍截图 | `docs/assets/` 入库 + 四段式交差（人看） |
| 断言必须真的会红 | `npm run mutate:s6` / `s12` / `s13` / `s81` …（把 bug 放回去） |
| 判据按 prove-it 口径 | AGENTS §2 + `docs/collaborator-profile.md` §六 |
| 不用推断替代用户原话 | `docs/collaborator-profile.md` §六规则 1 + 修订记录 |
| 图标用 NavIcon / 按钮四层 / inspector 宽度单一来源 / 角色统计走 `roles:stats` / 下拉必须用 SelectField / 字号不许写死 px | `npm run check:layout` |
| 图标按钮有名称 / 分支操作集中到菜单 / 只读状态用文字或标记 / 非空分支不发删除请求 | `npm run check:layout` / `npm run verify:s16:controls` / `npm run mutate:s16:controls` |
| 纸白默认 / 旧主题偏好仅迁移一次 / 控件强调色跟随主题 | `npm run check:layout` / `npm run verify:s14b:ui` / `npm run mutate:s16:theme` |
| KDF 异步、参数冻结、密文前缀单一、恢复码词表冻结 | `npm run check:crypto`（12 条静态规则） |
| 分支关联写入锁后复核，引用与权重在同一事务内更新 | `npm run verify:s16:branch-race`（纳入总验收）与 `npm run mutate:s16:branch-race` |
| 单文件不许超过 20KB | `.githooks/pre-commit` → `scripts/check-file-size.mjs` |

## 3. 没存档之前，不许大改代码

- **"大改"** = 跨多文件重构、改数据表结构、改加密方案、换依赖、删已有功能
- 手上有未提交改动时，**不允许开始大改**：要么先提交，要么先 stash
- **改表结构必须先有迁移脚本**，不允许改表然后重建库
- 需要"边改边提交"的中间态，用分支，不要在主线留半成品

## 4. 图片、音频、视频不进 Git

- 一律在 `.gitignore` 里排除：`*.png` `*.jpg` `*.jpeg` `*.webp` `*.gif` `*.mp4` `*.mp3` 等
- 附件走**内容寻址存储**（`attachments/<sha256前2位>/<sha256>`），放在 Git 之外
- **例外：证据截图**——`docs/assets/` 下用于证明 README 结论的图（单张 ≤ 100KB）可入库，
  `.gitignore` 已用 `!docs/assets/*.png` 放行；真实记忆、附件、大图仍一律不入库
- 演示数据与真实数据必须分离，真实记忆库目录永不入库

## 5. 当前状态

**M1 全部落地**：S0–S13 已实现、打 tag、推送
（`s0 s1 s2 s3 s4 s4.5 s4.6 s5 s6 s7 s8.0 s8.1 s8.2 s8.3 s8.4 s9 s10 s11 s12 s13`）。
逐切片内容与验收数字见 [`README.md`](README.md) 的状态表和 [`docs/m1-plan.md`](docs/m1-plan.md)。

- **S14（体验收尾）做失败过两版，都已 stash 留档**；现在落地的叫 **S14b**（已打 tag）：
  4 条点名 bug + 控件层重做（自绘下拉/复选框/日期框、字号与图标可调）。
  结论与三次误读见 [`docs/decisions-ux-s14b.md`](docs/decisions-ux-s14b.md)。
  后续 S14c 已合并树与记忆栏，并落地浮层建分支、带文字入口、设置分类、四套主题、粘贴图片、正文缩放、多标签与 de-slop；见 [`docs/decisions-ux-s14c.md`](docs/decisions-ux-s14c.md)。
  本地有 `s14b` / `s14c` tag；`s14c` 之后的修复已提交到 `6f83d2f`，未另打 tag
- **界面验收有两条**：`verify:s46:ui`（布局与树折叠）和 `verify:s14b:ui`（控件及后续体验行为）。两者需先 build，且**不包含在 `npm run verify` 中**
- **后续方向**：M2 清单在 `docs/m1-plan.md`，具体先做哪项仍需确认；`entry_history`（条目版本历史，D2 的补课）要新表 + 迁移
- **已冻结**：M1 功能清单。新需求一律进 M2，不插队
- **本机环境注意**：工作区文件的 Low 完整性标签会让 Electron GPU 进程起不来，修法见 D26

## 6. 其他不可协商的约束

- **AI 的产出永不直接入库**，必须经过"可编辑表 + 用户确认"
- **敏感分支（encrypted / strict）不调用云端 AI**
- **加密分支在只读镜像中不出现明文**，只留占位说明
- **明文导出必须二次确认**，并标注"该文件不再受保护"
- **备份必须验证可还原**，只备份不验证等于没备份
- API key 存本地加密配置，**永不入库、永不写日志**

## 7. 遇到不确定时

1. 查 `docs/decisions-memory-system.md` 有没有已定结论
2. 查 `docs/architecture-draft.md` 有没有对应设计
3. 都没有 → **问我**，不要猜
4. 我给了答案 → 先把结论追加进决策记录，再动手
