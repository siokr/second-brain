import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { openAppDatabase, openDatabase } from '../db/index'
import { currentVersion, LATEST_VERSION, V6_INDEXABLE_ENTRY } from '../db/migrations'
import { MAX_BACKUP_PACKAGE_BYTES, openBackupPackage, type BackupKey, type BackupPackageHeader } from './package'
import { attachmentStats, materializeBackupAttachments, validateDatabaseAttachmentManifest } from './attachments'
import { readRegularFileLimited } from './safe-file'

export interface RestoreEncryptedBackupOptions {
  packagePath: string
  /** A new directory. Existing directories are never overwritten or merged. */
  targetDir: string
  key: BackupKey
}

export interface RestoreEncryptedBackupResult {
  targetDir: string
  databasePath: string
  vaultMetaPath: string | null
  completionMarkerPath: string
  attachmentsRootPath: string | null
  attachmentCount: number
  attachmentBytes: number
  header: BackupPackageHeader
}

/**
 * Materialize an authenticated .sbbak into a brand-new directory.
 *
 * The package is decrypted before anything is created. Files are then written
 * to an atomically-created sibling staging directory and the database is opened
 * and counted. The final name is claimed with an atomic mkdir before the
 * validated files are moved into it; an existing target is never replaced.
 */
export async function restoreEncryptedBackupToDirectory(
  options: RestoreEncryptedBackupOptions
): Promise<RestoreEncryptedBackupResult> {
  const packagePath = resolve(options.packagePath)
  const targetDir = resolve(options.targetDir)
  const parentDir = dirname(targetDir)

  if (!existsSync(parentDir) || !statSync(parentDir).isDirectory()) {
    throw new Error(`恢复目标的父目录不存在：${parentDir}`)
  }

  const packageBytes = readRegularFileLimited(packagePath, { maxBytes: MAX_BACKUP_PACKAGE_BYTES, label: '备份包' })
  const opened = await openBackupPackage(packageBytes.toString('utf8'), options.key)
  if (opened.header.schemaVersion > LATEST_VERSION) {
    throw new Error(`备份 schema v${opened.header.schemaVersion} 高于当前支持的 v${LATEST_VERSION}`)
  }

  const stagingDir = mkdtempSync(join(parentDir, `.${basename(targetDir)}.restore-`))
  const databasePath = join(stagingDir, 'second-brain.db')
  const stagingVaultPath = join(stagingDir, 'vault.json')
  const stagingAttachmentsPath = join(stagingDir, 'attachments')
  const completionMarkerName = 'restore-complete.json'
  let targetCreated = false
  let completed = false

  try {
    writeFileSync(databasePath, opened.databaseBytes)
    if (opened.vaultMeta !== null) writeFileSync(stagingVaultPath, opened.vaultMeta, 'utf8')
    if (opened.attachments.length > 0) materializeBackupAttachments(stagingAttachmentsPath, opened.attachments)

    const originalCounts = new Map<string, number>()
    const raw = openDatabase(databasePath)
    try {
      const databaseVersion = currentVersion(raw)
      if (databaseVersion !== opened.header.schemaVersion) {
        throw new Error(`备份头记录 schema v${opened.header.schemaVersion}，数据库实际为 v${databaseVersion}`)
      }
      const expectedNames = opened.header.counts.map((item) => item.table)
      const actualNames = raw.prepare(`
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name <> 'schema_version' AND name NOT LIKE 'sqlite_%'
        ORDER BY name
      `).all<{ name: string }>().map((row) => row.name)
      const hasCompleteCounts = expectedNames.length === actualNames.length
        && new Set(expectedNames).size === expectedNames.length
        && actualNames.every((table) => expectedNames.includes(table))
      if (!hasCompleteCounts) throw new Error('备份的逐表计数清单不完整或含重复表名')

      const mismatches = opened.header.counts.filter((expected) => {
        const got = tableCount(raw, expected.table)
        originalCounts.set(expected.table, got)
        return got !== expected.count
      })
      if (mismatches.length > 0) {
        const detail = mismatches.map((expected) => {
          return `${expected.table}（备份记录 ${expected.count}，恢复后 ${originalCounts.get(expected.table) ?? '缺失'}）`
        }).join('；')
        throw new Error(`恢复后行数对不上：${detail}`)
      }
      // 原始清单已逐表核对。只有 v5 → v6 会按固定条件移除失效的派生向量。
      if (databaseVersion === 5) {
        const kept = raw.prepare(`SELECT COUNT(*) AS n FROM entry_embedding WHERE EXISTS (${V6_INDEXABLE_ENTRY})`)
          .get<{ n: number }>()!
        originalCounts.set('entry_embedding', kept.n)
      }
      if (opened.header.hasVaultMeta && opened.vaultMeta === null) {
        throw new Error('备份声明包含 vault.json，但恢复载荷中缺失')
      }
      if (opened.header.attachmentCount !== undefined) validateDatabaseAttachmentManifest(raw, opened.attachments)
    } finally {
      raw.close()
    }

    const migrated = openAppDatabase(databasePath)
    try {
      for (const [table, before] of originalCounts) {
        const after = tableCount(migrated.db, table)
        if (after !== before) throw new Error(`迁移改变了原表 ${table} 的行数（迁移前 ${before}，迁移后 ${after}）`)
      }
    } finally {
      migrated.close()
    }

    try {
      mkdirSync(targetDir)
      targetCreated = true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST') throw new Error(`恢复目标已存在，拒绝覆盖：${targetDir}`)
      throw error
    }
    if (opened.attachments.length > 0) renameSync(stagingAttachmentsPath, join(targetDir, 'attachments'))
    if (opened.vaultMeta !== null) renameSync(stagingVaultPath, join(targetDir, 'vault.json'))
    renameSync(databasePath, join(targetDir, 'second-brain.db'))
    const completionMarkerPath = join(targetDir, completionMarkerName)
    const stats = attachmentStats(opened.attachments)
    writeFileSync(completionMarkerPath, `${JSON.stringify({ version: 1, backupAt: opened.header.at, schemaVersion: opened.header.schemaVersion, attachmentCount: stats.count, attachmentBytes: stats.bytes })}\n`, 'utf8')
    rmdirSync(stagingDir)
    completed = true
    return {
      targetDir,
      databasePath: join(targetDir, 'second-brain.db'),
      vaultMetaPath: opened.vaultMeta === null ? null : join(targetDir, 'vault.json'),
      attachmentsRootPath: stats.count === 0 ? null : join(targetDir, 'attachments'),
      attachmentCount: stats.count,
      attachmentBytes: stats.bytes,
      completionMarkerPath,
      header: opened.header
    }
  } finally {
    rmSync(stagingDir, { recursive: true, force: true })
    if (targetCreated && !completed) {
      rmSync(join(targetDir, 'second-brain.db'), { force: true })
      rmSync(join(targetDir, 'vault.json'), { force: true })
      rmSync(join(targetDir, 'attachments'), { recursive: true, force: true })
      rmSync(join(targetDir, completionMarkerName), { force: true })
      try { rmdirSync(targetDir) } catch { /* Preserve unexpected foreign files. */ }
    }
  }
}

function tableCount(db: ReturnType<typeof openDatabase>, table: string): number {
  const quoted = table.replaceAll('"', '""')
  const row = db.prepare(`SELECT COUNT(*) AS n FROM "${quoted}"`).get<{ n: number }>()
  return Number(row?.n ?? 0)
}
