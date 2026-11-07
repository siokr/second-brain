# AGENTS.md

本文件是这个仓库对 AI agent（以及未来的我）的**硬性约定**。与任何临时指令冲突时，以本文件为准。

---

## 0. 项目一句话

个人记忆管理系统：不是"更好用的笔记"，而是「随时间演化的记忆 + 给 AI 的个人上下文 + 关系可视化」。
桌面端 Electron + Vue3，本地 SQLite 真源，分支级加密，AI 只出初稿、用户确认后才入库。

---

## 1. 动手之前，先读 `docs/`

**任何代码改动之前，必须先读 `docs/decisions-memory-system.md`。**

按需再读：

| 文件 | 什么时候读 |
|---|---|
| `docs/decisions-memory-system.md` | **每次动手前必读**。所有已定结论 + 理由都在这里 |
| `docs/collaborator-profile.md` | **每次动手前必读**。我的水平、习惯、以及「哪些事别默认我会」。**不要用推断替代我的原话** |
| `docs/architecture-draft.md` | 涉及数据模型、加密、AI 层、导入导出时 |
| `docs/m1-plan.md` | 决定"现在该做哪一块"、以及该切片的验收标准 |

**规则**：如果要做的事和决策记录冲突，**停下来问**，不要自作主张改设计。
如果决策记录里没有覆盖，先问，再把结论追加进去。

**同步规则**：每次追加决策后，回头检查 `docs/architecture-draft.md` 的待定区与 `docs/m1-plan.md` 的状态，已定项从待定区移除。

---

## 2. 每完成一个小功能，先让我确认，再用 Git 存一次档

- **"小功能"的定义**：一个能自己跑起来、能演示、能回滚的改动。参考 `docs/m1-plan.md` 的切片，切片内的子项也算。
- **流程固定为三步**：
  1. 做完 → 跑起来给我看（或说明怎么验证）
  2. **我说"可以"之后**，才执行 `git add` + `git commit`
  3. commit message 写清楚"做了什么 + 为什么"
- **交差前必须做的两件事**（没做就不算做完，不要只在回复里说"已通过"）：
  - **跑通测试**：`npm run verify`（或对应切片的 `npm run verify:sN`）全绿；输出原样贴进回复，不要只写"通过了"。做不到就跑通的最小范围，并说明为什么。
  - **附上截图**：改动用户看得见（界面、窗口、交互）时，必须给实拍截图，不能只描述"改好了"。截图存 `docs/assets/`，命名 `<切片>-<内容>.png`；临时对比图可放 `tmp/`（已 gitignore）。
- **交差格式固定为四段**：`做了什么 / 验证（命令 + 输出）/ 截图 / 没验证到的（哪些、为什么；没有就写"无"）`。
- **测试是委托给我执行的，但判据是用户定的**：用户会用 `prove-it` skill 的口径检查交差——
  命令 + 原始输出 + 截图 + 「没验证到什么」。**不要因为「测试让 AI 跑」就降低标准**；
  恰恰相反，这个口径比「绿了就行」严格。测试的**设计**是我的责任，
  但「这个断言守不守得住」必须用下面那条证明。
- **加了检查就要证明它有效**：新写的断言，必须把对应的 bug **放回去**跑一遍，确认它真的红；改回来确认它绿。从来没红过的断言等于没写（S4.6 的 `roles:stats` 断言第一版就是这样——它拿被测实现自己当基准，两种错法互相印证）。
- **不许**：做完直接 commit、一次 commit 塞多个不相关功能、攒一堆改动最后一起提交。
- 提交信息建议格式：`feat(S6): AI 提取结果回填为可编辑表`

### 规则与拦截方式对照

> 加规则时同步这张表。**表里有规则但没东西拦住 = 迟早重犯**，那就往强的一端提一档。

