# 规则与拦截方式对照（完整表）

> AGENTS.md §2 只留最容易被违反的 11 条；这里是全部 38 条。
> **加规则时两处都要同步。有规则却没东西拦住 = 迟早重犯，那就往强的一端提一档。**

| 规则 | 由什么拦住 |
|---|---|
| 交差前跑通测试 | `npm run verify`（含 `check:layout` / `check:crypto` + 24 个切片验收） |
| 界面改动要实拍截图 | `docs/assets/` 入库 + 四段式交差（人看） |
| 断言必须真的会红 | AGENTS §2 + 变异测试（人执行 `mutate:*`） |
| 测试判据按 `prove-it` 口径 | AGENTS §2 + `docs/collaborator-profile.md` §六 |
| 不用推断替代用户原话 | `docs/collaborator-profile.md` §六规则 1 + 文件末尾「修订记录」 |
| inspector 宽度单一来源 | `scripts/check-layout-guards.mjs` 规则 1 |
| 按钮只用四层分级 | `scripts/check-layout-guards.mjs` 规则 2 |
| 图标按钮有名称、旧实心样式不复活、分支操作集中到菜单、只读状态用文字或标记 | `npm run check:layout` + `npm run mutate:s16:controls` |
| 纸白默认、旧主题偏好仅迁移一次、控件强调色跟随主题 | `npm run check:layout` + `npm run verify:s14b:ui` + `npm run mutate:s16:theme` |
| 菜单不切换浏览分支，非空分支不发删除请求，仓储的最终检查和删除在同一写事务 | `npm run verify:s16:controls` + `npm run verify:s2` + `npm run mutate:s16:controls` |
| 字符图标一律用 NavIcon | `scripts/check-layout-guards.mjs` 规则 3 |
| 角色统计走 `roles:stats` | `scripts/check-layout-guards.mjs` 规则 4 |
| `countByRole` 不受 200 条上限影响 | `scripts/verify-s1.ts`「越过 200 上限，数满 205 条」 |
| 布局宽度达标（按当前 320px 记忆栏的脚本阈值） | `npm run verify:s46:ui`（真实窗口量 DOM） |
| 右键/外部点击能关菜单 | `npm run verify:s46:ui`（`mousedown` 外部 + Esc） |
| KDF 必须异步（禁用 `scryptSync`） | `scripts/check-crypto-guards.mjs` 规则 1 |
| `main/crypto` 不依赖 Electron | `scripts/check-crypto-guards.mjs` 规则 2 |
| KDF 参数冻结 N=2^15 / r=8 / p=3 | `scripts/check-crypto-guards.mjs` 规则 3 |
| 密文前缀单一来源 | `scripts/check-crypto-guards.mjs` 规则 4 |
| 加密验收必须含 ①—⑥ 六条安全断言 | `scripts/check-crypto-guards.mjs` 规则 5 |
| `fields` 按 key 密封、类型往返不退化 | `scripts/check-crypto-guards.mjs` 规则 6 |
| 恢复码词表冻结（改词 = 已抄恢复码失效） | `scripts/check-crypto-guards.mjs` 规则 7（指纹比对） |
| 加密断言真的会红 | `npm run mutate:s81`（11 条变异） |
| 恢复码真能解开真实加密数据 | `npm run verify:s82`「③ 恢复码解出了真实加密的标题/正文」 |
| 恢复码断言真的会红 | `npm run mutate:s82`（6 条变异） |
| 恢复码必须能抄全（每行 2 词） | `npm run verify:s82` + 实拍 `docs/assets/s83-2-recovery.png` |
| 30 天免密必须能失效（过期/锁定/换机器） | `npm run verify:s83` ①—⑦ + `npm run mutate:s83`（7 条变异） |
| 守卫规则自己真的会报错 | `npm run mutate:guards`（7 条规则逐个放回错） |
| 关系图布局确定性 / 不重叠 / 父子居中 | `npm run verify:s12`（99 项）+ `npm run mutate:s12`（22 条变异） |
| 新建角色/分支的顺序稳定 | `npm run verify:s12`「不传 sort → 按创建顺序排」+「按 id 兜底」 |
| 大分支的条目数不受 200 上限影响 | `npm run verify:s12`「图上的条目数必须是 205，不是 200」 |
| API key 解不开要给中文出路，且「重填就好」真能做到 | `npm run verify:s6`（36 项）+ `npm run mutate:s6`（5 条变异） |
| 建议树的硬上限（3 层 / 12 节点 / 20 字）不被模型带跑 | `npm run verify:s13` ② + `npm run mutate:s13`（15 条变异） |
| 「AI 产出不入库」——确认前库里不能多分支 | `npm run verify:s13`「④ 只出草稿时库里必须还是空的」 |
| 整棵树要么全成、要么全不成 | `npm run verify:s13`「⑤ 中途失败要整体回滚」+ 变异⑫ |
| 版本历史只在内容变化时留版、敏感历史不落明文、备份校验不漏表 | `npm run verify:s15` + `npm run mutate:s15`（4 条变异） |
| 分支关联写入锁后复核，引用与权重在同一事务内更新 | `npm run verify:s16:branch-race` + `npm run mutate:s16:branch-race` |
| 单文件不超过 20KB（≈5000 token） | `.githooks/pre-commit` → `scripts/check-file-size.mjs` + `.file-size-baseline.json` |
