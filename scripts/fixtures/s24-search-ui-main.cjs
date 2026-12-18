'use strict'
/*
 * S24C 主库（6 条公开条目，无保险库）的真实 Electron 流程：
 * 默认关键词 → 关键词命中（命中：标题 · 正文）→ 加字段筛选并清空查询（仅筛选仍可搜）
 * → 切语义（字段筛选块隐藏、模型说明、空查询禁用）→ 语义改写问题命中（关键词同句 0 命中）
 * → 多命中按相似度排序 → 模式来回切换（筛选状态保留、旧结果/旧报错清掉）
 * → 纸白语义截图 → 走设置切中性暗色（语义结果仍可读）→ 暗色截图 → 切回纸白
 * → 760px 窄窗（无横向溢出）→ 语义无关问题无结果 → 点语义命中打开编辑器。
 * 每一条期望都来自独立人工核对表（seed 顶部 / 探测过的真实嵌入相似度），不从被测实现反推。
 */
const { ROOT, J, ok, eq, state, boot, wait, click, fill, openSearch, submitAndReadLabel, readSearch, readContrast, contrast, shot, switchTheme, setViewport, assertBridgeSemantic, assertUiMatchesBridge } = require('./s24-search-ui-kit.cjs')
const { PUBLIC_ENTRIES, seedMain } = require('./s24-search-ui-seed.cjs')

const Q_KEYWORD = '番茄'
const Q_SEMANTIC_A = '游戏抽人物一直不出想要的角色'
const Q_SEMANTIC_B = '周末放松心情'
const Q_SEMANTIC_NONE = '量子力学的波函数坍缩'

