import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase, openDatabase } from '../main/db/index'
import { currentVersion, LATEST_VERSION } from '../main/db/migrations'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { createEncryptedBackup } from '../main/backup/encrypted'
import { restoreEncryptedBackupToDirectory } from '../main/backup/restore'
import { countAll } from '../main/backup/index'
import { createBackupPackage } from '../main/backup/package'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}
function equal(actual: unknown, expected: unknown, message: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`)
}
async function rejects(fn: () => Promise<unknown>, pattern: RegExp, message: string): Promise<void> {
  let caught: unknown
  try { await fn() } catch (error) { caught = error }
  assert(caught instanceof Error, `${message}：应抛出错误`)
  assert(pattern.test(caught.message), `${message}：${caught.message}`)
}

async function main(): Promise<void> {
  const drillRoot = mkdtempSync(join(tmpdir(), 'second-brain-s22a-'))
  const sourceDir = join(drillRoot, 'demo-source')
  const offlineDir = join(drillRoot, 'demo-source-offline')
  const backupsRoot = join(drillRoot, 'isolated-backups')
  const restoreParent = join(drillRoot, 'fresh-targets')
  const targetDir = join(restoreParent, 'restored-user-data')
  mkdirSync(sourceDir)
  mkdirSync(restoreParent)

  let sourceVault: Vault | null = null
  const sourceDbPath = join(sourceDir, 'second-brain.db')
  const sourceApp = openAppDatabase(sourceDbPath, { crypto: lazyEntryCrypto(() => sourceVault) })
  const role = sourceApp.repos.roles.create({ name: '演练角色' })
  const plainBranch = sourceApp.repos.branches.create({ roleId: role.id, name: '公开演练' })
  const secretBranch = sourceApp.repos.branches.create({ roleId: role.id, name: '敏感演练', securityOverride: 'encrypted' })
  const template = sourceApp.repos.templates.create({ name: '恢复字段', fields: [{ key: 'proof', type: 'text' }] })
  sourceVault = new Vault(new VaultStore(sourceDir), sourceApp.db)
  const initialized = await sourceVault.initialize('演练主密码 2026')

  sourceApp.repos.entries.create({
    primaryBranchId: plainBranch.id,
    title: '普通内容可恢复',
    bodyMd: '普通正文保持一致',
    roleIds: [role.id],
    fields: { proof: 'plain-ok' }
  })
  sourceApp.repos.entries.create({
    primaryBranchId: secretBranch.id,
    title: '敏感标题一致',
    bodyMd: '敏感正文一致',
    roleIds: [role.id],
    templateId: template.id,
    fields: { proof: 'secret-ok' }
  })
  const expectedCounts = countAll(sourceApp.db)

  const backup = await createEncryptedBackup({
    db: sourceApp.db,
    sourcePath: sourceDbPath,
    backupsRoot,
    vaultMetaPath: join(sourceDir, 'vault.json'),
    password: '演练备份密码 2026',
    recoveryText: initialized.recovery.text,
    appVersion: '0.1.0',
    schemaVersion: sourceApp.migration.to
  })
  assert(backup.ok && backup.file !== null, `演示包必须生成且已验证：${backup.message}`)
  const backupBytesBefore = readFileSync(backup.file)
  const backupHashBefore = createHash('sha256').update(backupBytesBefore).digest('hex')
  sourceApp.close()

  // Simulate a lost/unavailable source without deleting any drill evidence.
  renameSync(sourceDir, offlineDir)
  assert(!existsSync(sourceDir), '源库原路径已不可用')

  const preexistingStaging = join(restoreParent, '.restored-user-data.restore-preexisting')
  mkdirSync(preexistingStaging)
  writeFileSync(join(preexistingStaging, 'sentinel.txt'), 'keep-staging', 'utf8')

  const result = await restoreEncryptedBackupToDirectory({
    packagePath: backup.file,
    targetDir,
    key: { kind: 'password', password: '演练备份密码 2026' }
  })
  assert(existsSync(result.databasePath), '全新目标目录中生成数据库')
  assert(result.vaultMetaPath !== null && existsSync(result.vaultMetaPath), 'vault.json 一起恢复')
  assert(existsSync(result.completionMarkerPath), '数据库与 vault 移入后最后写入恢复完成标记')
  const completion = JSON.parse(readFileSync(result.completionMarkerPath, 'utf8')) as { version?: number; backupAt?: number }
  equal(completion, { version: 1, backupAt: result.header.at, schemaVersion: result.header.schemaVersion, attachmentCount: 0, attachmentBytes: 0 }, '完成标记绑定备份头')
  equal(result.header.counts, expectedCounts, '恢复使用包内逐表计数')
  equal(createHash('sha256').update(readFileSync(backup.file)).digest('hex'), backupHashBefore, '源 .sbbak 字节不变')
  equal(readFileSync(backup.file), backupBytesBefore, '源 .sbbak 内容逐字节不变')
  equal(readFileSync(join(preexistingStaging, 'sentinel.txt'), 'utf8'), 'keep-staging', '预存同名前缀目录不会被当成本次 staging 清理')

  let restoredVault: Vault | null = null
  const restoredApp = openAppDatabase(result.databasePath, { crypto: lazyEntryCrypto(() => restoredVault) })
  equal(countAll(restoredApp.db), expectedCounts, '恢复库能打开且逐表行数一致')
  const plainEntry = restoredApp.repos.entries.listByBranch(plainBranch.id)[0]
  assert(plainEntry !== undefined, '普通条目存在')
  equal(plainEntry.title, '普通内容可恢复', '未解锁即可读取普通标题')
  equal(plainEntry.bodyMd, '普通正文保持一致', '普通正文一致')

  restoredVault = new Vault(new VaultStore(targetDir), restoredApp.db)
  await restoredVault.unlock('演练主密码 2026')
  const secretEntry = restoredApp.repos.entries.listByBranch(secretBranch.id)[0]
  assert(secretEntry !== undefined, '解锁后敏感条目存在')
  equal(secretEntry.title, '敏感标题一致', '敏感标题一致')
  equal(secretEntry.bodyMd, '敏感正文一致', '敏感正文一致')
  equal(secretEntry.fields.proof, 'secret-ok', '敏感字段一致')
  restoredApp.close()

  const occupiedTarget = join(restoreParent, 'occupied')
  mkdirSync(occupiedTarget)
  writeFileSync(join(occupiedTarget, 'sentinel.txt'), 'keep-me', 'utf8')
  await rejects(
    () => restoreEncryptedBackupToDirectory({ packagePath: backup.file!, targetDir: occupiedTarget, key: { kind: 'password', password: '演练备份密码 2026' } }),
    /拒绝覆盖/,
    '已有目标必须拒绝'
  )
  equal(readFileSync(join(occupiedTarget, 'sentinel.txt'), 'utf8'), 'keep-me', '已有目标内容未被改动')

  const wrongPasswordTarget = join(restoreParent, 'wrong-password')
  await rejects(
    () => restoreEncryptedBackupToDirectory({ packagePath: backup.file!, targetDir: wrongPasswordTarget, key: { kind: 'password', password: '错误密码' } }),
    /备份密码/,
    '错误备份密码必须失败'
  )
  assert(!existsSync(wrongPasswordTarget), '错误密码不创建目标目录')
  assert(!readdirSync(restoreParent).some((name) => name.startsWith('.wrong-password.restore-')), '失败不遗留临时恢复目录')

  const wrongCounts = expectedCounts.map((item) => ({ ...item, count: item.count + 1 }))
  const inconsistentPackage = await createBackupPackage({
    password: '演练备份密码 2026',
    appVersion: '0.1.0',
    schemaVersion: sourceApp.migration.to,
    counts: wrongCounts,
    databaseBytes: readFileSync(join(offlineDir, 'second-brain.db')),
    vaultMeta: readFileSync(join(offlineDir, 'vault.json'), 'utf8')
  })
  const inconsistentPath = join(drillRoot, 'inconsistent-counts.sbbak')
  const inconsistentTarget = join(restoreParent, 'inconsistent-counts')
  writeFileSync(inconsistentPath, inconsistentPackage, 'utf8')
  await rejects(
    () => restoreEncryptedBackupToDirectory({ packagePath: inconsistentPath, targetDir: inconsistentTarget, key: { kind: 'password', password: '演练备份密码 2026' } }),
    /行数对不上/,
    '包内计数与数据库不符必须失败'
  )
  assert(!existsSync(inconsistentTarget), '计数不符不发布目标目录')
  assert(!readdirSync(restoreParent).some((name) => name.startsWith('.inconsistent-counts.restore-')), '计数不符不遗留临时恢复目录')

  const offlineDatabaseBytes = readFileSync(join(offlineDir, 'second-brain.db'))
  const offlineVaultMeta = readFileSync(join(offlineDir, 'vault.json'), 'utf8')
  const futurePackage = await createBackupPackage({
    password: '演练备份密码 2026', appVersion: 'future', schemaVersion: LATEST_VERSION + 1,
    counts: expectedCounts, databaseBytes: offlineDatabaseBytes, vaultMeta: offlineVaultMeta
  })
  const futurePath = join(drillRoot, 'future-schema.sbbak')
  const futureTarget = join(restoreParent, 'future-schema')
  writeFileSync(futurePath, futurePackage, 'utf8')
  await rejects(
    () => restoreEncryptedBackupToDirectory({ packagePath: futurePath, targetDir: futureTarget, key: { kind: 'password', password: '演练备份密码 2026' } }),
    /schema.*高于当前支持/,
    '未来 schema 必须在落盘前拒绝'
  )
  assert(!existsSync(futureTarget), '未来 schema 不创建目标目录')
  assert(!readdirSync(restoreParent).some((name) => name.startsWith('.future-schema.restore-')), '未来 schema 不创建 staging')

  const emptyCountsPackage = await createBackupPackage({
    password: '演练备份密码 2026', appVersion: '0.1.0', schemaVersion: LATEST_VERSION,
    counts: [], databaseBytes: offlineDatabaseBytes, vaultMeta: offlineVaultMeta
  })
  const emptyCountsPath = join(drillRoot, 'empty-counts.sbbak')
  const emptyCountsTarget = join(restoreParent, 'empty-counts')
  writeFileSync(emptyCountsPath, emptyCountsPackage, 'utf8')
  await rejects(
    () => restoreEncryptedBackupToDirectory({ packagePath: emptyCountsPath, targetDir: emptyCountsTarget, key: { kind: 'password', password: '演练备份密码 2026' } }),
    /计数清单不完整/,
    '空 counts 必须失败'
  )
  assert(!existsSync(emptyCountsTarget), '空 counts 不发布目标目录')
  assert(!readdirSync(restoreParent).some((name) => name.startsWith('.empty-counts.restore-')), '空 counts 不遗留 staging')

  const v3DatabasePath = join(drillRoot, 'legacy-v3.db')
  writeFileSync(v3DatabasePath, offlineDatabaseBytes)
  const v3Raw = openDatabase(v3DatabasePath)
  v3Raw.exec(
    `DROP TRIGGER embedding_entry; DROP TRIGGER embedding_branch; DROP TRIGGER embedding_role;
     DROP TABLE entry_embedding; DROP TABLE graph_expansion; DROP TABLE graph_node_position;
     DELETE FROM schema_version WHERE version > 3;`
  )
  const v3Tables = v3Raw.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name <> 'schema_version' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all<{ name: string }>().map((row) => row.name)
  const v3Counts = v3Tables.map((table) => ({
    table,
    count: Number(v3Raw.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get<{ n: number }>()?.n ?? 0)
  }))
  equal(currentVersion(v3Raw), 3, '旧库 fixture 确实是 schema v3')
  v3Raw.close()
  const v3Package = await createBackupPackage({
    password: '演练备份密码 2026', appVersion: 'legacy', schemaVersion: 3,
    counts: v3Counts, databaseBytes: readFileSync(v3DatabasePath), vaultMeta: offlineVaultMeta
  })
  const v3PackagePath = join(drillRoot, 'legacy-v3.sbbak')
  const v3Target = join(restoreParent, 'legacy-v3')
  writeFileSync(v3PackagePath, v3Package, 'utf8')
  const v3Result = await restoreEncryptedBackupToDirectory({
    packagePath: v3PackagePath, targetDir: v3Target,
    key: { kind: 'password', password: '演练备份密码 2026' }
  })
  assert(existsSync(v3Result.completionMarkerPath), 'v3 备份迁移完成后也有完成标记')
  const migratedV3 = openAppDatabase(v3Result.databasePath)
  equal(currentVersion(migratedV3.db), LATEST_VERSION, 'v3 备份恢复后迁移到当前 schema')
  for (const expected of v3Counts) {
    const got = migratedV3.db.prepare(`SELECT COUNT(*) AS n FROM "${expected.table}"`).get<{ n: number }>()?.n
    equal(Number(got), expected.count, `v3 原表 ${expected.table} 迁移后行数不变`)
  }
  migratedV3.close()

  // v5 可能把升级为敏感之前的向量带进备份。原清单要完整验证，迁移后只允许清掉失效行。
  const v5Path = join(drillRoot, 'legacy-v5.db')
  writeFileSync(v5Path, offlineDatabaseBytes)
  const v5 = openDatabase(v5Path)
  v5.exec(`DROP TRIGGER embedding_entry; DROP TRIGGER embedding_branch; DROP TRIGGER embedding_role;
    DELETE FROM schema_version WHERE version > 5;
    INSERT INTO entry_embedding SELECT id, 'demo', 1, 'demo', zeroblob(4), 1 FROM entry;`)
  const counts = countAll(v5)
  v5.close()
  const v5Package = join(drillRoot, 'legacy-v5.sbbak')
  writeFileSync(v5Package, await createBackupPackage({
    password: '演练备份密码 2026', appVersion: 'legacy', schemaVersion: 5,
    counts, databaseBytes: readFileSync(v5Path), vaultMeta: offlineVaultMeta
  }))
  const v5Result = await restoreEncryptedBackupToDirectory({
    packagePath: v5Package, targetDir: join(restoreParent, 'legacy-v5'),
    key: { kind: 'password', password: '演练备份密码 2026' }
  })
  const restoredV5 = openDatabase(v5Result.databasePath)
  equal(restoredV5.prepare('SELECT entry_id FROM entry_embedding').all(), [{ entry_id:
    restoredV5.prepare("SELECT id FROM entry WHERE security = 'public'").get()?.['id']
  }], 'v5 恢复只留下公开条目向量')
  restoredV5.close()

  const restoreSource = readFileSync(join(process.cwd(), 'main/backup/restore.ts'), 'utf8')
  const vaultMoveAt = restoreSource.indexOf("renameSync(stagingVaultPath, join(targetDir, 'vault.json'))")
  const databaseMoveAt = restoreSource.indexOf("renameSync(databasePath, join(targetDir, 'second-brain.db'))")
  const markerWriteAt = restoreSource.indexOf('writeFileSync(completionMarkerPath')
  assert(vaultMoveAt >= 0 && vaultMoveAt < databaseMoveAt && databaseMoveAt < markerWriteAt, '发布顺序固定为 vault → DB → 完成标记')

  rmSync(drillRoot, { recursive: true, force: true })
  console.log(`\n✅ S22A 灾难恢复演练通过：${checks} 项断言`)
}

main().catch((error) => {
  console.error('\n❌ S22A 灾难恢复演练失败：')
  console.error(error instanceof Error ? error.stack : error)
  process.exitCode = 1
})
