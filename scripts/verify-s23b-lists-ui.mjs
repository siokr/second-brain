import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ASSETS = join(ROOT, 'docs', 'assets')
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { Vault } = require('../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../out/verify/main/crypto/store.js')
const { lazyEntryCrypto } = require('../out/verify/main/vault/entry-crypto.js')
const { saveContent } = require('../out/verify/main/storage/content-store.js')

const PW = 'S23B界面验收密码'
const J = JSON.stringify
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const T = {
  bp: '公开分支Bp', bs: '敏感分支Bs', p1: '公开标题甲-可见', p2: '共享标题乙-可见',
  p1h: '公开标题甲-初稿', p1hb: '公开正文甲-初稿', s1: '仅测试敏感标题甲-绝密', s2: '仅测试敏感标题乙-绝密',
  s3: '仅测试敏感标题丙-锁中', s1b: '仅测试敏感正文甲-绝密', s1h: '仅测试敏感标题甲-初稿', s1hb: '仅测试敏感正文甲-初稿'
}
const SECRETS = [
  T.s1, T.s1b, '仅测试敏感字段甲-绝密', T.s1h, T.s1hb, '仅测试敏感字段甲-初稿', '仅测试敏感附件甲.txt', '仅测试敏感旁支备注甲',
  T.s2, '仅测试敏感正文乙-绝密', '仅测试敏感字段乙-绝密', '仅测试敏感标题乙-初稿', '仅测试敏感正文乙-初稿', '仅测试敏感字段乙-初稿', '仅测试敏感旁支备注乙',
  T.s3, '仅测试敏感正文丙-锁中', '仅测试敏感字段丙-锁中', '仅测试敏感标题丙-初稿', '仅测试敏感正文丙-初稿', '仅测试敏感字段丙-初稿'
]

async function seed(file, base) {
  let vault = null
  const app = openAppDatabase(file, { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries: es, refs, attachments } = app.repos
    const role = roles.create({ name: '界面验收角色' })
    const rf = { roleIds: [role.id] }
    const bp = branches.create({ roleId: role.id, name: T.bp })
    const bs = branches.create({ roleId: role.id, name: T.bs, securityOverride: 'encrypted' })
    const p1 = es.update(es.create({ ...rf, primaryBranchId: bp.id, title: T.p1h, bodyMd: T.p1hb, security: 'public' }).id, { title: T.p1, bodyMd: '公开正文甲-可见' })
    const p2 = es.create({ ...rf, primaryBranchId: bp.id, title: T.p2, bodyMd: '共享正文乙-可见', security: 'shared' })
    vault = new Vault(new VaultStore(base), app.db)
    await vault.initialize(PW)
    /* S3 in Bp mixes its list; S1/S2 in Bs make two sensitive rows fold into one placeholder. */
    const s3 = es.update(es.create({ ...rf, primaryBranchId: bp.id, title: '仅测试敏感标题丙-初稿', bodyMd: '仅测试敏感正文丙-初稿', security: 'encrypted', fields: { secret: '仅测试敏感字段丙-初稿' } }).id, { title: T.s3, bodyMd: '仅测试敏感正文丙-锁中', fields: { secret: '仅测试敏感字段丙-锁中' } })
    const s1 = es.update(es.create({ ...rf, primaryBranchId: bs.id, title: T.s1h, bodyMd: T.s1hb, security: 'encrypted', fields: { secret: '仅测试敏感字段甲-初稿' } }).id, { title: T.s1, bodyMd: T.s1b, fields: { secret: '仅测试敏感字段甲-绝密' } })
    const s2 = es.update(es.create({ ...rf, primaryBranchId: bs.id, title: '仅测试敏感标题乙-初稿', bodyMd: '仅测试敏感正文乙-初稿', security: 'strict', fields: { secret: '仅测试敏感字段乙-初稿' } }).id, { title: T.s2, bodyMd: '仅测试敏感正文乙-绝密', fields: { secret: '仅测试敏感字段乙-绝密' } })
    const root = join(base, 'attachments')
    mkdirSync(root, { recursive: true })
    const save = (text) => saveContent(root, Uint8Array.from(Buffer.from(text, 'utf8')))
    const a1 = await save('仅测试公开附件字节甲')
    attachments.add({ entryId: p1.id, sha256: a1.sha256, filename: '仅测试公开附件甲.txt', mime: 'text/plain', size: a1.size })
    const a2 = await save('仅测试敏感附件字节甲-不应外泄')
    attachments.add({ entryId: s1.id, sha256: a2.sha256, filename: '仅测试敏感附件甲.txt', mime: 'text/plain', size: a2.size })
    /* Side list targets Bp: P2 visible; S1/S2 sensitive. */
    refs.add({ entryId: p2.id, branchId: bp.id, weightManual: 0.42, note: '仅测试可见旁支备注乙' })
    const r1 = refs.add({ entryId: s1.id, branchId: bp.id, weightManual: 0.37, note: '仅测试敏感旁支备注甲' })
    refs.add({ entryId: s2.id, branchId: bp.id, weightManual: 0.61, note: '仅测试敏感旁支备注乙' })
    const historyIds = [s1, s2, s3].flatMap((entry) => es.listHistory(entry.id).map((item) => item.id))
    vault.lock()
    return { secretIds: [s1.id, s2.id, s3.id, r1.id, a2.sha256, ...historyIds] }
  } finally { app.close() }
}

