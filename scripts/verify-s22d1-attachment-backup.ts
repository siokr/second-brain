import { createCipheriv, randomBytes, scrypt } from 'node:crypto'
import { closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { createEncryptedBackup, readBackupPackageText, readVerifiedMarkerText } from '../main/backup/encrypted'
import { BACKUP_MAGIC, createBackupPackage, MAX_BACKUP_PACKAGE_BYTES, MAX_BACKUP_SOURCE_BYTES, openBackupPackage, type BackupPackageHeader } from '../main/backup/package'
import { restoreEncryptedBackupToDirectory } from '../main/backup/restore'
import { RestoreSelectionStore, runRestoreSelection } from '../main/backup/restore-ui'
import { assertBackupAttachmentTotals, collectBackupAttachments, MAX_BACKUP_ATTACHMENT_BYTES, MAX_BACKUP_ATTACHMENT_COUNT, MAX_BACKUP_ATTACHMENTS_BYTES, validateBackupAttachments } from '../main/backup/attachments'
import { contentPath, saveContent, sha256Of } from '../main/storage/content-store'
import { KDF, newSalt } from '../main/crypto/kdf'
import { readRegularFileLimited } from '../main/backup/safe-file'

let checks = 0
function assert(value: unknown, message: string): asserts value { checks += 1; if (!value) throw new Error(`断言失败：${message}`) }
function equal(actual: unknown, expected: unknown, message: string): void { assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`) }
async function rejects(run: () => Promise<unknown> | unknown, pattern: RegExp, message: string): Promise<void> {
  let caught: unknown
  try { await run() } catch (error) { caught = error }
  assert(caught instanceof Error && pattern.test(caught.message), `${message}：${caught instanceof Error ? caught.message : '没有抛错'}`)
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'second-brain-s22d1-'))
  const source = join(root, 'source'), attachmentsRoot = join(source, 'attachments'), backups = join(root, 'backups'), targets = join(root, 'targets')
  mkdirSync(source); mkdirSync(targets)
  const dbPath = join(source, 'second-brain.db')
  const app = openAppDatabase(dbPath)
  const role = app.repos.roles.create({ name: '附件灾备' })
  const branch = app.repos.branches.create({ roleId: role.id, name: '演示' })
  const first = app.repos.entries.create({ primaryBranchId: branch.id, title: '附件一', bodyMd: 'attachment', roleIds: [role.id] })
  const second = app.repos.entries.create({ primaryBranchId: branch.id, title: '附件二', bodyMd: 'dedupe', roleIds: [role.id] })
  const png = Buffer.from('demo-png-bytes-2026')
  const text = Buffer.from('demo-text-bytes')
  const storedPng = await saveContent(attachmentsRoot, png)
  const storedText = await saveContent(attachmentsRoot, text)
  app.repos.attachments.add({ entryId: first.id, sha256: storedPng.sha256, filename: '证据.png', mime: 'image/png', size: png.length })
  app.repos.attachments.add({ entryId: second.id, sha256: storedPng.sha256, filename: '重复引用.png', mime: 'image/png', size: png.length })
  app.repos.attachments.add({ entryId: first.id, sha256: storedText.sha256, filename: '说明.txt', mime: 'text/plain', size: text.length })

  const deletedBytes = Buffer.from('deleted-body')
  const deletedStored = await saveContent(attachmentsRoot, deletedBytes)
  const deleted = app.repos.attachments.add({ entryId: first.id, sha256: deletedStored.sha256, filename: '已删除.txt', size: deletedBytes.length })
  app.repos.attachments.softDelete(deleted.id)
  const deletedOwner = app.repos.entries.create({ primaryBranchId: branch.id, title: '已删除条目', bodyMd: '', roleIds: [role.id] })
  const ownerBytes = Buffer.from('deleted-owner-body'), ownerStored = await saveContent(attachmentsRoot, ownerBytes)
  app.repos.attachments.add({ entryId: deletedOwner.id, sha256: ownerStored.sha256, filename: '条目已删除.txt', size: ownerBytes.length })
  app.db.prepare('UPDATE entry SET deleted_at = :now WHERE id = :id').run({ now: Date.now(), id: deletedOwner.id })
  const collected = collectBackupAttachments(app.db, attachmentsRoot)
  assert(!collected.some((item) => item.sha256 === ownerStored.sha256), '条目软删除时即使附件记录仍有效也不打包')
  equal(collected.map((item) => item.sha256).sort(), [storedPng.sha256, storedText.sha256].sort(), '只收集有效引用且按内容去重')

  const pngPath = contentPath(attachmentsRoot, storedPng.sha256)
  renameSync(pngPath, `${pngPath}.missing`)
  await rejects(() => collectBackupAttachments(app.db, attachmentsRoot), /ENOENT|找不到/, '缺失附件使备份失败')
  const missingBackup = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: null, password: '附件备份密码 2026', appVersion: '0.1.0', schemaVersion: app.migration.to, attachmentsRoot })
  assert(!missingBackup.ok && /收集附件失败/.test(missingBackup.message), '缺失附件使整份备份明确失败')
  equal(readdirSync(backups), [], '附件收集失败会清理明文数据库快照')
  renameSync(`${pngPath}.missing`, pngPath)
  writeFileSync(pngPath, Buffer.alloc(png.length, 1))
  await rejects(() => collectBackupAttachments(app.db, attachmentsRoot), /指纹不一致/, '同大小损坏附件使备份失败')
  writeFileSync(pngPath, png)
  const conflictEntry = app.repos.entries.create({ primaryBranchId: branch.id, title: '冲突', bodyMd: '', roleIds: [role.id] })
  const conflict = app.repos.attachments.add({ entryId: conflictEntry.id, sha256: storedPng.sha256, filename: '冲突.png', size: png.length + 1 })
  await rejects(() => collectBackupAttachments(app.db, attachmentsRoot), /冲突大小/, '相同指纹不同大小被拒绝')
  app.repos.attachments.softDelete(conflict.id)
  const invalid = app.repos.attachments.add({ entryId: conflictEntry.id, sha256: '../escape', filename: '非法', size: 1 })
  await rejects(() => collectBackupAttachments(app.db, attachmentsRoot), /指纹不合法/, '数据库非法指纹不能穿越附件根')
  app.repos.attachments.softDelete(invalid.id)
  const escapedBytes = Buffer.from('junction-escape'), escapedSha = sha256Of(escapedBytes)
  const linkRoot = join(root, 'link-root'), outsideShard = join(root, 'outside-shard')
  mkdirSync(linkRoot); mkdirSync(outsideShard); writeFileSync(join(outsideShard, escapedSha), escapedBytes)
  symlinkSync(outsideShard, join(linkRoot, escapedSha.slice(0, 2)), 'junction')
  const escaped = app.repos.attachments.add({ entryId: conflictEntry.id, sha256: escapedSha, filename: 'junction.txt', size: escapedBytes.length })
  await rejects(() => collectBackupAttachments(app.db, linkRoot), /链接|逃出/, '附件分片父目录 junction 不能逃出真实根')
  app.repos.attachments.softDelete(escaped.id)

  const backup = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: null, password: '附件备份密码 2026', appVersion: '0.1.0', schemaVersion: app.migration.to, attachmentsRoot })
  assert(backup.ok && backup.file, `附件备份成功：${backup.message}`)
  equal(backup.header?.attachmentCount, 2, '包头记录去重附件数')
  equal(backup.header?.attachmentBytes, png.length + text.length, '包头记录附件总字节')
  const opened = await openBackupPackage(readFileSync(backup.file, 'utf8'), { kind: 'password', password: '附件备份密码 2026' })
  equal(opened.attachments.length, 2, '认证载荷包含两个附件体')
  app.close()

  const packageLink = join(root, 'linked.sbbak')
  symlinkSync(backup.file, packageLink, 'file')
  await rejects(() => restoreEncryptedBackupToDirectory({ packagePath: packageLink, targetDir: join(targets, 'linked'), key: { kind: 'password', password: '附件备份密码 2026' } }), /链接/, '恢复核心拒绝符号链接备份包')
  const sparsePackage = join(root, 'oversized.sbbak'), sparseFd = openSync(sparsePackage, 'w')
  ftruncateSync(sparseFd, MAX_BACKUP_PACKAGE_BYTES + 1); closeSync(sparseFd)
  await rejects(() => restoreEncryptedBackupToDirectory({ packagePath: sparsePackage, targetDir: join(targets, 'oversized'), key: { kind: 'password', password: '附件备份密码 2026' } }), /大小异常|上限/, '恢复核心在读取前拒绝超大稀疏包')
  const sparseSource = join(root, 'oversized-source'), sourceFd = openSync(sparseSource, 'w')
  ftruncateSync(sourceFd, 1025); closeSync(sourceFd)
  await rejects(() => readRegularFileLimited(sparseSource, { maxBytes: 1024, label: '数据库快照' }), /大小异常|上限/, '数据库快照在读取前执行上限')
  await rejects(() => readRegularFileLimited(sparseSource, { maxBytes: 512, label: 'vault.json' }), /大小异常|上限/, 'vault.json 在读取前执行上限')
  await rejects(() => readBackupPackageText(sparseSource, 1024), /大小异常|上限/, '备份列表与验证共用的包读取执行读前上限')
  await rejects(() => readVerifiedMarkerText(sparseSource, 1024), /大小异常|上限/, '备份清理标记执行读前上限')

  const missingBodies = await createBackupPackage({ password: '附件备份密码 2026', appVersion: '0.1.0', schemaVersion: opened.header.schemaVersion, counts: opened.header.counts, databaseBytes: opened.databaseBytes, vaultMeta: null, attachments: [] })
  const missingBodiesPath = join(root, 'missing-bodies.sbbak')
  writeFileSync(missingBodiesPath, missingBodies, 'utf8')
  const missingTarget = join(targets, 'missing-bodies')
  await rejects(() => restoreEncryptedBackupToDirectory({ packagePath: missingBodiesPath, targetDir: missingTarget, key: { kind: 'password', password: '附件备份密码 2026' } }), /附件记录与备份附件体不一致/, '新包不能遗漏数据库引用的附件体')
  assert(!existsSync(missingTarget), '附件不完整时不发布正式目标或完成标记')
  const missingSelections = new RestoreSelectionStore()
  const missingPreview = missingSelections.create(22, missingBodiesPath)
  missingSelections.selectParent(22, missingPreview.selectionToken, targets)
  const missingOutcome = await runRestoreSelection(missingSelections, 22, { selectionToken: missingPreview.selectionToken, targetName: 'missing-from-ui', key: { kind: 'password', value: '附件备份密码 2026' } })
  assert(!missingOutcome.ok && /修复缺失、损坏或超限的附件后重新备份/.test(missingOutcome.hint), '附件缺失经主进程返回可行动失败提示')
  assert(!existsSync(join(targets, 'missing-from-ui')), '主进程附件失败不发布半成品')

  renameSync(source, join(root, 'source-offline'))
  const restored = await restoreEncryptedBackupToDirectory({ packagePath: backup.file, targetDir: join(targets, 'restored'), key: { kind: 'password', password: '附件备份密码 2026' } })
  equal({ count: restored.attachmentCount, bytes: restored.attachmentBytes }, { count: 2, bytes: png.length + text.length }, '恢复结果绑定附件统计')
  assert(restored.attachmentsRootPath !== null, '恢复结果给出附件根目录')
  equal(readFileSync(contentPath(restored.attachmentsRootPath!, storedPng.sha256)), png, '图片附件逐字节恢复')
  equal(readFileSync(contentPath(restored.attachmentsRootPath!, storedText.sha256)), text, '文本附件逐字节恢复')
  const marker = JSON.parse(readFileSync(restored.completionMarkerPath, 'utf8')) as Record<string, unknown>
  equal({ attachmentCount: marker.attachmentCount, attachmentBytes: marker.attachmentBytes }, { attachmentCount: 2, attachmentBytes: png.length + text.length }, '完成标记绑定附件数与字节')

  const restoredApp = openAppDatabase(restored.databasePath)
  equal(restoredApp.repos.attachments.listByEntry(first.id).length, 2, '恢复库保留附件元数据')
  restoredApp.close()

  const legacyText = await createLegacyPackage(opened.header, opened.databaseBytes, '旧包密码 2026')
  const legacyPath = join(root, 'legacy.sbbak')
  await import('node:fs/promises').then(({ writeFile }) => writeFile(legacyPath, legacyText, 'utf8'))
  const legacy = await restoreEncryptedBackupToDirectory({ packagePath: legacyPath, targetDir: join(targets, 'legacy'), key: { kind: 'password', password: '旧包密码 2026' } })
  equal({ root: legacy.attachmentsRootPath, count: legacy.attachmentCount, bytes: legacy.attachmentBytes }, { root: null, count: 0, bytes: 0 }, '旧包按零附件兼容恢复')
  assert(existsSync(legacy.databasePath), '旧包数据库仍可恢复')

  await rejects(() => validateBackupAttachments([{ sha256: storedPng.sha256, size: png.length, mime: 'image/png', data: Buffer.from('tampered').toString('base64') }], 1, png.length), /字节数|哈希/, '损坏附件体被拒绝')
  await rejects(() => validateBackupAttachments([opened.attachments[0], opened.attachments[0]], 2, opened.attachments[0]!.size * 2), /重复/, '重复 SHA 被拒绝')
  await rejects(() => validateBackupAttachments([{ sha256: '../escape', size: 1, mime: null, data: 'YQ==' }], 1, 1), /指纹/, '路径穿越式指纹被拒绝')
  await rejects(() => validateBackupAttachments([{ sha256: sha256Of(Buffer.from('x')), size: MAX_BACKUP_ATTACHMENT_BYTES + 1, mime: null, data: '' }], 1, MAX_BACKUP_ATTACHMENT_BYTES + 1), /上限/, '单附件超限被拒绝')
  assertBackupAttachmentTotals(MAX_BACKUP_ATTACHMENT_COUNT, MAX_BACKUP_ATTACHMENTS_BYTES)
  assert(true, '4096 件与 96 MiB 精确边界允许进入逐件校验')
  await rejects(() => assertBackupAttachmentTotals(MAX_BACKUP_ATTACHMENT_COUNT + 1, 0), /上限/, '4097 件在分配前拒绝')
  await rejects(() => assertBackupAttachmentTotals(1, MAX_BACKUP_ATTACHMENTS_BYTES + 1), /上限/, '附件总量超过 96 MiB 时在编码前拒绝')
  const fakeDatabase = { length: 184 * 1024 * 1024 } as Buffer
  await rejects(() => createBackupPackage({ password: '附件备份密码 2026', appVersion: '0.1.0', schemaVersion: 4, counts: opened.header.counts, databaseBytes: fakeDatabase, vaultMeta: 'x'.repeat(8 * 1024 * 1024), attachments: [] }), /预计备份包超过/, '最终包估算在数据库 base64 编码前失败')
  assert(MAX_BACKUP_SOURCE_BYTES === 192 * 1024 * 1024, '组合源数据硬上限为 192 MiB')
  await rejects(() => createBackupPackage({ password: '附件备份密码 2026', appVersion: '0.1.0', schemaVersion: 4, counts: opened.header.counts, databaseBytes: opened.databaseBytes, vaultMeta: null, attachments: [{ sha256: storedPng.sha256, size: png.length, mime: 'image/png', data: Buffer.from('wrong') }] }), /字节数|哈希/, '打包入口也拒绝伪造附件')

  rmSync(root, { recursive: true, force: true })
  console.log(`✅ S22D1 附件灾备验收通过：${checks} 项断言`)
}

async function createLegacyPackage(sourceHeader: BackupPackageHeader, databaseBytes: Buffer, password: string): Promise<string> {
  const header = { at: Date.now(), appVersion: sourceHeader.appVersion, schemaVersion: sourceHeader.schemaVersion, counts: sourceHeader.counts, hasVaultMeta: false, keySlots: ['password'], databaseBytes: databaseBytes.length }
  const payload = { header, databaseBytes: databaseBytes.toString('base64'), vaultMeta: null, attachments: [] }
  const dek = randomBytes(32), salt = newSalt(), iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', dek, iv); cipher.setAAD(Buffer.from(BACKUP_MAGIC)); const body = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()])
  const kek = await new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFC'), salt, KDF.keyLen, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem }, (error, key) => error ? reject(error) : resolve(key)))
  const keyIv = randomBytes(12), wrapper = createCipheriv('aes-256-gcm', kek, keyIv); wrapper.setAAD(Buffer.from('backup:password')); const wrappedBody = Buffer.concat([wrapper.update(dek), wrapper.final()])
  const container = { version: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), cipher: body.toString('base64'), keys: { byPassword: Buffer.concat([keyIv, wrapper.getAuthTag(), wrappedBody]).toString('base64'), byRecovery: null }, header }
  dek.fill(0); kek.fill(0)
  return `${BACKUP_MAGIC}\n${Buffer.from(JSON.stringify(container)).toString('base64')}\n`
}

void main().catch((error) => { console.error(error); process.exitCode = 1 })
