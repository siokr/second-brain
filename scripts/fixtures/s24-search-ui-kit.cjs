'use strict'
/*
 * S24C 搜索入口界面验收的共享工具：DOM 读取、对比度、真 Electron 截图（自动质量档压进
 * 100KB）、主题切换、注入输入与断言计数。只通过 electron-ui-cdp 的 evaluate/send 操作，
 * 不接触真实 记忆库/ 或真实 userData（withElectronFixture 每轮 mkdtemp 隔离并清理）。
 */
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const ROOT = join(__dirname, '..', '..')
const ASSETS = join(ROOT, 'docs', 'assets')
const MAX_SHOT = 102400
const MODEL_CACHE = resolve(ROOT, 'tmp', 'embed-probe', '.cache')
const J = JSON.stringify
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const state = { checks: 0, shots: {} }
const ok = (value, name) => { state.checks += 1; assert.ok(value, name) }
const eq = (actual, expected, name) => { state.checks += 1; assert.deepEqual(actual, expected, name) }

const HELPERS = String.raw`(() => {
  Object.assign(window, {
    __q: (s) => document.querySelector(s),
    __qa: (s) => [...document.querySelectorAll(s)],
    __t: (n) => document.querySelector('[data-test="' + n + '"]'),
    __ta: (n) => [...document.querySelectorAll('[data-test="' + n + '"]')],
    __set: (el, value) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return el.value === value
    },
    __fill: (sel, value) => { const el = document.querySelector(sel); return el ? __set(el, value) : false }
  })
  return true
})()`

async function boot(cdp, width, height) {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(HELPERS)
  await wait(cdp, `!!__q('[data-nav="search"]') && !!window.bridge`, 'APP_READY_SEARCH_NAV', 20000)
}

async function wait(cdp, expression, name, ms = 8000) {
  ok(await cdp.waitFor(expression, ms), name)
}

async function click(cdp, expression, name) {
  const done = await cdp.evaluate(`(() => { const el = ${expression}; if (!el) return false; el.click(); return true })()`)
  ok(done, name)
}

async function fill(cdp, selector, value, name) {
  const done = await cdp.evaluate(`__fill(${J(selector)}, ${J(value)})`)
  ok(done, `${name}: ${selector}`)
}

/** 打开 搜索 面板并等它挂载好。 */
async function openSearch(cdp, name = 'OPEN_SEARCH') {
  await click(cdp, `__q('[data-nav="search"]')`, `${name}_CLICK`)
  await wait(cdp, `!!__t('search-panel') && !!__t('search-query')`, `${name}_PANEL`)
}

/** 点提交按钮，并在同一帧读按钮文字：语义首次加载模型期间应显示「正在语义检索…」。 */
async function submitAndReadLabel(cdp, name) {
  const text = await cdp.evaluate(`new Promise((resolve) => {
    const el = __t('search-submit')
    if (!el) return resolve(null)
    el.click()
    setTimeout(() => resolve(el.textContent.replace(/\\s+/g, ' ').trim()), 0)
  })`)
  ok(typeof text === 'string' && text.length > 0, `${name}_LABEL_READ`)
  return text
}

function readSearch(cdp) {
  return cdp.evaluate(String.raw`(() => {
    const q = (s) => document.querySelector(s)
    const qa = (s) => [...document.querySelectorAll(s)]
    const t = (el) => el ? el.textContent.replace(/\s+/g, ' ').trim() : null
    const n = (name) => q('[data-test="' + name + '"]')
    const input = n('search-query')
    const submit = n('search-submit')
    const resultEl = n('search-result')
    const errorEl = n('search-error')
    const hits = qa('[data-test="search-result-hit"]').map((el) => ({
      title: t(el.querySelector('.hit-title')),
      path: t(el.querySelector('.hit-path')),
      snippet: t(el.querySelector('.hit-snippet')),
      match: el.dataset.match ?? null,
      entryId: el.dataset.entryId ?? null,
      branchId: el.dataset.branchId ?? null,
      badge: t(el.querySelector('[data-test="search-hit-badge"]')),
      meta: t(el.querySelector('[data-test="search-hit-meta"]')),
      metaMatch: el.querySelector('[data-test="search-hit-meta"]')?.dataset.match ?? null
    }))
    const search = q('.search')
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
    return {
      theme: document.documentElement.dataset.theme ?? null,
      innerWidth, innerHeight,
      activeNav: q('nav.rail [data-nav][aria-current="page"]')?.getAttribute('data-nav') ?? null,
      modeSwitch: {
        present: !!n('search-mode'),
        role: n('search-mode')?.getAttribute('role') ?? null,
        ariaLabel: n('search-mode')?.getAttribute('aria-label') ?? null,
        keyword: { pressed: n('search-mode-keyword')?.getAttribute('aria-pressed') ?? null, text: t(n('search-mode-keyword')), disabled: n('search-mode-keyword')?.disabled ?? null },
        semantic: { pressed: n('search-mode-semantic')?.getAttribute('aria-pressed') ?? null, text: t(n('search-mode-semantic')), disabled: n('search-mode-semantic')?.disabled ?? null }
      },
      label: t(n('search-query-label')),
      placeholder: input?.getAttribute('placeholder') ?? null,
      queryValue: input?.value ?? null,
      modelNote: t(n('search-model-note')),
      filterNote: t(n('search-filter-note')),
      filterBlock: !!n('search-filter-block'),
      filterTitle: t(n('search-filter-block')?.querySelector('.filter-title') ?? null),
      filterChips: qa('[data-test="search-filter-chip"]').map((el) => t(el)),
      filterKeys: qa('.search .key-input').map((el) => el.value),
      submit: { text: t(submit), disabled: submit?.disabled ?? null },
      error: errorEl ? {
        text: t(errorEl),
        message: t(errorEl.querySelector('.error')),
        hint: t(n('search-error-hint')),
        role: errorEl.getAttribute('role')
      } : null,
      result: resultEl ? {
        mode: resultEl.dataset.mode ?? null,
        warn: t(n('search-warn')),
        okText: t(n('search-result-message')),
        stats: t(n('search-stats')),
        empty: t(n('search-empty')),
        hits
      } : null,
      editorTitle: q('.title-input')?.value ?? null,
      hitCount: hits.length,
      overflow: {
        innerWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        searchClientWidth: search?.clientWidth ?? null,
        searchScrollWidth: search?.scrollWidth ?? null,
        searchClientHeight: search?.clientHeight ?? null,
        searchScrollHeight: search?.scrollHeight ?? null,
        searchRect: rect(search),
        modeRect: rect(n('search-mode')),
        hitRects: qa('[data-test="search-result-hit"]').map(rect),
        hitHeadOverflow: qa('.hit-head').filter((el) => el.scrollWidth > el.clientWidth + 1).length
      }
    }
  })()`)
}

