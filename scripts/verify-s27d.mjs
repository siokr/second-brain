/** 隔离副本里的 HTTP 故意无视 abort，只有测试显式放行才返回。 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import kit from './fixtures/s24-search-ui-kit.cjs'
import demo from './fixtures/s24-search-ui-seed.cjs'
import { withQaApp, question } from './fixtures/s26c-qa.mjs'
import { openQaSend } from './fixtures/qa-send-ui.mjs'
import { installQaMock } from './fixtures/qa-offline.mjs'

const mutation = process.argv[2]
const { state, J, click, shot } = kit
function delayHttp() {
  const respond = globalThis.fetch
  let calls = 0, pending
  globalThis.fetch = async (url, init) => {
    calls++
    const response = await respond(url, init)
    if (JSON.parse(JSON.parse(init.body).messages[1].content).question.includes('延迟')) {
      await new Promise(resolve => { pending = { resolve, signal: init.signal } })
    }
    return response
  }
  require('electron').ipcMain.handle('demo:gate', (_, release) => {
    const result = { calls, pending: !!pending, aborted: pending?.signal.aborted }
    if (release && pending) { pending.resolve(); pending = null }
    return result
  })
}
function instrument(app) {
  installQaMock(app)
  function edit(part, fn) {
    const file = join(app, part, 'index.js')
    const src = readFileSync(file, 'utf8')
    const result = fn(src)
    assert.notEqual(result, src)
    writeFileSync(file, result)
  }
  edit('main', src => src +
    '\n;(' + delayHttp.toString() + ')();\n')
  edit('preload', src => src.replace('qaSearch: (payload) => electron.ipcRenderer.invoke(IPC.QA_SEARCH, payload)',
    `qaGate: release => electron.ipcRenderer.invoke('demo:gate', release),
    qaSearch: (payload) => electron.ipcRenderer.invoke(IPC.QA_SEARCH, payload).then(r=>{
      if (r.ok) document.documentElement.dataset.request = r.requestId
      return r
    })`).replace('qaConfirm: (previewId) => electron.ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId)',
    `qaConfirm: (previewId) => {
      document.documentElement.dataset.preview = previewId
      return electron.ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId).then(async result => {
        const d = document.documentElement.dataset
        if (result.ok && d.pauseAnswer) {
          delete d.pauseAnswer
          d.paused = "yes"
          await new Promise(resolve => window.addEventListener("deliver", resolve, {once:true}))
          delete d.paused
        }
        return result
      })
    }`))
  const faults = {
    REUSED: ['input.requestId !== request.id ||', ''],
    ABORT: ['running?.abort();', ''],
    CLEAR: ['if (!contents.isDestroyed()) contents.send(IPC.QA_INVALIDATED);', ''],
    REPLAY: ['if (!current || current.id !== previewId) return stale;', 'if (!current || current.id !== previewId) return {ok:true};'],
    OLD_REF: ['if (!request || !input || input.requestId !== request.id ||', 'if (!request) return {ok:true}; if (!input || input.requestId !== request.id ||'],
    ONCE: ['const answer = await requestQa(body, apiKey, controller.signal, transport.fetchImpl, transport.timeoutMs);', 'void requestQa(body, apiKey, controller.signal, transport.fetchImpl, transport.timeoutMs).catch(()=>{}); $&']
  }
  if (mutation) {
    const [anchor, replacement] = faults[mutation]
    edit('main', src => {
      assert.equal(src.split(anchor).length, 2)
      return src.replace(anchor, replacement)
    })
  }
}

await withQaApp(async (cdp, {seeded}) => {
  const {read, until, press, submit, choose} = await openQaSend(cdp, mutation, "S27D")
  const check = (ok, label) => { assert.ok(ok, 'CHECK_S27D_' + label); state.checks++ }
  const gate = (release = false) => read('bridge.qaGate(' + release + ')')
  const id = J(seeded.entryId)
  const branches = await read('bridge.qaBranches()')
  const root = branches.find(b => b.label === '工作 / 阅读器').value
  const child = branches.find(b => b.label.endsWith('发布记录')).value
  const update = patch => read('bridge.updateEntry({entryId:' + id + ',...' + J(patch) + '}).then(()=>true)')
  let calls = 0
  async function start() {
    await submit('延迟' + question)
    await until("!!__t('qa-waiting')", 'WAIT')
    await until("bridge.qaGate(false).then(x=>x.pending)", 'HTTP')
    check((await gate()).calls === ++calls, 'ONCE')
    return read('({...document.documentElement.dataset})')
  }
  async function release(old, refLabel = 'OLD_REF') {
    const result = await gate(true)
    check(result.aborted, 'ABORT')
    check(await read("bridge.qaLocate({requestId:" + J(old.request) + ",ref:'S1'}).then(r=>!r.ok)"), refLabel)
    check(await read('bridge.qaConfirm(' + J(old.preview) + ').then(r=>!r.ok)'), 'REPLAY')
    check((await gate()).calls === calls, 'NO_RETRY')
  }
  const clean = `!__t('qa-answer') && !__t('qa-ref') && !__t('qa-source') && !__t('qa-waiting') &&
    !__t('qa-hit') && !__t('qa-question')?.value && !__t('qa-query')?.value && !__t('qa-confirm')`
  async function invalidated(action, restore, capture) {
    const old = await start()
    await action()
    await until(clean, 'CLEAR')
    await release(old)
    if (restore) await restore()
    await until("!!__t('qa-branch')", 'READY')
    check(await read(clean), 'LATE')
    if (capture && !mutation) await shot(cdp, 's27d-cleared.jpg')
    await choose()
  }
  // 已完成的回答没有在途请求可返回 STALE，必须靠失效通知清掉已打开的原文。
  await submit(question)
  calls++
  await until("!!__t('qa-ref')", 'ANSWER')
  await press('qa-ref')
  await until("!!__t('qa-source-highlight')", 'SOURCE')
  await update({title:'已保存'})
  await until(clean, 'CLEAR')
  await until("!!__t('qa-branch')", 'READY')
  await choose()
  await invalidated(() => update({title:'已修改'}), null, true)
  await invalidated(() => update({primaryBranchId:child}), () => update({primaryBranchId:root}))
  await invalidated(() => update({security:'encrypted'}), () => update({security:'public'}))
  await invalidated(() => read("bridge.saveAiConfig({model:'demo-2',baseUrl:'https://demo.invalid/v1'}).then(()=>true)"))
  const first = await start()
  await press('qa-cancel')
  await until("!!__t('qa-prepare')", 'CANCEL')
  check((await gate()).aborted, 'CANCEL_ABORT')
  await submit('数据库端口是什么？')
  calls++
  await until("!!__t('qa-insufficient')", 'NEW')
  await release(first, 'REUSED')
  check(await read("!!__t('qa-insufficient') && !__t('qa-ref')"), 'ORDER')
  await press('qa-cancel')
  // 真正成功的旧回答暂停在 IPC 返回边界，新的 S1 先显示，再释放旧回答。
  await read("document.documentElement.dataset.pauseAnswer='1'")
  await submit(question)
  calls++
  await until("document.documentElement.dataset.paused==='yes'", 'PAUSED')
  const previous = await read("document.documentElement.dataset.request")
  await press('qa-cancel')
  await until("!!__t('qa-descendants')", 'RETURN')
  await press('qa-descendants')
  check(await read(clean), 'RANGE')
  await submit('数据库端口是什么？')
  calls++
  await until("!!__t('qa-insufficient')", 'SECOND')
  await read("window.dispatchEvent(new Event('deliver'))")
  await until("!document.documentElement.dataset.paused", 'DELIVERED')
  await read('new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))')
  check(await read("!!__t('qa-insufficient') && !__t('qa-ref') && !__t('qa-claim')"), 'ORDER')
  check(await read("bridge.qaLocate({requestId:" + J(previous) + ",ref:'S1'}).then(r=>!r.ok)"), 'REUSED')
  await press('qa-cancel')
  const closed = await start()
  await press('search-mode-keyword')
  await until("!__t('qa-panel')", 'CLOSE')
  await release(closed)
  await press('search-mode-qa')
  await until("!!__t('qa-branch')", 'REOPEN')
  check(await read(clean), 'SCOPE')
  await choose()
  const switched = await start()
  for (const role of ['生活','工作']) {
    await press('role-avatar')
    const option = `__qa('[role=option]').find(x => x.innerText.includes(${J(role)}))`
    await until(option, 'ROLE_OPTION')
    await click(cdp, option, 'switch')
    await until(`__t('role-avatar').innerText.includes(${J(role)}) && !!__t('qa-branch')`, 'ROLE')
  }
  await release(switched)
  check(await read(clean), 'ROLE_BACK')
  await choose()
  const locked = await start()
  await read('bridge.vaultLock().then(()=>true)')
  await until("!!__t('qa-locked')", 'LOCK')
  await read('bridge.vaultUnlock(' + J(demo.PW) + ').then(()=>true)')
  await release(locked)
  await press('search-mode-keyword')
  await press('search-mode-qa')
  await until("!!__t('qa-branch')", 'UNLOCK')
  check(await read(clean), 'RELOCK')
  await choose()
  await invalidated(() => read('bridge.removeEntry(' + id + ').then(()=>true)'))
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS S27D Electron', JSON.stringify({checks:state.checks, calls, shots:state.shots, errors:0}))
}, instrument)
