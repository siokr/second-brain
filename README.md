# Second Brain

个人记忆管理系统：**随时间演化的记忆** + **给 AI 的个人上下文** + **关系可视化**。
桌面端 Electron + Vue3 + TypeScript。

> 差异化在时间维度、可导出给 agent 的结构化上下文、以及隐私边界（AI 永远看不到哪些数据）。
> 数据层设计：本地 SQLite 为唯一真源、分支级加密 —— 这是**设计**（D16 / D9），落地进度看下面的状态表，
> 不要把它当成已实现的功能。

---

## 状态（截至 2026-11-01）

**这份 README 的规矩：每个 ✅ 都对应一条你现在就能跑的命令。跑不通，就是 README 写错了。**

| 切片 | 内容 | 状态 | 怎么自己验 |
|---|---|---|---|
| S0 | 工程骨架 + 安全基线 | ✅ 完成 | `npm run build` → 退出码 0，`out/` 下三端产物齐全 |
| S1 | 数据模型与仓储层 | ✅ 完成 | `npm run verify:s1` → `✅ S1 验收通过：36 项断言` |
| S3 | 条目录入（手写） | ✅ 完成 | `npm run verify:s3` → `✅ S3 验收通过：22 项断言`；界面可写正文、选分支、挂附件 |
| S2 | 分支树 UI（拖拽/改名/删除 + 旁支引用） | ✅ 完成 | `npm run verify:s2` → `✅ S2 验收通过：23 项断言`；界面可拖拽改层级、挂旁支、手填权重 |
| S4 | 模板与字段表 | ✅ 完成 | `npm run verify:s4` → `✅ S4 验收通过：18 项断言`；界面可建模板、填字段表、编辑/删除条目 |
| S4.5 | 前端架构与视觉重做 | ✅ 完成 | 四列布局（图标栏 / 分支树 / 列表+编辑器 / 右栏）；`npm run verify` 全绿 + 下面三张实拍 |
| S4.6 | 导航栏与命令面板重构 | ✅ 完成 | 功能导航 + 切换式侧栏 + `Ctrl+K` 命令面板 + 浮层树 + inspector 化右栏；`npm run verify` 187 项 + `npm run verify:s46:ui` 59 项；1280 下编辑器 944px |
| S6 | AI 提取回填 | ✅ 完成 | `npm run verify:s6` → `✅ S6 验收通过：29 项断言`；界面贴一段文字 → 可编辑草稿 → 确认入库 |
| S7 | 批量导入 | ✅ 完成 | `npm run verify:s7` → `✅ S7 验收通过：32 项断言`；界面选文件 → 逐条预归类 → 勾选确认入库 |
| S5 | 只读镜像导出 | ✅ 完成 | `npm run verify:s5` → `✅ S5 验收通过：27 项断言`；设置里可立即同步 / 换目录 |

切片顺序与验收标准见 [`docs/m1-plan.md`](docs/m1-plan.md)；已定结论见
[`docs/decisions-memory-system.md`](docs/decisions-memory-system.md)（**动手前必读**）。

### 实测记录

