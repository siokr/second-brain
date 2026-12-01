# Second Brain

个人记忆管理系统：**随时间演化的记忆** + **给 AI 的个人上下文** + **关系可视化**。
桌面端 Electron + Vue3 + TypeScript。

> 差异化在时间维度、可导出给 agent 的结构化上下文、以及隐私边界（AI 永远看不到哪些数据）。
> **M1（S0–S13）已全部落地**：本地 SQLite 真源、分支级加密、AI 只出草稿、
> 加密备份、检索、关系视图、首启建议树。每条 ✅ 都对应一条能跑的命令，见下。

---

## 状态（截至 2026-12-01）

| 切片 | 内容 | 状态 | 怎么自己验 |
|---|---|---|---|
| S0 | 工程骨架 + 安全基线 | ✅ 完成 | `npm run build` → 退出码 0，`out/` 下三端产物齐全 |
| S1 | 数据模型与仓储层 | ✅ 完成 | `npm run verify:s1` → `✅ S1 验收通过：40 项断言` |
| S3 | 条目录入（手写） | ✅ 完成 | `npm run verify:s3` → `✅ S3 验收通过：22 项断言`；界面可写正文、选分支、挂附件 |
| S2 | 分支树 UI（拖拽/改名/删除 + 旁支引用） | ✅ 完成 | `npm run verify:s2` → `✅ S2 验收通过：28 项断言`；界面可拖拽改层级、挂旁支、手填权重 |
| S4 | 模板与字段表 | ✅ 完成 | `npm run verify:s4` → `✅ S4 验收通过：20 项断言`；界面可建模板、填字段表、编辑/删除条目 |
| S4.5 | 前端架构与视觉重做 | ✅ 完成 | 历史四列布局（后由 S4.6 / S14c 替代）；`npm run verify` 全绿 + 实拍 |
| S4.6 | 导航栏与命令面板重构 | ✅ 完成 | `npm run verify:s46:ui`；功能导航、命令面板、浮层树、inspector |
| S6 | AI 提取回填 | ✅ 完成 | `npm run verify:s6` → `✅ S6 验收通过：36 项断言`；**真实 DeepSeek 调用 1.6s** |
| S7 | 批量导入 | ✅ 完成 | `npm run verify:s7` → `✅ S7 验收通过：32 项断言`；界面选文件 → 逐条预归类 → 勾选确认入库 |
| S5 | 只读镜像导出 | ✅ 完成 | `npm run verify:s5` → `✅ S5 验收通过：27 项断言`；设置里可立即同步 / 换目录 |
| S8.0 | 备份与「验证可还原」 | ✅ 完成 | `npm run verify:s80` → 125 项（含损坏库预检与句柄释放） |
| S8.1 | 分支级加密核心 | ✅ 完成 | `npm run verify:s81` → 141 项；守卫 `npm run check:crypto` 12 条规则（禁 scryptSync、KDF 参数冻结等） |
| S8.2 | 恢复码 + 两层密钥链 | ✅ 完成 | `npm run verify:s82` → 177 项（恢复码真能解开真实加密数据、词表指纹冻结） |
| S8.3 | 保险库界面 + 30 天免密 | ✅ 完成 | `npm run verify:s83` → 33 项（过期/锁定/换机器三种失效路径都测） |
| S8.4 | 加密接进仓储 + 存量迁移 | ✅ 完成 | `npm run verify:s84` → 55 项；`npm run verify:s84:migrate` → 54 项（先备份→逐条加密→全量校验→删明文） |
| S9 | 导出三种格式 | ✅ 完成 | `npm run verify:s9` → 72 项；明文导出要二次确认，锁定时缺多少条会明确报出来 |
| S10 | 加密备份包 + 定时/退出前备份 | ✅ 完成 | `npm run verify:s10` → 57 项；`npm run verify:s10:schedule` → 41 项（备份**还原到临时目录逐表比对**才算成功） |
| S11 | 关键词检索 + 字段筛选 | ✅ 完成 | `npm run verify:s11` → 66 项（明文走 SQL / 加密分支解锁后在内存里搜，共用同一个判定） |
| S12 | 关系视图（分支树 + 引用连线） | ✅ 完成 | `npm run verify:s12` → 99 项（确定性布局：同库同图、节点不重叠、父子居中） |
| S13 | 首次启动 AI 建议树 | ✅ 完成 | `npm run verify:s13` → 62 项；**真实 DeepSeek 返回 10 个节点、1.6 秒**；确认前库里一条分支都不建 |
| S14b–c | 体验收尾 | ✅ 完成 | 自绘控件、树合并、设置、图片、多标签、缩放；边界见 S14c 决策 |
| S15 | 条目版本历史数据层 | ✅ 完成 | 手动保存产生历史版本；敏感历史保持加密；数据层验收 16 项 |
| S16 | 工作台 UX 与一致性收尾 | ✅ 完成 | `npm run verify` 全绿；详细验收见计划 |
| S17 | 控件与关系视图 | ✅ 已验证 | 3D/2D、四种结构布局、1000 节点安全阈值证据 |
| S18 | 关系图 UX收尾 | ✅ 已验证 | 默认星座微光 / 均衡对比 / 紧凑节点；右侧工作台；`npm run mutate:s18:graph-ux` → 11/11 |

