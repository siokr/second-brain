# Second Brain

个人记忆管理系统：**随时间演化的记忆** + **给 AI 的个人上下文** + **关系可视化**。
桌面端 Electron + Vue3 + TypeScript，本地 SQLite 为唯一真源，分支级加密，AI 只出初稿、用户确认后才入库。

> 这不是"更好用的笔记"，差异化在时间维度、可导出给 agent 的结构化上下文、以及隐私边界（AI 永远看不到哪些数据）。

---

## 当前进度

| 切片 | 内容 | 状态 |
|---|---|---|
| S0 | 工程骨架（Electron + Vue3 + TS + Vite） | ✅ 完成 |
| S1 | 数据模型与仓储层 | ⬜ 待开始 |

进度与切片顺序见 [`docs/m1-plan.md`](docs/m1-plan.md)；所有已定结论见
[`docs/decisions-memory-system.md`](docs/decisions-memory-system.md)（**动手前必读**）。

---

## 环境要求

- Node.js **22.12+**（Vite 8 / electron-vite 6 的下限）
- Windows / macOS / Linux 桌面环境

> Windows 下 Electron 可执行文件走 `.npmrc` 里配置的国内镜像下载。

## 常用命令

```bash
npm install       # 首次安装（会下载 Electron 可执行文件）
npm run dev       # 开发：起 Vite dev server + Electron 窗口，支持热更新
npm run typecheck # 主进程 + 渲染进程双端类型检查
npm run build     # 类型检查 + 打包到 out/
npm run preview   # 用打包产物启动 Electron
```

## 常见问题

**1. `npm install` 之后 `node_modules/electron/dist` 不存在 / `npm run dev` 报找不到 electron**

Electron 的 npm 包不含可执行文件，安装时单独下载（`.npmrc` 已指向国内镜像）。若被跳过，手动补一次：

```bash
node node_modules/electron/install.js
```

**2. `npm run dev` 里 Vite 起来了，但 Electron 报 GPU 错误后退出**

典型日志：

```
GPU process launch failed: error_code=18
... Failed to open persistent cache files ...
FATAL:content\browser\gpu\gpu_data_manager_impl_private.cc:389] GPU process isn't usable. Goodbye.
```

说明 Chromium 的 GPU 子进程起不来。已定位的常见原因：**项目目录里的 `electron.exe` 带了 Low 完整性标签**
（某些沙箱/受管环境会给工作区文件打这种标记），可执行文件带 Low 标签时进程也以 Low IL 运行，
GPU 沙箱创建窗口站会失败。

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

**3. `npm run dev` 里 Electron 进程直接退出、连错误都没打（exit code 3 / 0x80000003）**

先确认 electron 能不能单独跑：

```bash
npx electron --version
```

正常应输出 `v45.x.x`。若这一步就失败，说明是运行环境问题（不是项目代码），常见于把项目放在受限目录、
杀毒软件拦截、或路径带奇怪权限标记的情况。可以先在普通终端里执行上面的命令验证。

## 目录结构

```
main/             Electron 主进程（窗口、IPC 注册、后续的数据库与文件系统）
preload/          预加载脚本，渲染进程能力的唯一入口（contextBridge）
renderer/         Vue3 前端（index.html + src/）
shared/           主进程与渲染进程共享的常量与类型（不放业务逻辑）
docs/             决策记录、架构草案、M1 切片计划
```

安全基线（S0 已落地）：`contextIsolation` 开启、`nodeIntegration` 关闭、渲染进程沙箱化、
外链一律交给系统浏览器、IPC 通道名集中登记。

---

## 仓库卫生

- `.env` / API key / 真实记忆库（`data/`、`记忆库/`、`*.db`）**永不入库**
- 图片、音频、视频不进 Git（见 `AGENTS.md` §4）
- 演示数据与真实数据分离
- 每个切片能跑、能演示、能回滚之后才存档

## 文档

- [`docs/decisions-memory-system.md`](docs/decisions-memory-system.md) — 决策记录（D1–D26）
- [`docs/architecture-draft.md`](docs/architecture-draft.md) — 架构草案 v0.1
- [`docs/m1-plan.md`](docs/m1-plan.md) — M1 实施切片与验收标准
- [`AGENTS.md`](AGENTS.md) — 与 AI 协作的硬性约定
