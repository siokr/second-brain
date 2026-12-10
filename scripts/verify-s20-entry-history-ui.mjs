import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { Vault } = require('../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../out/verify/main/crypto/store.js')
const { lazyEntryCrypto } = require('../out/verify/main/vault/entry-crypto.js')

async function seed(file, root) {
  let vault = null
  const app = openAppDatabase(file, { crypto: lazyEntryCrypto(() => vault) })
  try {
    const role = app.repos.roles.create({ name: '记录者' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '版本实验' })
    const entry = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '第一版标题', bodyMd: '第一版正文', fields: { mood: '初始' } })
    app.repos.entries.update(entry.id, { title: '第二版标题', bodyMd: '第二版正文', fields: { mood: '调整' } })
    app.repos.entries.update(entry.id, { title: '当前标题', bodyMd: '当前正文', fields: { mood: '现在' } })
    vault = new Vault(new VaultStore(root), app.db)
    await vault.initialize('历史界面验收密码')
    const secret = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], security: 'encrypted', title: '不可泄漏标题', bodyMd: '不可泄漏正文', fields: { secret: '不可泄漏字段' } })
    app.repos.entries.update(secret.id, { title: '加密当前版', bodyMd: '加密当前正文' })
    vault.lock()
    return { entryId: entry.id, secretId: secret.id }
  } finally { app.close() }
}