| 日期 | 命令 | 结果 |
|---|---|---|
| 2026-11-01 | `npm run typecheck` | 退出码 0（`tsc` 主进程 + `vue-tsc` 渲染进程均无报错） |
| 2026-11-01 | `npm run build` | 退出码 0；`out/renderer/assets/index-*.js` 160.99 kB |
| 2026-11-01 | `npm run verify:s1` | 36 项断言通过（建角色 → 建分支 → 建条目 → 关库 → 重开 → 读回） |
| 2026-11-01 | `npm run dev` | 主进程日志 `[db] …\second-brain.db · schema v1`；进程列表出现标题 `Second Brain` 的窗口进程 |
| 2026-11-01 | `npm run preview` | 三端产物构建完成（退出码 0）并起窗口，进程表出现标题 `Second Brain` 的进程，无 GPU 报错 |
| 2026-11-01 | `npm run verify:s3` | 22 项断言通过（正文含 Markdown 原样落库 → 附件按 sha256 落盘 → 重开读回 → 磁盘文件比对） |
| 2026-11-01 | 界面端到端（CDP 驱动真实点击） | 选角色 → 选分支 → 填标题正文 → 保存 → 挂附件：条目入库、列表刷新、附件写入 `attachments/b2/b28b90e0…`，sha256 与源文件一致 |
| 2026-11-01 | `npm run verify:s2` | 23 项断言通过（拖拽防环、跨角色拒绝、移动后密级重算、删除三级保护、引用计数、手填权重覆盖） |
| 2026-11-01 | 界面端到端（CDP 驱动真实点击） | 挂旁支（自动权重 0.08）→ 展开旁支（1）→ 重命名 → 拖「抽卡」到顶层 → 手填权重 0.6：界面显示 `0.60 · 手填`，库里 `weight_manual=0.6` |
| 2026-11-01 | `npm run verify:s4` | 18 项断言通过（模板 CRUD、合并字段对齐与历史重映射、条目改字段/换模板、删除后计数回落） |
| 2026-11-01 | 界面端到端（CDP 驱动真实点击） | 建「抽卡记录」三字段模板 → 建条目填 抽数 47 / 是否出货 ✓ / 心情 ★4 → 保存 → 点编辑回读：字段值原样，库里 `fields={"pulls":47,"got":true,"mood":4}` |
| 2026-11-02 | `npm run verify:s6` | 29 项断言通过（JSON 解析与重试、分支/模板/角色对齐、字段按类型转换、敏感分支拦截、确认入库、key 加密存储） |
| 2026-11-02 | S6 界面端到端（本地假 AI 服务） | 设置里存 key（提示"已加密保存在本地"）→ 贴文本 → 提取出草稿（抽数 47 / ✓ / ★4）→ 确认入库 → 条目出现在「游戏 / 抽卡」；切到加密分支再开 AI 面板 → 显示"不调用云端 AI"且没有输入框 |
| 2026-11-02 | `npm run verify:s7` | 32 项断言通过（扩展名分类、不支持类型标失败、文本走 AI、图片不调 AI、加密分支拒绝文本提取、任务落盘/读回、确认入库、图片落成附件） |
| 2026-11-02 | S7 界面端到端（本地假 AI 服务） | 3 个文件（txt / png / pdf）→ 断点续传提示"发现未完成的导入"→ 继续处理：txt 出草稿、png 直接待确认、pdf 明确失败 → 确认入库 2 条 → 图片条目带附件、txt 条目带 3 个字段 |
| 2026-11-02 | `npm run verify:s5` | 27 项断言通过（目录结构、frontmatter 字段、附件复制、加密分支只写占位、重复同步幂等、删条目清文件、改密级撤明文） |
| 2026-11-02 | `npm run verify:s46:ui` | 59/59：1280 编辑器 944px（记忆）/ 984px（树）、inspector 打开 644px、960 下 624px；`roles:stats` 单次往返；命令面板 Ctrl+K/Esc/1-2-3/焦点归还；浮层树可拖可切样式 |
| 2026-11-02 | S5 界面端到端 | 设置里「立即同步」→ 3 条 / 4 个文件；新建条目 3.5 秒后自动出现在镜像（去抖生效）；新建 encrypted 分支 → 镜像里只有 `.encrypted-notice.md` |

> 最后一行有实拍为证：Electron 45.2.1 / Chromium 156.0.8078.75，标题栏与 S0 验收项同屏。
>
> ![S0 窗口实拍：Second Brain · Electron 45.2.1](docs/assets/s0-window-verify.png)
>
> 同一次启动、不含标题栏的另一张：`docs/assets/s0-window.png`。

> S3 界面实拍（CDP 驱动点击后：抽卡分支 3 条，附件已按 sha256 落盘，右侧给出完整落盘路径）：
>
> ![S3 工作区：角色 / 分支树 / 条目编辑 / 附件](docs/assets/s3-workspace.png)

> S2 实拍两张：左边是拖拽后的层级（「抽卡」被拖成顶层）、改名结果与分支热度细条；
> 右边是旁支引用面板（挂到另一个分支、写理由、手填权重 0.6）。
>
> ![S2 分支树：拖拽后的层级、改名、热度细条](docs/assets/s2-branch-tree.png)
>
> ![S2 旁支引用：挂到另一个分支 + 手填权重](docs/assets/s2-side-refs.png)

> S4 实拍（模板「抽卡记录」+ 字段表：抽数 47 / 是否出货 ✓ / 心情 ★4，编辑已有条目的状态）：
>
> ![S4 模板与字段表](docs/assets/s4-fields.png)

