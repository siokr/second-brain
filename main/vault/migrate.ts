/**
 * 存量明文一次性迁移（S8.4，2026-11-05 用户确认的做法）。
 *
 * ## 用户定的方案
 *
 * 迁移前先备份 → 逐条加密 → **全量回读校验** → 全部通过就**删掉明文备份**。
 * 理由（当时讨论的三条）：
 * 1. 那份备份是「加密前的明文」，留着的每一天都在抵消加密的意义
 * 2. 加密的失败模式是「立刻可发现」：解不开会当场报错，不用留备份观察一周
 * 3. 校验是**逐字节比对**，不是「能解开就算过」
 *
 * ## 为什么校验必须全量、且逐字节
 *
 * 「能解开」这个标准太松：`String(3.8)` 也能解成 `"3.8"`，只是类型错了。
 * 所以比对的是「迁移后从库里读出来的值」与「迁移前的值」是否**完全相等**
 * （用 JSON 序列化比较，数字 3.8 与字符串 "3.8" 不会被判为相等）。
 *
 * ## 中途失败怎么办
 *
 * 迁移是**逐条**进行的，每条一个事务。任何一条失败就**立刻停止**并保留备份，
 * 已迁移的保持密文、未迁移的保持明文——库里「明文/密文共存」是设计允许的
 * （读取靠前缀分流），所以停下来不会让库变成读不出来的状态。
 */
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tryBackupAndVerify, type BackupResult } from '../backup/index'
import { isSealed } from '../crypto/box'
import type { Database } from '../db/database'
import type { Repositories } from '../repos'
import type { Vault } from '../crypto/vault'
import { isSensitiveLevel, type Entry, type FieldValue, type SecurityLevel } from '../../shared/domain'

export interface MigrationOptions {
  db: Database
  repos: Repositories
  vault: Vault
  /** 源库文件路径（备份要用） */
  dbPath: string
  /** 备份根目录 */
  backupsRoot: string
  /** 只处理这些分支；不传 = 所有 encrypted / strict 分支 */
  branchIds?: string[]
  /** 迁移完成后是否删除明文备份（默认 true，见顶部说明） */
  deleteBackupOnSuccess?: boolean
}

export interface MigrationItem {
  entryId: string
  branchId: string
  ok: boolean
  problem?: string
}

export interface MigrationResult {
  ok: boolean
  /** 实际迁移（新加密）了多少条 */
  migrated: number
  /** 本来就是密文、跳过的 */
  alreadySealed: number
  /** 失败条目的明细 */
  failures: MigrationItem[]
  /** 备份信息；成功后按策略可能已被删除 */
  backup: BackupResult | null
  backupDeleted: boolean
  /** 面向用户的一句话 */
  message: string
}

/** 一条 entry 的「明文快照」，用于迁移后逐字节比对 */
interface Snapshot {
  title: string
  bodyMd: string
  fields: Record<string, FieldValue>
}

function snapshotOf(entry: Entry): Snapshot {
  return { title: entry.title, bodyMd: entry.bodyMd, fields: entry.fields }
}

/** 深比较：数字 3.8 与字符串 "3.8" 必须被判为不同 */
function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 执行迁移。
 *
 * 顺序是硬性的：**先备份并验证可还原**，才允许写第一个字节。
 * 数据库不在 git 里，写坏了没有第二份（D31 / AGENTS §6）。
 */