/** 读取关键文字的实际渲染色（前景/合成后的背景），用于算 WCAG 对比度。 */
function readContrast(cdp) {
  return cdp.evaluate(String.raw`(() => {
    /* 计算后的颜色可能是 rgb() 也可能是 color(srgb …)（color-mix 保留色域）；
     * 用 1×1 canvas 统一归一化成 sRGB 字节 + alpha。 */
    const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1
    const ctx = cv.getContext('2d', { willReadFrequently: true })
    const parse = (s) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = 'rgba(0,0,0,0)'
      ctx.fillStyle = s
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }
    }
    const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 })
    const bgOf = (el) => {
      const layers = []
      for (let node = el; node; node = node.parentElement) {
        const c = parse(getComputedStyle(node).backgroundColor)
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 }
      for (let i = layers.length - 1; i >= 0; i -= 1) out = over(layers[i], out)
      return out
    }
    const pick = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const cs = getComputedStyle(el)
      const bg = bgOf(el)
      const fg = over(parse(cs.color), bg)
      const r = el.getBoundingClientRect()
      return { fg: [fg.r, fg.g, fg.b], bg: [bg.r, bg.g, bg.b], fontSize: parseFloat(cs.fontSize), visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
    }
    return {
      theme: document.documentElement.dataset.theme ?? null,
      title: pick('[data-test="search-result-hit"] .hit-title'),
      meta: pick('[data-test="search-result-hit"] [data-test="search-hit-meta"]'),
      badge: pick('[data-test="search-result-hit"] .match-badge.is-semantic'),
      path: pick('[data-test="search-result-hit"] .hit-path'),
      snippet: pick('[data-test="search-result-hit"] .hit-snippet'),
      error: pick('[data-test="search-error"] .error'),
      errorHint: pick('[data-test="search-error-hint"]'),
      modelNote: pick('[data-test="search-model-note"]')
    }
  })()`)
}

/** WCAG 2.x 相对亮度对比度。 */
function contrast(entry) {
  if (!entry || !entry.fg || !entry.bg) return 0
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  const a = lum(entry.fg)
  const b = lum(entry.bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 截真实页面并自动选一个能压进 100KB 的质量档；证据图就是当前 Electron 视口。 */
async function shot(cdp, name) {
  let last = 0
  for (const quality of [84, 80, 76, 72, 68, 64, 60, 56, 52, 48, 44, 40, 36, 32]) {
    const captured = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false })
    const bytes = Buffer.from(captured.result.data, 'base64')
    ok(bytes[0] === 0xff && bytes[1] === 0xd8, `SHOT_JPEG_${name}`)
    ok(bytes.length > 4000, `SHOT_NOT_BLANK_${name}: ${bytes.length}`)
    last = bytes.length
    if (bytes.length <= MAX_SHOT) {
      mkdirSync(ASSETS, { recursive: true })
      writeFileSync(join(ASSETS, name), bytes)
      state.shots[name] = { bytes: bytes.length, quality }
      return { name, bytes: bytes.length, quality }
    }
  }
  assert.fail(`SHOT_SIZE_${name}: even the lowest quality is ${last} bytes`)
}

