import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const role = app.repos.roles.create({ name: '宽度验证' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '可调模块' })
    app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '宽度测试条目', bodyMd: '验证模块宽度' })
  } finally { app.close() }
}

await withElectronFixture({
  root: ROOT,
  label: 's19-panel-widths',
  seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
}, async cdp => {
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="sidebar-width-split"]'))`, 2000), 'CHECK_WIDTH_SIDEBAR_READY')

  const sidebarBefore = await cdp.evaluate(`document.querySelector('[data-test="workspace-sidebar"]').getBoundingClientRect().width`)
  const handle = await cdp.evaluate(`(()=>{const r=document.querySelector('[data-test="sidebar-width-split"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: handle.x, y: handle.y, button: 'left', buttons: 1, clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: handle.x + 64, y: handle.y, button: 'left', buttons: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: handle.x + 64, y: handle.y, button: 'left', buttons: 0, clickCount: 1 })
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="workspace-sidebar"]').getBoundingClientRect().width>${sidebarBefore + 48}`, 1000), 'CHECK_WIDTH_MOUSE_DRAG')
  const sidebarDragged = await cdp.evaluate(`({width:document.querySelector('[data-test="workspace-sidebar"]').getBoundingClientRect().width,stored:Number(localStorage.getItem('second-brain:panel-width:memory'))})`)
  assert.equal(sidebarDragged.width, sidebarDragged.stored, 'CHECK_WIDTH_SIDEBAR_PERSISTED')

  await cdp.send('Page.reload', { ignoreCache: true })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="workspace-sidebar"]'))`, 3000), 'CHECK_WIDTH_RELOAD_READY')
  const sidebarReloaded = await cdp.evaluate(`document.querySelector('[data-test="workspace-sidebar"]').getBoundingClientRect().width`)
  assert.equal(sidebarReloaded, sidebarDragged.stored, 'CHECK_WIDTH_RELOAD_PRESERVED')

  await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el=>el.textContent.includes('宽度测试条目')).click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-toggle"]'))`, 1000), 'CHECK_WIDTH_EDITOR_READY')
  await cdp.evaluate(`document.querySelector('[data-test="inspector-toggle"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-width-split"]'))`, 1000), 'CHECK_WIDTH_INSPECTOR_READY')
  const inspectorBefore = await cdp.evaluate(`document.querySelector('[data-test="editor-inspector"]').getBoundingClientRect().width`)
  await cdp.evaluate(`(()=>{const el=document.querySelector('[data-test="inspector-width-split"]');el.focus();el.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}))})()`)
  const inspectorAfter = await cdp.evaluate(`({width:document.querySelector('[data-test="editor-inspector"]').getBoundingClientRect().width,stored:Number(localStorage.getItem('second-brain:panel-width:inspector')),focused:document.activeElement===document.querySelector('[data-test="inspector-width-split"]'),overflow:document.querySelector('.inspector-body').scrollWidth<=document.querySelector('.inspector-body').clientWidth})`)
  assert.deepEqual({ grew: inspectorAfter.width === inspectorBefore + 16, stored: inspectorAfter.stored === inspectorAfter.width, focused: inspectorAfter.focused, overflow: inspectorAfter.overflow }, { grew: true, stored: true, focused: true, overflow: true }, 'CHECK_WIDTH_INSPECTOR_KEYBOARD')

  await cdp.evaluate(`document.querySelector('[data-nav="graph"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="graph-width-split"]'))`, 2000), 'CHECK_WIDTH_GRAPH_READY')
  await cdp.evaluate(`(()=>{const el=document.querySelector('[data-test="graph-width-split"]');el.focus();el.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));el.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}))})()`)
  const graphBounds = await cdp.evaluate(`({width:document.querySelector('[data-graph-workbench]').getBoundingClientRect().width,stored:Number(localStorage.getItem('second-brain:panel-width:graph')),min:document.querySelector('[data-test="graph-width-split"]').getAttribute('aria-valuemin'),now:document.querySelector('[data-test="graph-width-split"]').getAttribute('aria-valuenow')})`)
  assert.deepEqual(graphBounds, { width: 200, stored: 200, min: '200', now: '200' }, 'CHECK_WIDTH_GRAPH_BOUNDS')

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 700, height: 520, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(`document.querySelector('[data-nav="memory"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="workspace-sidebar"]').getBoundingClientRect().width===240`, 1000), 'CHECK_WIDTH_NARROW_SIDEBAR_DEFAULT')
  const narrowMemory = await cdp.evaluate(`(()=>{const handle=document.querySelector('[data-test="sidebar-width-split"]');return {disabled:handle.getAttribute('aria-disabled'),tabindex:handle.getAttribute('tabindex'),display:getComputedStyle(handle).display,overflow:document.documentElement.scrollWidth<=innerWidth}})()`)
  assert.deepEqual(narrowMemory, { disabled: 'true', tabindex: '-1', display: 'none', overflow: true }, 'CHECK_WIDTH_NARROW_DISABLED')
  await cdp.evaluate(`document.querySelector('[data-nav="graph"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-graph-workbench]').getBoundingClientRect().width===200`, 1000), 'CHECK_WIDTH_NARROW_GRAPH_DEFAULT')
  const narrowGraph = await cdp.evaluate(`({disabled:document.querySelector('[data-test="graph-width-split"]').getAttribute('aria-disabled'),overflow:document.documentElement.scrollWidth<=innerWidth})`)
  assert.deepEqual(narrowGraph, { disabled: 'true', overflow: true }, 'CHECK_WIDTH_NARROW_GRAPH')

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false })
  await cdp.evaluate(`document.querySelector('[data-nav="memory"]').click()`)
  await cdp.evaluate(`document.querySelector('[data-test="inspector-toggle"]')?.click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-width-split"]'))`, 1000), 'CHECK_WIDTH_SCREENSHOT_READY')
  await cdp.evaluate(`document.querySelector('[data-test="sidebar-width-split"]').focus()`)
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_WIDTH_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's19-workspace-widths.png'), png)
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_WIDTH_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s19 persistent workspace widths', JSON.stringify({ sidebarBefore, sidebarDragged, sidebarReloaded, inspectorBefore, inspectorAfter, graphBounds, narrowMemory, narrowGraph, screenshotBytes: png.length }, null, 2))
})
