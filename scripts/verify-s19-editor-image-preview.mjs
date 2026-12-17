import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

/*
 * 编辑框内嵌图片 + 八向导柄自由缩放（用户 2026-12-16 反馈）：
 * 图片直接显示在正文里原来的位置（不再有单独的缩略图条），
 * 选中后四角四边共八个把手可以像 Windows 窗口那样拖拽缩放，
 * 宽度是任意百分比（10–100），仍然写回 Markdown 的 `{width=N%}`。
 */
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
  assert.ok(await cdp.waitFor(`document.querySelectorAll('[data-test="editor-inline-body"] .body-image').length===1`, 5000), 'CHECK_IMAGE_INLINE_IN_EDITOR')
  assert.ok(await cdp.waitFor(`document.querySelector('.body-image img')?.complete && document.querySelector('.body-image img')?.naturalWidth>0`, 3000), 'CHECK_IMAGE_INLINE_DECODED')

  const initial = await cdp.evaluate(`(()=>{
    const body=document.querySelector('[data-test="editor-inline-body"]'),figure=body.querySelector('.body-image'),img=figure.querySelector('img'),rect=figure.getBoundingClientRect()
    return {strip:Boolean(document.querySelector('[data-test="editor-image-strip"]')),inside:body.contains(figure),
      handles:[...figure.querySelectorAll('[data-handle]')].map(el=>el.dataset.handle).sort().join(','),
      draft:body.getAttribute('data-body-md'),width:rect.width,container:figure.parentElement.clientWidth,natural:[img.naturalWidth,img.naturalHeight],
      figureArea:figure.getBoundingClientRect().top>=body.getBoundingClientRect().top}
  })()`)
  assert.equal(initial.strip, false, 'CHECK_IMAGE_NO_STRIP')
  assert.equal(initial.inside, true, 'CHECK_IMAGE_SITS_IN_BODY')
  assert.equal(initial.handles, 'e,n,ne,nw,s,se,sw,w', 'CHECK_IMAGE_EIGHT_HANDLES')
  assert.match(initial.draft, /^图片放在这里：\n!\[\]\(attachment:\/\/[0-9a-f]{64}\)/, 'CHECK_IMAGE_MARKUP_INSERTED')

  /* 编辑态「一张纸」：文字块与图片块最终落到的背景色必须相同（二者都透明、共用 inline-body 的底色）。 */
  const surface = await cdp.evaluate(`(()=>{
    const effective=(el)=>{for(let n=el;n;n=n.parentElement){const c=getComputedStyle(n).backgroundColor;if(c&&c!=='rgba(0, 0, 0, 0)')return c}return 'rgba(0, 0, 0, 0)'}
    const body=document.querySelector('[data-test="editor-inline-body"]'),ta=body.querySelector('.body-input'),fig=body.querySelector('.body-image')
    return {text:effective(ta),image:effective(fig),surface:getComputedStyle(body).backgroundColor,own:[getComputedStyle(ta).backgroundColor,getComputedStyle(fig).backgroundColor]}
  })()`)
  assert.notEqual(surface.surface, 'rgba(0, 0, 0, 0)', `CHECK_IMAGE_SHARED_SURFACE: editor surface must have a real background: ${JSON.stringify(surface)}`)
  assert.equal(surface.text, surface.image, `CHECK_IMAGE_SHARED_SURFACE: text and image blocks must resolve to the same effective background: ${JSON.stringify(surface)}`)

  /* 边把手（e）与角把手（se）各拖一次：宽度按拖出的像素 / 容器宽换成任意百分比 */
  const dragHandle = (handle, dx, dy) => cdp.evaluate(`(()=>{
    const figure=document.querySelector('.body-image'),rect=figure.getBoundingClientRect(),target=figure.querySelector('[data-handle="${handle}"]')
    const x='${handle}'.includes('e')?rect.right:'${handle}'.includes('w')?rect.left:rect.left+rect.width/2
    const y='${handle}'.includes('s')?rect.bottom:'${handle}'.includes('n')?rect.top:rect.top+rect.height/2
    const container=figure.parentElement.clientWidth,before=rect.width
    target.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:7,clientX:x,clientY:y}))
    window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:7,clientX:x+${dx},clientY:y+${dy}}))
    window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7}))
    return {before,container}
  })()`)
  const edge = await dragHandle('e', 41, 0)
  assert.ok(await cdp.waitFor(`/\\{width=\\d+%\\}/.test(document.querySelector('[data-test="editor-inline-body"]').getAttribute('data-body-md'))`, 2000), 'CHECK_IMAGE_RESIZE_WRITES_DRAFT')
  const afterEdge = await cdp.evaluate(`(()=>{const body=document.querySelector('[data-test="editor-inline-body"]'),figure=body.querySelector('.body-image');return {draft:body.getAttribute('data-body-md'),width:figure.getBoundingClientRect().width}})()`)
  const edgePercent = Number(/\{width=(\d+)%\}/.exec(afterEdge.draft)[1])
  const edgeExpected = Math.min(100, Math.max(10, Math.round((edge.before + 41) / edge.container * 100)))
  assert.equal(edgePercent, edgeExpected, `CHECK_IMAGE_EDGE_FREE_PERCENT: ${JSON.stringify({ edgePercent, edgeExpected, edge })}`)
  assert.ok(afterEdge.width > edge.before, `CHECK_IMAGE_EDGE_GREW: ${JSON.stringify({ before: edge.before, after: afterEdge.width })}`)

  const beforeCorner = await cdp.evaluate(`document.querySelector('.body-image').getBoundingClientRect().width`)
  await dragHandle('se', 23, 23)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="editor-inline-body"]').getAttribute('data-body-md')!==${JSON.stringify(afterEdge.draft)}`, 2000), 'CHECK_IMAGE_CORNER_WRITES_DRAFT')
  const afterCorner = await cdp.evaluate(`(()=>{const body=document.querySelector('[data-test="editor-inline-body"]'),figure=body.querySelector('.body-image');return {draft:body.getAttribute('data-body-md'),width:figure.getBoundingClientRect().width}})()`)
  const cornerPercent = Number(/\{width=(\d+)%\}/.exec(afterCorner.draft)[1])
  assert.ok(cornerPercent >= edgePercent, `CHECK_IMAGE_CORNER_FREE_PERCENT: ${JSON.stringify({ cornerPercent, edgePercent })}`)
  assert.ok(afterCorner.width > beforeCorner, `CHECK_IMAGE_CORNER_GREW: ${JSON.stringify({ beforeCorner, after: afterCorner.width })}`)

  const ratio = await cdp.evaluate(`(()=>{const img=document.querySelector('.body-image img'),rect=img.getBoundingClientRect();return {width:rect.width,height:rect.height,natural:[img.naturalWidth,img.naturalHeight]}})()`)
  assert.ok(Math.abs(ratio.height / ratio.width - ratio.natural[1] / ratio.natural[0]) < .05, `CHECK_IMAGE_ASPECT_RATIO: ${JSON.stringify(ratio)}`)

  await cdp.evaluate(`[...document.querySelectorAll('[aria-label="编辑模式"] button')].find(el=>el.textContent.trim()==='预览').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('.preview img')?.complete && document.querySelector('.preview img')?.naturalWidth>0`, 3000), 'CHECK_IMAGE_RENDERED_PREVIEW')
  const rendered = await cdp.evaluate(`(()=>{const image=document.querySelector('.preview img'),preview=document.querySelector('.preview');const box=image.getBoundingClientRect(),host=preview.getBoundingClientRect();return {width:image.style.width,height:image.style.height,contained:box.left>=host.left&&box.right<=host.right,natural:[image.naturalWidth,image.naturalHeight]}})()`)
  assert.deepEqual({ width: rendered.width, height: rendered.height, contained: rendered.contained }, { width: `${cornerPercent}%`, height: 'auto', contained: true }, 'CHECK_IMAGE_SIZE_RENDERED')

  await cdp.evaluate(`[...document.querySelectorAll('[aria-label="编辑模式"] button')].find(el=>el.textContent.trim()==='编辑').click()`)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 460, deviceScaleFactor: 1, mobile: false })
  const narrow = await cdp.evaluate(`(()=>{const body=document.querySelector('[data-test="editor-inline-body"]'),image=document.querySelector('.body-image'),editor=document.querySelector('.editor');const box=image.getBoundingClientRect(),host=editor.getBoundingClientRect();return {contained:box.left>=host.left&&box.right<=host.right,overflow:body.scrollWidth<=body.clientWidth+1}})()`)
  assert.equal(narrow.contained, true, 'CHECK_IMAGE_NARROW_CONTAINED')
  assert.equal(narrow.overflow, true, 'CHECK_IMAGE_NARROW_NO_OVERFLOW')

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_IMAGE_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's19-editor-image-preview.png'), png)
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_IMAGE_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s19 editor inline image resize', JSON.stringify({ initial, edge: { percent: edgePercent, expected: edgeExpected }, corner: { percent: cornerPercent }, ratio, rendered, narrow, screenshotBytes: png.length }, null, 2))
})