await withElectronFixture({ root: ROOT, label: 's20-entry-history', seed: ({ userData }) => seed(join(userData, 'second-brain.db'), userData) }, async (cdp, { seeded }) => {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 620, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean([...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('当前标题')))`, 2000), 'CHECK_HISTORY_ENTRY_READY')
  await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('当前标题')).click()`)
  await cdp.evaluate(`document.querySelector('[data-test="inspector-toggle"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-tab-references"]'))`, 1000), 'CHECK_HISTORY_INSPECTOR_READY')
  await cdp.evaluate(`document.querySelector('[data-test="inspector-tab-references"]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="inspector-tab-history"]')?.getAttribute('aria-selected')==='true'`, 1000), 'CHECK_HISTORY_KEYBOARD_TAB')
  assert.ok(await cdp.waitFor(`document.querySelectorAll('[role="option"]').length===2`, 2000), 'CHECK_HISTORY_TWO_VERSIONS')
  const aria = await cdp.evaluate(`({tabs:[...document.querySelectorAll('[data-test="editor-inspector"] [role="tab"]')].map(el=>({selected:el.getAttribute('aria-selected'),controls:el.getAttribute('aria-controls'),tabindex:el.tabIndex})),options:[...document.querySelectorAll('[role="option"]')].map(el=>el.getAttribute('aria-selected'))})`)
  assert.equal(aria.tabs.filter(tab => tab.selected === 'true' && tab.tabindex === 0).length, 1, 'CHECK_HISTORY_TAB_ARIA')
  assert.ok(aria.tabs.every(tab => tab.controls), 'CHECK_HISTORY_TAB_CONTROLS')
  assert.equal(aria.options.filter(value => value === 'true').length, 1, 'CHECK_HISTORY_LISTBOX_ARIA')
  await cdp.evaluate(`(()=>{const options=[...document.querySelectorAll('[role="option"]')];options[0].focus();options[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))})()`)
  assert.ok(await cdp.waitFor(`[...document.querySelectorAll('[role="option"]')].findIndex(el=>el.getAttribute('aria-selected')==='true')===1`, 500), 'CHECK_HISTORY_LISTBOX_KEYBOARD_SELECTION')
  const keyboard = await cdp.evaluate(`({selected:[...document.querySelectorAll('[role="option"]')].findIndex(el=>el.getAttribute('aria-selected')==='true'),focused:[...document.querySelectorAll('[role="option"]')].indexOf(document.activeElement)})`)
  assert.deepEqual(keyboard, { selected: 1, focused: 1 }, 'CHECK_HISTORY_LISTBOX_KEYBOARD')
  await cdp.evaluate(`[...document.querySelectorAll('[role="option"]')].find(el=>el.textContent.includes('第一版正文')).click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="history-preview"]')?.textContent.includes('第一版标题')`, 500), 'CHECK_HISTORY_PREVIEW_CONTENT')

  await cdp.evaluate(`(()=>{const el=document.querySelector('.title-input');el.value='未保存草稿';el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  const dirty = await cdp.evaluate(`({warning:document.querySelector('[data-test="history-dirty-warning"]')?.textContent,disabled:document.querySelector('[data-test="history-restore"]')?.disabled})`)
  assert.equal(dirty.disabled, true, 'CHECK_HISTORY_DIRTY_BLOCKS_RESTORE')
  assert.match(dirty.warning, /请先保存/, 'CHECK_HISTORY_DIRTY_EXPLAINS_ACTION')
  await cdp.evaluate(`document.querySelector('[data-test="editor-save"]').click()`)
  assert.ok(await cdp.waitFor(`!document.querySelector('[data-test="history-dirty-warning"]')`, 2000), 'CHECK_HISTORY_DIRTY_CLEARED')
  await cdp.evaluate(`document.querySelector('[data-test="history-restore"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="history-restore-confirm"]'))`, 500), 'CHECK_HISTORY_EXPLICIT_CONFIRM')
  await cdp.evaluate(`[...document.querySelectorAll('[data-test="history-restore-confirm"] button')].find(el=>el.textContent.includes('确认恢复')).click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('.title-input')?.value==='第一版标题'`, 2500), 'CHECK_HISTORY_RESTORE_REFRESHES_EDITOR')
  assert.ok(await cdp.waitFor(`document.querySelectorAll('[role="option"]').length===4`, 2000), 'CHECK_HISTORY_RESTORE_PRESERVES_CURRENT')
  const restored = await cdp.evaluate(`({title:document.querySelector('.title-input').value,body:document.querySelector('.body-input').value,status:document.querySelector('[data-test="entry-history"] [role="status"]')?.textContent,list:[...document.querySelectorAll('[role="option"]')].map(el=>el.textContent),entryId:${JSON.stringify(seeded.entryId)}})`)
  assert.deepEqual({ title: restored.title, body: restored.body }, { title: '第一版标题', body: '第一版正文' }, 'CHECK_HISTORY_RESTORED_CONTENT')
  assert.match(restored.status, /可随时撤回/, 'CHECK_HISTORY_UNDO_FEEDBACK')
  await cdp.evaluate(`document.querySelector('[role="option"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="history-preview"]')?.textContent.includes('未保存草稿')`, 500), 'CHECK_HISTORY_SAVED_CURRENT_AVAILABLE')

  const normalShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const normalPng = Buffer.from(normalShot.result.data, 'base64')
  assert.ok(normalPng.length < 100_000, `CHECK_HISTORY_NORMAL_SCREENSHOT_SIZE: ${normalPng.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's20-entry-history.png'), normalPng)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 920, height: 420, deviceScaleFactor: 1, mobile: false })
  const narrow = await cdp.evaluate(`(()=>{const panel=document.querySelector('[data-test="entry-history"]'),box=panel.getBoundingClientRect();return {left:box.left,right:box.right,width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth}})()`)
  assert.equal(narrow.overflow, false, 'CHECK_HISTORY_NARROW_NO_PAGE_OVERFLOW')
  assert.ok(narrow.left >= 0 && narrow.right <= narrow.width + 1, `CHECK_HISTORY_NARROW_CONTAINED: ${JSON.stringify(narrow)}`)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 620, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el=>el.querySelector('.sec')?.textContent.trim()==='加密').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="history-preview"]')?.textContent.includes('解锁保险库')`, 2000), 'CHECK_HISTORY_LOCKED_PLACEHOLDER')
  const locked = await cdp.evaluate(`({text:document.querySelector('[data-test="entry-history"]').textContent,restore:Boolean(document.querySelector('[data-test="history-restore"]')),body:document.body.textContent})`)
  assert.equal(locked.restore, false, 'CHECK_HISTORY_LOCKED_CANNOT_RESTORE')
  for (const secret of ['不可泄漏标题', '不可泄漏正文', '不可泄漏字段']) assert.equal(locked.body.includes(secret), false, `CHECK_HISTORY_LOCKED_NO_LEAK_${secret}`)
  const lockedShot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const lockedPng = Buffer.from(lockedShot.result.data, 'base64')
  assert.ok(lockedPng.length < 100_000, `CHECK_HISTORY_LOCKED_SCREENSHOT_SIZE: ${lockedPng.length}`)
  writeFileSync(join(ROOT, 'docs', 'assets', 's20-entry-history-locked.png'), lockedPng)
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_HISTORY_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s20 entry history UI', JSON.stringify({ aria, keyboard, dirty, restored, narrow, screenshotBytes: { normal: normalPng.length, locked: lockedPng.length } }, null, 2))
})
