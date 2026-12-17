import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { Vault } = require('../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../out/verify/main/crypto/store.js')
const MAIN_PASSWORD = 'S22F 主密码 2026'
const BACKUP_PASSWORD = 'S22F 备份密码 2026'

await withElectronFixture({
  root: ROOT,
  label: 's22f-backup-path',
  seed: async ({ userData }) => {
    const app = openAppDatabase(join(userData, 'second-brain.db'))
    try {
      const role = app.repos.roles.create({ name: '路径演示' })
      const branch = app.repos.branches.create({ roleId: role.id, name: '本地' })
      app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '演示条目', bodyMd: '仅用于验收' })
      const vault = new Vault(new VaultStore(userData), app.db)
      await vault.initialize(MAIN_PASSWORD)
      vault.lock()
    } finally { app.close() }
  }
}, async (cdp) => {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 620, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('.rail .nav-btn[title="保险库"]'))`, 5000))
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="保险库"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('input[autocomplete="current-password"]'))`))
  await cdp.evaluate(`(()=>{const input=document.querySelector('input[autocomplete="current-password"]');input.value=${JSON.stringify(MAIN_PASSWORD)};input.dispatchEvent(new Event('input',{bubbles:true}));[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='解锁').click()})()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="backup-password"]'))`))
  await fill(cdp, 'backup-password', BACKUP_PASSWORD)
  await cdp.evaluate(`document.querySelector('[data-test="backup-save-password"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('.ok-text')?.textContent.includes('备份密码已保存')`))
  await cdp.evaluate(`document.querySelector('[data-test="backup-run"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="backup-result-path"]'))`, 25000))
  const state = await cdp.evaluate(`(async()=>{const result=document.querySelector('[data-test="backup-result-path"] code');const latest=document.querySelector('[data-test="backup-latest-path"] code');const status=await window.bridge.backupStatus();return {result:result?.textContent.trim(),latest:latest?.textContent.trim(),ipc:status.backups[0]?.file,message:document.querySelector('.ok-text')?.textContent ?? '',horizontal:document.documentElement.scrollWidth>innerWidth||document.querySelector('.panel-body').scrollWidth>document.querySelector('.panel-body').clientWidth}})()`)
  assert.match(state.message, /备份完成并已验证可还原/)
  assert.ok(state.result?.endsWith('second-brain.sbbak'))
  assert.equal(state.result, state.latest)
  assert.equal(state.result, state.ipc)
  assert.ok(existsSync(state.result))
  const marker = JSON.parse(readFileSync(join(dirname(state.result), 'verified.json'), 'utf8'))
  const digest = createHash('sha256').update(readFileSync(state.result)).digest('hex')
  assert.ok(Object.values(marker).some(value => typeof value === 'string' && value.toLowerCase() === digest), 'verified marker must bind package SHA-256')
  assert.equal(state.horizontal, false)
  if (!process.argv.includes('--no-screenshot')) {
    await cdp.evaluate(`document.querySelector('[data-test="backup-result-path"]').scrollIntoView({block:'center'})`)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const png = Buffer.from(shot.result.data, 'base64')
    assert.ok(png.length < 100_000, `s22f-backup-path.png: ${png.length}`)
    writeFileSync(join(ROOT, 'docs/assets/s22f-backup-path.png'), png)
  }
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="搜索"]').click()`)
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="保险库"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="backup-latest-path"]'))`))
  const reopened = await cdp.evaluate(`(()=>({result:!!document.querySelector('[data-test="backup-result-path"]'),latest:document.querySelector('[data-test="backup-latest-path"] code')?.textContent.trim()}))()`)
  assert.equal(reopened.result, false)
  assert.equal(reopened.latest, state.result)
  if (!process.argv.includes('--no-screenshot')) {
    await cdp.evaluate(`document.querySelector('[data-test="backup-latest-path"]').scrollIntoView({block:'center'})`)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const png = Buffer.from(shot.result.data, 'base64')
    assert.ok(png.length < 100_000, `s22f-backup-reopen.png: ${png.length}`)
    writeFileSync(join(ROOT, 'docs/assets/s22f-backup-reopen.png'), png)
  }
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS s22f backup path: real verified package, immediate path, reopened path, narrow layout')
})

async function fill(cdp, test, value) {
  await cdp.evaluate(`(()=>{const input=document.querySelector('[data-test="${test}"]');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
}