/** 走真实设置面板切主题，等 html[data-theme] 生效并关掉设置。 */
async function switchTheme(cdp, key, name) {
  await click(cdp, `__q('.rail [title="设置"]')`, `${name}_OPEN_SETTINGS`)
  await wait(cdp, `!!__t('theme-${key}')`, `${name}_THEME_OPTION`, 5000)
  await click(cdp, `__t('theme-${key}')`, `${name}_CLICK_${key}`)
  await wait(cdp, `document.documentElement.dataset.theme === ${J(key)}`, `${name}_THEME_APPLIED`, 4000)
  await click(cdp, `__q('[data-test="settings-sheet"] .x')`, `${name}_CLOSE_SETTINGS`)
  await wait(cdp, `!__t('settings-sheet')`, `${name}_SETTINGS_CLOSED`, 4000)
  await sleep(250)
}

async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await sleep(350)
}

async function noLeak(cdp, tokens, name) {
  const found = await cdp.evaluate(`(() => {
    const all = [document.documentElement.outerHTML, document.title, ...[...document.querySelectorAll('input,textarea')].map((el) => el.value)].join('\\n')
    return ${J(tokens)}.filter((token) => all.includes(token))
  })()`)
  eq(found, [], name)
}

/** 语义 bridge 结果的自洽性：来源、0–1 分数区间、降序、complete / message。 */
function assertBridgeSemantic(bridge, name, maxScanned) {
  eq(bridge.ok, true, `${name}_BRIDGE_OK`)
  ok(Array.isArray(bridge.hits) && bridge.hits.length > 0, `${name}_BRIDGE_HITS`)
  ok(bridge.hits.every((h) => h.match === 'semantic'), `${name}_BRIDGE_MATCH_SEMANTIC`)
  ok(bridge.hits.every((h) => Array.isArray(h.matchedIn) && h.matchedIn.length === 1 && h.matchedIn[0] === 'semantic'), `${name}_BRIDGE_MATCHED_IN_SEMANTIC`)
  ok(bridge.hits.every((h) => typeof h.score === 'number' && Number.isFinite(h.score) && h.score >= 0.42 && h.score <= 1), `${name}_BRIDGE_SCORES_IN_RANGE`)
  for (let i = 1; i < bridge.hits.length; i += 1) {
    ok(bridge.hits[i - 1].score >= bridge.hits[i].score, `${name}_BRIDGE_SORTED_DESC: ${bridge.hits.map((h) => h.score).join(',')}`)
  }
  eq(bridge.complete, true, `${name}_BRIDGE_COMPLETE`)
  eq(bridge.message, `找到 ${bridge.hits.length} 条。`, `${name}_BRIDGE_MESSAGE`)
  ok(Number.isInteger(bridge.scanned) && bridge.scanned >= bridge.hits.length && bridge.scanned <= maxScanned, `${name}_BRIDGE_SCANNED: ${bridge.scanned}`)
}

/** 界面上的语义命中逐条对账：标题、顺序、来源 badge、相似度百分比、统计口径。 */
function assertUiMatchesBridge(ui, bridge, name) {
  eq(ui.result.mode, 'semantic', `${name}_UI_RESULT_MODE`)
  eq(ui.modeSwitch.semantic.pressed, 'true', `${name}_UI_SEMANTIC_PRESSED`)
  eq(ui.hitCount, bridge.hits.length, `${name}_UI_HIT_COUNT`)
  eq(ui.result.stats, `比较了 ${bridge.scanned} 条`, `${name}_UI_STATS`)
  eq(ui.result.warn, null, `${name}_UI_NO_WARN_WHEN_COMPLETE`)
  eq(ui.result.okText, bridge.message, `${name}_UI_MESSAGE`)
  eq(ui.result.empty, null, `${name}_UI_NOT_EMPTY`)
  for (let i = 0; i < bridge.hits.length; i += 1) {
    const b = bridge.hits[i]
    const h = ui.result.hits[i]
    ok(h, `${name}_UI_HIT_${i}_EXISTS`)
    eq(h.title, b.title, `${name}_UI_HIT_${i}_TITLE`)
    eq(h.entryId, b.entryId, `${name}_UI_HIT_${i}_ENTRY_ID`)
    eq(h.branchId, b.branchId, `${name}_UI_HIT_${i}_BRANCH_ID`)
    eq(h.match, 'semantic', `${name}_UI_HIT_${i}_DATA_MATCH`)
    eq(h.badge, '语义', `${name}_UI_HIT_${i}_BADGE`)
    eq(h.metaMatch, 'semantic', `${name}_UI_HIT_${i}_META_MATCH`)
    eq(h.meta, `语义命中 · 相似度 ${Math.round(b.score * 100)}%`, `${name}_UI_HIT_${i}_SIMILARITY`)
    ok(typeof b.snippet === 'string' && typeof h.snippet === 'string', `${name}_UI_HIT_${i}_SNIPPET_STRING`)
    ok(h.path && h.path.includes('S24 搜索验收角色'), `${name}_UI_HIT_${i}_PATH: ${h.path}`)
  }
}

module.exports = {
  ROOT, ASSETS, MAX_SHOT, MODEL_CACHE, J, sleep, state, ok, eq,
  boot, wait, click, fill, openSearch, submitAndReadLabel, readSearch, readContrast, contrast,
  shot, switchTheme, setViewport, noLeak, assertBridgeSemantic, assertUiMatchesBridge
}
