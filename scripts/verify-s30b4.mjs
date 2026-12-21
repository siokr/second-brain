import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withQaApp } from './fixtures/s26c-qa.mjs'
import { openQaSend } from './fixtures/qa-send-ui.mjs'
import { mutant } from './fixtures/s26c-mutations.mjs'
import { mutateQaUi } from './lib/mutate-qa-ui.mjs'
import kit from './fixtures/s24-search-ui-kit.cjs'

const changes = {
  DEFAULT: ['semantic.value = false;', 'semantic.value = true;'],
  PROGRESS: ['正在本机查找并比对语义', '…'],
  CANCEL: ['onClick: clearEvidence', 'onClick: () => {}'],
  FALLBACK: ['result.value.semanticUnavailable ?', 'false ?'],
  MANUAL: ['await window.bridge.qaHybrid(payload, question.value.trim())', '(await window.bridge.qaDownload(), await window.bridge.qaHybrid(payload, question.value.trim()))'],
  FAILED: ['模型下载失败', '下载完成'],
  READY: ['模型已就绪，请重新查找。', '等待中'],
  LABEL: ['unref(qaMatchLabel)(item.match)', '"关键词命中"'],
  LOCATE: ['preview.value.bodyMd.slice(preview.value.start, preview.value.end)', '"错误来源"'],
  RESET: ['watch(semantic, clearEvidence', 'watch(semantic, () => {}']
}
const label = process.argv[2]
if (label === '--mutate') mutateQaUi('s30b4', Object.keys(changes))
else await withQaApp(verify, instrument)

function instrument(app) {
  if (label) mutant(label, changes)(app)
  function patch(path, anchor, replacement) {
    const file = join(app, path)
    const src = readFileSync(file, 'utf8')
    assert.equal(src.split(anchor).length, 2)
    writeFileSync(file, src.replace(anchor, replacement))
  }
  // 首次手动下载失败，第二次成功。测试模型仅将归档正文与问题判为相关。
  patch('main/index.js', 'downloadModel: () => getLocalEmbedder().prepare(),',
    'downloadModel: async () => { if (++globalThis.attempts < 2) throw Error() },')
  patch('main/index.js', 'offlineModel: createOfflineEmbedder(modelCacheDir()),', `
    offlineModel: { offline:true, dim:2, async embed(texts) {
      if (globalThis.attempts !== 2) throw Error()
      return texts.map(t=>Float32Array.from(t.includes("归档") ? [1,0] : [0,1]))
    } },`)
  patch('main/index.js', 'function modelCacheDir() {', 'globalThis.attempts = 0; function modelCacheDir() {')
  const invoke = 'electron.ipcRenderer.invoke(QA_LOCAL_IPC.HYBRID, payload, question)'
  patch('preload/index.js', invoke, invoke + `.then(async result => {
    const d = document.documentElement.dataset
    if (d.pause) {
      delete d.pause
      d.waiting = 'yes'
      await new Promise(r => window.addEventListener('release', r, {once:true}))
      delete d.waiting
    }
    return result
  })`)
  const download = 'electron.ipcRenderer.invoke(QA_LOCAL_IPC.DOWNLOAD)'
  patch('preload/index.js', download, '(document.documentElement.dataset.download = "yes", ' + download + ')')
}

async function verify(cdp) {
  const { read, check, until, press, enter, capture } = await openQaSend(cdp, label, 'S30B4')
  await check("!__t('qa-semantic').checked", 'DEFAULT')
  await enter('qa-question', '旧版数据归档在哪里？')
  await enter('qa-query', '端口')
  await press('qa-semantic')
  await read("document.documentElement.dataset.pause='yes'")
  await press('qa-submit')
  await until("!!document.documentElement.dataset.waiting", 'WAIT')
  await check("__t('qa-stop')?.parentElement.innerText.includes('比对语义')", 'PROGRESS')
  await press('qa-stop')
  await read("window.dispatchEvent(new Event('release'))")
  await until("!document.documentElement.dataset.waiting", 'RELEASE')
  await kit.sleep(120)
  await check("!!__t('qa-submit') && !__t('qa-hit') && !__t('qa-fallback')", 'CANCEL')
  await check("!document.documentElement.dataset.download", 'MANUAL')
  await press('qa-submit')
  await until("!!__t('qa-hit')", 'RESULT')
  await check("__t('qa-fallback')?.innerText.includes('仅按关键词') && __t('qa-snippet').innerText.includes('8081')", 'FALLBACK')
  await capture('fallback')
  await press('qa-download')
  await until("__t('qa-fallback')?.innerText.includes('模型下载失败') && !!__t('qa-hit')", 'FAILED')
  await press('qa-download')
  await until("__t('qa-fallback')?.innerText.includes('模型已就绪') && __ta('qa-hit').length === 1", 'READY')
  await press('qa-submit')
  await until("__ta('qa-hit').length === 2", 'MIXED')
  await check("__ta('qa-match').map(e=>e.innerText).join() === '关键词命中,语义相关' && !__t('qa-confirm')", 'LABEL')
  await read("__t('qa-prepare').scrollIntoView({block:'nearest'}); true")
  await capture('mixed')
  await read("__ta('qa-locate')[1].click(); true")
  await until("__t('qa-highlight')?.innerText === '旧版数据保留在归档目录。'", 'LOCATE')
  await press('qa-close')
  await press('qa-submit')
  await until("__ta('qa-hit').length === 2", 'AGAIN')
  await press('qa-semantic')
  await check("!__t('qa-hit') && !__t('qa-prepare') && __t('qa-query').value === '端口'", 'RESET')
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS S30B4 Electron', kit.state.checks)
}
