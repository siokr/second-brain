import { installQaMock } from './fixtures/qa-offline.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import kit from './fixtures/s24-search-ui-kit.cjs'
import demo from './fixtures/s24-search-ui-seed.cjs'
import { question, answer, title, hidden, withQaApp } from './fixtures/s26c-qa.mjs'

const { J, boot, click, fill, wait, openSearch, shot, state, sleep, switchTheme, setViewport } = kit
const mutation = process.argv[2]
const instrument = app => {
  installQaMock(app)
  const file = join(app, 'preload/index.js')
  let src = readFileSync(file, 'utf8')
  const anchor = 'electron.ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId)'
  assert.equal(src.split(anchor).length, 2)
  src = src.replace(anchor, '(document.documentElement.dataset.confirmCalls = String(+(document.documentElement.dataset.confirmCalls || 0)+1), ' + anchor + ')')
  const edits = {
    QUESTION: ['electron.ipcRenderer.invoke(QA_SEND_IPC.PREVIEW, payload)', 'electron.ipcRenderer.invoke(QA_SEND_IPC.PREVIEW, {...payload, question:"错误问题"})'],
    ONCE: ['0)+1), ', '0)+2), '],
    INVALIDATE: ['ipcRenderer.on(IPC.QA_INVALIDATED, notify)', 'ipcRenderer.on("unused", notify)']
  }
  if (mutation && edits[mutation]) {
    const [a,b] = edits[mutation]
    assert.equal(src.split(a).length, 2)
    src = src.replace(a,b)
  }
  writeFileSync(file,src)
  const renderer = {
    NONE: ['selected.value.length > 0', 'selected.value.length >= 0'],
    COUNT: ['toDisplayString(selected.value.length)', 'toDisplayString(rows.value.length)'],
    PREVIEW_STATUS: ['toDisplayString(preview.value.sources.length)', 'toDisplayString(rows.value.length)'],
    ANSWER_STAGE: ['return "云端回答"', 'return "确认发送"'],
    FORGED: ['selected.value.every((row) => row.text.trim()', 'selected.value.every((row) => true || row.text.trim()'],
    TARGET: ['toDisplayString(preview.value.model)', 'toDisplayString("wrong")'],
    TEXT: ['toDisplayString(item.text)', 'toDisplayString("wrong")'],
    LEAK: ['问题也可能包含隐私。', 'C_隐藏路径。']
  }
  if (renderer[mutation]) {
    const dir = join(app,'renderer/assets')
    const bundle = join(dir,readdirSync(dir).find(f=>/^index-.*\.js$/.test(f)))
    const js = readFileSync(bundle,'utf8')
    const index = js.indexOf('// renderer/src/components/QaSendPanel.vue')
    const end = js.indexOf('// renderer/src/components/QaPanel.vue',index)
    assert.ok(index>0 && end>index)
    const block = js.slice(index,end)
    const [before,after] = renderer[mutation]
    assert.equal(block.split(before).length,2)
    writeFileSync(bundle,js.slice(0,index)+block.replace(before,after)+js.slice(end))
  }
}