async function click(cdp, expression, name) {
  const done = await cdp.evaluate(`(()=>{const el=${expression};if(!el)return false;el.click();return true})()`)
  assert.ok(done, name)
}
async function wait(cdp, expression, name, ms = 5000) {
  assert.ok(await cdp.waitFor(expression, ms), name)
}
async function noLeak(cdp, tokens, name) {
  assert.deepEqual(await leaks(cdp, tokens), [], name)
}
async function pickBranch(cdp, name) {
  const done = await cdp.evaluate(`(()=>{const row=__qa('[data-test="mem-tree"] .row').find((el)=>el.querySelector('.name')?.textContent.trim()===${J(name)});if(!row)return false;row.click();return true})()`)
  assert.ok(done, `BRANCH_ROW_${name}`)
  await wait(cdp, `__q('[data-test="mem-tree"] .row.on .name')?.textContent.trim()===${J(name)}`, `BRANCH_ACTIVE_${name}`, 4000)
}

const cnt = (text) => `__q('.crumbs .count')?.textContent.trim()===${J(text)}`
const cards = (n) => `__qa('.cards .card').length===${n}`
const phs = (n) => `__qa('.cards .locked-placeholder').length===${n}`

function readList(cdp) {
  return cdp.evaluate(`(()=>{
    const cs=__qa('.cards .card'), ps=__qa('.cards .locked-placeholder')
    return {
      topbar:(__q('.topmeta .mono')?.textContent??'').replace(/\\s+/g,' ').trim(),
      crumbs:__q('.crumbs .count')?.textContent.trim()??'',
      titles:cs.map((el)=>el.querySelector('.ct')?.textContent.trim()??''),
      ph:ps.map((el)=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {tag:el.tagName,text:el.textContent.trim(),inButton:!!el.closest('button'),inView:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'}}),
      cardsText:(__q('.cards')?.textContent??'').replace(/\\s+/g,' ').trim(),
      tabs:__qa('[data-test="tabbar"] .tab').length,
      titleValue:__q('.title-input')?.value??null
    }
  })()`)
}
function readSide(cdp) {
  return cdp.evaluate(`(()=>{
    const root=__t('inspector-references')
    const sec=root&&[...root.querySelectorAll('.sec-h')].find((el)=>el.textContent.includes('旁支条目'))
    if(!sec)return null
    const box=sec.nextElementSibling, ph=[...box.querySelectorAll('.locked-placeholder')]
    return {count:sec.querySelector('.mono')?.textContent.trim()??'',titles:[...box.querySelectorAll('.clickable .ref-name')].map((el)=>el.textContent.trim()),ph:ph.map((el)=>({tag:el.tagName,text:el.textContent.trim(),inButton:!!el.closest('button')})),totalPh:root.querySelectorAll('.locked-placeholder').length}
  })()`)
}
function leaks(cdp, tokens) {
  return cdp.evaluate(`(()=>{const all=document.body.textContent+'\\n'+document.body.innerHTML+'\\n'+[...document.querySelectorAll('input,textarea')].map((el)=>el.value).join('\\n');return ${J(tokens)}.filter((token)=>all.includes(token))})()`)
}
async function shot(cdp, name) {
  const captured = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false })
  const bytes = Buffer.from(captured.result.data, 'base64')
  assert.equal(bytes[0], 0xff, `SHOT_JPEG_${name}`)
  assert.equal(bytes[1], 0xd8, `SHOT_JPEG_${name}`)
  assert.ok(bytes.length > 5000 && bytes.length < 100000, `SHOT_SIZE_${name}: ${bytes.length}`)
  mkdirSync(ASSETS, { recursive: true })
  writeFileSync(join(ASSETS, name), bytes)
  return bytes.length
}
const PH = { tag: 'P', text: '解锁后可见', inButton: false, inView: true }
const sideReady = (expected) => `(()=>{const r=__t('inspector-references'),sec=r&&[...r.querySelectorAll('.sec-h')].find((el)=>el.textContent.includes('旁支条目'));return sec?.querySelector('.mono')?.textContent.trim()===${J(expected)}&&!!sec?.nextElementSibling?.querySelector('.locked-placeholder')})()`