async function runMain(withElectronFixture, modelCache) {
  await withElectronFixture({
    root: ROOT,
    label: 's24-search-ui-main',
    seed: seedMain,
    env: () => ({ SECOND_BRAIN_MODEL_CACHE: modelCache })
  }, async (cdp) => {
    await boot(cdp, 1200, 780)
    await openSearch(cdp)

    /* ① 默认：关键词模式，旧文案与旧行为在 */
    const initial = await readSearch(cdp)
    eq(initial.modeSwitch.present, true, 'MODE_SWITCH_PRESENT')
    eq(initial.modeSwitch.role, 'group', 'MODE_SWITCH_ROLE_GROUP')
    eq(initial.modeSwitch.ariaLabel, '搜索模式', 'MODE_SWITCH_ARIA_LABEL')
    eq([initial.modeSwitch.keyword.pressed, initial.modeSwitch.semantic.pressed], ['true', 'false'], 'MODE_DEFAULT_KEYWORD')
    eq([initial.modeSwitch.keyword.text, initial.modeSwitch.semantic.text], ['关键词', '语义'], 'MODE_BUTTON_LABELS')
    eq(initial.label, '关键词（标题 / 正文 / 字段值）', 'KEYWORD_LABEL')
    eq(initial.placeholder, '输入关键词…', 'KEYWORD_PLACEHOLDER')
    eq(initial.filterBlock, true, 'KEYWORD_FILTER_BLOCK_VISIBLE')
    eq(initial.modelNote, null, 'KEYWORD_NO_MODEL_NOTE')
    eq(initial.filterNote, null, 'KEYWORD_NO_SEMANTIC_FILTER_NOTE')
    eq(initial.submit.disabled, true, 'KEYWORD_EMPTY_QUERY_AND_FILTERS_DISABLES_SUBMIT')
    eq(initial.result, null, 'NO_RESULT_BEFORE_SEARCH')
    eq(initial.error, null, 'NO_ERROR_BEFORE_SEARCH')

    /* ② 关键词搜索「番茄」：命中番茄炒蛋，显示 命中：标题 · 正文 + 关键词 badge */
    await fill(cdp, '[data-test="search-query"]', Q_KEYWORD, 'FILL_KEYWORD_QUERY')
    await wait(cdp, `__t('search-submit') && !__t('search-submit').disabled`, 'KEYWORD_SUBMIT_ENABLED', 3000)
    /* 旧体验保留：在输入框里按 Enter 也要触发搜索（不点按钮） */
    const entered = await cdp.evaluate(`(() => { const el = __t('search-query'); if (!el) return false; el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true })); return true })()`)
    ok(entered, 'KEYWORD_ENTER_DISPATCHED')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'keyword' && __ta('search-result-hit').length === 1 && !!__t('search-result-message')`, 'KEYWORD_RESULT_SHOWN_VIA_ENTER', 8000)
    const kw = await readSearch(cdp)
    eq(kw.result.mode, 'keyword', 'KEYWORD_RESULT_MODE')
    eq(kw.result.okText, '找到 1 条。', 'KEYWORD_RESULT_MESSAGE')
    eq(kw.result.stats, `搜索了 ${PUBLIC_ENTRIES.length} 条`, 'KEYWORD_SCANNED')
    eq(kw.result.warn, null, 'KEYWORD_COMPLETE_NO_WARN')
    eq(kw.hitCount, 1, 'KEYWORD_ONE_HIT')
    const kwHit = kw.result.hits[0]
    eq(kwHit.title, '做了一道番茄炒蛋当晚饭', 'KEYWORD_HIT_TITLE')
    eq(kwHit.match, 'keyword', 'KEYWORD_HIT_DATA_MATCH')
    eq(kwHit.metaMatch, 'keyword', 'KEYWORD_HIT_META_MATCH')
    eq(kwHit.badge, '关键词', 'KEYWORD_HIT_BADGE')
    ok(kwHit.meta.startsWith('命中：') && kwHit.meta.includes('标题') && kwHit.meta.includes('正文'), `KEYWORD_HIT_META: ${kwHit.meta}`)
    ok(!kwHit.meta.includes('相似度'), 'KEYWORD_HIT_META_HAS_NO_SIMILARITY')
    const kwBridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: Q_KEYWORD })})`)
    eq(kwBridge.ok, true, 'KEYWORD_BRIDGE_OK')
    eq(kwBridge.hits.length, 1, 'KEYWORD_BRIDGE_ONE_HIT')
    eq(kwBridge.hits[0].entryId, kwHit.entryId, 'KEYWORD_UI_ENTRY_EQUALS_BRIDGE')
    eq(kwBridge.hits[0].match, 'keyword', 'KEYWORD_BRIDGE_MATCH')
    ok(kwBridge.hits[0].matchedIn.includes('title') && kwBridge.hits[0].matchedIn.includes('body'), `KEYWORD_BRIDGE_MATCHED_IN: ${kwBridge.hits[0].matchedIn}`)
    await shot(cdp, 's24-search-keyword.jpg')

    /* ③ 字段筛选：加一条 pulls = 120，清空查询后仍可提交（canSearch 的老口径不变） */
    await fill(cdp, '.search .key-input', 'pulls', 'FILL_FILTER_KEY')
    await fill(cdp, '.search .val-input', '120', 'FILL_FILTER_VALUE')
    await click(cdp, `__q('.search .add-btn')`, 'ADD_FILTER')
    await wait(cdp, `__ta('search-filter-chip').length === 1`, 'FILTER_CHIP_SHOWN', 3000)
    await fill(cdp, '[data-test="search-query"]', '', 'CLEAR_QUERY_WITH_FILTER')
    await wait(cdp, `__t('search-submit') && !__t('search-submit').disabled`, 'FILTER_ONLY_SUBMIT_ENABLED', 3000)
    const withFilter = await readSearch(cdp)
    ok(withFilter.filterChips.length === 1 && withFilter.filterChips[0].includes('pulls eq 120'), `FILTER_CHIP_TEXT: ${withFilter.filterChips}`)

    /* ④ 切到语义：查询区文案/说明换掉；字段筛选块隐藏（状态保留）；空查询禁用提交；旧结果清掉 */
    await click(cdp, `__t('search-mode-semantic')`, 'SWITCH_TO_SEMANTIC')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true'`, 'SEMANTIC_PRESSED', 3000)
    const sem = await readSearch(cdp)
    eq(sem.modeSwitch.keyword.pressed, 'false', 'KEYWORD_UNPRESSED')
    eq(sem.label, '语义描述', 'SEMANTIC_LABEL')
    eq(sem.placeholder, '用一句话描述你想找的内容…', 'SEMANTIC_PLACEHOLDER')
    ok(sem.modelNote?.includes('首次联网下载约 23 MB') && sem.modelNote.includes('离线可用') && sem.modelNote.includes('不上传') && sem.modelNote.includes('本机'), `SEMANTIC_MODEL_NOTE: ${sem.modelNote}`)
    ok(await cdp.evaluate(`getComputedStyle(__t('search-model-note')).borderTopWidth === '0px'`), 'MODEL_NOTE_NO_FRAME')
    eq(sem.filterBlock, false, 'SEMANTIC_HIDES_FILTER_BLOCK')
    eq(sem.filterChips.length, 0, 'SEMANTIC_HIDES_FILTER_CHIPS')
    ok(sem.filterNote?.includes('已保留的字段筛选仅用于关键词搜索'), `SEMANTIC_FILTER_NOTE: ${sem.filterNote}`)
    eq(sem.submit.disabled, true, 'SEMANTIC_EMPTY_QUERY_DISABLED_EVEN_WITH_STORED_FILTERS')
    eq(sem.result, null, 'MODE_SWITCH_CLEARS_KEYWORD_RESULT')
    eq(sem.error, null, 'MODE_SWITCH_CLEARS_ERROR')

    /* ⑤ 语义改写问题：关键词同句 0 命中，语义命中抽卡条目；首次加载显示「正在语义检索…」 */
    await fill(cdp, '[data-test="search-query"]', Q_SEMANTIC_A, 'FILL_SEMANTIC_A')
    await wait(cdp, `__t('search-submit') && !__t('search-submit').disabled`, 'SEMANTIC_SUBMIT_ENABLED', 3000)
    const loadingLabel = await submitAndReadLabel(cdp, 'SEMANTIC_A')
    ok(loadingLabel.includes('正在语义检索'), `SEMANTIC_LOADING_LABEL: ${loadingLabel}`)
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length > 0`, 'SEMANTIC_RESULT_A', 40000)
    const semA = await readSearch(cdp)
    const semABridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: Q_SEMANTIC_A, mode: 'semantic' })})`)
    assertBridgeSemantic(semABridge, 'SEMANTIC_A', PUBLIC_ENTRIES.length)
    eq(semABridge.hits[0].title, '今天抽卡运气很差', 'SEMANTIC_A_TOP_HIT')
    assertUiMatchesBridge(semA, semABridge, 'SEMANTIC_A')
    const kwSame = await cdp.evaluate(`window.bridge.searchRun(${J({ query: Q_SEMANTIC_A, mode: 'keyword' })})`)
    eq(kwSame.ok, true, 'SAME_QUESTION_KEYWORD_OK')
    eq(kwSame.hits.length, 0, 'SAME_QUESTION_HAS_NO_KEYWORD_HIT')
    eq(kwSame.message, '找到 0 条。', 'SAME_QUESTION_KEYWORD_MESSAGE')

    /* ⑥ 多命中：按相似度降序（界面顺序 == bridge 顺序），一行一行都有「语义」+ 相似度 */
    await fill(cdp, '[data-test="search-query"]', Q_SEMANTIC_B, 'FILL_SEMANTIC_B')
    await click(cdp, `__t('search-submit')`, 'SUBMIT_SEMANTIC_B')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length >= 2 && __ta('search-result-hit')[0]?.querySelector('.hit-title')?.textContent.includes('周末去公园散步')`, 'SEMANTIC_RESULT_B', 25000)
    const semB = await readSearch(cdp)
    const semBBridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: Q_SEMANTIC_B, mode: 'semantic' })})`)
    assertBridgeSemantic(semBBridge, 'SEMANTIC_B', PUBLIC_ENTRIES.length)
    ok(semBBridge.hits.length >= 2, `SEMANTIC_B_MULTI_HIT: ${semBBridge.hits.length}`)
    eq(semBBridge.hits[0].title, '周末去公园散步', 'SEMANTIC_B_TOP_HIT')
    assertUiMatchesBridge(semB, semBBridge, 'SEMANTIC_B')
    await shot(cdp, 's24-search-semantic.jpg')

    /* ⑦ 语义 → 关键词：旧结果清掉、筛选块/旧 chip 回来、查询保留；关键词仍能搜出字面命中 */
    await click(cdp, `__t('search-mode-keyword')`, 'SWITCH_BACK_TO_KEYWORD')
    await wait(cdp, `__t('search-mode-keyword')?.getAttribute('aria-pressed') === 'true'`, 'KEYWORD_PRESSED_AGAIN', 3000)
    const backKw = await readSearch(cdp)
    eq(backKw.label, '关键词（标题 / 正文 / 字段值）', 'KEYWORD_LABEL_BACK')
    eq(backKw.placeholder, '输入关键词…', 'KEYWORD_PLACEHOLDER_BACK')
    eq(backKw.filterBlock, true, 'KEYWORD_FILTER_BLOCK_BACK')
    ok(backKw.filterChips.length === 1 && backKw.filterChips[0].includes('pulls eq 120'), `FILTER_STATE_KEPT_ACROSS_MODES: ${backKw.filterChips}`)
    eq(backKw.modelNote, null, 'KEYWORD_MODEL_NOTE_GONE')
    eq(backKw.filterNote, null, 'KEYWORD_FILTER_NOTE_GONE')
    eq(backKw.result, null, 'MODE_SWITCH_CLEARS_SEMANTIC_RESULT')
    eq(backKw.queryValue, Q_SEMANTIC_B, 'QUERY_KEPT_ON_MODE_SWITCH')
    eq(backKw.submit.disabled, false, 'KEYWORD_SUBMIT_ENABLED_AFTER_SWITCH')
    await fill(cdp, '[data-test="search-query"]', '抽卡', 'FILL_KEYWORD_AFTER_SWITCH')
    await click(cdp, `__t('search-submit')`, 'SUBMIT_KEYWORD_AFTER_SWITCH')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'keyword' && __ta('search-result-hit').length === 1`, 'KEYWORD_AFTER_SWITCH_RESULT', 8000)
    const kwAfter = await readSearch(cdp)
    eq(kwAfter.result.hits[0].title, '今天抽卡运气很差', 'KEYWORD_AFTER_SWITCH_HIT_TITLE')
    eq(kwAfter.result.hits[0].match, 'keyword', 'KEYWORD_AFTER_SWITCH_MATCH')
    eq(kwAfter.result.hits[0].badge, '关键词', 'KEYWORD_AFTER_SWITCH_BADGE')
    ok(kwAfter.result.hits[0].meta.startsWith('命中：') && kwAfter.result.hits[0].meta.includes('标题'), `KEYWORD_AFTER_SWITCH_META: ${kwAfter.result.hits[0].meta}`)

    /* ⑧ 再切回语义搜同一多命中问题，为暗色/窄窗做准备 */
    await click(cdp, `__t('search-mode-semantic')`, 'SWITCH_TO_SEMANTIC_AGAIN')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true' && !__t('search-filter-block') && !!__t('search-model-note')`, 'SEMANTIC_AGAIN_UI', 3000)
    await fill(cdp, '[data-test="search-query"]', Q_SEMANTIC_B, 'FILL_SEMANTIC_FOR_DARK')
    await click(cdp, `__t('search-submit')`, 'SUBMIT_SEMANTIC_FOR_DARK')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length >= 2 && __ta('search-result-hit')[0]?.querySelector('.hit-title')?.textContent.includes('周末去公园散步')`, 'SEMANTIC_RESULT_FOR_DARK', 25000)
    const paper = await readSearch(cdp)
    const paperTone = await readContrast(cdp)
    eq(paper.theme, 'paper', 'PAPER_THEME_BEFORE_SWITCH')
    eq(paperTone.theme, 'paper', 'PAPER_TONE_THEME')
    ok(paperTone.title?.visible && paperTone.meta?.visible && paperTone.badge?.visible && paperTone.snippet?.visible, 'PAPER_ALL_TONES_VISIBLE')
    const paperRatios = { title: contrast(paperTone.title), meta: contrast(paperTone.meta), badge: contrast(paperTone.badge), path: contrast(paperTone.path), snippet: contrast(paperTone.snippet) }
    for (const [key, ratio] of Object.entries(paperRatios)) {
      /* 关键文字（标题/来源 badge/相似度/路径/摘要）在两套主题里都达到 WCAG AA 4.5:1 */
      ok(ratio >= 4.5, `PAPER_${key.toUpperCase()}_CONTRAST: ${ratio.toFixed(2)}`)
    }

    /* ⑨ 中性暗色：走真实设置面板切主题；结果仍是语义命中，文字与背景都随主题变且可读 */
    await switchTheme(cdp, 'neutral-dark', 'DARK')
    const dark = await readSearch(cdp)
    eq(dark.theme, 'neutral-dark', 'DARK_THEME_ATTR')
    eq(dark.modeSwitch.semantic.pressed, 'true', 'DARK_STILL_SEMANTIC')
    eq(dark.hitCount, paper.hitCount, 'DARK_HIT_COUNT_UNCHANGED')
    eq(dark.result.hits.map((h) => h.title), paper.result.hits.map((h) => h.title), 'DARK_HIT_TITLES_UNCHANGED')
    eq(dark.result.hits.map((h) => h.meta), paper.result.hits.map((h) => h.meta), 'DARK_HIT_SIMILARITY_UNCHANGED')
    const darkTone = await readContrast(cdp)
    eq(darkTone.theme, 'neutral-dark', 'DARK_TONE_THEME')
    ok(darkTone.title?.visible && darkTone.meta?.visible && darkTone.badge?.visible && darkTone.snippet?.visible, 'DARK_ALL_TONES_VISIBLE')
    ok(J(darkTone.title.bg) !== J(paperTone.title.bg) && J(darkTone.title.fg) !== J(paperTone.title.fg), 'DARK_TONE_ACTUALLY_CHANGED')
    const darkRatios = { title: contrast(darkTone.title), meta: contrast(darkTone.meta), badge: contrast(darkTone.badge), path: contrast(darkTone.path), snippet: contrast(darkTone.snippet) }
    for (const [key, ratio] of Object.entries(darkRatios)) {
      ok(ratio >= 4.5, `DARK_${key.toUpperCase()}_CONTRAST: ${ratio.toFixed(2)}`)
    }
    await shot(cdp, 's24-search-semantic-dark.jpg')

    /* ⑩ 切回纸白，再缩到 760px：侧栏变窄也不能横向溢出 */
    await switchTheme(cdp, 'paper', 'PAPER_BACK')
    const paperBack = await readSearch(cdp)
    eq(paperBack.theme, 'paper', 'PAPER_BACK_THEME')
    eq(paperBack.hitCount, paper.hitCount, 'PAPER_BACK_KEEPS_SEMANTIC_HITS')
    await setViewport(cdp, 760, 900)
    const narrow = await readSearch(cdp)
    eq(narrow.innerWidth, 760, 'NARROW_INNER_WIDTH_760')
    ok(narrow.overflow.searchRect.width < 340, `NARROW_SIDEBAR_ACTUALLY_NARROW: ${narrow.overflow.searchRect.width}`)
    ok(narrow.overflow.docScrollWidth <= narrow.overflow.innerWidth, `NARROW_NO_DOC_HORIZONTAL_OVERFLOW: ${J(narrow.overflow)}`)
    ok(narrow.overflow.bodyScrollWidth <= narrow.overflow.innerWidth, `NARROW_NO_BODY_HORIZONTAL_OVERFLOW: ${J(narrow.overflow)}`)
    ok(narrow.overflow.searchScrollWidth <= narrow.overflow.searchClientWidth, `NARROW_NO_SEARCH_HORIZONTAL_OVERFLOW: ${J(narrow.overflow)}`)
    ok(narrow.overflow.modeRect.left >= narrow.overflow.searchRect.left - 1 && narrow.overflow.modeRect.right <= narrow.overflow.searchRect.right + 1, `NARROW_MODE_SWITCH_INSIDE_PANEL: ${J(narrow.overflow.modeRect)}`)
    ok(narrow.overflow.hitRects.length >= 2 && narrow.overflow.hitRects.every((r) => r.left >= narrow.overflow.searchRect.left - 1 && r.right <= narrow.overflow.searchRect.right + 1), `NARROW_HITS_INSIDE_PANEL: ${J(narrow.overflow.hitRects)}`)
    eq(narrow.overflow.hitHeadOverflow, 0, 'NARROW_HIT_HEAD_NO_INNER_OVERFLOW')
    eq(narrow.theme, 'paper', 'NARROW_THEME_PAPER')
    eq(narrow.result.hits.map((h) => h.title), paper.result.hits.map((h) => h.title), 'NARROW_KEEPS_SEMANTIC_HITS')
    await shot(cdp, 's24-search-narrow.jpg')
    /* 窄窗里切回关键词：筛选块也在窄栏内不溢出（模式开关仍可用） */
    await click(cdp, `__t('search-mode-keyword')`, 'NARROW_SWITCH_TO_KEYWORD')
    await wait(cdp, `__t('search-mode-keyword')?.getAttribute('aria-pressed') === 'true' && !!__t('search-filter-block')`, 'NARROW_KEYWORD_MODE', 3000)
    const narrowKw = await readSearch(cdp)
    ok(narrowKw.overflow.searchScrollWidth <= narrowKw.overflow.searchClientWidth, `NARROW_KEYWORD_NO_SEARCH_HORIZONTAL_OVERFLOW: ${J(narrowKw.overflow)}`)
    ok(narrowKw.overflow.docScrollWidth <= narrowKw.overflow.innerWidth, `NARROW_KEYWORD_NO_DOC_HORIZONTAL_OVERFLOW: ${J(narrowKw.overflow)}`)

    /* ⑪ 无结果：语义问一个无关问题 → 明确说「没有找到语义相近的条目。」而不是残留旧结果 */
    await setViewport(cdp, 1200, 800)
    await click(cdp, `__t('search-mode-semantic')`, 'SWITCH_TO_SEMANTIC_FOR_NONE')
    await wait(cdp, `__t('search-mode-semantic')?.getAttribute('aria-pressed') === 'true' && !!__t('search-model-note')`, 'SEMANTIC_FOR_NONE_UI', 3000)
    await fill(cdp, '[data-test="search-query"]', Q_SEMANTIC_NONE, 'FILL_SEMANTIC_NONE')
    await click(cdp, `__t('search-submit')`, 'SUBMIT_SEMANTIC_NONE')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length === 0 && !!__t('search-empty')`, 'SEMANTIC_NO_HIT_RESULT', 25000)
    const none = await readSearch(cdp)
    eq(none.result.mode, 'semantic', 'NO_HIT_RESULT_MODE')
    eq(none.hitCount, 0, 'NO_HIT_NO_HITS')
    eq(none.result.empty, '没有找到语义相近的条目。', 'NO_HIT_EMPTY_TEXT')
    eq(none.result.warn, null, 'NO_HIT_COMPLETE_NO_WARN')
    eq(none.result.okText, null, 'NO_HIT_NO_DUPLICATE_OK_TEXT')
    eq(none.result.stats, `比较了 ${PUBLIC_ENTRIES.length} 条`, 'NO_HIT_STATS')
    const noneBridge = await cdp.evaluate(`window.bridge.searchRun(${J({ query: Q_SEMANTIC_NONE, mode: 'semantic' })})`)
    eq(noneBridge.ok, true, 'NO_HIT_BRIDGE_OK')
    eq(noneBridge.hits.length, 0, 'NO_HIT_BRIDGE_ZERO')
    eq(noneBridge.message, '没有找到语义相近的条目。', 'NO_HIT_BRIDGE_MESSAGE')
    eq(noneBridge.complete, true, 'NO_HIT_BRIDGE_COMPLETE')

    /* ⑫ 点语义命中 → App.openFromSearch 切记忆分支并打开编辑器，标题就是被点的条目 */
    await fill(cdp, '[data-test="search-query"]', Q_SEMANTIC_B, 'FILL_SEMANTIC_FOR_OPEN')
    await click(cdp, `__t('search-submit')`, 'SUBMIT_SEMANTIC_FOR_OPEN')
    await wait(cdp, `__t('search-result')?.dataset.mode === 'semantic' && __ta('search-result-hit').length >= 2 && __ta('search-result-hit')[0]?.querySelector('.hit-title')?.textContent.includes('周末去公园散步')`, 'SEMANTIC_HITS_FOR_OPEN', 25000)
    const beforeOpen = await readSearch(cdp)
    const clicked = beforeOpen.result.hits[0]
    eq(clicked.title, '周末去公园散步', 'OPEN_TARGET_IS_SEMANTIC_HIT')
    await click(cdp, `__ta('search-result-hit')[0]`, 'CLICK_SEMANTIC_HIT')
    await wait(cdp, `__q('.title-input')?.value === ${J(clicked.title)}`, 'EDITOR_OPENS_CLICKED_ENTRY', 15000)
    const opened = await readSearch(cdp)
    eq(opened.activeNav, 'memory', 'OPEN_SEMANTIC_HIT_SWITCHES_TO_MEMORY_NAV')
    eq(opened.editorTitle, clicked.title, 'EDITOR_TITLE_IS_CLICKED_HIT')
    eq(opened.result, null, 'SEARCH_PANEL_REPLACED_AFTER_OPEN')

    state.main = {
      keyword: { hit: kw.result.hits[0].title, meta: kw.result.hits[0].meta, stats: kw.result.stats },
      semanticQuestion: Q_SEMANTIC_A,
      semanticHits: semB.result.hits.map((h) => ({ title: h.title, meta: h.meta })),
      semanticStats: semB.result.stats,
      noHit: none.result.empty,
      openedEntry: opened.editorTitle,
      narrow: { searchWidth: narrow.overflow.searchRect.width, scrollWidth: narrow.overflow.searchScrollWidth, clientWidth: narrow.overflow.searchClientWidth },
      paperContrast: paperRatios,
      darkContrast: darkRatios
    }
    eq(cdp.consoleErrors, [], `MAIN_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })
}

module.exports = { runMain }
