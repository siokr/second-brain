import assert from 'node:assert/strict'
import kit from './s24-search-ui-kit.cjs'
import demo from './s24-search-ui-seed.cjs'
import { answer, draft, title } from './s26c-qa.mjs'

const { state, J, boot, click, openSearch, fill, wait, sleep, shot } = kit
const excerpt = answer.slice(0, -1)
export async function openQaSend(cdp, mutation, stage = 'S27C') {
  const read = cdp.evaluate
  const check = async (expr, name) => {
    assert.ok(await read(expr), 'CHECK_' + stage + '_' + name)
    state.checks++
  }
  const until = (expr, name) => wait(cdp, expr, 'CHECK_' + stage + '_' + name, 4000)
  const press = name => click(cdp, "__t('" + name + "')", name)
  const enter = (name, value) => fill(cdp, '[data-test=' + name + ']', value, name)
  const capture = async name => {
    if (mutation) return
    await sleep(200)
    await check("__t('qa-panel').scrollWidth <= __t('qa-panel').clientWidth + 1", 'WIDTH')
    await shot(cdp, stage.toLowerCase() + '-' + name + '.jpg')
  }
  const draftIntact = `__q('.title-input')?.value === ${J(title)} && __q('.body-input')?.value === ${J(draft)}`
  await boot(cdp, 1200, 800)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:0, uploadThroughput:0 })
  await click(cdp, "__q('[data-nav=vault]')", 'vault')
  const pw = '.vault input[autocomplete=current-password]'
  await until('__q(' + J(pw) + ')', 'READY')
  await fill(cdp, pw, demo.PW, 'demo')
  await click(cdp, "__q('.vault .btn-primary')", 'unlock')
  await until("__q('.vault .btn-danger')", 'UNLOCK')
  assert.equal(await read("bridge.saveAiConfig({model:'demo-chat', baseUrl:'https://demo.invalid/v1', apiKey:'synthetic-demo-only'}).then(s=>s.keyConfigured)"), true)
  await click(cdp, "__q('[data-nav=memory]')", 'memory')
  const card = `__qa('.cards .card').find(x => x.innerText.includes(${J(title)}))`
  await until(card, 'CARD')
  await click(cdp, card, 'edit')
  await until(`__q('.body-input')?.value.includes(${J(answer)})`, 'SAVED')
  await fill(cdp, '.body-input', draft, 'draft')
  await read("__t('properties-popover-close')?.click(); true")
  await openSearch(cdp)
  await press('search-mode-qa')
  async function choose() {
    const trigger = "__t('qa-branch')?.querySelector('[role=combobox]')"
    await until(trigger, 'BRANCH')
    await click(cdp, trigger, 'select')
    const option = "__qa('.option').find(x=>x.textContent.trim()==='工作 / 阅读器')"
    await until(option, 'OPTION')
    await click(cdp, option, 'root')
  }
  await choose()
  async function submit(q) {
    await until("!!__t('qa-query')", 'READY_QUERY')
    await enter('qa-question', q)
    await enter('qa-query', '端口')
    await press('qa-submit')
    await until("__ta('qa-hit').length===1", 'HITS')
    await press('qa-prepare')
    await until("__ta('qa-excerpt').length===1", 'SELECT')
    await enter('qa-excerpt', excerpt)
    await press('qa-review')
    await until("!!__t('qa-confirm')", 'REVIEW')
    await check("__t('qa-send-passage').textContent===" + J(excerpt), 'EXCERPT')
    await check("__t('qa-confirm').innerText.includes('发送') && !__t('qa-confirm').innerText.includes('模拟')", 'DISCLOSURE')
    await read("{ const button=__t('qa-confirm'); button.click(); button.click() } true")
  }

  return { read, check, until, press, enter, capture, draftIntact, submit, choose }
}
