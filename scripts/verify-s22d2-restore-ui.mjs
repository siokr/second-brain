import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { createEncryptedBackup } = require('../out/verify/main/backup/encrypted.js')
const { createBackupPackage } = require('../out/verify/main/backup/package.js')
const { countAll } = require('../out/verify/main/backup/index.js')
const { saveContent } = require('../out/verify/main/storage/content-store.js')
const PASSWORD = 'S22D2 演示密码 2026'

await withElectronFixture({
  root: ROOT,
  label: 's22d2-restore-ui',
  app: join(ROOT, 'scripts/fixtures/s22d2-restore-electron.cjs'),
  seed: async ({ workspace }) => {
    const source = join(workspace, 'source'), targets = join(workspace, 'targets'), backups = join(workspace, 'backups')
    mkdirSync(source); mkdirSync(targets)
    const dbPath = join(source, 'second-brain.db'), attachmentsRoot = join(source, 'attachments')
    const app = openAppDatabase(dbPath)
    const role = app.repos.roles.create({ name: '恢复界面演示' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '附件' })
    const entry = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '隔离恢复', bodyMd: '演示数据' })
    const bytes = Buffer.from('S22D2 attachment demo')
    const stored = await saveContent(attachmentsRoot, bytes)
    app.repos.attachments.add({ entryId: entry.id, sha256: stored.sha256, filename: 'demo.txt', mime: 'text/plain', size: bytes.length })
    const counts = countAll(app.db), schemaVersion = app.migration.to
    const backup = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: null, password: PASSWORD, appVersion: '0.1.0', schemaVersion, attachmentsRoot })
    app.close()
    const incompleteText = await createBackupPackage({ password: PASSWORD, appVersion: '0.1.0', schemaVersion, counts, databaseBytes: readFileSync(dbPath), vaultMeta: null, attachments: [] })
    const incompletePath = join(workspace, 'incomplete.sbbak')
    writeFileSync(incompletePath, incompleteText)
    assert.ok(backup.ok && backup.file)
    const emptySource = join(workspace, 'empty-source')
    mkdirSync(emptySource)
    const emptyDb = join(emptySource, 'second-brain.db'), emptyApp = openAppDatabase(emptyDb)
    const emptyBackup = await createEncryptedBackup({ db: emptyApp.db, sourcePath: emptyDb, backupsRoot: join(workspace, 'empty-backups'), vaultMetaPath: null, password: PASSWORD, appVersion: '0.1.0', schemaVersion: emptyApp.migration.to })
    emptyApp.close()
    assert.ok(emptyBackup.ok && emptyBackup.file)
    const selectionFile = join(workspace, 'selection.txt')
    writeFileSync(selectionFile, backup.file)
    writeFileSync(join(workspace, 'fixture.json'), JSON.stringify({ selectionFile, targets }))
    return { packagePath: backup.file, emptyPath: emptyBackup.file, incompletePath, selectionFile, targets, bytes: bytes.length }
  },
  env: ({ workspace }) => {
    const fixture = JSON.parse(readFileSync(join(workspace, 'fixture.json'), 'utf8'))
    return { S22D2_SELECTION_FILE: fixture.selectionFile, S22D2_TARGETS: fixture.targets }
  },
}, async (cdp, { seeded }) => {
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 420, deviceScaleFactor: 1, mobile: false })
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('.rail .nav-btn[title="设置"]'))`, 5000))
  await cdp.evaluate(`document.querySelector('.rail .nav-btn[title="设置"]').click()`)
  await cdp.evaluate(`document.querySelector('[data-test="cat-data"]').click()`)
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-package"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="restore-attachment-preview"]'))`))
  const preview = await cdp.evaluate(`(()=>({text:document.querySelector('[data-test="restore-summary"]').textContent,success:!!document.querySelector('[data-test="restore-success"]')}))()`)
  assert.match(preview.text, new RegExp(`附件（未认证）\\s*1 个 · ${seeded.bytes} B`))
  assert.match(preview.text, /尚未认证的外层包头/)
  assert.equal(preview.success, false)
  await capture(cdp, 's22d2-restore-preview.png', 'restore-summary')
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-parent"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-confirmation"]').textContent.includes('targets')`))
  await cdp.evaluate(`(()=>{const input=document.querySelector('[data-test="restore-password"]');input.value=${JSON.stringify(PASSWORD)};input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  assert.ok(await cdp.waitFor(`!document.querySelector('[data-test="restore-run"]').disabled`))
  await cdp.evaluate(`document.querySelector('[data-test="restore-run"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="restore-success"]'))`, 15000))
  const success = await cdp.evaluate(`(()=>{const pane=document.querySelector('[data-test="settings-sheet"] .pane'),result=document.querySelector('[data-test="restore-success"]');return {text:result.textContent,error:!!document.querySelector('[data-test="restore-error"]'),password:document.querySelector('[data-test="restore-password"]').value,scrollable:pane.scrollHeight>pane.clientHeight,horizontal:document.documentElement.scrollWidth>innerWidth||pane.scrollWidth>pane.clientWidth||result.scrollWidth>result.clientWidth}})()`)
  assert.match(success.text, new RegExp(`附件：1 个 · ${seeded.bytes} B（已认证）`))
  assert.match(success.text, /隔离附件目录：/)
  assert.match(success.text, /应用仍在使用原来的记忆库/)
  assert.equal(success.error, false)
  assert.equal(success.password, '')
  assert.equal(success.scrollable, true)
  assert.equal(success.horizontal, false)
  const marker = success.text.match(/完成标记：([^\s]+restore-complete\.json)/)?.[1]
  assert.ok(marker && existsSync(marker))
  await capture(cdp, 's22d2-restore-success.png', 'restore-success')
  writeFileSync(seeded.selectionFile, seeded.emptyPath)
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-package"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-attachment-preview"]')?.textContent.includes('0 个 · 0 B')`))
  const emptyPreview = await cdp.evaluate(`document.querySelector('[data-test="restore-summary"]').textContent`)
  assert.match(emptyPreview, /旧包或无附件的包显示 0 个/)
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-parent"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-confirmation"]').textContent.includes('targets')`))
  await fill(cdp, 'restore-target-name', 'empty-restored')
  await fill(cdp, 'restore-password', PASSWORD)
  await cdp.evaluate(`document.querySelector('[data-test="restore-run"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-success"]')?.textContent.includes('0 个 · 0 B')`, 15000))
  const emptyResult = await cdp.evaluate(`document.querySelector('[data-test="restore-success"]').textContent`)
  assert.match(emptyResult, /0 个附件，无附件目录/)
  assert.ok(existsSync(join(seeded.targets, 'empty-restored', 'restore-complete.json')))
  writeFileSync(seeded.selectionFile, seeded.incompletePath)
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-package"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-attachment-preview"]')?.textContent.includes('0 个 · 0 B')`))
  await cdp.evaluate(`document.querySelector('[data-test="restore-pick-parent"]').click()`)
  assert.ok(await cdp.waitFor(`document.querySelector('[data-test="restore-confirmation"]').textContent.includes('targets')`))
  await fill(cdp, 'restore-target-name', 'incomplete-restored')
  await fill(cdp, 'restore-password', PASSWORD)
  await cdp.evaluate(`document.querySelector('[data-test="restore-run"]').click()`)
  assert.ok(await cdp.waitFor(`Boolean(document.querySelector('[data-test="restore-error"]'))`, 15000))
  const failure = await cdp.evaluate(`(()=>({error:document.querySelector('[data-test="restore-error"]').textContent,success:!!document.querySelector('[data-test="restore-success"]'),password:document.querySelector('[data-test="restore-password"]').value}))()`)
  assert.match(failure.error, /修复缺失、损坏或超限的附件后重新备份/)
  assert.equal(failure.success, false)
  assert.equal(failure.password, '')
  assert.ok(!failure.error.includes(PASSWORD))
  assert.ok(!existsSync(join(seeded.targets, 'incomplete-restored')))
  assert.deepEqual(cdp.consoleErrors, [])
  console.log('PASS s22d2 restore UI', JSON.stringify({ preview, success, emptyResult, failure, bytes: seeded.bytes }))
})

async function fill(cdp, test, value) {
  await cdp.evaluate(`(()=>{const input=document.querySelector('[data-test="${test}"]');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
}

async function capture(cdp, file, target) {
  await cdp.evaluate(`document.querySelector('[data-test="${target}"]').scrollIntoView({block:'center'})`)
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const png = Buffer.from(shot.result.data, 'base64')
  assert.ok(png.length < 100_000, `${file}: ${png.length}`)
  writeFileSync(join(ROOT, 'docs/assets', file), png)
}
