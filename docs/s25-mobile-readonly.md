# S25 手机只读包（S25A 选型 / S25B 最小闭环）

> 2026-12-19 实施。选型结论与 Q26 边界见 [`decisions-m2-mobile.md`](decisions-m2-mobile.md)（D54 / D55）；状态入口 [`m2-status.md`](m2-status.md)。

## S25A 候选形态实测（2026-12-19）

隔离演示库：3 个角色 / 11 个分支 / 120 条公开条目 + 1 条敏感条目（`verify:s25a:mobile-options`，纯 Node 临时库，不联网）。

| 候选 | 实测 | 结论 |
|---|---|---|
| **静态只读包** | 生成 15 ms；HTML 113,017 B；手机视口（Electron 390×844）重载到出内容 12–15 ms；外部请求 0 | 选 |
| 局域网只读 HTTP 服务 | 起服务 13 ms；带口令请求中位 2.6 ms / 1.7 ms；无口令 401，POST 405 | 不选（要常驻服务、同 Wi-Fi、端口与口令） |
| 微信小程序 / 原生 App | 未实测（平台规则 / 成本） | 不选（需服务器或双端分发） |
| 直接拷 `.vault` | — | 不选（手机上打不开） |

比较表全文与理由见 [`decisions-m2-mobile.md`](decisions-m2-mobile.md)。

## S25B 最小闭环（已实现）

- `main/mobile/phone-bundle.ts`：`buildPhoneBundle({ repos, appVersion })` 生成手机只读包数据：
  - 复用 `collectExport({ vaultLocked: true, scope: { kind: 'all' }, appVersion })` —— **只含 `public` / `shared`**，锁定态 / 解锁态结果一致；
  - `hasHidden` 只是布尔（D51）；分支只列「有可读条目」的；字段带模板 label（没写 label 用 key），空值不显示，布尔 → 是/否；
  - `phoneFieldText` 纯函数。
- `main/mobile/phone-page.ts` + `phone-page-style.ts` + `phone-page-script.ts`：`renderPhonePackage(bundle)` 生成**单文件 HTML**：
  - 内联 CSS（纸白 / 中性暗色，`prefers-color-scheme`）+ 内联原生 JS（约 10.9 KB）+ `<script type="application/json" id="phone-data">` 数据段；
  - 数据段把 `<` `>` `&` U+2028/2029 转成 `\uXXXX`，正文里的 `</script>` 破不出脚本标签；页面只用 `textContent` 写 DOM，从不拼 `innerHTML`；
  - 路由 `location.hash`：`#/` 目录、`#/b/<分支>` 条目列表（按录入时间倒序）、`#/e/<条目>` 详情、`#/q/<词>` 搜索；搜索命中标「命中：标题 · 正文 / 字段」（与桌面关键词同一口径）；无结果「没有找到相关条目。」；
  - 没有任何写入入口：无 `action`、无 `fetch` / `XMLHttpRequest`、无 `contenteditable` / `textarea`，整页只有一个「搜索」按钮；
  - 没有任何外部资源（无 `http(s)://`、无 `<link>` / `src=`）。
- `main/ipc/export.ts`：`ExportFormat` 加 `'phone'`；`export:data` 的 phone 分支 `buildPhoneBundle` → `renderPhonePackage` → 另存为 `.html`（默认名 `second-brain-phone-YYYYMMDD-HHmm.html`）；`buildMessage` 加「手机只读包」。手机只读包不跟随导出范围。
- `renderer/src/components/ExportPanel.vue`：格式区 2×2 网格加「手机只读 / 明文」按钮（`data-test="export-format-phone"`）；选中后隐藏「导出范围」并给出说明（只含公开 / 可共享、不含附件、断网可看、明文）；走同一道明文二次确认（文案写明拿到文件的人可直接打开）。

## 验收

- `npm run verify:s25a:mobile-options`：**30 项断言**（候选形态数字表：静态包耗时 / 体积 / 无外部 URL；局域网服务 401 / 405 / 延迟）。
- `npm run verify:s25b:mobile`：**65 项断言**（可见集、hasHidden 布尔、分支 / 字段、锁定与解锁一致、HTML 自包含、`</script>` 转义往返、不写库）。
- `npm run mutate:s25b:mobile`：**8/8** 先红后绿（解锁态导出混入敏感、hasHidden 恒 false、空分支入包、模板 label 退化成 key、布尔说 true/false、空白字段也显示、不转义 `<`、页面引外部样式）。
- `npm run verify:s25b:mobile-ui`：**128 项检查**（真实 Electron，390×844 手机视口 file:// 打开 + 真应用导出链路两轮）：目录 / 分支 / 详情 / 搜索（标题 · 正文 / 字段）/ 无结果 / 返回 / 标签与 `</script>` 只当文字 / 暗色 / 无隐藏提示的包 / 控制台 0 错误 / 无横向溢出；导出面板切「手机只读」→ 二次确认 → 写盘 → 回填提示，读回文件核对无敏感内容。
- `npm run mutate:s25b:mobile-ui`：**5/5** 先红后绿（密级提示不画、排序反向、字段命中不标「字段」、无结果文案变、暗色底色错）。

| 证据图（`docs/assets/`） | 字节 |
|---|---:|
| [`assets/s25b-phone-home.jpg`](assets/s25b-phone-home.jpg) | 21382 |
| [`assets/s25b-phone-entry.jpg`](assets/s25b-phone-entry.jpg) | 20710 |
| [`assets/s25b-phone-search.jpg`](assets/s25b-phone-search.jpg) | 21603 |
| [`assets/s25b-phone-dark.jpg`](assets/s25b-phone-dark.jpg) | 21210 |
| [`assets/s25b-export-phone.jpg`](assets/s25b-export-phone.jpg) | 60203 |

（上表为手机 390×844 视口实拍四张 + 导出面板 1200×780 一张；截图里的「生成于」时刻随每次验收变化，字节数因此有几十字节浮动，均 ≤102400 B。）

## 已知边界

- 手机只读包是**生成时刻的快照**：桌面改了要重新导出，不是实时同步。
- **不含附件**、不含引用关系、不含历史版本；只含 `public` / `shared`；不做口令解锁敏感内容（属 Q26 待定）。
- 2000+ 条的大库未实测生成耗时 / 内存（`collectExport` 有 5000 条上限）；搜索是纯前端子串（不含语义）。
- 未在真手机 Safari / 微信内置浏览器上实测：只用 Electron Chromium 390×844 视口验收。
- 「添加到主屏幕」的 PWA 安装、Service Worker 离线缓存均未做（`file://` 本身离线可看；要从 http 提供需另选方案）。
- Q26 仍待用户确认（形态、可读密级、附件与同步）。