> S4.5 实拍三张（对应 `docs/decisions-ui-redesign.md` 的 U1–U13）：
>
> 分支树：缩进引导线、单一展开三角、右侧 26px 热度轨道、加密锁图标；角色色透到选中行
>
> ![S4.5 分支树](docs/assets/ui-branch-tree.png)
>
> 条目列表：面包屑 + 列头（标题 / 修改 / 字段 / 密级）+ 同屏编辑器 + 右栏（附件 / 旁支引用 / 旁支条目）
>
> ![S4.5 条目列表](docs/assets/ui-entry-list.png)
>
> 设置：库路径 / 版本 / 关于 / API key 占位
>
> ![S4.5 设置](docs/assets/ui-settings.png)

> S6 实拍三张：
>
> AI 提取草稿（贴文本 → 可编辑表：标题 / 分支 / 模板 / 密级 / 字段；确认前不入库）
>
> ![S6 AI 提取草稿](docs/assets/s6-draft.png)
>
> 加密分支被拦下（不起请求、不给输入框，直说不调用云端 AI）
>
> ![S6 加密分支拦截](docs/assets/s6-blocked.png)
>
> 设置里的 AI 段（供应商 / 模型 / 接口地址 / key；key 只存本机加密配置）
>
> ![S6 AI 设置](docs/assets/s6-settings.png)

> S7 实拍两张：
>
> 批量导入：3 个文件里 txt 出草稿、png 直接待确认、pdf 明确失败；确认前可逐条勾选
>
> ![S7 批量导入](docs/assets/s7-import.png)
>
> 导入结果：图片条目带附件（内容寻址）、文本条目带模板字段
>
> ![S7 导入结果](docs/assets/s7-result.png)

> S5 实拍：设置里的只读镜像段（根目录 / 立即同步 / 更换目录 / 上次同步统计）
>
> ![S5 只读镜像设置](docs/assets/s5-mirror-settings.png)

> S4.6 实拍（9 张在 `docs/assets/s46-*.jpg`，这里放 4 张关键的）：
>
> 功能导航 + 记忆面板（1280 下编辑器 944px；左栏 6 个功能键，4 个是标灰的「计划中」）
>
> ![S4.6 功能导航与记忆面板](docs/assets/s46-nav-memory.jpg)
>
> 分支树面板（侧栏 240px，编辑器 984px；树与列表不再同屏）
>
> ![S4.6 分支树面板](docs/assets/s46-nav-tree.jpg)
>
> 覆盖式 inspector（打开时编辑器让出 300px → 644px，不是盖在正文上）
>
> ![S4.6 inspector](docs/assets/s46-inspector.jpg)
>
> 角色命令面板（`Ctrl+K`，420px 窄浮层，每行 `N 分支 · M 条` 来自一次 `roles:stats`）
>
> ![S4.6 命令面板](docs/assets/s46-palette.jpg)

---

## 环境要求

- Node.js **20.19+ 或 22.12+**（`vite@8.3.5` 与 `electron-vite@6` 的 `engines` 字段实测为 `^20.19.0 || >=22.12.0`；
  本项目在 Node 22.21.1 / npm 10.9.4 上验证过）
- Windows / macOS / Linux 桌面环境
- Windows 下 Electron 可执行文件走 `.npmrc` 里配置的国内镜像下载

## 常用命令

```bash
npm install        # 首次安装（会下载 Electron 可执行文件，体积不小）
npm run dev        # 开发：Vite dev server + Electron 窗口，支持热更新
npm run typecheck  # 主进程 + 渲染进程双端类型检查
npm run build      # 类型检查 + 打包到 out/
npm run preview    # 用打包产物启动 Electron
npm run verify:s1  # S1 验收脚本：建库→写数据→关库→重开→读回（随 S1 一起存档）
npm run verify:s3  # S3 验收脚本：正文落库 → 附件按 sha256 落盘 → 重开读回 → 磁盘文件校验
npm run verify:s2  # S2 验收脚本：拖拽防环/跨角色、密级重算、删除保护、旁支引用与权重
npm run verify:s4  # S4 验收脚本：模板 CRUD、合并字段对齐与历史重映射、条目编辑/删除
npm run verify:s6  # S6 验收脚本：AI 返回解析与对齐、敏感分支拦截、确认入库、key 加密存储
npm run verify:s7  # S7 验收脚本：文件分类、逐条处理（文本走 AI / 图片不解析）、断点续传、确认入库
npm run verify:s5  # S5 验收脚本：镜像目录结构、frontmatter、附件、加密分支占位、清理与幂等
npm run verify     # 一次跑完 S1/S3/S2/S4/S6/S7/S5 的验收（187 项）
npm run verify:s46:ui  # S4.6 界面验收：驱动真实 Electron 窗口量 DOM（59 项，需先 npm run build）
npm run seed:demo -- "C:/temp/second-brain-demo"  # 生成演示数据到指定目录（拒绝写已有库）
```

