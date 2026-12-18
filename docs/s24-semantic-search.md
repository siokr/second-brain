# S24 本地语义检索（S24A / S24B / S24C）

> 2026-12-18 实施。选型与隐私边界见 [`decisions-m2-search.md`](decisions-m2-search.md)（D52 / D53）；状态入口 [`m2-status.md`](m2-status.md)。本文件记录实现与验收证据。

## S24A 选型（已验证）

按 `m2-plan.md` 顺序选 **本地嵌入模型**：`Xenova/bge-small-zh-v1.5`（q8，512 维，约 23.3 MB），用 `@huggingface/transformers` 在 Electron 主进程本地推理，不调用云端 embedding、正文不出本机。

同一组演示数据（8 条中文条目、5 个与原文无字面共同词的改写问题）：

| 方案 | top1 命中 | 代价 / 结论 |
|---|---|---|
| 现有关键词子串（S11） | 0 / 5 | 保留为关键词模式；语义问题它答不了 |
| SQLite FTS5 / BM25 | 词面匹配，同义词仍 0 命中；中文还需分词 | 未选 |
| 本地嵌入 bge-small-zh-v1.5 q8 | **5 / 5**（相关相似度 0.426–0.630，无关约 0.35–0.49） | 缓存后加载 184–198ms，8 条嵌入 28ms；**选定** |
| 云端 embedding API | 未实测 | 违反 D3（敏感内容不上云端）且不能离线；未选 |

模型权重不入仓库：首次语义检索按需下载到 `userData/models`（或环境变量 `SECOND_BRAIN_MODEL_CACHE` 指定的缓存目录），之后离线可用；加载/下载失败显示「语义索引尚未就绪」+ 首次需联网下载约 23MB 的提示。

## S24B 本地语义索引数据闭环（已验证）

- **迁移 v5**：新增 `entry_embedding(entry_id PK, model, dim, content_hash, vector BLOB, updated_at)` + `(model, dim)` 索引。只增表，不重建库。
- `main/search/semantic.ts`：
  - `syncSemanticIndex`：只索引 public / shared 且可读条目（分支与条目都非敏感、`!entry.locked`）；按 `(model, dim, content_hash)` 复用，只嵌入新增/变更；删除不再属于索引集合的行（软删 / 变敏感 / 分支或角色删除）；写前 `STILL_INDEXABLE` 复查（嵌入期间变敏感/被删则不写）；分页 500 防静默截断。
  - `rebuildSemanticIndex`：清空后全量重建。
  - `semanticSearch`：先同步可见索引 → 嵌入查询（带 BGE 检索指令前缀）→ 可见条目用持久化向量算余弦 → **解锁时**把敏感条目在本次查询内临时嵌入参与排序（绝不写库）→ 过滤默认 `minScore 0.42`、按余弦降序、默认 top 20；`branchIds` 含子孙分支。
  - `complete` 只在有敏感条目/分支锁定未参与或内容读不出来时为 `false`（布尔，不报数量——D51）；`scanned` 只计实际参与比较的条目；无结果 `没有找到语义相近的条目。`，锁定缺口追加与关键词相同的「但有内容因保险库锁定或读不出来没有搜到，解锁后重试。」
- `main/search/local-embedder.ts`：懒加载 `@huggingface/transformers`（动态 import，不拖慢启动）；`SemanticModelError` 失败可重试；`embeddingInputs` 查询加 BGE 指令、文档不加前缀。
- `main/search/request.ts`：纯分发 `searchRun` 的 keyword / semantic 模式；`failure.ts` 把模型不可用映射为 `{ ok:false, code:'SEMANTIC_MODEL_UNAVAILABLE', message, hint }`。
- `shared/search-ipc.ts`：检索类型从 `shared/ipc.ts` 拆出，加 `SearchMode`、`SearchPayload.mode`、`SearchHitView.match`（必填）与 `score?`。`shared/ipc.ts` re-export，旧导入不变。
- 备份/恢复：`main/backup/index.ts` 的 `BUSINESS_TABLES` 加入 `entry_embedding`；`scripts/verify-s22a-restore-drill.ts` 的 v3 fixture 同步删 v5 表/版本；`scripts/verify-s17-graph-data.ts` 的 `LATEST_VERSION` 断言更新为 5。
- 验收：`verify:s24:semantic` **190 项断言** 通过；`mutate:s24:semantic` **11/11** 先红后绿（阈值、排序、哈希复用、模型/维度复用、清理 stale 行、变敏感仍落盘、锁门反转、rebuild 不清空、关键词 match 等）；`verify:s11` 70 项、`verify:s23c:stats` 65 项、`verify:s84:migrate` 54 项未受影响。

