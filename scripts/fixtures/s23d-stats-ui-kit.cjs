'use strict'
/*
 * S23D 统计界面验收的共享工具：DOM 快照、canvas 像素/哈希、稳定等待、整页视口、
 * 真实 Electron 截图（按质量档压进 100KB）与断言计数器。
 * 只通过 electron-ui-cdp 的 evaluate/send/waitFor 操作，不接触真实 userData。
 */
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const ASSETS = join(__dirname, '..', '..', 'docs', 'assets')
const MAX_SHOT = 102400
const J = JSON.stringify
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const state = { checks: 0, shots: {}, lockedRef: null }
const ok = (value, name) => { state.checks += 1; assert.ok(value, name) }
const eq = (actual, expected, name) => { state.checks += 1; assert.deepEqual(actual, expected, name) }

const HELPERS = `(() => {
  Object.assign(window, {
    __q: (s) => document.querySelector(s),
    __qa: (s) => [...document.querySelectorAll(s)],
    __t: (n) => document.querySelector('[data-test="' + n + '"]'),
    __ta: (n) => [...document.querySelectorAll('[data-test="' + n + '"]')],
    __sig: (sel) => {
      const c = document.querySelector(sel)
      if (!c) return ''
      const s = c.toDataURL('image/png')
      let h = 2166136261
      for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
      return (h >>> 0).toString(16)
    }
  })
  return true
})()`

function readStats(cdp) {
  return cdp.evaluate(`(() => {
    const q = (s) => document.querySelector(s)
    const qa = (s) => [...document.querySelectorAll(s)]
    const flat = (s) => s.replace(/\\s+/g, ' ').trim()
    const text = (s) => (q(s)?.textContent ? flat(q(s).textContent) : null)
    const hash = (s) => {
      let h = 2166136261
      for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
      return (h >>> 0).toString(16)
    }
    const canvasInfo = (s) => {
      const c = q(s)
      if (!c) return null
      const r = c.getBoundingClientRect()
      try {
        const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        let painted = 0
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted += 1
        const url = c.toDataURL('image/png')
        return { w: Math.round(r.width), h: Math.round(r.height), cw: c.width, ch: c.height, painted, urlHash: hash(url), urlLen: url.length }
      } catch (err) { return { error: String(err), w: Math.round(r.width), h: Math.round(r.height) } }
    }
    const panel = q('[data-test="stats-panel"]')
    const overview = q('[data-test="stats-overview"]')
    const h2 = (n) => q('[data-test="' + n + '"] h2')?.textContent.trim() ?? null
    const tag = (n) => q('[data-test="' + n + '"] .tag')?.textContent.trim() ?? null
    const rect = (n) => { const el = q('[data-test="' + n + '"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    const rows = () => qa('[data-test="stats-month-table"] tbody tr').map((tr) => [...tr.children].map((td) => flat(td.textContent)).join('|'))
    return {
      theme: document.documentElement.dataset.theme,
      activeNav: q('nav.rail [data-nav][aria-current="page"]')?.getAttribute('data-nav') ?? null,
      sidebar: !!q('[data-test="workspace-sidebar"]'),
      inCenter: !!panel && panel.parentElement === q('main.center'),
      panel: !!panel,
      visibleOnly: panel?.dataset.visibleOnly ?? null,
      total: text('[data-test="stats-total"]'),
      overviewLabel: overview?.querySelector('.summary .eyebrow')?.textContent.trim() ?? null,
      overviewHint: overview?.querySelector('.summary .hint') ? flat(overview.querySelector('.summary .hint').textContent) : null,
      overviewRange: text('[data-test="stats-overview-range"]'),
      monthTitle: text('[data-test="stats-month-title"]'),
      monthTag: tag('stats-month'),
      monthNote: q('[data-test="stats-month"] .note') ? flat(q('[data-test="stats-month"] .note').textContent) : null,
      headNote: q('.stats-panel .head-note') ? flat(q('.stats-panel .head-note').textContent) : null,
      roleTitle: h2('stats-role'),
      branchTitle: h2('stats-branch'),
      range: text('[data-test="stats-range"]'),
      lockedBanner: text('[data-test="stats-locked-banner"]'),
      hiddenHint: text('[data-test="stats-hidden-hint"]'),
      scope: text('[data-test="stats-scope"]'),
      empty: text('[data-test="stats-empty"]'),
      error: text('[data-test="stats-error"]'),
      loading: text('[data-test="stats-loading"]'),
      monthRows: rows(),
      roleItems: qa('[data-test="stats-role-list"] li').map((li) => flat(li.textContent)),
      branchItems: qa('[data-test="stats-branch-list"] li').map((li) => flat(li.textContent)),
      barWidths: qa('[data-test="stats-branch-list"] .bar-fill').map((el) => el.style.width),
      monthCanvas: canvasInfo('[data-test="stats-month-canvas"]'),
      roleCanvas: canvasInfo('[data-test="stats-role-canvas"]'),
      canvasCount: qa('canvas').length,
      charts: !!q('[data-test="stats-charts"]'),
      ariaMonth: q('[data-test="stats-month-canvas"]')?.getAttribute('aria-label') ?? null,
      ariaRole: q('[data-test="stats-role-canvas"]')?.getAttribute('aria-label') ?? null,
      detailsOpen: q('[data-test="stats-month-table"]')?.open ?? null,
      emptyRect: rect('stats-empty'),
      text: panel?.innerText ? flat(panel.innerText) : null,
      htmlHash: panel ? hash(panel.outerHTML) : null,
      htmlLen: panel ? panel.outerHTML.length : 0,
      overflow: (() => {
        const p = q('.stats-panel')
        return {
          innerWidth, innerHeight,
          docScrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
          panelClientWidth: p?.clientWidth ?? null,
          panelScrollWidth: p?.scrollWidth ?? null,
          panelClientHeight: p?.clientHeight ?? null,
          panelScrollHeight: p?.scrollHeight ?? null
        }
      })()
    }
  })()`)
}