await withQaApp(async cdp => {
  const read = cdp.evaluate
  const check = async (expr, label) => {
    assert.ok(await read(expr), 'CHECK_SEND_' + label)
    state.checks++
  }
  const until = (expr,label) => wait(cdp,expr,'CHECK_SEND_' + label,4000)
  const press = name => click(cdp, "__t('" + name + "')", name)
  const show = async name => {
    if (mutation) return
    await sleep(200)
    await check("__t('qa-panel').scrollWidth <= __t('qa-panel').clientWidth + 1", 'WIDTH')
    await shot(cdp,'s27a-' + name + '.jpg')
  }
  const configure = model => read('window.bridge.saveAiConfig(' + J({
    model, baseUrl:'https://demo.invalid/v1', apiKey:'synthetic-demo-only'
  }) + ').then(s=>s.keyConfigured)')
  await boot(cdp,1200,800)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
  await click(cdp, "__q('[data-nav=vault]')",'vault')
  const pw = '.vault input[autocomplete=current-password]'
  await until('__q('+J(pw)+')','READY')
  await fill(cdp,pw,demo.PW,'demo')
  await click(cdp,"__q('.vault .btn-primary')",'unlock')
  await until("__q('.vault .btn-danger')",'UNLOCK')
  await read(`(async()=>{
    const role=(await bridge.listRoles()).find(r=>r.name==='工作')
    const branch=(await bridge.listBranches(role.id)).find(b=>b.name==='阅读器')
    await bridge.createEntry({primaryBranchId:branch.id,roleIds:[role.id],title:'部署说明',bodyMd:'测试端口仅在本地使用。',security:'public'})
    return true
  })()`)
  await read("__t('properties-popover-close')?.click(); true")
  await openSearch(cdp)
  await press('search-mode-qa')
  const prepare = async () => {
    const trigger = "__t('qa-branch')?.querySelector('[role=combobox]')"
    await until(trigger,'BRANCH')
    await click(cdp,trigger,'select')
    const option = "__qa('.option').find(x=>x.textContent.trim()==='工作 / 阅读器')"
    await until(option,'OPTION')
    await click(cdp,option,'root')
    await fill(cdp,'[data-test=qa-question]',question,'question')
    await fill(cdp,'[data-test=qa-query]','端口','keyword')
    await press('qa-submit')
    await until("__ta('qa-hit').length===2",'HITS')
    await press('qa-prepare')
    await until("__ta('qa-include').length===2",'PICK')
  }
  await prepare()
  await press('qa-review')
  await until("__t('qa-send-error')?.textContent.includes('设置') && !__t('qa-confirm')",'UNCONFIGURED')
  await show('unconfigured')
  assert.equal(await configure('demo-chat'),true)
  await until("!__t('qa-review') && __t('qa-query')",'INVALIDATE')
  await prepare()
  await show('select')
  await read(`__ta('qa-excerpt').forEach((el,i)=>{ if(el.value!==${J(answer)}) __ta('qa-include')[i].click() }); true`)
  await until("__ta('qa-excerpt').length===1",'EXCLUDE')
  await check("__t('qa-count').innerText==='已选 1 / 2 个片段'",'COUNT')
  const remaining = await read("__ta('qa-include').findIndex(el=>el.checked)")
  const toggle = () => click(cdp, "__ta('qa-include')[" + remaining + "]", 'TOGGLE')
  await toggle()
  await check("__t('qa-count').innerText==='已选 0 / 2 个片段' && __t('qa-review').disabled",'NONE')
  await toggle()
  await until("__ta('qa-excerpt').length===1",'RESTORE')
  await fill(cdp,'[data-test=qa-excerpt]','伪造内容','invalid')
  await check("__t('qa-review').disabled",'FORGED')
  const excerpt='后端端口为 8081'
  await fill(cdp,'[data-test=qa-excerpt]',excerpt,'shorten')
  await press('qa-review')
  await until("__t('qa-send-preview')",'PREVIEW')
  await check("__t('qa-preview-status').innerText==='本机预览 · 1 个片段，确认后才会发送。' && !document.documentElement.dataset.confirmCalls",'PREVIEW_STATUS')
  await check("__t('qa-send-question').textContent==="+J(question),'QUESTION')
  await check("__t('qa-service').textContent==='https://demo.invalid/v1/chat/completions' && __t('qa-model').textContent==='demo-chat'",'TARGET')
  await check("__ta('qa-send-passage').length===1 && __t('qa-send-passage').textContent==="+J(excerpt),'TEXT')
  await check('!'+J([...hidden,title,'测试端口','synthetic-demo-only'])+".some(t=>__t('qa-send-preview').innerText.includes(t))",'LEAK')
  await show('preview')
  await press('qa-revise')
  await until("__t('qa-excerpt')?.value==="+J(excerpt),'REVISE')
  await press('qa-review')
  await until("__t('qa-confirm')",'REVIEW')
  await press('qa-cancel')
  await until("__t('qa-prepare') && !__t('qa-confirm')",'CANCEL')
  await check("!document.documentElement.dataset.confirmCalls",'ZERO')
  const reopen = async () => {
    await press('qa-prepare')
    await press('qa-review')
    await until("__t('qa-confirm')",'REOPEN')
  }
  await reopen()
  await setViewport(cdp,960,680)
  await switchTheme(cdp,'neutral-dark','dark')
  await show('dark')
  await read("const el=__t('qa-confirm'); el.click(); el.click(); true")
  await until("!!__t('qa-answer')",'DONE')
  await check("document.documentElement.dataset.confirmCalls==='1' && !__t('qa-confirm')",'ONCE')
  await check("__t('qa-stage').innerText==='云端回答' && !__t('qa-waiting')",'ANSWER_STAGE')
  await show('done')
  await press('qa-cancel')
  await reopen()
  await configure('demo-changed')
  await until("!__t('qa-confirm') && !__t('qa-hit') && !__t('qa-question')?.value",'INVALIDATE')
  assert.deepEqual(cdp.consoleErrors,[])
  console.log('PASS S27A Electron',JSON.stringify({checks:state.checks,shots:state.shots,errors:0}))
},instrument)
