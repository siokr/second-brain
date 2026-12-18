'use strict'
/*
 * S23D 另三轮真实 Electron：
 *   one   同一批可见数据 + 仅 1 条敏感锁定：面板文本、DOM 哈希、canvas 哈希/像素数
 *         都必须与主库（3 条敏感）的初始锁定态完全一致 → 不能从界面推算隐藏数量；
 *   empty 从未设主密码的空库：显示「还没有条目」、无 canvas；
 *   only  锁定时只有敏感条目：显示「当前没有可见条目」+ 隐藏提示、无 canvas。
 */
const { join } = require('node:path')
const { SECRETS, ONLY_SECRETS, seedLibrary, seedHiddenOnly } = require('./s23d-stats-seed.cjs')
const { state, J, ok, eq, readStats, boot, wait, click, settle, shot, noLeak } = require('./s23d-stats-ui-kit.cjs')
const ROOT = join(__dirname, '..', '..')

async function runExtra(withElectronFixture) {
  const lockedRef = state.lockedRef
  ok(lockedRef !== null, 'MAIN_LOCKED_BASELINE_PRESENT')

  await withElectronFixture({ root: ROOT, label: 's23d-stats-ui-one', seed: ({ userData }) => seedLibrary(userData, 1) }, async (cdp) => {
    await boot(cdp, 1280, 900)
    await click(cdp, `__q('[data-nav="stats"]')`, 'CLICK_STATS_NAV_ONE')
    await wait(cdp, `__t('stats-panel')?.dataset.visibleOnly === 'true' && __t('stats-total')?.textContent.trim() === '5' && !!__t('stats-hidden-hint') && !!__t('stats-month-canvas')`, 'ONE_SENSITIVE_LOCKED_LOADED', 12000)
    ok(await settle(cdp), 'ONE_SENSITIVE_CHARTS_STABLE')
    const one = await readStats(cdp)
    eq(one.total, lockedRef.total, 'ONE_VS_MANY_TOTAL_IDENTICAL')
    eq(one.overviewLabel, lockedRef.overviewLabel, 'ONE_VS_MANY_OVERVIEW_LABEL_IDENTICAL')
    eq(one.monthTitle, lockedRef.monthTitle, 'ONE_VS_MANY_MONTH_TITLE_IDENTICAL')
    eq(one.range, lockedRef.range, 'ONE_VS_MANY_RANGE_IDENTICAL')
    eq(one.monthRows, lockedRef.monthRows, 'ONE_VS_MANY_MONTH_ROWS_IDENTICAL')
    eq(one.roleItems, lockedRef.roleItems, 'ONE_VS_MANY_ROLE_ITEMS_IDENTICAL')
    eq(one.branchItems, lockedRef.branchItems, 'ONE_VS_MANY_BRANCH_ITEMS_IDENTICAL')
    eq(one.barWidths, lockedRef.barWidths, 'ONE_VS_MANY_BAR_WIDTHS_IDENTICAL')
    eq(one.lockedBanner, lockedRef.lockedBanner, 'ONE_VS_MANY_BANNER_IDENTICAL')
    eq(one.hiddenHint, lockedRef.hiddenHint, 'ONE_VS_MANY_HIDDEN_HINT_IDENTICAL')
    eq(one.scope, lockedRef.scope, 'ONE_VS_MANY_SCOPE_IDENTICAL')
    eq(one.text, lockedRef.text, 'ONE_VS_MANY_PANEL_TEXT_IDENTICAL')
    eq(one.htmlLen, lockedRef.htmlLen, 'ONE_VS_MANY_PANEL_DOM_LENGTH_IDENTICAL')
    eq(one.htmlHash, lockedRef.htmlHash, 'ONE_VS_MANY_PANEL_DOM_HASH_IDENTICAL')
    eq(one.monthCanvas?.urlHash, lockedRef.monthCanvas?.urlHash, 'ONE_VS_MANY_MONTH_CANVAS_HASH_IDENTICAL')
    eq(one.roleCanvas?.urlHash, lockedRef.roleCanvas?.urlHash, 'ONE_VS_MANY_ROLE_CANVAS_HASH_IDENTICAL')
    eq(one.monthCanvas?.painted, lockedRef.monthCanvas?.painted, 'ONE_VS_MANY_MONTH_PIXELS_IDENTICAL')
    await noLeak(cdp, SECRETS, 'ONE_SENSITIVE_NO_SECRET_IN_DOM')
    eq(cdp.consoleErrors, [], `ONE_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })

  await withElectronFixture({ root: ROOT, label: 's23d-stats-ui-empty', seed: async () => {} }, async (cdp) => {
    await boot(cdp, 1200, 760)
    await click(cdp, `__q('[data-nav="stats"]')`, 'CLICK_STATS_NAV_EMPTY')
    await wait(cdp, `!!__t('stats-empty') && !__t('stats-loading')`, 'EMPTY_STATS_LOADED', 12000)
    const empty = await readStats(cdp)
    eq(empty.visibleOnly, 'true', 'EMPTY_CONSERVATIVE_VISIBLE_ONLY_ATTR')
    ok(empty.empty?.includes('还没有条目'), `EMPTY_HAS_NO_ENTRIES_COPY: ${empty.empty}`)
    ok(!empty.empty?.includes('当前没有可见条目'), 'EMPTY_NOT_VISIBLE_EMPTY_COPY')
    ok(empty.empty?.includes('新增或导入第一条记忆后'), 'EMPTY_EXPLAINS_NEXT_STEP')
    ok(empty.lockedBanner?.includes('当前为可见口径'), `EMPTY_UNLOCKED_VAULT_BANNER: ${empty.lockedBanner}`)
    eq(empty.hiddenHint, null, 'EMPTY_NO_HIDDEN_HINT')
    eq(empty.total, null, 'EMPTY_NO_TOTAL_NUMBER')
    eq(empty.monthTitle, '可见条目按录入月分布', 'EMPTY_MONTH_TITLE_FOLLOWS_VISIBLE_ONLY')
    eq(empty.canvasCount, 0, 'EMPTY_NO_CANVAS')
    eq(empty.charts, false, 'EMPTY_NO_CHARTS')
    eq(empty.error, null, 'EMPTY_NO_ERROR')
    ok(empty.emptyRect && empty.emptyRect.w > 300 && empty.emptyRect.h > 100, `EMPTY_STATE_VISIBLE_BOX: ${J(empty.emptyRect)}`)
    await shot(cdp, 's23d-stats-empty.jpg')
    eq(cdp.consoleErrors, [], `EMPTY_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })

  await withElectronFixture({ root: ROOT, label: 's23d-stats-ui-only', seed: ({ userData }) => seedHiddenOnly(userData) }, async (cdp) => {
    await boot(cdp, 1200, 760)
    await click(cdp, `__q('[data-nav="stats"]')`, 'CLICK_STATS_NAV_ONLY_HIDDEN')
    await wait(cdp, `!!__t('stats-empty') && __t('stats-panel')?.dataset.visibleOnly === 'true' && !__t('stats-loading')`, 'HIDDEN_EMPTY_STATS_LOADED', 12000)
    const hidden = await readStats(cdp)
    eq(hidden.visibleOnly, 'true', 'HIDDEN_EMPTY_VISIBLE_ONLY_ATTR')
    ok(hidden.empty?.includes('当前没有可见条目'), `HIDDEN_EMPTY_VISIBLE_COPY: ${hidden.empty}`)
    ok(hidden.empty?.includes('不能据此判断全库有没有内容'), 'HIDDEN_EMPTY_NO_FULL_DB_CLAIM')
    ok(hidden.empty?.includes('解锁后查看完整统计'), 'HIDDEN_EMPTY_UNLOCK_HINT')
    ok(hidden.lockedBanner?.includes('保险库已锁定'), 'HIDDEN_EMPTY_BANNER_LOCKED')
    ok(hidden.lockedBanner?.includes('不代表全库总数'), 'HIDDEN_EMPTY_BANNER_NOT_FULL')
    eq(hidden.hiddenHint, '有锁定内容未显示，解锁后查看。', 'HIDDEN_EMPTY_HIDDEN_HINT')
    ok(hidden.hiddenHint !== null && !/\d/.test(hidden.hiddenHint), 'HIDDEN_EMPTY_HINT_NO_DIGITS')
    eq(hidden.monthTitle, '可见条目按录入月分布', 'HIDDEN_EMPTY_MONTH_TITLE')
    eq(hidden.total, null, 'HIDDEN_EMPTY_NO_VISIBLE_TOTAL')
    eq(hidden.canvasCount, 0, 'HIDDEN_EMPTY_NO_CANVAS')
    eq(hidden.charts, false, 'HIDDEN_EMPTY_NO_CHARTS')
    eq(hidden.error, null, 'HIDDEN_EMPTY_NO_ERROR')
    await noLeak(cdp, ONLY_SECRETS, 'HIDDEN_EMPTY_NO_SECRET_IN_DOM')
    await shot(cdp, 's23d-stats-locked-empty.jpg')
    eq(cdp.consoleErrors, [], `HIDDEN_EMPTY_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })
}

module.exports = { runExtra }