| 规则 | 由什么拦住 |
|---|---|
| 交差前跑通测试 | `npm run verify`（含 `check:layout` 静态守卫 + 7 个切片验收） |
| 界面改动要实拍截图 | `docs/assets/` 入库 + 四段式交差（人看） |
| 断言必须真的会红 | AGENTS §2「加了检查就要证明它有效」+ 变异测试（人执行） |
| 测试判据按 `prove-it` 口径（命令+输出+截图+没验证到什么） | AGENTS §2「测试是委托给我执行的，但判据是用户定的」 |
| 不用推断替代用户原话 | `docs/collaborator-profile.md` §六规则 1 + 画像文件末尾「修订记录」（每次误读都留痕） |
| inspector 宽度单一来源 | `scripts/check-layout-guards.mjs` 规则 1（静态，进 verify） |
| 按钮只用四层分级 | `scripts/check-layout-guards.mjs` 规则 2（静态，进 verify） |
| 字符图标一律用 NavIcon | `scripts/check-layout-guards.mjs` 规则 3（静态，进 verify） |
| 角色统计走 `roles:stats` | `scripts/check-layout-guards.mjs` 规则 4（静态，进 verify） |
| `countByRole` 不受 200 条上限影响 | `scripts/verify-s1.ts`「越过 200 上限，数满 205 条」 |
| 布局宽度达标（944 / 984 / 644 / 624） | `npm run verify:s46:ui`（真实窗口量 DOM） |
| 右键/外部点击能关菜单 | `npm run verify:s46:ui`（`mousedown` 外部 + Esc） |
| KDF 必须异步（禁用 `scryptSync`） | `scripts/check-crypto-guards.mjs` 规则 1（静态，拦标识符不只拦调用） |
| `main/crypto` 不依赖 Electron | `scripts/check-crypto-guards.mjs` 规则 2（静态，进 verify） |
| KDF 参数冻结 N=2^15/r=8/p=3 | `scripts/check-crypto-guards.mjs` 规则 3（静态，进 verify） |
| 密文前缀单一来源 | `scripts/check-crypto-guards.mjs` 规则 4（静态，进 verify） |
| 加密验收必须含 ①—⑥ 六条安全断言 | `scripts/check-crypto-guards.mjs` 规则 5（静态，进 verify） |
| `fields` 按 key 密封、类型往返不退化 | `scripts/check-crypto-guards.mjs` 规则 6（静态，进 verify） |
| 加密断言真的会红（不是自证式往返） | `npm run mutate:s81`（11 条变异逐个放回 bug） |
| 恢复码词表冻结（改词 = 所有已抄恢复码失效） | `scripts/check-crypto-guards.mjs` 规则 7（指纹比对，进 verify） |
| 恢复码真能解开真实加密数据 | `npm run verify:s82`「③ 恢复码解出了真实加密的标题/正文」 |
| 恢复码断言真的会红 | `npm run mutate:s82`（6 条变异逐个放回 bug） |
| 30 天免密必须能失效（过期/锁定/换机器） | `npm run verify:s83` ①—⑦ + `npm run mutate:s83`（7 条变异） |
| 恢复码必须能抄全（每行 2 词） | `npm run verify:s82`「每行恰好 2 个词」+ 实拍 `docs/assets/s83-2-recovery.png` |
| 守卫规则自己真的会报错 | `npm run mutate:guards`（7 条规则逐个放回错） |
| 关系图布局确定性（同库同图）/ 不重叠 / 父子居中 | `npm run verify:s12`（99 项断言）+ `npm run mutate:s12`（22 条变异） |
| 新建角色 / 分支的顺序稳定（sort 相同也不能乱） | `npm run verify:s12`「不传 sort → 按创建顺序排」+「sort 和时间都相同 → 按 id 兜底」 |
| 大分支的条目数不受 200 上限影响 | `npm run verify:s12`「图上的条目数必须是 205，不是 200」 |
| API key 解不开要给中文出路，且「重填就好」必须真的能做到 | `npm run verify:s6`（36 项）+ `npm run mutate:s6`（5 条变异） |
| 建议树的硬上限（3 层 / 12 节点 / 20 字）不被模型带跑 | `npm run verify:s13` ② + `npm run mutate:s13`（15 条变异） |
| 「AI 产出不入库」——确认前库里不能多分支 | `npm run verify:s13`「④ 只出草稿时库里必须还是空的」 |
| 整棵树要么全成、要么全不成 | `npm run verify:s13`「⑤ 中途失败要整体回滚」+ 变异⑫（去掉事务） |

---

## 3. 没存档之前，不许大改代码

- **"大改"的定义**：跨多个文件的重构、改数据表结构、改加密方案、换依赖、删除已有功能。
- **规矩**：手上还有未提交的改动时，**不允许开始大改**。要么先提交当前状态，要么先 stash。
- 特别地：**改数据库表结构必须先有迁移脚本**，不允许直接改表然后重建库。
- 如果确实需要"边改边提交"的中间态，用分支，不要在主线上留半成品。

---

## 4. 图片、音频、视频不进 Git

- 一律通过 `.gitignore` 排除：`*.png` `*.jpg` `*.jpeg` `*.webp` `*.gif` `*.svg`（导出物除外）`*.mp3` `*.wav` `*.m4a` `*.mp4` `*.mov` `*.webm`
- 附件走**内容寻址存储**（`attachments/<sha256前2位>/<sha256>`），存放在 Git 之外
- 需要进仓库的示例素材：**只放极小的占位文件**，或改用文字描述 / 外部链接
- **例外：文档证据截图**——`docs/assets/` 下用于证明 README 结论的截图（单张 ≤ 100 KB）可入库，`.gitignore` 已用 `!docs/assets/*.png` 显式放行；真实记忆、附件、大图仍一律不入库
- 演示数据与真实数据必须分离，真实记忆库目录永不入库

