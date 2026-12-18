import assert from 'node:assert/strict'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import { runExportCase } from './lib/s25b-mobile-export-case.mjs'

/*
 * S25B 手机只读包的真实 Electron 验收（390×844 手机视口，file:// 打开生成出来的 HTML）。
 *
 * 用的是 scripts/fixtures/s25b-phone-window.cjs：只有一个空窗口加载 phone.html，
 * 不带 preload、不连数据库——检验的就是「把这个文件拷到手机上会看到什么」。
 *
 * 覆盖：目录（角色 / 分支路径 / 条数 / 密级提示 / 只读页脚）→ 分支条目列表（按时间倒序）
 * → 条目详情（标题 / 路径 / 日期 / 字段 label / 正文 Markdown）→ 搜索（标题 · 正文 / 字段 命中）
 * → 无结果 → 返回 → 正文里的标签与 </script> 只当文字 → 暗色 → 无隐藏提示的包 → 无外部请求
 * → 无横向溢出 → 控制台 0 错误。
 *
 * 证据图：docs/assets/s25b-phone-*.jpg，每张必须 <= 102400 字节。
 */
const require = createRequire(import.meta.url)
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ASSETS = join(ROOT, 'docs', 'assets')
const seed = require('./fixtures/s25b-phone-seed.cjs')

const state = { checks: 0, shots: {} }
const ok = (value, name) => { state.checks += 1; assert.ok(value, name) }
const eq = (actual, expected, name) => { state.checks += 1; assert.deepEqual(actual, expected, name) }

async function wait(cdp, expression, name, ms = 8000) {
  ok(await cdp.waitFor(expression, ms), name)
}

async function shot(cdp, name) {
  const captured = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false })
  const bytes = Buffer.from(captured.result.data, 'base64')
  ok(bytes[0] === 0xff && bytes[1] === 0xd8, `SHOT_JPEG_${name}`)
  ok(bytes.length > 4000 && bytes.length <= 102400, `SHOT_SIZE_${name}:${bytes.length}`)
  mkdirSync(ASSETS, { recursive: true })
  writeFileSync(join(ASSETS, name), bytes)
  state.shots[name] = bytes.length
  return bytes.length
}

const READ_VIEW = `(() => {
  const T = (name) => { const el = document.querySelector('[data-test="' + name + '"]'); return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null }
  const TA = (name) => [...document.querySelectorAll('[data-test="' + name + '"]')].map((el) => el.textContent.replace(/\\s+/g, ' ').trim())
  return {
    hash: location.hash,
    heading: document.querySelector('h1') ? document.querySelector('h1').textContent.trim() : null,
    summary: T('phone-summary'),
    hiddenNote: T('phone-hidden-note'),
    footer: T('phone-footer'),
    roles: TA('phone-role'),
    branches: [...document.querySelectorAll('[data-test="phone-branch"]')].map((el) => ({
      path: el.querySelector('.row-title').textContent.replace(/\\s+/g, ' ').trim(),
      meta: el.querySelector('.row-meta').textContent.replace(/\\s+/g, ' ').trim()
    })),
    branchPath: T('phone-branch-path'),
    entries: [...document.querySelectorAll('[data-test="phone-entry"]')].map((el) => ({
      title: el.querySelector('.row-title').textContent.replace(/\\s+/g, ' ').trim(),
      meta: el.querySelector('.row-meta').textContent.replace(/\\s+/g, ' ').trim()
    })),
    detailTitle: T('phone-detail-title'),
    detailMeta: T('phone-detail-meta'),
    fieldLabels: TA('phone-field-label'),
    fieldValues: TA('phone-field-value'),
    detailBody: T('phone-detail-body'),
    hits: [...document.querySelectorAll('[data-test="phone-hit"]')].map((el) => ({
      title: el.querySelector('.hit-title').textContent.replace(/\\s+/g, ' ').trim(),
      meta: el.querySelector('.hit-meta').textContent.replace(/\\s+/g, ' ').trim(),
      snippet: el.querySelector('.hit-snippet') ? el.querySelector('.hit-snippet').textContent.replace(/\\s+/g, ' ').trim() : null
    })),
    searchSummary: T('phone-search-summary'),
    empty: T('phone-empty'),
    back: T('phone-back')
  }
})()`

