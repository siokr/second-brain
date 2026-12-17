import type { Database } from '../db/database'
import { sqlInChunks } from './sql-batch'

function paramsFor(prefix: string, values: readonly string[]): Record<string, string> {
  return Object.fromEntries(values.map((value, index) => [`${prefix}${index}`, value]))
}

function placeholders(prefix: string, values: readonly string[]): string {
  return values.map((_, index) => `:${prefix}${index}`).join(', ')
}

export function entryRolesByIds(db: Database, entryIds: readonly string[]): Map<string, string[]> {
  const result = new Map(entryIds.map((id) => [id, [] as string[]]))
  const rows = sqlInChunks(entryIds).flatMap((chunk) => db.prepare(
      `SELECT entry_id AS entryId, role_id AS roleId
         FROM entry_role
        WHERE entry_id IN (${placeholders('entry', chunk)})`
    ).all<{ entryId: string; roleId: string }>(paramsFor('entry', chunk)))
    .sort((a, b) => a.entryId.localeCompare(b.entryId) || a.roleId.localeCompare(b.roleId))
  for (const row of rows) result.get(row.entryId)?.push(row.roleId)
  return result
}

export function entryRowsByIds<T>(db: Database, ids: readonly string[]): T[] {
  return sqlInChunks(ids).flatMap((chunk) => db.prepare(
      `SELECT * FROM entry
        WHERE id IN (${placeholders('id', chunk)}) AND deleted_at IS NULL`
    ).all<T & { id: string }>(paramsFor('id', chunk)))
    .sort((a, b) => a.id.localeCompare(b.id))
}

export function entryRowsByBranches<T>(db: Database, branchIds: readonly string[]): T[] {
  return sqlInChunks(branchIds).flatMap((chunk) => db.prepare(
      `SELECT * FROM entry
        WHERE primary_branch_id IN (${placeholders('branch', chunk)}) AND deleted_at IS NULL`
    ).all<T & { primary_branch_id: string; created_at: number; id: string }>(paramsFor('branch', chunk)))
    .sort((a, b) => a.primary_branch_id.localeCompare(b.primary_branch_id) || b.created_at - a.created_at || a.id.localeCompare(b.id))
}

export function entryRowsByBranch<T>(db: Database, branchId: string, limit: number, offset: number, visibleOnly = false): T[] {
  return db.prepare(
    `SELECT * FROM entry
      WHERE primary_branch_id = :branchId AND deleted_at IS NULL
        AND (:visibleOnly = 0 OR security IN ('public', 'shared'))
      ORDER BY created_at DESC, id ASC
      LIMIT :limit OFFSET :offset`
  ).all<T>({ branchId, limit, offset, visibleOnly: visibleOnly ? 1 : 0 })
}

export function entryCountByBranch(db: Database, branchId: string, visibleOnly = false): number {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM entry
      WHERE primary_branch_id = :branchId AND deleted_at IS NULL
        AND (:visibleOnly = 0 OR security IN ('public', 'shared'))`
  ).get<{ n: number }>({ branchId, visibleOnly: visibleOnly ? 1 : 0 })
  return row ? Number(row.n) : 0
}

/**
 * 每个分支的条目数。`visibleOnly` 时只统计 public / shared —— 保险库锁定时
 * 只允许把可见条目当聚合数（D51）。
 */
export function entryCountsByBranches(db: Database, branchIds: readonly string[], visibleOnly = false): Map<string, number> {
  const counts = new Map(branchIds.map((id) => [id, 0]))
  const rows = sqlInChunks(branchIds).flatMap((chunk) => db.prepare(
      `SELECT primary_branch_id AS branchId, COUNT(*) AS n
         FROM entry
        WHERE primary_branch_id IN (${placeholders('branch', chunk)}) AND deleted_at IS NULL
          AND (:visibleOnly = 0 OR security IN ('public', 'shared'))
        GROUP BY primary_branch_id`
    ).all<{ branchId: string; n: number }>({ ...paramsFor('branch', chunk), visibleOnly: visibleOnly ? 1 : 0 }))
  for (const row of rows) counts.set(row.branchId, Number(row.n))
  return counts
}
