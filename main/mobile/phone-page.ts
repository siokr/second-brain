/**
 * 手机只读包的 HTML 生成（S25B）。
 *
 * 产物是**一个自包含的 .html 文件**：样式、渲染脚本、数据全部内联，
 * 没有任何 `<link>` / `<script src>` / fetch，所以：断网可看、拷到手机本地可看、
 * 不需要任何服务端、也不需要一个能联网的页面。
 *
 * 数据段用 `<script type="application/json">`。把 JSON 嵌进 HTML 时必须把
 * `<` `>` `&` 这些字符转成 `\uXXXX` 转义，否则条目正文里的 `</script>` 会
 * 提前闭合脚本标签，把后面的内容当 HTML 解析（XSS）；U+2028 / U+2029 在
 * 老引擎里是断行符，也一并转义。
 */
import type { PhoneBundle } from './phone-bundle'
import { PHONE_PAGE_SCRIPT } from './phone-page-script'
import { PHONE_PAGE_STYLE } from './phone-page-style'

/** 把手机只读包的数据安全地嵌进 `<script type="application/json">`。 */
export function embedPhoneJson(bundle: PhoneBundle): string {
  return JSON.stringify(bundle)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** 生成可直接在手机浏览器打开的只读 HTML。 */
export function renderPhonePackage(bundle: PhoneBundle): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="referrer" content="no-referrer">',
    '<title>第二大脑 · 手机只读</title>',
    '<style>' + PHONE_PAGE_STYLE + '</style>',
    '</head>',
    '<body>',
    '<div id="app" data-test="phone-app"></div>',
    '<noscript>这个页面需要启用 JavaScript 才能查看内容。</noscript>',
    '<script type="application/json" id="phone-data">' + embedPhoneJson(bundle) + '</script>',
    '<script>' + PHONE_PAGE_SCRIPT + '</script>',
    '</body>',
    '</html>',
    ''
  ].join('\n')
}