计划见 [`docs/m1-plan.md`](docs/m1-plan.md)；决策见 [`docs/decisions-memory-system.md`](docs/decisions-memory-system.md)。
tag：当前已存档至 `s16`。
S14 两版被否的原因与 S14b 的结论见 [`docs/decisions-ux-s14b.md`](docs/decisions-ux-s14b.md)。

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
| 2026-11-06 | `npm run verify`（S8.0–S12 落地后） | 22 道门全绿、1043 项断言；`npm run mutate:s12` 22 条变异全部如期变红 |
| 2026-11-06 | S12 实拍 | 三张：完整图（3 角色 / 8 分支 / 2 条跨角色引用）、锁定态（虚线框 + 锁标 + 顶部说明）、空库引导 |
| 2026-11-07 | S13 真实 DeepSeek | 填一句描述 → 1.6 秒返回 10 个节点（工作/身体/日常 三层结构）；**确认前库里 0 分支**；确认后 10 个分支父子关系全对 |
| 2026-11-07 | `npm run verify`（S13 落地后） | 23 道门全绿、**1105 项断言**；`npm run mutate:s13` 15 条变异全部如期变红 |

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

> S8.3 / S8.4 实拍（保险库：设主密码 → 抄恢复码**并强制重输** → 解锁 / 锁定 → 存量明文迁移）：
>
> 每行 2 个词（原来每行 4 个，在 280px 侧栏里第 3、4 个词被切掉，会抄漏）：
>
> ![S8.3 恢复码](docs/assets/s83-2-recovery.png)
>
> 存量明文迁移：先备份 → 逐条加密 → 全量字节级复核 → 通过才删明文备份
>
> ![S8.4 迁移](docs/assets/s84-2-confirm.png)

> S9 / S10 实拍（导出与加密备份）：
>
> 明文导出必须二次确认，并明确写「该文件不再受保护」
>
> ![S9 明文导出二次确认](docs/assets/s9-2-plaintext-confirm.png)
>
> 备份包 `sbbak:1`：`.db` 和 `vault.json` 一起打（少了 vault.json 加密分支永远解不开）
>
> ![S10 备份完成](docs/assets/s10-3-backup-done.png)

> S11 检索实拍（锁定时明确告诉你缺了多少，而不是假装搜完了）：
>
> ![S11 锁定态：结果不完整](docs/assets/s11-1-locked-incomplete.png)