---

## 5. 当前状态（会随进度更新）

- **S0 已存档**（tag `s0`）：`npm run dev` 出窗口、IPC 往返正常；`npm run build` 双端类型检查 + 三端产物全绿
- **S1 已存档**（tag `s1`）：`main/db` 8 张表 + `schema_version` 迁移、`main/repos` 7 个仓储、`main/crypto` 加密插槽（no-op）、`scripts/verify-s1.ts`。验收命令 `npm run verify:s1` → 最后一行 `✅ S1 验收通过：36 项断言`
- **S3 已存档**（tag `s3`）：IPC 数据通道（`shared/ipc.ts` + `main/ipc`）、附件内容寻址存储（`main/storage`）、条目编辑界面（`renderer/src/App.vue`）。验收 `npm run verify:s3` → `✅ S3 验收通过：22 项断言`
- **S2 已存档**（tag `s2`）：分支树（拖拽移动 + 防环 + 移动后密级重算、改名、删除三级保护、热度细条）、旁支软引用（挂/列/移除/备注/手填权重）、展开旁支。验收 `npm run verify:s2` → `✅ S2 验收通过：23 项断言`
- **S4 已存档**（tag `s4`）：模板 CRUD（六种字段类型）+ 字段表渲染 + 条目编辑/删除 + 模板合并（同名对齐、独有字段追加、历史重映射）。验收 `npm run verify:s4` → `✅ S4 验收通过：18 项断言`
- **S4.5 已存档**（tag `s4.5`）：四列布局（56px 图标栏 / 240px 分支树 / 中间列表+同屏编辑器 / 280px 右栏）、组件拆分（`renderer/src/components/`）、角色 hash 色透传、设置面板。决策见 `docs/decisions-ui-redesign.md` U1–U13
- **S4.6 已实现，等确认后存档**：左栏改功能导航（记忆/树/搜索/关系视图/保险库/导出 + 底部设置/头像）、切换式侧栏（记忆 280 / 树 240，同时只显示一个）、角色命令面板（`Ctrl+K`，420px 窄浮层，`N 分支 · M 条` 来自新增只读接口 `roles:stats`）、浮层树（绑「选择分支」按钮，可拖可切样式、选择持久化）、右栏改覆盖式 inspector、按钮四层分级 + 全部图标换内联 SVG。决策见 `docs/decisions-ui-redesign.md` U14–U20。**实测宽度**：1280 下编辑器 944px（记忆）/ 984px（树），inspector 打开 644px；960 下 624px。验收 `npm run verify` 187 项 + `npm run verify:s46:ui` 59 项
- **S6 已存档**（tag `s6`）：`main/ai`（DeepSeek 默认、safeStorage 存 key、敏感分支禁云、AI 只出草稿）、设置里的 AI 段、AI 提取弹窗（可编辑表 → 确认入库）。决策见 D30。验收 `npm run verify:s6` → `✅ S6 验收通过：36 项断言`（含「key 解不开要给中文出路」）；真实 DeepSeek 调用 1.6s 通过
- **S7 已存档**（tag `s7`）：`main/import`（文件分类、逐条处理、断点续传任务文件）、`main/ipc/import.ts`、`ImportModal.vue`（批量导入面板）。格式：txt/md/markdown/json + png/jpg/jpeg；图片不解析、作附件（D19）。验收 `npm run verify:s7` → `✅ S7 验收通过：32 项断言`
- **S5 已存档**（tag `s5`）：`main/mirror`（单向同步、frontmatter、加密分支只写占位、去抖 2 秒、manifest 清理）、`main/ipc/mirror.ts`、设置里的镜像段。镜像根目录默认 `<项目>/记忆库/`（开发态，已 gitignore）；演示/测试用独立数据目录时跟着走
- **S8.0 已存档**（`d6e85f2`）：`main/backup`（`VACUUM INTO` + 逐表行数比对 + 滚动保留）。验收 `✅ S8.0 验收通过：41 项断言`。**尚未接主进程**（界面上还没有备份按钮）
- **S8.1 已存档**（`74d989f`、`a3ff1f3`）：`main/crypto` 真实现——scrypt(异步,N=2^15,r=8,p=3) / AES-256-GCM 字段密封(`sbenc:v1:`) / 两级密钥链 / `fields` 按 key 密封(JSON 无损往返)。守卫 `check:crypto` 10 条规则 + 变异 11 条。**零调用方**，尚未接入仓储
- **S8.2 已存档**（`a87cc1e`）：恢复码 12 词 / 256 词表（冻结指纹守）+ 校验字节 + `vault.json` v2 两层密钥链（密码与恢复码各派生一把 KEK 包裹同一把随机 masterKey）+ `RecoveryError` 独立提示。验收 177 项 + 变异 6 条
- **S8.3 已实现，等确认后存档**：`main/vault/session.ts`（30 天免密，safeStorage 加密落盘、过期即删、锁定即删）+ `main/ipc/vault.ts`（8 个通道，主密钥永不过桥）+ `VaultPanel.vue`（设置 / 抄恢复码并强制重输 / 解锁 / 恢复码解锁 / 改密码 / 立即锁定）+ 顶部锁定徽标接真实状态。验收 33 项 + 变异 7 条 + 四张实拍
- **S8.4 已存档**（`31ce90f`）：加密接进仓储（`main/repos/entries.ts` 读写四象限、`main/vault/entry-crypto.ts` 懒适配器）+ 存量明文一次性迁移（`main/vault/migrate.ts`：先备份 → 逐条加密 → 全量字节级复核 → 通过才删明文备份）。验收 55 + 54 项 + 变异 10 + 8 条
- **S9 已存档**（`321dd39`）：`main/export`（Markdown / JSON / `.vault` 加密包）+ 系统保存对话框。明文导出二次确认 + 「不再受保护」警示；锁定时加密分支跳过但**显式计数并报告**。验收 72 项 + 变异 8 条
- **S10 已实现，等确认后存档**：加密备份包 `sbbak:1`（`.db` + `vault.json` 一起打，DEK 被备份密码与恢复码各包一次）、创建后**还原到临时目录逐表比对**才算成功、明文中间快照删除、滚动保留只碰 `.sbbak` 目录；调度 = 10 分钟 tick + 退出前备份（`before-quit` 拦一次，60 秒超时兜底）；备份密码走 safeStorage。验收 57 + 41 项 + 变异 8 + 7 条 + 三张实拍
- **S11 已实现，等确认后存档**：`main/search`（明文分支走 SQL、加密分支解锁后在内存里搜，**两条路径共用 `matchesEntry` 一个判定**）+ 字段筛选（eq/gt/lt/gte/lte/contains）+ `SearchPanel.vue`。锁定分支跳过时 `complete: false` 并说明缺了多少。验收 66 项 + 变异 8 条 + 两张实拍
- **S12 已实现，等确认后存档**：`main/graph/layout.ts`（确定性分层树：父子居中、节点不重叠、角色并排、引用弧线）+ `main/graph/index.ts`（装配，锁定时节点照画只藏标题）+ `graph:layout` 通道 + `GraphPanel.vue`（纯手写 SVG，1:1 出图最多放大 1.5 倍，点节点跳到该分支）。顺带修了排序稳定性（`ORDER BY … , id ASC` 兜底 + 新建对象 `MAX(sort)+1`）。验收 99 项 + 变异 22 条 + 三张实拍。决策见 D32
- **S13 已实现，等确认后存档**：首次启动建议树——空状态给两个入口（用 AI 起一棵树 / 手动建第一个）；面板里 AI 只出**草稿**，可改名/删/加子分支，实时显示「深度 x/3 · 节点 y/12」；硬上限在代码里收敛并**告诉用户截断了什么**；确认后 `branches.createTree` 一次事务建完。没有 API key 时给三套起步模板（不是死路）。顺手把「从模型输出里抠 JSON」抽成 `main/ai/json.ts`，S6/S13 共用。验收 62 项 + 变异 15 条 + 五张实拍。决策见 D33
- **下一步**：M1 清单已全部落地（S0–S13）。接下来是收尾：给 S10–S13 打 tag、补 README，或者开 M2（`docs/m1-plan.md` 里有 M2 清单）
- **已冻结**：M1 功能清单（见 `docs/m1-plan.md`）。新需求一律进 M2，不插队。
- **本机环境注意**：工作区文件的 Low 完整性标签会让 Electron GPU 进程起不来，修法见 `docs/decisions-memory-system.md` D26

---

## 6. 其他不可协商的约束

- **AI 的产出永不直接入库**，必须经过"可编辑表 + 用户确认"
- **敏感分支（encrypted / strict）不调用云端 AI**
- **加密分支在只读镜像中不出现明文**，只留占位说明
- **明文导出必须二次确认**，并标注"该文件不再受保护"
- **备份必须验证可还原**，只备份不验证等于没备份
- API key 存本地加密配置，**永不入库、永不写日志**

---

## 7. 遇到不确定时

按这个顺序处理：

1. 查 `docs/decisions-memory-system.md` 有没有已定结论
2. 查 `docs/architecture-draft.md` 有没有对应设计
3. 都没有 → **问我**，不要猜
4. 我给了答案 → 先把结论追加进决策记录，再动手
