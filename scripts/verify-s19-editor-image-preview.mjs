import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8Dwn4GBgYGJAQoAHgQCAf6OeJQAAAAASUVORK5CYII='

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const role = app.repos.roles.create({ name: '编辑者' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '图片记录' })
    app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '图片排版草稿', bodyMd: '图片放在这里：\n' })
  } finally { app.close() }
}

await withElectronFixture({
  root: ROOT,
  label: 's19-editor-image-preview',
  seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
}, async cdp => {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 520, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean([...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('图片排版草稿')))`, 1800), 'CHECK_IMAGE_ENTRY_READY')
  await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('图片排版草稿')).click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('.body-input'))`, 1000), 'CHECK_IMAGE_EDITOR_READY')

  const pasted = await cdp.evaluate(`(()=>{
    const textarea=document.querySelector('.body-input');textarea.focus();textarea.setSelectionRange(textarea.value.length,textarea.value.length)
    const bytes=Uint8Array.from(atob(${JSON.stringify(PNG)}),char=>char.charCodeAt(0))
    const transfer=new DataTransfer();transfer.items.add(new File([bytes],'proof.png',{type:'image/png'}))
    return textarea.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}))
  })()`)
  assert.equal(pasted, false, 'CHECK_IMAGE_PASTE_INTERCEPTED')
  assert.ok(await cdp.waitFor(`document.querySelectorAll('[data-test="editor-image-strip"] .image-card').length===1`, 5000), 'CHECK_IMAGE_PREVIEW_APPEARS')
  assert.ok(await cdp.waitFor(`document.querySelector('.image-card img')?.complete && document.querySelector('.image-card img')?.naturalWidth>0`, 3000), 'CHECK_IMAGE_PREVIEW_DECODED')
  const inserted = await cdp.evaluate(`document.querySelector('.body-input').value`)
  assert.match(inserted, /!\[\]\(attachment:\/\/[0-9a-f]{64}\)/, 'CHECK_IMAGE_MARKUP_INSERTED')

  await cdp.evaluate(`document.querySelector('.image-card').focus()`)
  await cdp.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}))`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-image-size-controls"]'))`, 500), 'CHECK_IMAGE_SELECTED')
  await cdp.evaluate(`[...document.querySelectorAll('[data-test="editor-image-size-controls"] button')].find(el=>el.textContent.trim()==='50%').focus()`)
  await cdp.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true}))`)
  const resizedDraft = await cdp.evaluate(`({body:document.querySelector('.body-input').value,selected:document.querySelector('.image-card').getAttribute('aria-pressed'),pressed:[...document.querySelectorAll('[data-test="editor-image-size-controls"] button')].find(el=>el.textContent.trim()==='50%').getAttribute('aria-pressed')})`)
  assert.match(resizedDraft.body, /\{width=50%\}/, 'CHECK_IMAGE_SIZE_WRITES_DRAFT')
  assert.deepEqual({ selected: resizedDraft.selected, pressed: resizedDraft.pressed }, { selected: 'true', pressed: 'true' }, 'CHECK_IMAGE_SELECTION_PERSISTS')

  await cdp.evaluate(`[...document.querySelectorAll('[aria-label="编辑模式"] button')].find(el=>el.textContent.trim()==='预览').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('.preview img')?.complete && document.querySelector('.preview img')?.naturalWidth>0`, 3000), 'CHECK_IMAGE_RENDERED_PREVIEW')
  const rendered = await cdp.evaluate(`(()=>{const image=document.querySelector('.preview img'),preview=document.querySelector('.preview');const box=image.getBoundingClientRect(),host=preview.getBoundingClientRect();return {width:image.style.width,height:image.style.height,contained:box.left>=host.left&&box.right<=host.right,natural:[image.naturalWidth,image.naturalHeight]}})()`)
  assert.deepEqual({ width: rendered.width, height: rendered.height, contained: rendered.contained }, { width: '50%', height: 'auto', contained: true }, 'CHECK_IMAGE_SIZE_RENDERED')

  await cdp.evaluate(`[...document.querySelectorAll('[aria-label="编辑模式"] button')].find(el=>el.textContent.trim()==='编辑').click()`)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 460, deviceScaleFactor: 1, mobile: false })
  const narrow = await cdp.evaluate(`(()=>{const strip=document.querySelector('[data-test="editor-image-strip"]'),editor=document.querySelector('.editor'),box=strip.getBoundingClientRect(),host=editor.getBoundingClientRect();return {contained:box.left>=host.left&&box.right<=host.right,overflow:strip.scrollWidth<=strip.clientWidth+1,selected:document.querySelector('.image-card').getAttribute('aria-pressed')}})()`)
  assert.equal(narrow.contained, true, 'CHECK_IMAGE_NARROW_CONTAINED')
  assert.equal(narrow.selected, 'true', 'CHECK_IMAGE_NARROW_SELECTION')

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_IMAGE_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's19-editor-image-preview.png'), png)
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_IMAGE_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s19 editor image preview and resize', JSON.stringify({ inserted, resizedDraft, rendered, narrow, screenshotBytes: png.length }, null, 2))
})