> S18 真实 Electron 证据（8 节点 / 11 连线）：[纸张工作台](docs/assets/s18-graph-workbench-paper.png) / [深色均衡](docs/assets/s18-graph-constellation-dark.png) / [深色高对比](docs/assets/s18-graph-high-contrast.png)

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

npm run verify     # 总验收入口
npm run verify:s1  # 数据层：建库→写数据→关库→重开→读回
npm run verify:s3  # 条目录入：正文落库 → 附件按 sha256 落盘 → 重开读回
npm run verify:s2  # 分支树：拖拽防环/跨角色、密级重算、删除保护、旁支引用与权重
npm run verify:s4  # 模板：CRUD、合并字段对齐与历史重映射
npm run verify:s6  # AI 提取：解析与对齐、敏感分支拦截、确认入库、key 加密存储
npm run verify:s7  # 批量导入：文件分类、文本走 AI / 图片不解析、断点续传
npm run verify:s5  # 只读镜像：目录结构、frontmatter、加密分支占位、幂等
npm run verify:s80 # 备份：VACUUM INTO + 逐表行数比对 + 滚动保留
npm run verify:s81 # 加密：scrypt + AES-256-GCM、字段密封、密钥链
npm run verify:s82 # 恢复码：12 词、校验字节、两层密钥链
npm run verify:s83 # 免密：30 天会话的过期 / 锁定 / 换机器三种失效
npm run verify:s84 # 加密接进仓储 + 存量明文迁移（先备份→逐条加密→全量校验）
npm run verify:s9  # 导出：Markdown / JSON / .vault，锁定时明确报告缺了多少
npm run verify:s10 # 加密备份包：还原到临时目录逐表比对才算成功
npm run verify:s10:schedule  # 定时备份：10 分钟 tick + 退出前备份
npm run verify:s11 # 检索：明文走 SQL、加密分支在内存里搜、字段筛选
npm run verify:s12 # 关系视图：确定性布局（同库同图、不重叠、父子居中）
npm run verify:s13 # 建议树：收敛上限、重试一次、确认前不入库、一次事务

npm run verify:s46:ui  # 界面验收：驱动真实 Electron 窗口量 DOM（布局与树折叠，需先 npm run build）
npm run verify:s14b:ui # 控件与后续体验行为（同样需先 build；两条 UI 验收均不在 npm run verify 中）

npm run check:layout   # 静态守卫：inspector 宽度 / 按钮分级 / 字符图标 / 角色统计
npm run check:crypto   # 静态守卫：12 条（禁 scryptSync、main/crypto 不依赖 electron、KDF 参数冻结…）

npm run mutate:s6 / mutate:s11 / mutate:s12 / mutate:s13   # 变异测试：把 bug 放回去，证明断言真的会红
npm run seed:demo -- "C:/temp/second-brain-demo"  # 生成演示数据到指定目录（拒绝写已有库）
```

## 怎么验证这份 README

运行 `npm run verify`、`npm run build`，再运行两条 UI 验收；测试使用独立临时库。

## 常见问题

> 总验收跑 `npm run verify`，入口以 `package.json` 为准，不再维护总门数/断言数。关键切片：静态守卫 13+12、S17 控件 38/38、图数据 354、真实性能 18/18；S18 变异 `npm run mutate:s18:graph-ux`（11/11）。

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
main/repos/       仓储层（S1）：角色/分支/条目/模板/引用/附件/权重
main/ipc/         数据通道：一个方法一个通道，参数在主进程侧校验
main/storage/     附件内容寻址存储（S3）：attachments/<sha256 前 2 位>/<sha256>
main/crypto/      加密核心（S8.1/S8.2）：scrypt、AES-256-GCM、两层密钥链、恢复码、词表
main/vault/       保险库（S8.3/S8.4）：30 天免密的会话文件、仓储加密适配器、存量明文迁移
main/backup/      备份（S8.0/S10）：VACUUM INTO + 校验、sbbak 加密包、定时与退出前调度
main/export/      导出（S9）：Markdown 包 / JSON / .vault 加密包
main/search/      检索（S11）：明文走 SQL、加密分支在内存里搜、字段筛选
main/graph/       关系视图（S12）：确定性分层布局（纯函数，可测）+ 数据装配
main/ai/          AI（S6/S13）：配置与 key 加密存储、OpenAI 兼容客户端、提取草稿、建议树、JSON 解析
main/import/      批量导入（S7）：文件分类、逐条处理、断点续传任务文件
main/mirror/      只读镜像（S5）：单向同步、frontmatter、加密分支占位、去抖调度
shared/           主进程与渲染进程共享的常量与类型（不放业务逻辑）
preload/          预加载脚本，渲染进程能力的唯一入口（contextBridge）
renderer/         Vue3 前端（index.html + src/ + src/components/ + src/lib/）
scripts/          验收脚本（verify-sN）、变异测试（mutate-sN）、静态守卫（check-*）、演示数据
docs/             决策记录、架构草案、M1 切片计划、协作者画像、证据截图
```

