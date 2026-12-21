# S31B · 选择问答片段与核对来源

按 [QA-Q50、QA-Q51](decisions-m2-qa.md) 执行。检索顺序、三段上限、云端协议及逐次确认沿用 S30B。

- [混合结果](assets/s31b-select.jpg)进入选段时，关键词命中默认勾选，语义相关默认不选。未勾选的片段以只读文字展示，勾选后可截短为连续原文。普通关键词模式与模型降级后的关键词结果均默认选中。
- [只有语义结果](assets/s31b-empty.jpg)时，初始已选数为零。至少选择一段有效正文才能预览。选段期间可调整，退出选段再进入会恢复默认值。
- [本机预览](assets/s31b-preview.jpg)只显示保留的片段。用原始编号查找本机命中方式，取消 S1 后 S2 仍为 S2。命中方式不加入云端请求。仅在确认后发送问题和选段。另见[暗色预览](assets/s27a-dark.jpg)。

## 复验

运行 `npm run qa:build` 后执行 `node scripts/verify-s31b.mjs --mutate`。使用隔离 Electron、虚构资料和已有本地 BGE 缓存（默认 `tmp/embed-probe/.cache`，可指定 `SECOND_BRAIN_MODEL_CACHE`）。不自动下载。模拟 HTTP 服务核对序列化后的问题和选段，仅接受人工保留的 S2，拒绝附带命中方式或 S1。再通过回答引用检查原文定位。

回归运行 `node scripts/mutate-s27a-ui.mjs`、`node scripts/verify-s27c.mjs`、`node scripts/verify-s27d.mjs`、`node scripts/verify-s26c-qa-ui.mjs`、`node scripts/verify-s30b4.mjs --mutate` 和 `node scripts/verify-s30b3.mjs --model --mutate`。总验收用 `npm run verify`。

2026-12-22，S31B Electron 69 项、变异 10/10 通过。初次变异在双来源阶段提前触发检查，调整为仅在选段编号不连续时错配。另一次在打开搜索面板前超时（APP_READY_SEARCH_NAV），原因未定，完整重跑通过。原问答界面回归 779 项、选段与语义界面变异 21/21、混合检索专项 16 项及变异 18/18 通过。`npm run verify` 退出码 0。

本片没有新增付费调用、持久化或数据库迁移。单独回退本片将恢复所有片段默认选中的旧行为。
