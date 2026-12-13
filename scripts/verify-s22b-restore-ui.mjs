import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

await withElectronFixture({ root: ROOT, label: 's22b-restore-ui' }, async (cdp) => {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 680, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('.rail .nav-btn[title="设置"]'))`, 3000), 'CHECK_RESTORE_SETTINGS_READY')
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="设置"]').click()`)
  await cdp.evaluate(`document.querySelector('[data-test="cat-data"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="backup-restore-panel"]'))`, 1500), 'CHECK_RESTORE_PANEL_VISIBLE')
  await cdp.evaluate(`document.querySelector('[data-test="backup-restore-panel"]').scrollIntoView({block:'end'})`)
  const state = await cdp.evaluate(`(()=>{const panel=document.querySelector('[data-test="backup-restore-panel"]'),sheet=document.querySelector('[data-test="settings-sheet"]'),run=document.querySelector('[data-test="restore-run"]'),text=panel.textContent;const box=sheet.getBoundingClientRect();return {text,runText:run.textContent.trim(),disabled:run.disabled,contained:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight+1,pageOverflow:document.documentElement.scrollWidth>innerWidth,controls:['restore-pick-package','restore-pick-parent','restore-target-name','restore-run'].every(key=>document.querySelector('[data-test="'+key+'"]')),credentialDeferred:!document.querySelector('[data-test="restore-password"]')&&!document.querySelector('[data-test="restore-recovery-code"]')}})()`)
  assert.equal(state.runText, '确认隔离恢复', 'CHECK_RESTORE_EXPLICIT_CONFIRM')
  assert.equal(state.disabled, true, 'CHECK_RESTORE_INCOMPLETE_DISABLED')
  assert.equal(state.controls, true, 'CHECK_RESTORE_ALL_CONTROLS')
  assert.equal(state.credentialDeferred, true, 'CHECK_RESTORE_CREDENTIAL_WAITS_FOR_PACKAGE')
  assert.match(state.text, /不会覆盖当前记忆库/, 'CHECK_RESTORE_NO_OVERWRITE_COPY')
  assert.match(state.text, /不会自动切换/, 'CHECK_RESTORE_NO_SWITCH_COPY')
  assert.match(state.text, /验证通过的附件会恢复到隔离目录/, 'CHECK_RESTORE_ATTACHMENT_BOUNDARY')
  assert.equal(state.contained, true, 'CHECK_RESTORE_SHEET_CONTAINED')
  assert.equal(state.pageOverflow, false, 'CHECK_RESTORE_NO_PAGE_OVERFLOW')

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_RESTORE_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's22b-restore-entry.png'), png)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 420, deviceScaleFactor: 1, mobile: false })
  const short = await cdp.evaluate(`(()=>{const pane=document.querySelector('[data-test="settings-sheet"] .pane'),panel=document.querySelector('[data-test="backup-restore-panel"]');panel.scrollIntoView({block:'end'});const p=panel.getBoundingClientRect(),s=document.querySelector('[data-test="settings-sheet"]').getBoundingClientRect();return {scrollable:pane.scrollHeight>pane.clientHeight,sheet:s.bottom<=innerHeight+1,horizontal:document.documentElement.scrollWidth<=innerWidth,panelWidth:p.width,paneWidth:pane.clientWidth}})()`)
  assert.equal(short.scrollable, true, 'CHECK_RESTORE_SHORT_WINDOW_SCROLLS')
  assert.equal(short.sheet, true, 'CHECK_RESTORE_SHORT_SHEET_CONTAINED')
  assert.equal(short.horizontal, true, 'CHECK_RESTORE_SHORT_NO_HORIZONTAL_OVERFLOW')
  assert.ok(short.panelWidth <= short.paneWidth + 1, 'CHECK_RESTORE_SHORT_PANEL_CONTAINED')
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_RESTORE_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s22b restore UI', JSON.stringify({ state, short, screenshotBytes: png.length }, null, 2))
})