## 安全基线（可自证）

**S0 的工程基线：**

| 约束 | 位置 | 怎么验 |
|---|---|---|
| `contextIsolation` 开、`nodeIntegration` 关、渲染进程沙箱化 | `main/index.ts` 的 `webPreferences` | `grep -n "contextIsolation\|nodeIntegration\|sandbox" main/index.ts` |
| 外链一律交给系统浏览器，禁止窗口内跳转 | `setWindowOpenHandler` / `will-navigate` | `grep -n "openExternal\|will-navigate" main/index.ts` |
| IPC 通道名集中登记，避免两端字符串写错 | `shared/ipc.ts` 的 `IPC` | `grep -n "IPC = {" shared/ipc.ts` |

**S8/S10/S11/S13 的隐私与密钥边界**（这几条是产品的立身之本，都被静态守卫或断言守着）：

| 约束 | 落在哪 | 怎么验 |
|---|---|---|
| KDF 必须异步，禁止 `scryptSync` 阻塞 UI | `main/crypto/kdf.ts` | `npm run check:crypto` → 「KDF 必须异步」（拦标识符，不只拦调用） |
| `main/crypto` 不依赖 Electron（可脱离 Electron 单测） | `main/crypto/*` | `npm run check:crypto` → 「加密层不依赖 Electron」 |
| KDF 参数冻结 N=2^15 / r=8 / p=3 | `main/crypto/kdf.ts` | `npm run check:crypto` → 「KDF 参数已冻结」 |
| 恢复码词表冻结（改词 = 所有已抄恢复码失效） | `main/crypto/wordlist.ts` 的指纹 | `npm run check:crypto` → 「恢复码词表已冻结」（指纹比对） |
| 密文格式单一来源 `sbenc:v1:` | `main/crypto/box.ts` | `npm run check:crypto` → 「密文前缀单一来源」 |
| 主密钥永不过桥（渲染进程只能看状态） | `main/ipc/vault.ts` | `grep -n "masterKey" main/ipc/vault.ts` → **空输出**（一个都没有） |
| API key 只在内存里出现，不进日志/错误信息 | `main/ai/config.ts` | `npm run verify:s6`「key 加密存储」+ `grep -rn "apiKey" main/ai` |
| 敏感分支（encrypted / strict）不发起云端调用 | `main/ai/apply.ts` 的 `assertAiAllowed` | `npm run verify:s6`「敏感分支拦截」 |
| 锁定时加密分支**跳过但必须报告缺了多少**（导出/搜索/备份三处一致） | `main/export`、`main/search`、`main/backup` | `npm run verify:s9` / `verify:s11`「complete: false」 |
| 备份必须验证可还原，只备份不验证等于没备份 | `main/backup/encrypted.ts` | `npm run verify:s10`「还原到临时目录逐表比对」 |

## 仓库卫生

