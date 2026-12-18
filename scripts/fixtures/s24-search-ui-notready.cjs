'use strict'
/*
 * S24C「语义索引尚未就绪」真实 Electron 轮：SECOND_BRAIN_MODEL_CACHE 指向 workspace 里
 * 一个普通文件（mkdirSync 必然失败，不会联网下载、不会碰真实 userData/models）。
 * 语义搜索失败时界面必须显示 message + 首次下载约 23MB 的 hint（不能静默/不能假装无结果）；
 * 切换模式要清掉错误；关键词模式不受影响（仍可正常命中）。
 */
const { statSync } = require('node:fs')
const { join } = require('node:path')
const { ROOT, J, ok, eq, sleep, state, boot, wait, click, fill, openSearch, readSearch, readContrast, contrast, shot } = require('./s24-search-ui-kit.cjs')
const { seedNotReady } = require('./s24-search-ui-seed.cjs')

const NOT_READY_MESSAGE = '语义索引尚未就绪：本地嵌入模型还没有加载成功。'

async function runNotReady(withElectronFixture) {
  await withElectronFixture({
    root: ROOT,
    label: 's24-search-ui-notready',
    seed: seedNotReady,
    env: ({ workspace }) => ({ SECOND_BRAIN_MODEL_CACHE: join(workspace, 'model-cache-is-a-file') })
  }, async (cdp, { workspace }) => {
    await boot(cdp, 1200, 780)
    await openSearch(cdp)
    await click(cdp, `__t('search-mode-semantic')`, 'NOT_READY_SWITCH_TO_SEMANTIC')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true' && !!__t('search-model-note')`, 'NOT_READY_SEMANTIC_UI', 3000)
    await fill(cdp, '[data-test="search-query"]', '周末放松心情', 'NOT_READY_FILL_QUERY')
    await click(cdp, `__t('search-submit')`, 'NOT_READY_SUBMIT')
    await wait(cdp, `!!__t('search-error') && __t('search-error').textContent.includes('语义索引尚未就绪')`, 'NOT_READY_ERROR_SHOWN', 20000)

    const err = await readSearch(cdp)
    eq(err.result, null, 'NOT_READY_NO_STALE_RESULT')
    ok(err.error, 'NOT_READY_ERROR_BOX_PRESENT')
    eq(err.error.role, 'alert', 'NOT_READY_ERROR_ROLE_ALERT')
    ok(err.error.message?.includes('语义索引尚未就绪'), `NOT_READY_MESSAGE: ${err.error.message}`)
    ok(err.error.message?.includes('本地嵌入模型还没有加载成功'), `NOT_READY_MESSAGE_DETAIL: ${err.error.message}`)
    ok(err.error.hint?.includes('首次使用语义检索需要联网下载约 23MB'), `NOT_READY_HINT_DOWNLOAD: ${err.error.hint}`)
    ok(err.error.hint?.includes('之后可离线使用'), `NOT_READY_HINT_OFFLINE: ${err.error.hint}`)
    ok(err.error.text?.includes('语义索引尚未就绪') && err.error.text.includes('23MB'), 'NOT_READY_BOX_CONTAINS_MESSAGE_AND_HINT')
    eq(err.modeSwitch.semantic.pressed, 'true', 'NOT_READY_STILL_SEMANTIC_MODE')
    eq(err.submit.disabled, false, 'NOT_READY_RETRY_ENABLED')
    eq(err.submit.text, '搜索', 'NOT_READY_NOT_STUCK_RUNNING')

    const bridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: '周末放松心情', mode: 'semantic' })})`)
    eq(bridge.ok, false, 'NOT_READY_BRIDGE_NOT_OK')
    eq(bridge.code, 'SEMANTIC_MODEL_UNAVAILABLE', 'NOT_READY_BRIDGE_CODE')
    eq(bridge.message, NOT_READY_MESSAGE, 'NOT_READY_BRIDGE_MESSAGE')
    ok(bridge.hint?.includes('首次使用语义检索需要联网下载约 23MB') && bridge.hint.includes('之后可离线使用'), `NOT_READY_BRIDGE_HINT: ${bridge.hint}`)
    eq(err.error.message, bridge.message, 'NOT_READY_UI_MESSAGE_EQUALS_BRIDGE')
    eq(err.error.hint, bridge.hint, 'NOT_READY_UI_HINT_EQUALS_BRIDGE')
    ok(statSync(join(workspace, 'model-cache-is-a-file')).isFile(), 'NOT_READY_CACHE_PATH_STILL_A_FILE')

    const tone = await readContrast(cdp)
    const errorRatio = contrast(tone.error)
    const hintRatio = contrast(tone.errorHint)
    ok(errorRatio >= 3, `NOT_READY_ERROR_CONTRAST: ${errorRatio.toFixed(2)}`)
    ok(hintRatio >= 4.5, `NOT_READY_HINT_CONTRAST: ${hintRatio.toFixed(2)}`)
    await shot(cdp, 's24-search-not-ready.jpg')

    /* 切换模式：错误清掉，不残留 */
    await click(cdp, `__t('search-mode-keyword')`, 'NOT_READY_SWITCH_TO_KEYWORD')
    await wait(cdp, `__t('search-mode-keyword')?.getAttribute('aria-pressed') === 'true' && !!__t('search-filter-block')`, 'NOT_READY_KEYWORD_MODE', 3000)
    const afterSwitch = await readSearch(cdp)
    eq(afterSwitch.error, null, 'NOT_READY_ERROR_CLEARED_ON_MODE_SWITCH')
    eq(afterSwitch.result, null, 'NOT_READY_SWITCH_HAS_NO_STALE_RESULT')

    /* 关键词模式不受模型影响：仍能正常命中 */
    await fill(cdp, '[data-test="search-query"]', '公园', 'NOT_READY_FILL_KEYWORD')
    await click(cdp, `__t('search-submit')`, 'NOT_READY_SUBMIT_KEYWORD')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'keyword' && __ta('search-result-hit').length === 1`, 'NOT_READY_KEYWORD_RESULT', 8000)
    const kw = await readSearch(cdp)
    eq(kw.result.hits[0].title, '周末去公园散步', 'NOT_READY_KEYWORD_HIT_TITLE')
    eq(kw.result.hits[0].match, 'keyword', 'NOT_READY_KEYWORD_MATCH')
    eq(kw.error, null, 'NOT_READY_KEYWORD_HAS_NO_OLD_ERROR')

    /* 回语义再搜：错误重新显示；再点一次提交仍诚实报错 */
    await click(cdp, `__t('search-mode-semantic')`, 'NOT_READY_SWITCH_TO_SEMANTIC_AGAIN')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true'`, 'NOT_READY_SEMANTIC_AGAIN', 3000)
    eq((await readSearch(cdp)).error, null, 'NOT_READY_ERROR_STAYS_CLEARED_AFTER_SWITCH_BACK')
    await fill(cdp, '[data-test="search-query"]', '周末放松心情', 'NOT_READY_FILL_QUERY_AGAIN')
    await click(cdp, `__t('search-submit')`, 'NOT_READY_SUBMIT_AGAIN')
    await wait(cdp, `!!__t('search-error') && __t('search-error').textContent.includes('语义索引尚未就绪')`, 'NOT_READY_ERROR_AGAIN', 20000)
    await sleep(300)
    await wait(cdp, `!__t('search-submit').disabled && __t('search-error')?.textContent.includes('语义索引尚未就绪')`, 'NOT_READY_RETRY_STILL_ERROR', 15000)
    const again = await readSearch(cdp)
    eq(again.result, null, 'NOT_READY_RETRY_NO_STALE_RESULT')
    eq(again.error.message, NOT_READY_MESSAGE, 'NOT_READY_RETRY_SAME_MESSAGE')
    eq(again.error.hint, bridge.hint, 'NOT_READY_RETRY_SAME_HINT')

    state.notReady = {
      message: err.error.message,
      hint: err.error.hint,
      errorContrast: Number(errorRatio.toFixed(2)),
      hintContrast: Number(hintRatio.toFixed(2)),
      keywordStillWorks: kw.result.hits[0].title
    }
    eq(cdp.consoleErrors, [], `NOT_READY_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })
}

module.exports = { runNotReady }
