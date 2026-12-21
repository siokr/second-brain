/** S26C：通过真实 Electron 面板验证原文定位、草稿隔离和失效时序。 */
import assert from 'node:assert/strict'
import kit from './fixtures/s24-search-ui-kit.cjs'
import demo from './fixtures/s24-search-ui-seed.cjs'
import { answer, draft, hidden, paragraph, question, title, withQaApp } from './fixtures/s26c-qa.mjs'

const { J, boot, click, fill, wait, sleep, openSearch, shot, state, switchTheme, setViewport } = kit
const target = process.argv[2]
const mutate = target ? (await import('./fixtures/s26c-mutations.mjs')).mutant(target) : undefined

await withQaApp(async (cdp, { seeded }) => {
  const read = cdp.evaluate
  const test = async (expr, label) => {
    assert.ok(await read(expr), 'CHECK_QA_' + label)
    state.checks++
  }
  const until = (expr, label) => wait(cdp, expr, 'CHECK_QA_' + label, 4000)
  const press = name => click(cdp, `__t('${name}')`, name)
  const enter = (name, value) => fill(cdp, `[data-test="${name}"]`, value, name)
  const nav = name => click(cdp, `__q('[data-nav="${name}"]')`, name)
  const capture = async name => {
    if (target) return
    await sleep(200)
    await test(`__t('qa-panel').scrollWidth <= __t('qa-panel').clientWidth + 1`, 'WIDTH')
    await shot(cdp, (name === 'scope' ? 's30a-' : 's26c-') + name + '.jpg')
  }
  const qa = async () => {
    await openSearch(cdp)
    await press('search-mode-qa')
    await until(`!!__t('qa-panel')`, 'PANEL')
  }
  const unlock = async () => {
    await nav('vault')
    const pw = '.vault input[autocomplete="current-password"]'
    await until(`!!__q('${pw}')`, 'PASSWORD')
    await fill(cdp, pw, demo.PW, 'DEMO')
    await click(cdp, "__q('.vault .btn-primary')", 'UNLOCK')
    await until("!!__q('.vault .btn-danger')", 'UNLOCKED')
  }
  const select = async () => {
    const field = `__t('qa-branch')?.querySelector('[role=combobox]')`
    await until(`${field} && !${field}.disabled`, 'BRANCH')
    await click(cdp, field, 'BRANCH_OPEN')
    const item = `__qa('.option').find(x => x.textContent.includes('阅读器'))`
    await until(item, 'BRANCH_OPTION')
    await test(`!${J(hidden)}.some(s => __qa('.option').some(x => x.innerText.includes(s)))`, 'PRIVATE_OPTIONS')
    await click(cdp, item, 'BRANCH_SELECT')
    await until(`${field}.innerText.includes('阅读器')`, 'SELECTED')
  }
  const submit = async (term, expect = 'qa-hit') => {
    await enter('qa-query', term)
    await until("!__t('qa-submit').disabled", 'CAN_SUBMIT')
    await press('qa-submit')
    if (expect) await until(`!!__t('${expect}')`, expect === 'qa-hit' ? 'HIT' : 'EMPTY')
  }
  const empty = `!__t('qa-hit') && !__t('qa-preview') && !__t('qa-highlight')`
  const cleared = `(${empty}) && !__t('qa-question')?.value && !__t('qa-query')?.value`
  const draftIntact = `__q('.title-input')?.value === ${J(title)} && __q('.body-input')?.value === ${J(draft)}`
  const closePreview = async () => {
    await press('qa-close')
    await until(empty, 'CLOSE')
  }
  const pause = kind => read(`document.documentElement.dataset.qaPause = '${kind}'`)
  const pending = kind => until(`document.documentElement.dataset.qaPending === '${kind}'`, 'PENDING_' + kind)
  const resume = async () => {
    await read("window.dispatchEvent(new Event('qa-resume'))")
    await until('!document.documentElement.dataset.qaPending', 'DELIVERED')
    await sleep(150)
  }

  await boot(cdp, 1200, 800)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
  await until("__q('.topmeta .lock')?.textContent.includes('已锁定')", 'BOOT')
  await qa()
  await until("!!__t('qa-locked')", 'LOCKED')
  await test("!__t('qa-submit') || __t('qa-submit').disabled", 'LOCKED_BLOCKED')
  await unlock()
  await nav('memory')
  const card = `__qa('.cards .card').find(x => x.innerText.includes(${J(title)}))`
  await until(card, 'CARD')
  await click(cdp, card, 'EDIT_SOURCE')
  await until(`__q('.body-input')?.value.includes(${J(answer)})`, 'SAVED_BODY')
  await fill(cdp, '.body-input', draft, 'EDIT')
  await until(draftIntact, 'DRAFT')
  await qa()
  await until("!!__t('qa-branch')", 'SCOPE_READY')
  const needsScope = "!!__t('qa-scope-hint') && ['qa-descendants','qa-question','qa-query','qa-submit'].every(id => __t(id)?.disabled)"
  await test(needsScope, 'SCOPE_FIRST')
  await capture('scope')
  await select()
  await enter('qa-question', question)
  await submit('', 'qa-empty')
  await test(empty, 'NO_SEMANTIC')
  await test("__t('qa-empty').innerText.includes('保留问题') && !!__t('qa-question').value", 'FULL_QUERY')
  await capture('empty')
  await submit('端口')
  await test(`__ta('qa-hit').length === 1 && __t('qa-snippet').innerText.trim() === ${J(answer)}`, 'EXACT')
  await test(`!${J(hidden)}.some(s => __t('qa-panel').textContent.includes(s))`, 'HIDDEN')
  await test(draftIntact, 'SEARCH_DRAFT')
  await capture('hit')
  await press('qa-locate')
  await until("!!__t('qa-highlight')", 'PREVIEW')
  await test(`__t('qa-highlight').textContent === ${J(answer)} &&
    __t('qa-highlight').previousSibling?.textContent.trim() === ${J(paragraph)}`, 'FIRST_MATCH')
  await test("!__t('qa-preview').querySelector('textarea,input,[contenteditable=true],img,a')", 'READONLY')
  await test(draftIntact, 'LOCATE_DRAFT')
  await capture('preview')
  await closePreview()
  await test(draftIntact, 'CLOSE_DRAFT')
  await submit('归档目录')
  await press('qa-locate')
  await until("__t('qa-highlight')?.textContent.includes('旧版数据保留在归档目录')", 'BEYOND_200')
  await test(draftIntact, 'OTHER_DRAFT')
  await closePreview()
  await submit('首次渲染耗时')
  await test(`!!__t('qa-truncated') && [...__t('qa-snippet').innerText.trim()].length === 400 &&
    __t('qa-snippet').innerText.includes('首次渲染耗时')`, 'TRUNCATED')
  await press('qa-locate')
  await until("!!__t('qa-highlight')", 'LONG_PREVIEW')
  await test(`__t('qa-highlight').textContent.includes('首次渲染耗时')`, 'LONG_MATCH')
  await closePreview()
  await press('qa-descendants')
  await until(cleared, 'SCOPE_RESET')
  if (!(await read("__t('qa-descendants').checked"))) await press('qa-descendants')
  await submit('部署前备份')
  await test("__t('qa-snippet').textContent.includes('部署前备份')", 'DESCENDANTS')
  await press('qa-descendants')
  await submit('部署前备份', 'qa-empty')

  await submit('端口')
  await pause('LOCATE')
  await press('qa-locate')
  await pending('LOCATE')
  await press('qa-descendants')
  await resume()
  await test(cleared, 'LATE_LOCATE')
  await enter('qa-question', question)
  await submit('端口')
  await press('qa-locate')
  await until("!!__t('qa-highlight')", 'BEFORE_CHANGE')
  await read(`window.bridge.updateEntry({entryId:${J(seeded.entryId)},title:'阅读器 · 更新调试说明'})`)
  await until(cleared, 'CHANGED')
  await select()
  await submit('端口')
  await switchTheme(cdp, 'neutral-dark', 'DARK')
  await setViewport(cdp, 960, 680)
  await test("__t('qa-found')?.innerText === '本机找到 1 条依据。' && !!__t('qa-add-question') && !__t('qa-prepare')", 'KEYWORD_ONLY')
  await capture('dark')
  await press('qa-add-question')
  await test("document.activeElement === __t('qa-question') && __t('qa-query').value === '端口'", 'QUESTION_FOCUS')
  await enter('qa-question', question)
  await test(`${empty} && !__t('qa-prepare') && !__t('qa-found')`, 'QUESTION_RESET')
  await press('qa-submit')
  await until("!!__t('qa-prepare') && !__t('qa-add-question')", 'QUESTION_READY')
  await setViewport(cdp, 1200, 800)
  await switchTheme(cdp, 'paper', 'PAPER')

  await nav('vault')
  await until("!!__q('.vault .btn-danger')", 'LOCK_ACTION')
  await click(cdp, "__q('.vault .btn-danger')", 'LOCK')
  await until(`!!__q('.vault input[autocomplete="current-password"]')`, 'RELOCKED')
  await qa()
  await until("!!__t('qa-locked')", 'RELOCKED_PANEL')
  await test(cleared, 'RELOCKED_CLEAR')
  await unlock()
  await qa()
  await until("!!__t('qa-query')", 'RESUMED')
  await test(cleared, 'REOPEN')
  await select()
  await enter('qa-question', question)
  await pause('SEARCH')
  await submit('端口', null)
  await pending('SEARCH')
  await press('qa-switch-role')
  const other = `__qa('[role=option]').find(x => x.innerText.includes('生活'))`
  await until(other, 'ROLE_OPTIONS')
  await click(cdp, other, 'ROLE_SWITCH')
  await until("__t('role-avatar').innerText.includes('生活')", 'ROLE')
  await resume()
  await test(`!!__t('qa-panel') && ${cleared}`, 'LATE_SEARCH')
  await test("__t('qa-role')?.textContent === '生活' && " + needsScope, 'ROLE_LABEL')
  if (await read("!!__t('properties-popover-close')")) await press('properties-popover-close')
  await capture('role')
  await press('search-mode-keyword')
  await enter('search-query', '归档目录')
  await press('search-submit')
  await until("__t('search-result-hit')?.textContent.includes('迁移记录')", 'KEYWORD')
  await press('search-mode-semantic')
  await until("!!__t('search-model-note')", 'SEMANTIC_MODE')
  await test("!__t('qa-panel')", 'UNMOUNT')
  assert.deepEqual(cdp.consoleErrors, [], 'CHECK_QA_CONSOLE')
  console.log('PASS S26C real Electron', JSON.stringify({ checks: state.checks, shots: state.shots, errors: 0 }))
}, mutate)