- `.env` / API key / 真实记忆库（`data/`、`记忆库/`、`*.db`）**永不入库**
- 图片、音频、视频不进 Git（见 `AGENTS.md` §4）
- 演示数据与真实数据分离
- 每个切片能跑、能演示、能回滚之后才存档

## 文档

- [`docs/decisions-memory-system.md`](docs/decisions-memory-system.md) — 产品决策主记录（当前至 D40）
- [`docs/architecture-draft.md`](docs/architecture-draft.md) — 架构 v0.2（已定稿，结论以决策记录为准）
- [`docs/m1-plan.md`](docs/m1-plan.md) — 唯一的切片状态、tag、验收入口与下一阶段清单
- [`docs/decisions-ux-s14c.md`](docs/decisions-ux-s14c.md) — 后续体验决策与已知边界
- S17：[`关系图决策`](docs/decisions-graph-experience.md)、[`控件决策`](docs/decisions-ui-polish-s17.md)、[`完整规格与计划`](docs/superpowers/specs/2026-11-18-graph-and-editor-polish-design.md)
- [`docs/collaborator-profile.md`](docs/collaborator-profile.md) — 协作方式与偏好
- [`AGENTS.md`](AGENTS.md) — 与 AI 协作的硬性约定（含「规则 → 由什么拦住」对照表）

---

## 已知未验证

写在这里的，都是**这份 README 没有证据支撑**的部分。别把它们当结论：

| 项 | 缺什么证据 | 为什么 |
|---|---|---|
| GPU 兜底开关 `SECOND_BRAIN_DISABLE_GPU=1` | 本机这次没复现 GPU 故障，开关效果未复测 | 沿用的是 D26 当时的验证结论 |
| 原生「选择文件」对话框 | 无头环境点不了系统对话框，S7 端到端是用桥直接建任务验证的 | 对话框只负责返回路径，后面的链路已全覆盖 |
| 附件拖拽上传 | 无头环境模拟不了真实拖拽，只验了文件选择器那条路径 | 两条路径共用 `addFiles()`，风险低但没实测 |
| 分支树的原生拖拽手势 | 用合成 `DragEvent` 验证了处理逻辑（dragstart → drop → 移动），没模拟"按住鼠标拖" | 逻辑已覆盖，手势可手动试一次 |
| 同级分支的**拖拽排序** | 新建时 `sort` 已是同级递增（S12），但没有"按住拖动改顺序"的手势 | 属体验项；排序语义已对，只剩交互没做 |
| 字段重排 / 必填校验 | 未实现 | 字段表目前只做值的编辑；M1 不要求必填校验 |
| 模板合并的预览 | 只有系统 `confirm()` 二次确认，没有逐字段对比预览 | 合并逻辑（同名对齐 + 独有字段追加）已有断言覆盖 |
| 备份包的真实灾难恢复 | 只在小规模测试目录验证过「打包含 vault.json → 还原 → 逐表比对」；没在真实记忆库上做一次「删库 → 从 .sbbak 还原」的演练 | 演练会动真实数据，建议你自己择机做一次（`npm run verify:s10` 已覆盖同一套代码路径） |
| S17 大库可读性 | 已测 100/500/1000 节点；更大真实库待观察 | 1000 为安全阈值；从 1001 起减标签/效果并提示，不自动切模式 |
| S13 界面上限与后端上限是两份数字 | 面板里写 3 层 / 12 节点，`main/ai/tree.ts` 里也写一份 | 后端会重新校验，不会写坏数据；已知重复（D33） |
| 建议树没有「在现有树上扩一枝」 | 只看角色名 + 一句描述，不读已有分支 | 首次使用够用；扩展属 M2 |

> 原「真实 DeepSeek 调用」一项已在 2026-11-07 补上证据（S13 建议树 1.6 秒返回 10 个节点，
> 截图 `docs/assets/s13-6-ai-real.png`），已移出本表。