const readView = (cdp) => cdp.evaluate(READ_VIEW)

/** 把搜索框设成给定词并提交（走真实表单 submit 事件）。 */
async function searchFor(cdp, query, name) {
  const expression = `(() => {
    const el = document.querySelector('[data-test="phone-search"]')
    if (!el) return false
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(el, ${JSON.stringify(query)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
    const form = document.querySelector('[data-test="phone-search-form"]')
    if (!form) return false
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    return true
  })()`
  const filled = await cdp.evaluate(expression)
  ok(filled, `${name}_SUBMIT`)
  await wait(cdp, `location.hash === '#/q/' + encodeURIComponent(${JSON.stringify(query)}) && !!document.querySelector('[data-test="phone-search-summary"]')`, `${name}_ROUTED`, 4000)
}

let loadMs = 0

await withElectronFixture({
  root: ROOT,
  label: 's25b-mobile-ui',
  app: join(ROOT, 'scripts/fixtures/s25b-phone-window.cjs'),
  seed: seed.seedPhone,
  env: ({ workspace }) => ({ S25B_PHONE_HTML: join(workspace, 'phone.html') })
}, async (cdp, paths) => {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await wait(cdp, `!!document.querySelector('[data-test="phone-app"]') && document.querySelector('[data-test="phone-app"]').children.length > 0`, 'PHONE_APP_RENDERED', 15000)

  /* ── 1. 目录页 ── */
  const home = await readView(cdp)
  eq(home.heading, '第二大脑', 'HOME_HEADING')
  ok(/^公开与可共享 · 7 条 · 生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(home.summary), `HOME_SUMMARY: ${home.summary}`)
  eq(home.hiddenNote, '有内容因密级没有放进这份只读包。', 'HOME_HIDDEN_NOTE')
  eq(home.roles, ['我自己', '工作'], 'HOME_ROLES')
  eq(home.branches.map((b) => b.path), ['日常', '心情', '项目'], 'HOME_BRANCH_PATHS')
  eq(home.branches.map((b) => b.meta), ['4 条', '1 条', '2 条'], 'HOME_BRANCH_COUNTS')
  eq(home.footer, '只读快照 · 更新请从电脑重新导出', 'HOME_FOOTER')
  eq(home.empty, null, 'HOME_NO_EMPTY')

  const controls = await cdp.evaluate(`(() => {
    const app = document.querySelector('[data-test="phone-app"]')
    return {
      buttons: [...app.querySelectorAll('button')].map((el) => el.textContent.trim()),
      inputs: [...app.querySelectorAll('input')].map((el) => el.type),
      forms: [...app.querySelectorAll('form')].map((el) => el.getAttribute('action')),
      contentEditable: app.querySelectorAll('[contenteditable]').length,
      textareas: app.querySelectorAll('textarea').length,
      externalNodes: document.querySelectorAll('link, script[src], img[src], iframe').length,
      resources: performance.getEntriesByType('resource').map((entry) => entry.name),
      links: [...app.querySelectorAll('a')].map((el) => el.getAttribute('href')).filter((href) => !href || !href.startsWith('#')),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      innerWidth: window.innerWidth
    }
  })()`)
  eq(controls.buttons, ['搜索'], 'HOME_ONLY_SEARCH_BUTTON')
  eq(controls.inputs, ['search'], 'HOME_ONLY_SEARCH_INPUT')
  eq(controls.forms, [null], 'HOME_FORM_HAS_NO_ACTION')
  eq(controls.contentEditable, 0, 'HOME_NO_EDITABLE')
  eq(controls.textareas, 0, 'HOME_NO_TEXTAREA')
  eq(controls.externalNodes, 0, 'HOME_NO_EXTERNAL_NODES')
  eq(controls.resources, [], 'HOME_NO_RESOURCE_REQUESTS')
  eq(controls.links, [], 'HOME_NO_HTTP_LINKS')
  eq(controls.innerWidth, 390, 'MOBILE_VIEWPORT_WIDTH')
  eq(controls.overflow, false, 'HOME_NO_HORIZONTAL_OVERFLOW')

  const secretText = await cdp.evaluate(`document.body.textContent + '\\n' + document.documentElement.outerHTML`)
  for (const marker of seed.SECRET_MARKERS) eq(secretText.includes(marker), false, `NO_SECRET_${marker}`)
  eq(secretText.includes(seed.SECRET_TITLE), false, 'NO_SECRET_TITLE')

  const lightBg = await cdp.evaluate(`getComputedStyle(document.body).backgroundColor`)
  await shot(cdp, 's25b-phone-home.jpg')

  /* ── 2. 分支页：点第一个分支（我自己 / 日常）── */
  ok(await cdp.evaluate(`(() => { const el = document.querySelector('[data-test="phone-branch"]'); if (!el) return false; el.click(); return true })()`), 'CLICK_BRANCH')
  await wait(cdp, `location.hash.startsWith('#/b/') && !!document.querySelector('[data-test="phone-branch-path"]')`, 'BRANCH_ROUTED')
  const branch = await readView(cdp)
  eq(branch.branchPath, '我自己 / 日常', 'BRANCH_PATH')
  eq(branch.entries.map((e) => e.title), ['带标签的条目 <b>粗</b> & 符号', '做了一道番茄炒蛋当晚饭', '今天抽卡运气很差', '周末去公园散步'], 'BRANCH_ENTRIES_NEWEST_FIRST')
  eq(branch.entries.map((e) => e.meta), ['2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01'], 'BRANCH_ENTRY_DATES')
  eq(branch.back, '← 目录', 'BRANCH_BACK_LABEL')

  /* ── 3. 条目详情：抽卡那一条（带 fields）── */
  ok(await cdp.evaluate(`(() => { const el = [...document.querySelectorAll('[data-test="phone-entry"]')].find((x) => x.textContent.includes('抽卡')); if (!el) return false; el.click(); return true })()`), 'CLICK_ENTRY')
  await wait(cdp, `location.hash.startsWith('#/e/') && !!document.querySelector('[data-test="phone-detail-title"]')`, 'ENTRY_ROUTED')
  const entry = await readView(cdp)
  eq(entry.detailTitle, '今天抽卡运气很差', 'ENTRY_TITLE')
  eq(entry.detailMeta, '我自己 / 日常 · 录入 2026-12-02', 'ENTRY_META')
  eq(entry.fieldLabels, ['pulls'], 'ENTRY_FIELD_LABELS')
  eq(entry.fieldValues, ['120'], 'ENTRY_FIELD_VALUES')
  ok(entry.detailBody.includes('十连歪了三次，攒了好久的石头全没了。'), 'ENTRY_BODY')
  eq(entry.back, '← 返回分支', 'ENTRY_BACK_LABEL')
  eq(await cdp.evaluate(`document.documentElement.scrollWidth > window.innerWidth`), false, 'ENTRY_NO_HORIZONTAL_OVERFLOW')
  await shot(cdp, 's25b-phone-entry.jpg')

  /* 返回分支（← 返回分支 链接） */
  ok(await cdp.evaluate(`(() => { const el = document.querySelector('[data-test="phone-back"]'); if (!el) return false; el.click(); return true })()`), 'CLICK_BACK')
  await wait(cdp, `location.hash.startsWith('#/b/') && !!document.querySelector('[data-test="phone-branch-path"]')`, 'BACK_TO_BRANCH')

  /* ── 4. 字段命中：负责人 王小明（只在模板字段里）── */
  await cdp.evaluate(`location.hash = '#/'`)
  await wait(cdp, `!!document.querySelector('[data-test="phone-branch-list"]')`, 'BACK_TO_HOME')
  await searchFor(cdp, '王小明', 'SEARCH_FIELD')
  const fieldHit = await readView(cdp)
  eq(fieldHit.searchSummary, '找到 1 条', 'SEARCH_FIELD_SUMMARY')
  eq(fieldHit.hits.map((h) => h.title), ['项目上线清单'], 'SEARCH_FIELD_HIT_TITLE')
  eq(fieldHit.hits[0].meta, '命中：字段', 'SEARCH_FIELD_HIT_META')

  /* 从搜索命中打开条目：模板字段显示中文 label */
  ok(await cdp.evaluate(`(() => { const el = document.querySelector('[data-test="phone-hit"]'); if (!el) return false; el.click(); return true })()`), 'CLICK_FIELD_HIT')
  await wait(cdp, `location.hash.startsWith('#/e/') && !!document.querySelector('[data-test="phone-detail-title"]')`, 'FIELD_ENTRY_ROUTED')
  const tplEntry = await readView(cdp)
  eq(tplEntry.detailTitle, '项目上线清单', 'TEMPLATE_ENTRY_TITLE')
  eq(tplEntry.fieldLabels, ['阶段', '负责人'], 'TEMPLATE_FIELD_LABELS')
  eq(tplEntry.fieldValues, ['上线前', '王小明'], 'TEMPLATE_FIELD_VALUES')

  eq(tplEntry.back, '← 返回搜索结果', 'SEARCH_RETURN_LINK')
  await cdp.evaluate(`document.querySelector('.back').click()`)
  await wait(cdp, `document.querySelector('.search input')?.value === '王小明' && !!document.querySelector('.hit')`, 'SEARCH_RESTORED')
  eq((await readView(cdp)).hits, fieldHit.hits, 'SEARCH_SAME_HITS')

  /* ── 5. 正文与标题命中：番茄 ── */
  await cdp.evaluate(`location.hash = '#/'`)
  await wait(cdp, `!!document.querySelector('[data-test="phone-search"]') && !!document.querySelector('.role')`, 'HOME_AGAIN')
  await searchFor(cdp, '番茄', 'SEARCH_TEXT')
  const textHit = await readView(cdp)
  eq(textHit.searchSummary, '找到 1 条', 'SEARCH_TEXT_SUMMARY')
  eq(textHit.hits.map((h) => h.title), ['做了一道番茄炒蛋当晚饭'], 'SEARCH_TEXT_HIT_TITLE')
  eq(textHit.hits[0].meta, '命中：标题 · 正文', 'SEARCH_TEXT_HIT_META')
  ok(textHit.hits[0].snippet && textHit.hits[0].snippet.includes('番茄'), `SEARCH_TEXT_SNIPPET: ${textHit.hits[0].snippet}`)
  await shot(cdp, 's25b-phone-search.jpg')

  /* 只命中正文（鸭子） */
  await searchFor(cdp, '鸭子', 'SEARCH_BODY')
  const bodyHit = await readView(cdp)
  eq(bodyHit.hits.map((h) => h.title), ['周末去公园散步'], 'SEARCH_BODY_HIT_TITLE')
  eq(bodyHit.hits[0].meta, '命中：正文', 'SEARCH_BODY_HIT_META')

  /* 只命中标题（周会纪要） */
  await searchFor(cdp, '周会纪要', 'SEARCH_TITLE')
  const titleHit = await readView(cdp)
  eq(titleHit.hits.map((h) => h.title), ['周会纪要'], 'SEARCH_TITLE_HIT_TITLE')
  eq(titleHit.hits[0].meta, '命中：标题', 'SEARCH_TITLE_HIT_META')

  /* ── 6. 无结果 ── */
  await searchFor(cdp, '量子力学', 'SEARCH_NONE')
  const none = await readView(cdp)
  eq(none.searchSummary, '找到 0 条', 'SEARCH_NONE_SUMMARY')
  eq(none.hits, [], 'SEARCH_NONE_HITS')
  eq(none.empty, '没有找到相关条目。', 'SEARCH_NONE_EMPTY')

  /* ── 7. 带标签的条目：只当文字，不出 DOM 节点 ── */
  await searchFor(cdp, '带标签', 'SEARCH_TAG')
  const tagHit = await readView(cdp)
  eq(tagHit.hits.map((h) => h.title), ['带标签的条目 <b>粗</b> & 符号'], 'TAG_HIT_RAW_TEXT')
  ok(await cdp.evaluate(`(() => { const el = document.querySelector('[data-test="phone-hit"]'); if (!el) return false; el.click(); return true })()`), 'CLICK_TAG_HIT')
  await wait(cdp, `location.hash.startsWith('#/e/') && !!document.querySelector('[data-test="phone-detail-title"]')`, 'TAG_ENTRY_ROUTED')
  const tagEntry = await readView(cdp)
  eq(tagEntry.detailTitle, '带标签的条目 <b>粗</b> & 符号', 'TAG_DETAIL_TITLE_RAW')
  ok(tagEntry.detailBody.includes('<img src=x onerror="alert(1)">'), 'TAG_BODY_RAW_TEXT')
  ok(tagEntry.detailBody.includes('</script> 字样'), 'TAG_BODY_SCRIPT_TEXT')
  const injected = await cdp.evaluate(`(() => ({
    imgs: document.querySelectorAll('img').length,
    bolds: document.querySelectorAll('.body b, .body strong').length,
    scripts: document.scripts.length
  }))()`)
  eq(injected.imgs, 0, 'TAG_NO_IMG_NODE')
  eq(injected.scripts, 2, 'TAG_STILL_ONLY_TWO_SCRIPTS')

  /* ── 8. 暗色（prefers-color-scheme: dark）── */
  await cdp.evaluate(`location.hash = '#/'`)
  await wait(cdp, `!!document.querySelector('[data-test="phone-branch-list"]')`, 'HOME_FOR_DARK')
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await wait(cdp, `getComputedStyle(document.body).backgroundColor === 'rgb(23, 24, 27)'`, 'DARK_BG', 3000)
  const darkColors = await cdp.evaluate(`(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color
  }))()`)
  eq(darkColors.bg, 'rgb(23, 24, 27)', 'DARK_BODY_BG')
  eq(darkColors.color, 'rgb(230, 232, 236)', 'DARK_BODY_TEXT')
  await shot(cdp, 's25b-phone-dark.jpg')
  await cdp.send('Emulation.setEmulatedMedia', { features: [] })
  await wait(cdp, `getComputedStyle(document.body).backgroundColor === '${lightBg}'`, 'BACK_TO_LIGHT', 3000)

  /* ── 9. 没有隐藏内容的包：不出现密级提示 ── */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  const nohidden = pathToFileURL(join(paths.workspace, 'phone-nohidden.html')).href
  await cdp.evaluate(`location.href = ${JSON.stringify(nohidden)}`)
  await wait(cdp, `location.pathname.endsWith('phone-nohidden.html') && !!document.querySelector('.role')`, 'NOHIDDEN_RENDERED', 8000)
  const clean = await readView(cdp)
  eq(clean.roles[0], 'constructor', 'RESERVED_ROLE_NAME')
  ok(await cdp.evaluate(`document.documentElement.scrollWidth <= 320 && document.querySelector('.row-title').scrollWidth <= document.querySelector('.row-title').clientWidth`), 'NARROW_LONG_PATH')
  eq(clean.hiddenNote, null, 'NOHIDDEN_NO_NOTE')
  ok(/^公开与可共享 · 7 条/.test(clean.summary), 'NOHIDDEN_SUMMARY')

  /* ── 10. 重载耗时 + 控制台 ── */
  const t0 = Date.now()
  await cdp.send('Page.reload')
  await wait(cdp, `document.querySelector('[data-test="phone-app"]') && document.querySelector('[data-test="phone-app"]').children.length > 0`, 'RELOAD_RENDERED', 8000)
  loadMs = Date.now() - t0
  eq(cdp.consoleErrors, [], `CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
})
await runExportCase({ ok, eq, shot })

for (const name of ['s25b-phone-home.jpg', 's25b-phone-entry.jpg', 's25b-phone-search.jpg', 's25b-phone-dark.jpg', 's25b-export-phone.jpg']) {
  const size = statSync(join(ASSETS, name)).size
  ok(size > 4000 && size <= 102400, `ASSET_${name}_SIZE: ${size}`)
}

console.log('PASS s25b mobile UI', JSON.stringify({
  checks: state.checks,
  screenshots: state.shots,
  reloadMs: loadMs
}, null, 1))
