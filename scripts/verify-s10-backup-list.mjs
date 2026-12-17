import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

/*
 * S10 / 使用反馈：保险库里的「备份列表」不能把每个包整读一遍。
 *
 * 以前 listEncryptedBackups 对每个备份文件 readBackupPackageText（整包读入）再做 base64 + JSON.parse，
 * 只为了拿不解密就能读的明文 header；目录里攒着十来个几 MB 的包时，点「保险库」要等约 1 秒。
 * 现在只读包结尾一段（header/keys 在容器 JSON 末尾），必须：
 *   ① 结果与整包读取的 inspectBackupPackage 完全一致（header 一致，at 一致）；
 *   ② 比整包读取快得多（证明没有走整读）。
 */
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { createEncryptedBackup, listEncryptedBackups } = require('../out/verify/main/backup/encrypted.js')
const { inspectBackupPackage } = require('../out/verify/main/backup/package.js')

const dir = mkdtempSync(join(tmpdir(), 's10-backup-list-'))
try {
  const dbPath = join(dir, 'second-brain.db')
  const app = openAppDatabase(dbPath)
  try {
    const role = app.repos.roles.create({ name: '列表耗时角色' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '列表耗时分支' })
    for (let i = 0; i < 300; i += 1) app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: `列表条目${i}`, bodyMd: '正文'.repeat(500) })
    const backups = join(dir, 'backups')
    const made = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: null, password: '仅测试备份密码123', appVersion: '0.1.0', schemaVersion: app.migration.to })
    assert.ok(made.ok && made.file, `CHECK_BACKUP_LIST_FIXTURE: backup was not created: ${JSON.stringify(made)}`)
    const text = readFileSync(made.file, 'utf8')
    assert.ok(text.length > 2_000_000, `CHECK_BACKUP_LIST_FIXTURE_SIZE: package is too small to be meaningful: ${text.length}`)

    const full = inspectBackupPackage(text)
    const listed = listEncryptedBackups(backups)
    assert.equal(listed.length, 1, 'CHECK_BACKUP_LIST_COUNT: listing must find the one package')
    assert.deepEqual(listed[0].header, full.header, 'CHECK_BACKUP_LIST_HEADER: partial header read must equal full package inspection')
    assert.equal(listed[0].at, full.header.at, 'CHECK_BACKUP_LIST_AT: package time must come from the header')

    const bestFull = Math.min(...Array.from({ length: 3 }, () => { const start = performance.now(); inspectBackupPackage(text); return performance.now() - start }))
    const bestList = Math.min(...Array.from({ length: 5 }, () => { const start = performance.now(); listEncryptedBackups(backups); return performance.now() - start }))
    assert.ok(bestList < 80, `CHECK_BACKUP_LIST_FAST_ABS: listing one package took ${bestList.toFixed(1)}ms (full read path?)`)
    assert.ok(bestList * 3 < bestFull, `CHECK_BACKUP_LIST_AVOIDS_FULL_READ: listing ${bestList.toFixed(1)}ms vs full package read ${bestFull.toFixed(1)}ms (${(bestFull / bestList).toFixed(1)}x)`)
    console.log(`PASS S10 backup list avoids full package read: list ${bestList.toFixed(1)}ms vs full ${bestFull.toFixed(1)}ms for ${text.length} chars, header equal`)
  } finally {
    app.close()
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