## S24C 搜索入口语义模式（已验证）

- `renderer/src/components/SearchPanel.vue`（约 17KB）：
  - 顶部「关键词 / 语义」分段开关（`data-test="search-mode"`、`search-mode-keyword` / `search-mode-semantic`，`aria-pressed`），默认关键词。
  - 语义模式：查询文案改为「语义描述（本地嵌入模型）」；说明本地模型、首次联网下载约 23MB、之后离线、内容不上传；**隐藏字段筛选块**（切回关键词保留已添加的筛选条件）；空查询禁搜。
  - 结果：语义命中带「语义」badge +「语义命中 · 相似度 N%」（`search-hit-meta` 的 `data-match`），关键词仍显示「命中：标题 · 正文」；统计文案语义模式为「比较了 N 条」；点击命中照常 `open-entry` 回到原条目。
  - 错误：`res.ok===false` 显示 message + hint；无结果显示「没有找到语义相近的条目。」；`complete===false` 警示条只给命中数、不报缺口数量；切模式/重搜会清旧结果与旧错误。
- 验收：`verify:s24:search-ui` **335 项检查**（3 轮真实 Electron：主库 / 锁定隐私 / 模型未就绪），约 18s 含构建；`mutate:s24:search-ui` **6/6** 先红后绿。关键覆盖：关键词命中不变、语义改写问题命中并按分数排序、点击回原条目、字段筛选仅关键词、无结果文案、锁定态无敏感内容且 `complete=false`、模型不可用报错 message+hint、明暗主题对比度 ≥4.5:1、760px 视口无横向溢出。
- 证据图（均在 `docs/assets/`，≤102400B）：

| 文件 | 字节 |
|---|---:|
| [`assets/s24-search-semantic.jpg`](assets/s24-search-semantic.jpg) | 66143 |
| [`assets/s24-search-keyword.jpg`](assets/s24-search-keyword.jpg) | 55077 |
| [`assets/s24-search-semantic-dark.jpg`](assets/s24-search-semantic-dark.jpg) | 65287 |
| [`assets/s24-search-not-ready.jpg`](assets/s24-search-not-ready.jpg) | 60418 |
| [`assets/s24-search-narrow.jpg`](assets/s24-search-narrow.jpg) | 60132 |

## 验收命令

- `npm run verify:s24:semantic`（190 项）
- `npm run mutate:s24:semantic`（11/11）
- `npm run verify:s24:search-ui`（335 项，真实 Electron，需模型缓存；可 `SECOND_BRAIN_MODEL_CACHE` 指向已有缓存）
- `npm run mutate:s24:search-ui`（6/6）
- 总验收 `npm run verify`：3925 行 / 0 ✗（2026-12-18 跑于本片实现后；跑完需 `git checkout -- docs/assets` 还原被重写的旧证据图）

## 已知边界

- 模型首次下载约 23MB 依赖网络；未在完全断网环境实测首次下载失败重试（失败分支用无缓存/不可写缓存路径与假嵌入器覆盖）。
- 打包（electron-builder）未在本轮验证：`@huggingface/transformers` / `onnxruntime-node` 是外部依赖，打包后 asar 解包与模型路径需另行确认。
- 模型推理在主进程同步执行，大库首次建索引可能占用主进程；索引在每次语义检索前做增量同步；未做并发互斥测试。
- 相似度阈值 0.42 基于小规模演示数据；大样本阈值与召回率未调。
- 语义模式不支持字段筛选（界面已说明）；UI 未覆盖解锁后在界面上直接语义检索敏感条目的场景（核心层覆盖）。
