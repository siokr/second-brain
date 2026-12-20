/** 桌面端真实点击，隔离应用副本仅用假 HTTP；完整链路包含请求组装、回答校验和引用定位。 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import kit from './fixtures/s24-search-ui-kit.cjs'
import demo from './fixtures/s24-search-ui-seed.cjs'
import { withQaApp, answer, paragraph, question, draft, title, hidden } from './fixtures/s26c-qa.mjs'
import { installQaMock } from './fixtures/qa-offline.mjs'

const { state, J, boot, click, openSearch, fill, wait, sleep, shot, switchTheme, setViewport } = kit
const mutation = process.argv[2]
const excerpt = answer.slice(0, -1)
function instrument(app) {
  installQaMock(app)
  const file = join(app, 'preload/index.js')
  let src = readFileSync(file, 'utf8')
  const confirm = 'electron.ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId)'
  const cancel = 'electron.ipcRenderer.send(QA_SEND_IPC.CANCEL)'
  const locate = 'electron.ipcRenderer.invoke(IPC.QA_LOCATE, payload)'
  function inject(anchor, code) {
    assert.equal(src.split(anchor).length, 2, 'missing or ambiguous IPC anchor')
    src = src.replace(anchor, code)
  }
  // 此处只统计确认与取消次数，绝不把凭据或请求内容写到 DOM。
  const counter = name => '(document.documentElement.dataset.' + name + ' = String(+(document.documentElement.dataset.' + name + ' || 0)+1))'
  inject(confirm, '(' + counter('sent') + ', ' + confirm + ')')
  inject(cancel, '(' + counter('cancelled') + ', ' + cancel + ')')
  if (mutation === 'SUPPORT') inject(confirm, confirm + '.then(r=>{if(r.ok) r.answer.claims[0].text="阅读器后端端口为 8082。"; return r})')
  if (mutation === 'CITATION') inject(confirm, confirm + '.then(r=>{if(r.ok) r.answer.claims[0].refs=[]; return r})')
  if (mutation === 'DRAFT') inject(locate, locate + '.then(r=>{document.querySelector(".body-input").value=""; return r})')
  if (mutation === 'INSUFFICIENT') inject(confirm, confirm + '.then(r=>r.ok && r.answer.status==="insufficient" ? {ok:false,code:"NETWORK"} : r)')
  if (mutation === 'ONCE' || mutation === 'CANCEL') {
    const dir = join(app, 'renderer/assets')
    const bundle = join(dir, readdirSync(dir).find(name => /^index-.*\.js$/.test(name)))
    const code = readFileSync(bundle, 'utf8')
    const send = 'window.bridge.qaConfirm(preview.value.previewId)'
    const [anchor, broken] = mutation === 'ONCE'
      ? [send, 'Promise.all([' + send + ', ' + send + ']).then(values => values[0])']
      : ['window.bridge.qaCancel();', '']
    assert.equal(code.split(anchor).length, 2)
    writeFileSync(bundle, code.replace(anchor, broken))
  }
  writeFileSync(file, src)
}

await withQaApp(async cdp => {
  const read = cdp.evaluate
  const check = async (expr, name) => {
    assert.ok(await read(expr), 'CHECK_S27C_' + name)
    state.checks++
  }
  const until = (expr, name) => wait(cdp, expr, 'CHECK_S27C_' + name, 4000)
  const press = name => click(cdp, "__t('" + name + "')", name)
  const enter = (name, value) => fill(cdp, '[data-test=' + name + ']', value, name)
  const capture = async name => {
    if (mutation) return
    await sleep(200)
    await check("__t('qa-panel').scrollWidth <= __t('qa-panel').clientWidth + 1", 'WIDTH')
    await shot(cdp, 's27c-' + name + '.jpg')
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
  const trigger = "__t('qa-branch')?.querySelector('[role=combobox]')"
  await until(trigger, 'BRANCH')
  await click(cdp, trigger, 'select')
  const option = "__qa('.option').find(x=>x.textContent.trim()==='工作 / 阅读器')"
  await until(option, 'OPTION')
  await click(cdp, option, 'root')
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

  await submit(question)
  await until("!!__t('qa-answer')", 'ANSWER')
  await check("document.documentElement.dataset.sent==='1'", 'ONCE')
  await check("__ta('qa-ref').length===1 && __t('qa-ref').dataset.ref==='S1' && __t('qa-ref').innerText.trim()==='[1]'", 'CITATION')
  // 固定人工证据表，逐句核验文本；即使编号有效，端口改成 8082 也必须失败。
  await check(`__ta('qa-claim').length===1 && __ta('qa-claim').every(el=>{
    const copy=el.cloneNode(true); copy.querySelectorAll('button').forEach(b=>b.remove())
    return copy.textContent.trim()===${J(answer)}
  })`, 'SUPPORT')
  await check('!' + J(hidden) + ".some(s=>__t('qa-answer').innerText.includes(s))", 'PRIVATE')
  await capture('answer')
  await press('qa-ref')
  await until("!!__t('qa-source-highlight')", 'LOCATE')
  await check("__t('qa-source-highlight').textContent===" + J(excerpt) + " && __t('qa-source').textContent.includes(" + J(paragraph) + ")", 'POSITION')
  await check("!__t('qa-source').querySelector('input,textarea,img,a,[contenteditable=true]')", 'READONLY')
  await check(draftIntact, 'DRAFT')
  await capture('source')
  await press('qa-back')
  await until("!!__t('qa-ref') && !__t('qa-source')", 'BACK')
  await switchTheme(cdp, 'neutral-dark', 'DARK')
  await setViewport(cdp, 960, 680)
  await capture('dark')
  await setViewport(cdp, 1200, 800)
  await switchTheme(cdp, 'paper', 'PAPER')
  await press('qa-cancel')
  await submit('数据库端口是什么？')
  await until("!!__t('qa-insufficient')", 'INSUFFICIENT')
  await check("!__t('qa-claim') && !__t('qa-ref') && !__t('qa-answer').textContent.includes('8081')", 'NO_GUESS')
  await capture('insufficient')
  await press('qa-cancel')
  await submit('等待')
  await until("!!__t('qa-waiting')", 'WAIT')
  const before = +(await read('document.documentElement.dataset.cancelled || 0'))
  await press('qa-cancel')
  await until("!!__t('qa-prepare') && !__t('qa-answer')", 'RETAIN')
  await check('+(document.documentElement.dataset.cancelled || 0)>' + before, 'CANCEL')
  await submit('故障')
  await until("!!__t('qa-send-error') && !!__t('qa-review')", 'ERROR')
  await check("document.documentElement.dataset.sent==='4' && !__t('qa-answer')", 'NO_RETRY')
  await check(draftIntact, 'FINAL_DRAFT')
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS S27C Electron', JSON.stringify({checks:state.checks, shots:state.shots, errors:0}))
}, instrument)
