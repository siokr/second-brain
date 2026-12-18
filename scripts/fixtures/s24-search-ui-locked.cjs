'use strict'
/*
 * S24C 锁定态语义检索：真 Vault 加密分支里放一条与查询高度相关的「绝密抽卡记录」，
 * 公开分支放 2 条普通记录。保险库锁着时：
 *  - 语义命中只来自公开条目；敏感标题/正文/字段一个字都不进 DOM 或 bridge 结果；
 *  - complete=false → 顶部保留「这份结果不完整。」警示条，只给布尔、不报缺口数量（D51）；
 *  - 一个几乎只有敏感条目才对得上的问题 → 0 命中，但仍明确说「没有找到语义相近的条目。」+ 缺口提示。
 */
const { ROOT, J, ok, eq, sleep, state, boot, wait, click, fill, openSearch, readSearch, noLeak } = require('./s24-search-ui-kit.cjs')
const { seedLocked, SECRET_TOKENS, PW } = require('./s24-search-ui-seed.cjs')

const SUFFIX = '但有内容因保险库锁定或读不出来没有搜到，解锁后重试。'

async function runLocked(withElectronFixture, modelCache) {
  await withElectronFixture({
    root: ROOT,
    label: 's24-search-ui-locked',
    seed: seedLocked,
    env: () => ({ SECOND_BRAIN_MODEL_CACHE: modelCache })
  }, async (cdp) => {
    await boot(cdp, 1200, 780)
    await wait(cdp, `__q('.topmeta .lock')?.textContent.includes('已锁定')`, 'LOCKED_TOP_META_SAYS_LOCKED', 10000)
    const lockText = await cdp.evaluate(`__q('.topmeta .lock')?.textContent ?? ''`)
    ok(lockText.includes('已锁定'), `LOCKED_TOP_META_SAYS_LOCKED: ${lockText}`)
    await openSearch(cdp)
    await click(cdp, `__t('search-mode-semantic')`, 'LOCKED_SWITCH_TO_SEMANTIC')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true' && !!__t('search-model-note')`, 'LOCKED_SEMANTIC_UI', 3000)

    /* ① 公开的「周末去公园散步」仍可被语义命中；敏感抽卡条目绝不出现 */
    await fill(cdp, '[data-test="search-query"]', '周末放松心情', 'LOCKED_FILL_QUERY')
    await click(cdp, `__t('search-submit')`, 'LOCKED_SUBMIT')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length > 0`, 'LOCKED_SEMANTIC_RESULT', 40000)
    const r = await readSearch(cdp)
    eq(r.filterNote, null, 'NO_FILTER_NOTE_WITHOUT_FILTERS')
    eq(r.result.mode, 'semantic', 'LOCKED_RESULT_MODE')
    ok(r.result.warn?.includes('这份结果不完整。'), `LOCKED_WARN_BOX_VISIBLE: ${r.result.warn}`)
    ok(r.result.warn?.includes('解锁后重试'), `LOCKED_WARN_UNLOCK_HINT: ${r.result.warn}`)
    eq(r.result.okText, null, 'LOCKED_INCOMPLETE_HAS_NO_OK_TEXT')
    eq(r.result.stats, '比较了 2 条', 'LOCKED_SCANNED_ONLY_READABLE_PUBLIC')
    eq(r.hitCount, 1, 'LOCKED_ONLY_ONE_PUBLIC_HIT')
    eq(r.result.hits[0].title, '周末去公园散步', 'LOCKED_HIT_IS_PUBLIC')
    eq(r.result.hits[0].match, 'semantic', 'LOCKED_HIT_DATA_MATCH')
    eq(r.result.hits[0].badge, '语义', 'LOCKED_HIT_BADGE')
    ok(/^相似度 \d+%$/.test(r.result.hits[0].meta), `LOCKED_HIT_SIMILARITY: ${r.result.hits[0].meta}`)

    const bridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: '周末放松心情', mode: 'semantic' })})`)
    eq(bridge.ok, true, 'LOCKED_BRIDGE_OK')
    eq(bridge.complete, false, 'LOCKED_BRIDGE_COMPLETE_FALSE')
    eq(bridge.hits.length, 1, 'LOCKED_BRIDGE_ONE_PUBLIC_HIT')
    eq(bridge.hits[0].title, '周末去公园散步', 'LOCKED_BRIDGE_HIT_IS_PUBLIC')
    ok(bridge.message.startsWith('找到 1 条') && bridge.message.includes(SUFFIX), `LOCKED_BRIDGE_MESSAGE: ${bridge.message}`)
    ok(!JSON.stringify(bridge).includes(SECRET_TOKENS[0]), 'LOCKED_BRIDGE_NO_SECRET_TITLE')
    /* D51：警示条里只允许出现真实命中数 1，不能带出隐藏条目数 / 分支数 */
    const stripped = r.result.warn.replace(/找到 \d+ 条/g, '找到 N 条')
    ok(!/\d/.test(stripped), `LOCKED_WARN_NO_EXTRA_NUMBERS: ${r.result.warn}`)
    await noLeak(cdp, SECRET_TOKENS, 'LOCKED_NO_SECRET_IN_DOM_OR_INPUTS')

    /* ② 一个几乎只有敏感内容才答得上的问题：0 命中，但明确说明没找到 + 有内容没搜到 */
    await fill(cdp, '[data-test="search-query"]', '游戏抽人物一直不出想要的角色', 'LOCKED_FILL_SECRET_QUERY')
    await click(cdp, `__t('search-submit')`, 'LOCKED_SUBMIT_SECRET_QUERY')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length === 0 && !!__t('search-empty')`, 'LOCKED_SECRET_QUERY_NO_HIT', 25000)
    const none = await readSearch(cdp)
    eq(none.hitCount, 0, 'LOCKED_SENSITIVE_QUERY_HAS_NO_VISIBLE_HIT')
    eq(none.result.empty, '没有找到语义相近的条目。', 'LOCKED_NO_HIT_EMPTY_TEXT')
    eq(none.result.okText, null, 'LOCKED_NO_HIT_NO_OK_TEXT')
    eq(none.result.stats, '比较了 2 条', 'LOCKED_NO_HIT_SCANNED_PUBLIC')
    ok(none.result.warn?.includes('这份结果不完整。') && none.result.warn.includes('解锁后重试'), `LOCKED_NO_HIT_WARN: ${none.result.warn}`)
    ok(none.result.warn?.includes('没有找到语义相近的条目。'), `LOCKED_NO_HIT_MESSAGE: ${none.result.warn}`)
    const bridge2 = await cdp.evaluate(`window.bridge.searchRun(${J({ query: '游戏抽人物一直不出想要的角色', mode: 'semantic' })})`)
    eq(bridge2.ok, true, 'LOCKED_SECRET_QUERY_BRIDGE_OK')
    eq(bridge2.hits.length, 0, 'LOCKED_SECRET_QUERY_BRIDGE_NO_HITS')
    eq(bridge2.complete, false, 'LOCKED_SECRET_QUERY_BRIDGE_COMPLETE_FALSE')
    eq(bridge2.message, `没有找到语义相近的条目。${SUFFIX}`, 'LOCKED_SECRET_QUERY_BRIDGE_MESSAGE')
    await noLeak(cdp, SECRET_TOKENS, 'LOCKED_NO_HIT_NO_SECRET_IN_DOM_OR_INPUTS')

    // 走实际保险库面板解锁，再用相同查询复查命中与重锁后的清理。
    const openVault = () => click(cdp, `__q('[data-nav="vault"]')`, 'OPEN_VAULT')
    const repeatQuery = async () => {
      await openSearch(cdp)
      await click(cdp, `__t('search-mode-semantic')`, 'REPEAT_SEMANTIC')
      await fill(cdp, '[data-test="search-query"]', '游戏抽人物一直不出想要的角色', 'REPEAT_QUERY')
      await click(cdp, `__t('search-submit')`, 'REPEAT_SUBMIT')
      await wait(cdp, `!!__t('search-result') && !__t('search-submit').disabled`, 'REPEAT_DONE', 25000)
      return readSearch(cdp)
    }
    await openVault()
    await wait(cdp, `!!__q('.vault input[autocomplete="current-password"]')`, 'VAULT_PASSWORD')
    await fill(cdp, '.vault input[autocomplete="current-password"]', PW, 'FILL_DEMO_PASSWORD')
    await click(cdp, `__q('.vault .btn-primary')`, 'UNLOCK')
    await wait(cdp, `!!__q('.vault .btn-danger')`, 'VAULT_UNLOCKED', 10000)
    const unlocked = await repeatQuery()
    ok(unlocked.result.hits[0]?.title === SECRET_TOKENS[0] && unlocked.result.stats === '比较了 3 条',
      'UNLOCKED_SECRET_HIT')
    await openVault()
    await wait(cdp, `!!__q('.vault .btn-danger')`, 'VAULT_LOCK_BUTTON')
    await click(cdp, `__q('.vault .btn-danger')`, 'RELOCK')
    await wait(cdp, `!!__q('.vault input[autocomplete="current-password"]')`, 'VAULT_RELOCKED', 10000)
    const relocked = await repeatQuery()
    ok(relocked.hitCount === 0 && relocked.result.stats === '比较了 2 条', 'RELOCKED_NO_SECRET_HIT')
    await noLeak(cdp, SECRET_TOKENS, 'RELOCKED_NO_SECRET_IN_DOM_OR_INPUTS')

    state.locked = {
      lockText: lockText.replace(/\s+/g, ' ').trim(),
      hit: r.result.hits[0].title,
      warn: r.result.warn,
      stats: r.result.stats,
      secretQueryHits: none.hitCount,
      secretQueryEmpty: none.result.empty
    }
    eq(cdp.consoleErrors, [], `LOCKED_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })
}

module.exports = { runLocked }
