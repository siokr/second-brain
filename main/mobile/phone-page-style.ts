/**
 * 手机只读包的样式（S25B）。整份样式内联在 HTML 里：不请求任何外部资源。
 *
 * 配色沿用桌面应用的纸白 / 中性暗色两套（app 的 --bg / --panel / --text / --accent），
 * 只用 CSS 变量写死两份，不依赖桌面的 base.css。
 */
export const PHONE_PAGE_STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f2f3f5;
  --panel: #fbfbfc;
  --text: #20242a;
  --accent: #506780;
  --muted: #6b7280;
  --line: #d8dbe1;
  --note-bg: #f6efe3;
  --note-fg: #7a5a2e;
  --note-line: #e2cfae;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #17181b;
    --panel: #1f2125;
    --text: #e6e8ec;
    --accent: #8fb0d0;
    --muted: #9aa0aa;
    --line: #33363d;
    --note-bg: #2a2418;
    --note-fg: #d8bd8e;
    --note-line: #4a3c25;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--text);
  font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  -webkit-text-size-adjust: 100%;
}
#app { max-width: 640px; margin: 0 auto; padding: 16px 14px 48px; }
.top h1 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: 0.02em; }
.top .sub { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
.top .note {
  margin: 8px 0 0; padding: 8px 10px; font-size: 12px; line-height: 1.6;
  color: var(--note-fg); background: var(--note-bg); border: 1px solid var(--note-line); border-radius: 6px;
}
.search { display: flex; gap: 8px; margin: 14px 0; }
.search input {
  flex: 1; min-width: 0; padding: 10px 12px; font-size: 16px;
  color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 8px;
}
.search button {
  flex: none; padding: 10px 16px; font-size: 15px; color: #fff; background: var(--accent);
  border: 0; border-radius: 8px;
}
h2.role { margin: 18px 0 6px; font-size: 13px; font-weight: 600; letter-spacing: 0.08em; color: var(--muted); }
h2.path { margin: 12px 0 8px; font-size: 17px; font-weight: 600; }
h2.title { margin: 10px 0 4px; font-size: 20px; line-height: 1.4; }
.list { display: flex; flex-direction: column; gap: 6px; }
.row {
  display: flex; align-items: baseline; justify-content: space-between; gap: 10px;
  padding: 11px 12px; text-decoration: none; color: var(--text);
  background: var(--panel); border: 1px solid var(--line); border-radius: 8px;
}
.row-title { font-size: 15px; word-break: break-word; }
.row-meta { flex: none; font-size: 12px; color: var(--muted); }
.back { display: inline-block; margin: 10px 0 2px; font-size: 14px; color: var(--accent); text-decoration: none; }
.sub { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
.fields { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; margin: 12px 0; font-size: 14px; }
.fields dt { color: var(--muted); }
.fields dd { margin: 0; word-break: break-word; }
.body { margin-top: 12px; font-size: 15px; line-height: 1.8; word-break: break-word; }
.body p { margin: 0 0 10px; white-space: pre-wrap; }
.body h3 { margin: 16px 0 6px; font-size: 16px; }
.body pre {
  margin: 0 0 10px; padding: 10px; overflow-x: auto;
  font-size: 13px; background: var(--panel); border: 1px solid var(--line); border-radius: 6px;
}
.body code { font-size: 0.92em; }
.body ul { margin: 0 0 10px; padding-left: 20px; }
.hit {
  display: flex; flex-direction: column; gap: 2px; padding: 11px 12px;
  text-decoration: none; color: var(--text);
  background: var(--panel); border: 1px solid var(--line); border-radius: 8px;
}
.hit-title { font-size: 15px; font-weight: 600; word-break: break-word; }
.hit-meta { font-size: 12px; color: var(--accent); }
.hit-snippet { font-size: 13px; color: var(--muted); word-break: break-word; }
.empty { margin: 18px 0; font-size: 14px; color: var(--muted); }
footer { margin-top: 28px; font-size: 12px; color: var(--muted); }
`
