# Second Brain

本地优先的个人记忆管理桌面应用：用角色、分支、条目和关系图整理随时间演化的记忆，并在明确的隐私边界内向 AI 提供结构化上下文。

Electron + Vue 3 + TypeScript；SQLite 是数据真源，敏感内容字段级加密。AI 只生成可编辑草稿，用户确认后才会写入记忆库。

## 当前状态

S0–S21 已完成并通过验收；涉及界面的切片均有真实 Electron 证据。主要能力包括：

- 多级分支、旁支引用、模板字段、附件，以及可预览和恢复的条目版本历史；
- AI 提取草稿、批量导入、关键词与字段检索；
- 分支级加密、恢复码、加密导出、可还原备份和月度归档；
- Markdown 只读镜像与 JSON / Markdown / `.vault` 导出；
- 2D / 3D 力导向关系图，以及纵向树、横向树、径向树和思维导图；
- 纸白默认主题、中性暗色主题、关系图工作台和会话拖动。

关系图最新实拍：

- [纸白工作台](docs/assets/s18-graph-workbench-paper.png)
- [深色均衡](docs/assets/s18-graph-constellation-dark.png)
- [深色高对比](docs/assets/s18-graph-high-contrast.png)

完整切片状态与边界见 [M1 计划](docs/m1-plan.md)，产品决策见 [记忆系统决策记录](docs/decisions-memory-system.md)。

## 开始使用

要求 Node.js `20.19+` 或 `22.12+`，以及 Windows、macOS 或 Linux 桌面环境。

```bash
npm install
npm run dev
```

常用工程命令：

```bash
npm run typecheck             # 主进程与渲染进程类型检查
npm run build                 # 生产构建
npm run package:win:dir       # 生成 Windows 解包目录，适合快速验收
npm run package:win           # 生成 Windows 安装版与免安装版
npm run verify                # 完整验收入口
npm run check:layout          # UI 与布局静态守卫
npm run check:crypto          # 加密实现静态守卫
npm run check:size            # 单文件 20KB 限制
npm run mutate:s18:graph-ux   # S18 关系图综合变异验证
```

更细的验收和变异命令以 `package.json` 为准；测试均使用独立临时库，不接触真实记忆库。

Windows 成品输出到 `release/`。安装版允许选择安装目录；免安装版适合先行试用。正式使用前仍应自行保存恢复码，并把加密备份放到第二存储位置。

## 数据与安全边界

- SQLite 本地库是唯一真源；真实库、附件、备份、密钥和 API key 永不进入 Git。
- `encrypted` / `strict` 分支不会调用云端 AI。
- 加密分支锁定时，导出与检索必须明确报告结果不完整。
- 明文导出需要二次确认；备份只有完成还原校验才算成功。
- 恢复码词表与密文格式受静态守卫保护，主密钥不会进入渲染进程。

具体约束与对应验收见 [工程拦截清单](docs/enforcement.md)。

## 目录

```text
main/       Electron 主进程、SQLite、加密、备份、导入导出与 AI
preload/    contextBridge 能力边界
renderer/   Vue 前端与关系图渲染
shared/     主进程和渲染进程共享类型与常量
scripts/    验收、变异、截图与静态守卫
docs/       决策、架构、状态和证据截图
```

## 常见问题

### Electron 未下载完整

如果 `node_modules/electron/dist` 不存在：

```bash
node node_modules/electron/install.js
```

### Electron 被当作普通 Node 运行

若出现 `electron.app` 为 `undefined`，通常是终端继承了 `ELECTRON_RUN_AS_NODE=1`：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE
npm run dev
```

### Windows GPU 子进程启动失败

先恢复 Electron 目录的完整性级别：

```powershell
icacls "node_modules\electron" /setintegritylevel "(OI)(CI)medium" /T /C
```

无法调整权限时，可临时使用软件渲染：

```powershell
$env:SECOND_BRAIN_DISABLE_GPU = "1"
npm run dev
```

排查依据见决策记录 D26。

## 文档入口

- [M1 状态与验收](docs/m1-plan.md)
- [产品决策主记录](docs/decisions-memory-system.md)
- [架构说明](docs/architecture-draft.md)
- [关系图决策](docs/decisions-graph-experience.md)
- [S17 关系图与控件规格](docs/superpowers/specs/2026-11-18-graph-and-editor-polish-design.md)
- [S18 关系图 UX 规格](docs/superpowers/specs/2026-11-28-relationship-graph-ux-polish-design.md)
- [协作约定](AGENTS.md)

## 尚需真实环境验证

- 超过 1000 节点的真实大型记忆库可读性；
- 从真实 `.sbbak` 执行一次完整灾难恢复演练；
- 原生文件选择与拖拽手势的人工体验；
- 软件 GPU 兜底在故障机器上的效果。
