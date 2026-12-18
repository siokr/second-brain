# S24 本地语义检索（S24A / S24B / S24C）

> 2026-12-18 实施。选型与隐私边界见 [`decisions-m2-search.md`](decisions-m2-search.md)（D52 / D53）；状态入口 [`m2-status.md`](m2-status.md)。本文件记录实现与验收证据。

## s24 标签后的复查（2026-12-18，工作树）

- v6 迁移保留 v5 表，清理已经删除或变敏感的索引行。条目、分支和角色的失效清理由 SQLite 触发器在原事务完成，不再等待下一次检索或模型加载。旧备份恢复先核对原始逐表行数，随后按同一 v6 条件核对剩余向量。显式备份摘要按 D51 保留计数，镜像与普通导出不读取向量表。
- 检索 IPC 记录保险库锁定代次，即使中途重锁又解锁也丢弃旧结果。同步写前和查询等待后检查 SQLite 同连接及外部写入，变化时中止并提示重试。无关写入也可能触发重试。公开分支中的存量敏感明文在锁定时不参与关键词计数、匹配或明文导出。
- 同库同嵌入器的搜索共享进行中的公开索引同步。同步只读旧行元数据，推理批次之间让出事件循环。查询文本、敏感向量及结果不跨请求缓存。
- 本机 Node 隔离内存库、已缓存 q8 模型、短中文演示条目的一次探针。128 条首次建索引和检索约 773 ms，5 ms 定时器最大间隔 229 ms。增至 512 条后热查询约 50 ms。仅供判断主线程开销，不代表真实大库。
- Windows x64 打包后的 SecondBrain.exe 使用隔离 userData，通过真实模型检索与锁定、解锁、再锁定流程。ONNX 原生绑定及 DLL 已自动解包。首次空缓存下载可写入默认 models 目录。隔离测试先让 models 路径指向普通文件，再换为有效缓存，同一进程从 SEMANTIC_MODEL_UNAVAILABLE 恢复到 2 条命中。本机 NSIS 生成卸载器遇到退出码 2 时，将打包进程 TEMP、TMP 指向项目 tmp 下已创建的独立目录后成功。
- 以下 S24A/B/C 数字为标签时的历史记录，复查命令见文末。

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
- 验收：`verify:s24:search-ui` **335 项检查**（3 轮真实 Electron：主库 / 锁定隐私 / 模型未就绪），约 18s 含构建；`mutate:s24:search-ui` **6/6** 先红后绿。关键覆盖：关键词命中不变、语义改写问题命中并按分数排序、点击回原条目、字段筛选仅关键词、无结果文案、锁定态无敏感内容且 `complete=false`、模型不可用报错 message+hint、明暗主题关键文本对比度（报错与提示的断言下限为 3:1）、760px 视口无横向溢出。
- 证据图（均在 `docs/assets/`，≤102400B）：

| 文件 | 字节 |
|---|---:|
| [`assets/s24-search-semantic.jpg`](assets/s24-search-semantic.jpg) | 60208 |
| [`assets/s24-search-keyword.jpg`](assets/s24-search-keyword.jpg) | 55077 |
| [`assets/s24-search-semantic-dark.jpg`](assets/s24-search-semantic-dark.jpg) | 59438 |
| [`assets/s24-search-not-ready.jpg`](assets/s24-search-not-ready.jpg) | 54115 |
| [`assets/s24-search-narrow.jpg`](assets/s24-search-narrow.jpg) | 54528 |

## 搜索面板样式复查（2026-12-19）

保留纸白和中性暗色主题、原有分段控件与命中徽标。查询标签简化为「语义描述」，模型名称移至说明的悬停提示。下载、离线与隐私说明使用普通辅助文字，只有已添加字段筛选时才提示保留状态。结果行仅写「相似度 N%」。上表为复查后的 Electron 实拍，原图可在提交 2b6da2f 查看。

## 验收命令

- `npm run verify:s24:semantic`（201 项）与 `npm run mutate:s24:semantic`（22/22）。
- `npm run verify:s24:search-ui`（361 项，真实 Electron）与 `npm run mutate:s24:search-ui`（13/13）。设置 `S24_MODEL_CACHE` 指向已有缓存，缺省为 `tmp/embed-probe/.cache`。应用本身使用 `SECOND_BRAIN_MODEL_CACHE`。
- `npm run verify:s22a:restore-drill` 覆盖 v3 与含失效向量的 v5 备份。共 51 项，`npm run mutate:s22a:restore-drill` 7/7。
- `npm run verify` 包含语义核心验收，不包含 S24 Electron 专项、变异或打包。标签时的总验收记录见 m2-status。

## 已知边界

- 未在完全断网环境验证首次下载失败再恢复。模型加载失败会清除加载 Promise，后续请求可重试。
- 仍在主进程推理，每次检索遍历条目。大库首次加载和同步扫描仍可能造成停顿。
- 文本按标题 120、正文 800、每字段值 120、总计 1200 个 UTF-16 码元截断。模型还有 token 窗口，长正文可能挤掉后面的字段。0.42 阈值与 top 20 基于小样本，未做大样本召回率评估。字段筛选仅适用于关键词模式。
- 760px 视口的搜索栏约 279px，实测无横向滚动。模型未就绪的辅助提示在纸白主题下由 4.29:1 提高到 12.70:1，验收下限改为 4.5:1。
