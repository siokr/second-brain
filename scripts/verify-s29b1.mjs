import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { withQaApp, question } from './fixtures/s26c-qa.mjs'
import { openQaSend } from './fixtures/qa-send-ui.mjs'
import { installQaMock } from './fixtures/qa-offline.mjs'

const mutation = process.argv[2]
function instrument(app) {
  installQaMock(app)
  const file = join(app, 'preload/index.js')
  const src = readFileSync(file, 'utf8')
  const call = 'electron.ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId)'
  assert.equal(src.split(call).length, 2)
  const change = {
    COUNTS: 'if (r.answer.usage) r.answer.usage.output = 143',
    CACHE: 'if (r.answer.usage) delete r.answer.usage.cache',
    UNKNOWN: 'if (!r.answer.usage) r.answer.usage = {input:0,output:0,total:0}'
  }[mutation] || ''
  if (mutation === 'TIME') {
    const dir = join(app, 'renderer/assets')
    const js = join(dir, readdirSync(dir).find(name => /^index-.*[.]js$/.test(name)))
    const code = readFileSync(js, 'utf8')
    const anchor = 'elapsedMs.value = Math.round(performance.now() - started)'
    assert.equal(code.split(anchor).length, 2)
    writeFileSync(js, code.replace(anchor, 'elapsedMs.value = 0'))
  }
  writeFileSync(file, src.replace(call, call + `.then(async r=>{
    await new Promise(resolve=>setTimeout(resolve,180))
    ${change}
    return r
  })`))
}

await withQaApp(async cdp => {
  const { check, until, submit, press, capture } = await openQaSend(cdp, mutation, 'S29B1')
  await submit(question)
  await until("!!__t('qa-answer')", 'ANSWER')
  const text = "__t('qa-usage').innerText"
  await check(text + ".includes('合计 185 Token') && " + text + ".includes('输入 143 · 输出 42')", 'COUNTS')
  await check(text + ".includes('输入缓存命中 0 · 未命中 143')", 'CACHE')
  await check("Number(/耗时 ([0-9]+) 毫秒/.exec(" + text + ")?.[1]) >= 175", 'TIME')
  await capture('usage')
  await press('qa-cancel')
  await submit('数据库端口是什么？')
  await until("!!__t('qa-insufficient')", 'INSUFFICIENT')
  await check(text + ".includes('Token 用量未知') && !" + text + ".includes('输入')", 'UNKNOWN')
  await capture('unknown')
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS S29B1 Electron')
}, instrument)
