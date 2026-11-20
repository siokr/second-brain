import type { Database } from '../db/database'

function paramsFor(prefix: string, values: readonly string[]): Record<string, string> {
  return Object.fromEntries(values.map((value, index) => [`${prefix}${index}`, value]))
}

function placeholders(prefix: string, values: readonly string[]): string {
  return values.map((_, index) => `:${prefix}${index}`).join(', ')
}

export function entryRolesByIds(db: Database, entryIds: readonly string[]): Map<string, string[]> {
  const result = new Map(entryIds.map((id) => [id, [] as string[]]))
  if (entryIds.length === 0) return result
  const rows = db.prepare(
    `SELECT entry_id AS entryId, role_id AS roleId
       FROM entry_role
      WHERE entry_id IN (${placeholders('entry', entryIds)})
      ORDER BY entry_id ASC, role_id ASC`
  ).all<{ entryId: string; roleId: string }>(paramsFor('entry', entryIds))
  for (const row of rows) result.get(row.entryId)?.push(row.roleId)
  return result
}

export function entryRowsByIds<T>(db: Database, ids: readonly string[]): T[] {
  if (ids.length === 0) return []
  return db.prepare(
    `SELECT * FROM entry
      WHERE id IN (${placeholders('id', ids)}) AND deleted_at IS NULL
      ORDER BY id ASC`
  ).all<T>(paramsFor('id', ids))
}

export function entryRowsByBranches<T>(db: Database, branchIds: readonly string[]): T[] {
  if (branchIds.length === 0) return []
  return db.prepare(
    `SELECT * FROM entry
      WHERE primary_branch_id IN (${placeholders('branch', branchIds)}) AND deleted_at IS NULL
      ORDER BY primary_branch_id ASC, created_at DESC, id ASC`
  ).all<T>(paramsFor('branch', branchIds))
}

export function entryRowsByBranch<T>(db: Database, branchId: string, limit: number, offset: number): T[] {
  return db.prepare(
    `SELECT * FROM entry
      WHERE primary_branch_id = :branchId AND deleted_at IS NULL
      ORDER BY created_at DESC, id ASC
      LIMIT :limit OFFSET :offset`
  ).all<T>({ branchId, limit, offset })
}

export function entryCountByBranch(db: Database, branchId: string): number {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM entry
      WHERE primary_branch_id = :branchId AND deleted_at IS NULL`
  ).get<{ n: number }>({ branchId })
  return row ? Number(row.n) : 0
}

export function entryCountsByBranches(db: Database, branchIds: readonly string[]): Map<string, number> {
  const counts = new Map(branchIds.map((id) => [id, 0]))
  if (branchIds.length === 0) return counts
  const rows = db.prepare(
    `SELECT primary_branch_id AS branchId, COUNT(*) AS n
       FROM entry
      WHERE primary_branch_id IN (${placeholders('branch', branchIds)}) AND deleted_at IS NULL
      GROUP BY primary_branch_id`
  ).all<{ branchId: string; n: number }>(paramsFor('branch', branchIds))
  for (const row of rows) counts.set(row.branchId, Number(row.n))
  return counts
}