## 怎么验证这份 README

在仓库根目录依次执行，三条都过，这份文档的 ✅ 才算成立：

```bash
npm run typecheck   # 期望退出码 0
npm run build       # 期望退出码 0，且 out/main、out/preload、out/renderer 都有产物
npm run verify:s1   # 期望最后一行输出：✅ S1 验收通过：36 项断言
```

`verify:s1` 在系统临时目录建一次性数据库、跑完即删，**不会碰你的真实记忆库**
（真实库路径由 OS 决定，Windows 上是 `%APPDATA%\second-brain\second-brain.db`，已被 `.gitignore` 挡住）。

## 常见问题

**1. `npm install` 之后 `node_modules/electron/dist` 不存在 / `npm run dev` 报找不到 electron**

Electron 的 npm 包不含可执行文件，安装时单独下载（`.npmrc` 已指向国内镜像）。若被跳过，手动补一次：

```bash
node node_modules/electron/install.js
```

**2. `npm run dev` 报 `TypeError: Cannot read properties of undefined (reading 'isPackaged')`**

堆栈落在 `out/main/index.js`，末尾还跟着一行 `Node.js v24.x.x` —— 说明 `electron.exe` 被当成**普通 Node** 在跑，
`require('electron')` 返回的是可执行文件路径字符串，所以 `electron.app` 是 `undefined`。

最常见原因：终端继承了 `ELECTRON_RUN_AS_NODE=1`（在 Electron 应用内嵌终端、某些 IDE 里很常见）。清掉再跑：

```bash
env -u ELECTRON_RUN_AS_NODE npm run dev        # bash / git-bash
```
```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE; npm run dev   # PowerShell
```

判断依据：正常启动时会出现 `[db] … schema v1` 这类应用日志，出错时没有。

**3. `npm run dev` 里 Vite 起来了，但 Electron 报 GPU 错误后退出**

典型日志：

```
GPU process launch failed: error_code=18
... Failed to open persistent cache files ...
FATAL:content\browser\gpu\gpu_data_manager_impl_private.cc:389] GPU process isn't usable. Goodbye.
```

说明 Chromium 的 GPU 子进程起不来。已定位的常见原因：**项目目录里的 `electron.exe` 带了 Low 完整性标签**
（某些沙箱/受管环境会给工作区文件打这种标记），可执行文件带 Low 标签时进程也以 Low IL 运行，
GPU 沙箱创建窗口站会失败。成因与排除过程见 `docs/decisions-memory-system.md` 的 D26。

**首选修法**（把 electron 包改回 Medium）：

```powershell
icacls "node_modules\electron" /setintegritylevel "(OI)(CI)medium" /T /C
npm run dev
```

升级/重装 electron 后需要重做；`npm install` 之后若又出现同样报错，重跑这一行即可。

**兜底**（改不动权限时用软件渲染）：

```powershell
$env:SECOND_BRAIN_DISABLE_GPU = "1"
npm run dev
```

`SECOND_BRAIN_DISABLE_GPU=1` 会调用 `app.disableHardwareAcceleration()`，界面照常可用，只是纯图形负载会慢一些。
想恢复硬件加速，重开终端或 `Remove-Item Env:SECOND_BRAIN_DISABLE_GPU`。

**4. `npm run dev` 里 Electron 进程直接退出、连错误都没打（exit code 3 / 0x80000003）**

先确认 electron 能不能单独跑：

```bash
npx electron --version
```

正常应输出 `v45.x.x`（本机实测 `45.2.1`）。若这一步就失败，说明是运行环境问题（不是项目代码），常见于把项目放在受限目录、
杀毒软件拦截、或路径带奇怪权限标记的情况。可以先在普通终端里执行上面的命令验证。

## 目录结构