async function boot(cdp, width, height) {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(HELPERS)
  await wait(cdp, `__qa('nav.rail [data-nav]').length === 6`, 'APP_READY_SIX_NAV', 20000)
}

async function wait(cdp, expression, name, ms = 8000) {
  ok(await cdp.waitFor(expression, ms), name)
}

async function click(cdp, expression, name) {
  const done = await cdp.evaluate(`(() => { const el = ${expression}; if (!el) return false; el.click(); return true })()`)
  ok(done, name)
}

/** 等两张 canvas 的 dataURL 哈希连续稳定，避免把 180ms 动画中的帧当成成品。 */
async function settle(cdp) {
  let prev = ''
  let quiet = 0
  for (let i = 0; i < 45; i += 1) {
    const cur = await cdp.evaluate(`__sig('[data-test="stats-month-canvas"]') + '|' + __sig('[data-test="stats-role-canvas"]')`)
    if (cur !== '|' && cur === prev) { quiet += 1; if (quiet >= 2) return true } else { quiet = 0 }
    prev = cur
    await sleep(120)
  }
  return false
}

/** 把视口高度撑到能整页装下统计面板，返回实际布局；用于「全页」证据图。 */
async function fitViewport(cdp, width, minHeight) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: minHeight, deviceScaleFactor: 1, mobile: false })
  await sleep(250)
  const need = await cdp.evaluate(`(() => { const p = __q('.stats-panel'); if (!p) return null; return Math.ceil(p.getBoundingClientRect().top + p.scrollHeight + 2) })()`)
  const height = Math.max(minHeight, Math.min(need ?? minHeight, 2800))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await sleep(450)
  return cdp.evaluate(`(() => { const p = __q('.stats-panel'); if (!p) return null; return { width: innerWidth, height: innerHeight, panelTop: Math.round(p.getBoundingClientRect().top), clientHeight: p.clientHeight, scrollHeight: p.scrollHeight, fits: p.scrollHeight <= p.clientHeight + 1 } })()`)
}

/** 截真实页面并自动选一个能压进 100KB 的质量档；证据图内容就是当前 Electron 视口。 */
async function shot(cdp, name) {
  let last = 0
  for (const quality of [84, 80, 76, 72, 68, 64, 60, 56, 52, 48, 44, 40]) {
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

async function noLeak(cdp, tokens, name) {
  const found = await cdp.evaluate(`(() => {
    const all = [document.documentElement.outerHTML, document.title, ...[...document.querySelectorAll('input,textarea')].map((el) => el.value)].join('\\n')
    return ${J(tokens)}.filter((token) => all.includes(token))
  })()`)
  eq(found, [], name)
}

/** 走真实设置面板切主题，等两张 canvas 都重新上色（哈希变化）再继续。 */
async function switchTheme(cdp, key, oldMonthSig, oldRoleSig, name) {
  await click(cdp, `__q('.rail [title="设置"]')`, `${name}_OPEN_SETTINGS`)
  await wait(cdp, `!!__t('theme-${key}')`, `${name}_THEME_OPTIONS`, 5000)
  await click(cdp, `__t('theme-${key}')`, `${name}_CLICK_${key}`)
  await wait(cdp, `document.documentElement.dataset.theme === ${J(key)}`, `${name}_THEME_APPLIED`, 4000)
  await click(cdp, `__q('[data-test="settings-sheet"] .x')`, `${name}_CLOSE_SETTINGS`)
  await wait(cdp, `!__t('settings-sheet')`, `${name}_SETTINGS_CLOSED`, 4000)
  await wait(cdp, `__sig('[data-test="stats-month-canvas"]') !== ${J(oldMonthSig)} && __sig('[data-test="stats-role-canvas"]') !== ${J(oldRoleSig)}`, `${name}_BOTH_CANVASES_RECOLORED`, 6000)
}

module.exports = { ASSETS, MAX_SHOT, J, state, ok, eq, readStats, boot, wait, click, settle, fitViewport, shot, noLeak, switchTheme }
