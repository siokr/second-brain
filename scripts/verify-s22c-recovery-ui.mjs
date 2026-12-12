import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

await withElectronFixture({ root: ROOT, label: 's22c-recovery-ui' }, async (cdp) => {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1040, height: 680, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('.rail .nav-btn[title="设置"]'))`, 3000), 'CHECK_RECOVERY_SETTINGS_READY')
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="设置"]').click()`)
  await cdp.evaluate(`document.querySelector('[data-test="cat-data"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="backup-restore-panel"]'))`, 1500), 'CHECK_RECOVERY_PANEL_VISIBLE')
  await cdp.evaluate(`document.querySelector('[data-test="backup-restore-panel"]').scrollIntoView({block:'end'})`)
  const state = await cdp.evaluate(`(()=>{const panel=document.querySelector('[data-test="backup-restore-panel"]'),sheet=document.querySelector('[data-test="settings-sheet"]'),text=panel.textContent,box=sheet.getBoundingClientRect();return {text,keyNote:Boolean(document.querySelector('[data-test="restore-key-note"]')),noPrematureKeys:!document.querySelector('[data-test="restore-key-recovery"]')&&!document.querySelector('[data-test="restore-recovery-code"]')&&!document.querySelector('[data-test="restore-password"]'),contained:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight+1,pageOverflow:document.documentElement.scrollWidth>innerWidth}})()`)
  assert.equal(state.keyNote, true, 'CHECK_RECOVERY_KEY_NOTE')
  assert.match(state.text, /备份密码或恢复码/, 'CHECK_RECOVERY_ALTERNATE_KEY_COPY')
  assert.match(state.text, /只用于本次验证，不会保存/, 'CHECK_RECOVERY_EPHEMERAL_COPY')
  assert.equal(state.noPrematureKeys, true, 'CHECK_RECOVERY_KEYS_WAIT_FOR_PACKAGE_SLOTS')
  assert.equal(state.contained, true, 'CHECK_RECOVERY_SHEET_CONTAINED')
  assert.equal(state.pageOverflow, false, 'CHECK_RECOVERY_NO_PAGE_OVERFLOW')

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `CHECK_RECOVERY_SCREENSHOT_SIZE: ${png.length}`)
  mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
  writeFileSync(join(ROOT, 'docs', 'assets', 's22c-recovery-restore.png'), png)

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 420, deviceScaleFactor: 1, mobile: false })
  const short = await cdp.evaluate(`(()=>{const pane=document.querySelector('[data-test="settings-sheet"] .pane'),panel=document.querySelector('[data-test="backup-restore-panel"]');panel.scrollIntoView({block:'end'});return {scrollable:pane.scrollHeight>pane.clientHeight,horizontal:document.documentElement.scrollWidth<=innerWidth,contained:panel.getBoundingClientRect().width<=pane.clientWidth+1}})()`)
  assert.equal(short.scrollable, true, 'CHECK_RECOVERY_SHORT_SCROLLS')
  assert.equal(short.horizontal, true, 'CHECK_RECOVERY_SHORT_NO_HORIZONTAL_OVERFLOW')
  assert.equal(short.contained, true, 'CHECK_RECOVERY_SHORT_CONTAINED')
  assert.equal(cdp.consoleErrors.length, 0, `CHECK_RECOVERY_CONSOLE: ${cdp.consoleErrors.join(' / ')}`)
  console.log('PASS s22c recovery UI', JSON.stringify({ state, short, screenshotBytes: png.length }, null, 2))
})
