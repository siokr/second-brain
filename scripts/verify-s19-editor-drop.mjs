import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8Dwn4GBgYGJAQoAHgQCAf6OeJQAAAAASUVORK5CYII='

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const role = app.repos.roles.create({ name: '拖入测试' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '外部文件' })
    const entry = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '拖入文件草稿', bodyMd: '光标放在这里' })
    return { branchId: branch.id, entryId: entry.id, originalBody: entry.bodyMd }
  } finally { app.close() }
}

await withElectronFixture({
  root: ROOT,
  label: 's19-editor-drop',
  seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
}, async (cdp, { seeded }) => {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 520, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean([...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('拖入文件草稿')))`, 2000), 'CHECK_DROP_ENTRY_READY')
  await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('拖入文件草稿')).click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-drop-zone"]'))`, 1000), 'CHECK_DROP_ZONE_READY')

  const internal = await cdp.evaluate(`(()=>{
    const zone=document.querySelector('[data-test="editor-drop-zone"]'),transfer=new DataTransfer();transfer.setData('text/plain','内部文字')
    const allowed=zone.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer}))
    return {allowed,active:zone.classList.contains('drag-active')}
  })()`)
  assert.deepEqual(internal, { allowed: true, active: false }, 'CHECK_INTERNAL_TEXT_DRAG_UNTOUCHED')

  const entered = await cdp.evaluate(`(()=>{
    const textarea=document.querySelector('.body-input'),zone=document.querySelector('[data-test="editor-drop-zone"]')
    textarea.focus();textarea.setSelectionRange(2,2)
    const bytes=Uint8Array.from(atob(${JSON.stringify(PNG)}),char=>char.charCodeAt(0)),transfer=new DataTransfer()
    transfer.items.add(new File([bytes],'outside.png',{type:'image/png'}))
    transfer.items.add(new File(['external-note'],'outside.txt',{type:'text/plain'}))
    window.__s19DropTransfer=transfer
    const allowed=zone.dispatchEvent(new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:transfer}))
    return {prevented:!allowed}
  })()`)
  assert.deepEqual(entered, { prevented: true }, 'CHECK_FILE_DRAG_PREVENTED')
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="editor-drop-zone"]')?.classList.contains('drag-active') && document.querySelector('.drop-feedback')?.textContent.trim()==='松开以导入文件'`, 500), 'CHECK_FILE_DRAG_FEEDBACK')

  const dropped = await cdp.evaluate(`(()=>{const zone=document.querySelector('[data-test="editor-drop-zone"]');const allowed=zone.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:window.__s19DropTransfer}));return {prevented:!allowed}})()`)
  assert.deepEqual(dropped, { prevented: true }, 'CHECK_FILE_DROP_PREVENTED')
  assert.ok(await cdp.waitFor(`!document.querySelector('[data-test="editor-drop-zone"]')?.classList.contains('drag-active')`, 500), 'CHECK_FILE_DROP_FEEDBACK_CLEARED')

  let attachments = []
  for (let attempt = 0; attempt < 50; attempt += 1) {
    attachments = await cdp.evaluate(`window.bridge.listAttachments(${JSON.stringify(seeded.entryId)})`)
    if (attachments.length === 2) break
    await delay(100)
  }
  assert.ok(attachments.some(item => item.mime === 'image/png'), 'CHECK_DROP_IMAGE_ATTACHMENT')
  assert.ok(attachments.some(item => item.filename === 'outside.txt' && item.mime === 'text/plain'), 'CHECK_DROP_REGULAR_ATTACHMENT')
  assert.equal(attachments.length, 2, `CHECK_DROP_ATTACHMENTS: ${JSON.stringify(attachments)}`)

  assert.ok(await cdp.waitFor(`document.querySelectorAll('[data-test="editor-inline-body"] .body-image').length===1`, 3000), 'CHECK_DROP_IMAGE_PREVIEW')
  const draft = await cdp.evaluate(`document.querySelector('[data-test="editor-inline-body"]').getAttribute('data-body-md')`)
  assert.match(draft, /^光标[\s\S]*!\[\]\(attachment:\/\/[0-9a-f]{64}\)[\s\S]*放在这里$/, 'CHECK_DROP_IMAGE_MARKUP')
  assert.ok(!draft.includes('outside.txt'), 'CHECK_DROP_REGULAR_FILE_NOT_IN_BODY')
  const stored = await cdp.evaluate(`window.bridge.listEntries(${JSON.stringify(seeded.branchId)})`)
  assert.equal(stored.items.find(item => item.id === seeded.entryId)?.bodyMd, seeded.originalBody, 'CHECK_DROP_DRAFT_NOT_SAVED')

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 460, deviceScaleFactor: 1, mobile: false })
  const narrow = await cdp.evaluate(`(()=>{
    const zone=document.querySelector('[data-test="editor-drop-zone"]'),transfer=new DataTransfer();transfer.items.add(new File(['shot'],'shot.txt',{type:'text/plain'}))
    zone.dispatchEvent(new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:transfer}))
    const box=zone.getBoundingClientRect(),host=document.querySelector('.editor').getBoundingClientRect()
    return {contained:box.left>=host.left&&box.right<=host.right,hint:document.getElementById('editor-drop-hint')?.textContent.trim()}
  })()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="editor-drop-zone"]')?.classList.contains('drag-active')`, 500), 'CHECK_DROP_NARROW_ACTIVE')
  assert.deepEqual(narrow, { contained: true, hint: '可拖入图片插入正文，其他文件将作为附件' }, 'CHECK_DROP_NARROW_FEEDBACK')
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_DROP_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's19-editor-external-drop.png'), png)
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_DROP_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s19 editor external file drop', JSON.stringify({ internal, entered, dropped, attachments: attachments.map(({ filename, mime, size })=>({ filename, mime, size })), draft, narrow, screenshotBytes: png.length }, null, 2))
})