export async function migrateToEncrypted(options: MigrationOptions): Promise<MigrationResult> {
  const { db, repos, vault, dbPath, backupsRoot } = options
  const deleteBackup = options.deleteBackupOnSuccess ?? true

  if (!vault.unlocked) {
    return {
      ok: false,
      migrated: 0,
      alreadySealed: 0,
      failures: [],
      backup: null,
      backupDeleted: false,
      message: '保险库已锁定，请先解锁再迁移。'
    }
  }

  /* ── 1. 备份并验证可还原（AGENTS §6：只备份不验证等于没备份）── */
  /* 用 try 版：备份建不出来时（磁盘满 / 路径被占）要给出「备份失败，已中止」，
   * 而不是让一段 Node 栈冒到用户面前。 */
  const backup = tryBackupAndVerify({ db, sourcePath: dbPath, backupsRoot })
  if (!backup.ok || !backup.result) {
    return {
      ok: false,
      migrated: 0,
      alreadySealed: 0,
      failures: [],
      backup: backup.result,
      backupDeleted: false,
      message: `迁移前备份失败，已中止（数据未改动）：${backup.problem ?? '未知原因'}`
    }
  }

  /* ── 2. 找出要迁移的条目 ────────────────────────────── */
  const branchFilter = options.branchIds
    ? new Set(options.branchIds)
    : new Set(
        db
          .prepare(
            `SELECT id FROM branch
              WHERE deleted_at IS NULL AND security IN ('encrypted','strict')`
          )
          .all<{ id: string }>()
          .map((row) => row.id)
      )

  const rows = db
    .prepare(
      `SELECT id, primary_branch_id AS branchId, title, body_md AS bodyMd, fields, security
         FROM entry
        WHERE deleted_at IS NULL`
    )
    .all<{ id: string; branchId: string; title: string; bodyMd: string; fields: string; security: SecurityLevel }>()

  const targets = rows.filter((row) => branchFilter.has(row.branchId) && isSensitiveLevel(row.security))

  let migrated = 0
  let alreadySealed = 0
  const failures: MigrationItem[] = []
  const pending: { id: string; branchId: string; before: Snapshot }[] = []

  /* ── 3. 逐条迁移（每条一个事务）────────────────────────
   * 先把所有明文条目读成快照，再统一写。
   * 读的时候还没加密，所以 repos 拿到的就是明文——
   * 这正是我们要的「迁移前的值」。 */
  for (const row of targets) {
    const entry = repos.entries.get(row.id)
    if (!entry) continue

    const rawFields = JSON.parse(row.fields || '{}') as Record<string, unknown>
    const allSealed =
      isSealed(row.title) &&
      isSealed(row.bodyMd) &&
      Object.values(rawFields).every((v) => typeof v === 'string' && isSealed(v))

    if (allSealed) {
      alreadySealed += 1
      continue
    }

    pending.push({ id: row.id, branchId: row.branchId, before: snapshotOf(entry) })
  }

  for (const item of pending) {
    try {
      /* 触发重新写入：patch 里显式给三项，让仓储走「敏感分支 → 密封」路径。
       * 传的是**迁移前读到的明文**，所以写进去的密文解出来必须等于它。 */
      db.transaction(() => {
        repos.entries.update(item.id, {
          title: item.before.title,
          bodyMd: item.before.bodyMd,
          fields: item.before.fields
        })
      })
      migrated += 1
    } catch (err) {
      failures.push({
        entryId: item.id,
        branchId: item.branchId,
        ok: false,
        problem: err instanceof Error ? err.message : String(err)
      })
      break // 一条失败就停：已迁移的保持密文，未迁移的保持明文，库仍是可读的
    }
  }

  if (failures.length > 0) {
    return {
      ok: false,
      migrated,
      alreadySealed,
      failures,
      backup: backup.result,
      backupDeleted: false,
      message:
        `迁移在中途停止（第 ${failures.length} 条失败），已迁移的条目保持密文、其余保持明文，` +
        `库仍可正常打开。备份已保留：${backup.result.manifest.file}`
    }
  }

  /* ── 4. 全量回读校验：逐字节比对 ──────────────────────
   * 不是「能解开就算过」——那会让类型退化溜过去。
   * 比对的是「迁移后从仓储读出来的值」与「迁移前的值」。 */
  const mismatches: MigrationItem[] = []
  for (const item of pending) {
    const after = repos.entries.get(item.id)
    if (!after) {
      mismatches.push({ entryId: item.id, branchId: item.branchId, ok: false, problem: '迁移后条目消失' })
      continue
    }
    if (after.locked) {
      mismatches.push({
        entryId: item.id,
        branchId: item.branchId,
        ok: false,
        problem: '迁移后读不出来（locked）'
      })
      continue
    }
    if (!sameSnapshot(snapshotOf(after), item.before)) {
      mismatches.push({
        entryId: item.id,
        branchId: item.branchId,
        ok: false,
        problem: '迁移后内容与迁移前不一致'
      })
    }
  }

  if (mismatches.length > 0) {
    return {
      ok: false,
      migrated,
      alreadySealed,
      failures: mismatches,
      backup: backup.result,
      backupDeleted: false,
      message:
        `迁移后校验失败：${mismatches.length} 条内容对不上。**备份已保留**，` +
        `请不要删除它，先排查原因：${backup.result.manifest.file}`
    }
  }

  /* ── 5. 全部通过 → 删掉明文备份 ────────────────────────
   * 那份备份里是加密前的明文，留着就抵消了加密的意义（用户确认的做法）。 */
  let backupDeleted = false
  if (deleteBackup) {
    const dir = backup.result.dir
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true })
      backupDeleted = true
    }
  }

  return {
    ok: true,
    migrated,
    alreadySealed,
    failures: [],
    backup: backup.result,
    backupDeleted,
    message: backupDeleted
      ? `迁移完成：${migrated} 条已加密，${alreadySealed} 条原本就是密文。全量校验通过，明文备份已清理。`
      : `迁移完成：${migrated} 条已加密，${alreadySealed} 条原本就是密文。全量校验通过（备份按设置保留）。`
  }
}

/** 备份目录路径（给界面显示「备份在哪」用） */
export function backupDirOf(result: BackupResult): string {
  return join(result.dir)
}