```
main/             Electron 主进程（窗口、IPC 注册、数据库与文件系统）
main/db/          建库、迁移与 schema（S1）
main/repos/       仓储层（S1，统一走 Repository 接口）
main/ipc/         数据通道（S3）：一个方法一个通道，参数在主进程侧校验
main/storage/     附件内容寻址存储（S3）：attachments/<sha256 前 2 位>/<sha256>
main/crypto/      可插拔加密接口（S1 先 no-op，S8 接真加密）
main/ai/          AI 提取（S6）：配置与 key 加密存储、OpenAI 兼容客户端、prompt/解析、确认入库
main/import/      批量导入（S7）：文件分类、逐条处理、断点续传任务文件
main/mirror/      只读镜像（S5）：单向同步、frontmatter、加密分支占位、去抖调度
shared/           主进程与渲染进程共享的常量与类型（不放业务逻辑）
preload/          预加载脚本，渲染进程能力的唯一入口（contextBridge）
renderer/         Vue3 前端（index.html + src/ + src/components/ + src/lib/）
scripts/          验收脚本（verify:s1/s2/s3/s4 + 演示数据 seed-demo）
docs/             决策记录、架构草案、M1 切片计划
```

## 安全基线（S0 已落地，可自证）

| 约束 | 位置 | 怎么验 |
|---|---|---|
| `contextIsolation` 开、`nodeIntegration` 关、渲染进程沙箱化 | `main/index.ts` 的 `webPreferences` | `grep -n "contextIsolation\|nodeIntegration\|sandbox" main/index.ts` |
| 外链一律交给系统浏览器，禁止窗口内跳转 | `setWindowOpenHandler` / `will-navigate` | `grep -n "openExternal\|will-navigate" main/index.ts` |
| IPC 通道名集中登记，避免两端字符串写错 | `shared/ipc.ts` 的 `IPC` | `grep -n "IPC = {" shared/ipc.ts` |

## 仓库卫生

- `.env` / API key / 真实记忆库（`data/`、`记忆库/`、`*.db`）**永不入库**
- 图片、音频、视频不进 Git（见 `AGENTS.md` §4）
- 演示数据与真实数据分离
- 每个切片能跑、能演示、能回滚之后才存档

## 文档

- [`docs/decisions-memory-system.md`](docs/decisions-memory-system.md) — 决策记录（已有 D1–D29，会继续长）
- [`docs/architecture-draft.md`](docs/architecture-draft.md) — 架构 v0.2（已定稿，结论以决策记录为准）
- [`docs/m1-plan.md`](docs/m1-plan.md) — M1 实施切片与验收标准
- [`AGENTS.md`](AGENTS.md) — 与 AI 协作的硬性约定

---

## 已知未验证

写在这里的，都是**这份 README 没有证据支撑**的部分。别把它们当结论：

| 项 | 缺什么证据 | 为什么 |
|---|---|---|
| GPU 兜底开关 `SECOND_BRAIN_DISABLE_GPU=1` | 本机这次没复现 GPU 故障，开关效果未复测 | 沿用的是 D26 当时的验证结论 |
| 真实 DeepSeek 调用 | 没有用户的 key，S6 只对**本地假 AI 服务**跑通了全链路 | 协议是 OpenAI 兼容的 standard 形态；拿到 key 后点一次就知 |
| 原生「选择文件」对话框 | 无头环境点不了系统对话框，S7 端到端是用桥直接建任务验证的 | 对话框只负责返回路径，后面的链路已全覆盖 |
| 附件拖拽上传 | 无头环境模拟不了真实拖拽，只验了文件选择器那条路径 | 两条路径共用 `addFiles()`，风险低但没实测 |
| 分支树的原生拖拽手势 | 用合成 `DragEvent` 验证了处理逻辑（dragstart → drop → 移动），没模拟"按住鼠标拖" | 逻辑已覆盖，手势可手动试一次 |
| 同级分支排序 | 未实现（库里有 `sort` 字段，界面没做同层拖排序） | 属体验项，暂不影响 M1 闭环 |
| 字段重排 / 必填校验 | 未实现 | 字段表目前只做值的编辑；M1 不要求必填校验 |
| 模板合并的预览 | 只有系统 `confirm()` 二次确认，没有逐字段对比预览 | 合并逻辑（同名对齐 + 独有字段追加）已有断言覆盖 |
| 条目编辑 / 删除 | 未实现 | m1-plan 的 S3 只要求"能写、能选分支、能挂附件、存进库" |
| 加密（S8）、导出（S9） | 未实现 | README 里只作为设计陈述出现，一律不带 ✅；界面里是标灰的「计划中」图标 |

> 原「`npm run dev` 窗口可见性」一项已有实拍截图，已移出本表（见上）。