await withElectronFixture({ root: ROOT, label: 's23b-lists-ui', seed: ({ userData }) => seed(join(userData, 'second-brain.db'), userData) }, async (cdp, { seeded }) => {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(`Object.assign(window,{__q:(s)=>document.querySelector(s),__qa:(s)=>[...document.querySelectorAll(s)],__t:(n)=>document.querySelector('[data-test="'+n+'"]'),__ta:(n)=>[...document.querySelectorAll('[data-test="'+n+'"]')]});true`)
  const secrets = [...SECRETS, ...seeded.secretIds]

  await wait(cdp, `__qa('[data-test="mem-tree"] .row .name').length>=2`, 'APP_READY', 15000)
  await pickBranch(cdp, T.bp)
  await wait(cdp, `${cnt('可见 2 条')}&&${cards(2)}&&${phs(1)}`, 'BP_LOCKED_READY', 6000)
  const bp = await readList(cdp)
  assert.equal(bp.crumbs, '可见 2 条', 'BP_CRUMB_VISIBLE')
  assert.ok(bp.topbar.includes(`${T.bp} · 可见 2 条`), `BP_TOPBAR_VISIBLE: ${bp.topbar}`)
  assert.deepEqual([...bp.titles].sort(), [T.p1, T.p2].sort(), 'BP_ONLY_VISIBLE_CARDS')
  assert.equal(bp.ph.length, 1, 'BP_ONE_PLACEHOLDER')
  assert.deepEqual(bp.ph[0], PH, 'BP_PLACEHOLDER_SHAPE')
  assert.equal(bp.tabs, 0, 'BP_NO_TAB')
  await noLeak(cdp, secrets, 'LOCKED_BP_NO_SECRET')
  await click(cdp, `__q('.cards .locked-placeholder')`, 'PLACEHOLDER_CLICK')
  await sleep(250)
  const afterClick = await readList(cdp)
  assert.deepEqual([afterClick.tabs, afterClick.titleValue ?? '', afterClick.ph.length], [0, '', 1], 'PLACEHOLDER_CLICK_NOOP')
  await click(cdp, `__t('properties-popover-close')`, 'CLOSE_EMPTY_PROPERTIES_POPOVER')
  await sleep(200)
  const entryShot = await shot(cdp, 's23b-locked-entry-list.jpg')

  await pickBranch(cdp, T.bs)
  await wait(cdp, `${cnt('可见 0 条')}&&${cards(0)}&&${phs(1)}`, 'BS_LOCKED_COLLAPSED', 6000)
  const bs = await readList(cdp)
  assert.equal(bs.crumbs, '可见 0 条', 'BS_CRUMB_VISIBLE_ZERO')
  assert.ok(bs.topbar.includes(`${T.bs} · 可见 0 条`), `BS_TOPBAR_VISIBLE_ZERO: ${bs.topbar}`)
  assert.deepEqual(bs.titles, [], 'BS_NO_CARDS')
  assert.equal(bs.ph.length, 1, 'BS_ONE_PLACEHOLDER_FOR_TWO')
  assert.deepEqual(bs.ph[0], PH, 'BS_PLACEHOLDER_SHAPE')
  assert.equal(bs.cardsText, '解锁后可见', 'BS_LIST_TEXT_ONLY_PLACEHOLDER')
  await noLeak(cdp, secrets, 'LOCKED_BS_NO_SECRET')

  await pickBranch(cdp, T.bp)
  await wait(cdp, `${cnt('可见 2 条')}&&${cards(2)}`, 'BP_REOPEN_READY')
  await click(cdp, `__qa('.cards .card').find((el)=>el.querySelector('.ct')?.textContent.trim()===${J(T.p1)})`, 'OPEN_P1')
  await wait(cdp, `__q('.title-input')?.value===${J(T.p1)}`, 'P1_EDITOR_READY', 4000)
  await click(cdp, `__t('inspector-toggle')`, 'INSPECTOR_OPEN')
  await wait(cdp, `!!__t('inspector-tab-references')`, 'INSPECTOR_TABS')
  await click(cdp, `__t('inspector-tab-references')`, 'REFERENCES_TAB')
  await wait(cdp, sideReady('可见 1'), 'SIDE_VISIBLE_COUNT', 4000)
  const side = await readSide(cdp)
  assert.equal(side.count, '可见 1', 'SIDE_COUNT')
  assert.deepEqual(side.titles, [T.p2], 'SIDE_ONLY_VISIBLE_P2')
  assert.equal(side.ph.length, 1, 'SIDE_ONE_PLACEHOLDER')
  assert.deepEqual(side.ph[0], { tag: 'P', text: '解锁后可见', inButton: false }, 'SIDE_PLACEHOLDER_SHAPE')
  assert.equal(side.totalPh, 1, 'SIDE_TOTAL_PLACEHOLDER')
  await noLeak(cdp, secrets, 'LOCKED_SIDE_NO_SECRET')
  await click(cdp, `__t('inspector-tab-attachments')`, 'ATTACHMENTS_TAB')
  await wait(cdp, `__t('inspector-attachments')?.textContent.includes('仅测试公开附件甲.txt')`, 'LOCKED_PUBLIC_ATTACHMENT', 3000)
  await click(cdp, `__t('inspector-tab-history')`, 'HISTORY_TAB')
  await wait(cdp, `__t('history-preview')?.textContent.includes(${J(T.p1hb)})&&__t('history-preview')?.textContent.includes(${J(T.p1h)})`, 'LOCKED_PUBLIC_HISTORY', 4000)
  await click(cdp, `__t('inspector-tab-references')`, 'REFERENCES_TAB_AGAIN')
  await wait(cdp, sideReady('可见 1'), 'SIDE_READY_FOR_SHOT', 3000)
  await cdp.evaluate(`__q('[data-test="inspector-references"] .locked-placeholder')?.scrollIntoView({block:'center'})`)
  await sleep(200)
  assert.equal(await cdp.evaluate(`(()=>{const el=__q('[data-test="inspector-references"] .locked-placeholder');if(!el)return false;const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.width>0&&r.height>0})()`), true, 'SIDE_SHOT_VISIBLE')
  const sideShot = await shot(cdp, 's23b-locked-side-list.jpg')

  await click(cdp, `__q('[data-nav="vault"]')`, 'NAV_VAULT')
  await wait(cdp, `!!__q('.vault input[type="password"]')&&__q('.vault .head h3')?.textContent.includes('保险库已锁定')`, 'VAULT_LOCKED_PANEL', 5000)
  const filled = await cdp.evaluate(`(()=>{const el=__q('.vault input[type="password"]');if(!el)return false;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,${J(PW)});el.dispatchEvent(new Event('input',{bubbles:true}));return el.value===${J(PW)}})()`)
  assert.equal(filled, true, 'VAULT_PASSWORD_FILLED')
  await click(cdp, `__qa('.vault button').find((el)=>el.textContent.trim()==='解锁')`, 'VAULT_UNLOCK_BUTTON')
  await wait(cdp, `__q('.vault .head h3')?.textContent.includes('保险库已解锁')&&!!__qa('.vault button').find((el)=>el.textContent.trim()==='立即锁定')`, 'UNLOCKED_VIA_UI', 8000)
  await click(cdp, `__q('[data-nav="memory"]')`, 'NAV_MEMORY_AFTER_UNLOCK')
  await wait(cdp, `${cnt('3 条')}&&${cards(3)}&&${phs(0)}&&__q('.cards')?.textContent.includes(${J(T.s3)})`, 'UNLOCKED_BP_RESTORED', 6000)
  const ubp = await readList(cdp)
  assert.equal(ubp.topbar.includes('可见'), false, 'UNLOCKED_TOPBAR_NO_VISIBLE')
  assert.deepEqual([...ubp.titles].sort(), [T.p1, T.p2, T.s3].sort(), 'UNLOCKED_BP_ALL')
  await pickBranch(cdp, T.bs)
  await wait(cdp, `${cnt('2 条')}&&${cards(2)}&&${phs(0)}`, 'UNLOCKED_BS_RESTORED', 5000)
  const ubs = await readList(cdp)
  assert.deepEqual([...ubs.titles].sort(), [T.s1, T.s2].sort(), 'UNLOCKED_BS_TITLES')
  await click(cdp, `__qa('.cards .card').find((el)=>el.querySelector('.ct')?.textContent.trim()===${J(T.s1)})`, 'OPEN_S1_UNLOCKED')
  await wait(cdp, `__q('.title-input')?.value===${J(T.s1)}&&__q('.body-input')?.value===${J(T.s1b)}`, 'S1_EDITOR_RESTORED', 4000)
  await click(cdp, `__t('inspector-toggle')`, 'S1_INSPECTOR_OPEN')
  await wait(cdp, `!!__t('inspector-tab-history')`, 'S1_INSPECTOR_TABS')
  await click(cdp, `__t('inspector-tab-history')`, 'S1_HISTORY_TAB')
  await wait(cdp, `__t('history-preview')?.textContent.includes(${J(T.s1h)})&&__t('history-preview')?.textContent.includes(${J(T.s1hb)})`, 'S1_HISTORY_PREVIEW', 5000)
  assert.ok((await cdp.evaluate(`__t('history-preview')?.textContent??''`)).includes('仅测试敏感字段甲-初稿'), 'S1_HISTORY_FIELD_VISIBLE')
  await click(cdp, `__q('[data-nav="vault"]')`, 'NAV_VAULT_AFTER_HISTORY')
  await wait(cdp, `!!__qa('.vault button').find((el)=>el.textContent.trim()==='立即锁定')`, 'VAULT_UNLOCKED_PANEL', 4000)
  const pre = await cdp.evaluate(`({tabs:__qa('[data-test="tabbar"] .tab-label').map((el)=>el.textContent.trim()),title:__q('.title-input')?.value??'',body:__q('.body-input')?.value??''})`)
  assert.ok(pre.tabs.includes(T.s1) && pre.tabs.length >= 2, 'PRELOCK_SENSITIVE_TAB_IN_DOM')
  assert.deepEqual([pre.title, pre.body], [T.s1, T.s1b], 'PRELOCK_SENSITIVE_IN_EDITOR')
  await click(cdp, `__qa('.vault button').find((el)=>el.textContent.trim()==='立即锁定')`, 'VAULT_LOCK_BUTTON')
  await wait(cdp, `__q('.vault .head h3')?.textContent.includes('保险库已锁定')&&(__q('.topmeta .lock')?.classList.contains('is-locked')??false)&&(__q('.title-input')?.value??'')===''&&__qa('[data-test="tabbar"] .tab').length===0&&__q('.topmeta .mono')?.textContent.includes('可见 0 条')`, 'LOCK_CLEARS_EDITOR', 8000)
  const cleared = await cdp.evaluate(`({tabs:__qa('[data-test="tabbar"] .tab').length,title:__q('.title-input')?.value??'',body:__q('.body-input')?.value??'',inspector:!!__t('editor-inspector'),history:!!__t('history-preview'),restore:!!__t('history-restore'),topbar:(__q('.topmeta .mono')?.textContent??'').replace(/\\s+/g,' ').trim(),heading:__q('.vault .head h3')?.textContent.trim()??''})`)
  assert.deepEqual({ tabs: cleared.tabs, title: cleared.title, body: cleared.body, inspector: cleared.inspector, history: cleared.history, restore: cleared.restore }, { tabs: 0, title: '', body: '', inspector: false, history: false, restore: false }, 'LOCK_CLEARS_TABS_REFS_DETAILS')
  assert.equal(cleared.heading, '保险库已锁定', 'LOCK_HEADING')
  assert.equal(cleared.topbar, '界面验收角色 · 敏感分支Bs · 可见 0 条', 'LOCK_TOPBAR')
  await noLeak(cdp, secrets, 'AFTER_LOCK_NO_SECRET')
  await click(cdp, `__q('[data-nav="memory"]')`, 'NAV_MEMORY_AFTER_LOCK')
  await wait(cdp, `${cnt('可见 0 条')}&&${cards(0)}&&${phs(1)}`, 'RELOCKED_BS_PLACEHOLDER', 5000)
  const rbs = await readList(cdp)
  assert.deepEqual(rbs.ph[0], PH, 'RELOCKED_BS_PLACEHOLDER_SHAPE')
  assert.equal(rbs.cardsText, '解锁后可见', 'RELOCKED_BS_ONLY_PLACEHOLDER')
  await noLeak(cdp, secrets, 'RELOCKED_BS_NO_SECRET')
  await pickBranch(cdp, T.bp)
  await wait(cdp, `${cnt('可见 2 条')}&&${cards(2)}&&${phs(1)}`, 'RELOCKED_BP_LIST', 5000)
  const rbp = await readList(cdp)
  assert.deepEqual([...rbp.titles].sort(), [T.p1, T.p2].sort(), 'RELOCKED_BP_ONLY_VISIBLE')
  assert.ok(rbp.topbar.includes(`${T.bp} · 可见 2 条`), `RELOCKED_BP_TOPBAR: ${rbp.topbar}`)
  await noLeak(cdp, secrets, 'RELOCKED_BP_NO_SECRET')
  await click(cdp, `__qa('.cards .card').find((el)=>el.querySelector('.ct')?.textContent.trim()===${J(T.p1)})`, 'REOPEN_P1')
  await wait(cdp, `__q('.title-input')?.value===${J(T.p1)}`, 'P1_REOPENED', 4000)
  await click(cdp, `__t('inspector-toggle')`, 'INSPECTOR_REOPEN')
  await wait(cdp, `!!__t('inspector-tab-references')`, 'INSPECTOR_TABS_AGAIN')
  await click(cdp, `__t('inspector-tab-references')`, 'REFERENCES_TAB_AFTER_LOCK')
  await wait(cdp, sideReady('可见 1'), 'SIDE_PLACEHOLDER_RESTORED_AFTER_LOCK', 4000)
  const rside = await readSide(cdp)
  assert.deepEqual({ count: rside.count, titles: rside.titles, ph: rside.ph, totalPh: rside.totalPh }, { count: '可见 1', titles: [T.p2], ph: [{ tag: 'P', text: '解锁后可见', inButton: false }], totalPh: 1 }, 'SIDE_RESTORED_AFTER_LOCK')
  await noLeak(cdp, secrets, 'AFTER_LOCK_SIDE_NO_SECRET')

  assert.equal(cdp.consoleErrors.length, 0, `CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s23b lists/side locked UI', JSON.stringify({
    lockedBp: { crumbs: bp.crumbs, titles: bp.titles, placeholders: bp.ph.length },
    lockedBs: { crumbs: bs.crumbs, titles: bs.titles, cardsText: bs.cardsText },
    lockedSide: { count: side.count, titles: side.titles, placeholders: side.ph.length },
    unlocked: { bp: ubp.titles, bs: ubs.titles, historyPreview: `${T.s1h} / ${T.s1hb}` },
    relocked: { bsPlaceholder: rbs.cardsText, bpTitles: rbp.titles, side: rside },
    screenshots: { 's23b-locked-entry-list.jpg': entryShot, 's23b-locked-side-list.jpg': sideShot },
    consoleErrors: cdp.consoleErrors.length
  }, null, 2))
})
