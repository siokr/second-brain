import type { Database } from '../db/database'
import type { BranchHeat, MonthBucket, RoleSlice, StatsSnapshot } from '../../shared/stats-ipc'

/**
 * S23C 本地统计聚合（D50）。
 *
 * 只做三件事，且都可从 `entry` / `entry_role` 可靠回算：
 * 1. 现存条目按录入月分布（北京时间归月）
 * 2. 角色占比
 * 3. 分支热度
 *
 * 约束：
 * - `created_at` 是毫秒（`main/repos/index.ts` 的 `now = Date.now`），
 *   所以先 `/ 1000` 再由 SQLite 按 `+8 hours` 归月。
 * - 一律排除 `deleted_at IS NOT NULL`；「现存」是这个意思。
 * - `visibleOnly` 为真时只统计 `public` / `shared`，与
 *   `entryCountByBranch` 的既有口径一致（D51 锁定态裁剪）。
 * - 跨角色汇总按条目 ID 去重，不累加 `entry_role` 行数。
 * - 纯只读，不写库、不调云端。
 */

/** 北京时间相对 UTC 的偏移（小时）。D50 固定 `Asia/Shanghai`。 */
const BEIJING_OFFSET_HOURS = 8

/**
 * 归月表达式。毫秒 -> 秒 -> 按北京时间取 `YYYY-MM`。
 * 表别名固定为 `e`，所有查询都必须 `FROM entry e`。
 */
const MONTH_EXPR = `strftime('%Y-%m', e.created_at / 1000, 'unixepoch', '+${BEIJING_OFFSET_HOURS} hours')`

/**
 * 可见条目的密级条件。`visibleOnly` 关闭时恒真。
 * 必须带 `e.`：`branch` 表同样有 `security` 列，join 时不限表会报 ambiguous。
 */
const VISIBLE_CLAUSE = `(:visibleOnly = 0 OR e.security IN ('public', 'shared'))`

export interface StatsRepo {
  snapshot(visibleOnly?: boolean): StatsSnapshot
}

/** 仓储门面：IPC 与测试都从仓储层拿，避免两处各拼一次查询。 */
export function createStatsRepo(db: Database): StatsRepo {
  return { snapshot: (visibleOnly = false) => statsSnapshot(db, visibleOnly) }
}

function flag(visibleOnly: boolean): number {
  return visibleOnly ? 1 : 0
}

/** 现存条目按月分布。 */
export function entryCountByMonth(db: Database, visibleOnly = false): MonthBucket[] {
  const rows = db.prepare(
     `SELECT ${MONTH_EXPR} AS month, COUNT(*) AS count
        FROM entry e
       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}
       GROUP BY month
       ORDER BY month ASC`
  ).all<{ month: string; count: number }>({ visibleOnly: flag(visibleOnly) })
  return rows.map((row) => ({ month: row.month, count: Number(row.count) }))
}

/** 现存条目总数，按条目 ID 去重。 */
export function entryCountTotal(db: Database, visibleOnly = false): number {
  const row = db.prepare(
     `SELECT COUNT(*) AS n FROM entry e
       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}`
  ).get<{ n: number }>({ visibleOnly: flag(visibleOnly) })
  return row ? Number(row.n) : 0
}

/**
 * 角色占比。一个条目可能同时属于多个角色，这里按「条目在该角色下出现一次」
 * 计数；全局总数仍以 `entryCountTotal` 为准，两者不能互相推导。
 */
export function entryCountByRoleAll(db: Database, visibleOnly = false): RoleSlice[] {
  const rows = db.prepare(
    `SELECT r.id AS roleId, r.name AS roleName, COUNT(DISTINCT e.id) AS count
       FROM role r
       JOIN entry_role er ON er.role_id = r.id
       JOIN entry e ON e.id = er.entry_id
      WHERE r.deleted_at IS NULL AND e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}
      GROUP BY r.id
      ORDER BY count DESC, r.name ASC`
  ).all<{ roleId: string; roleName: string; count: number }>({ visibleOnly: flag(visibleOnly) })
  return rows.map((row) => ({ roleId: row.roleId, roleName: row.roleName, count: Number(row.count) }))
}

/** 分支热度。按分支的主条目数，不含旁支引用。 */
export function entryCountByBranchAll(db: Database, visibleOnly = false): BranchHeat[] {
  const rows = db.prepare(
    `SELECT b.id AS branchId, b.name AS branchName, b.role_id AS roleId, COUNT(e.id) AS count
       FROM branch b
       JOIN entry e ON e.primary_branch_id = b.id
      WHERE b.deleted_at IS NULL AND e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}
      GROUP BY b.id
      ORDER BY count DESC, b.name ASC`
  ).all<{ branchId: string; branchName: string; roleId: string; count: number }>({ visibleOnly: flag(visibleOnly) })
  return rows.map((row) => ({
    branchId: row.branchId,
    branchName: row.branchName,
    roleId: row.roleId,
    count: Number(row.count)
  }))
}

/**
 * 锁定态是否存在被隐藏的敏感条目。只返回布尔（D51）。
 * 与可见口径的差集在这里被压缩成一个 flag，不暴露数量。
 */
export function statsHasHidden(db: Database): boolean {
  const row = db.prepare(
    `SELECT 1 AS hidden FROM entry
      WHERE deleted_at IS NULL AND security NOT IN ('public', 'shared')
      LIMIT 1`
  ).get<{ hidden: number }>()
  return Boolean(row)
}

/**
 * 一次取齐统计快照。
 *
 * `visibleOnly` 由调用方按保险库锁定状态传入；锁定时所有数字仅覆盖可见条目，
 * `scope` 文案随之切换，避免把可见数当成全库总数。
 */
export function statsSnapshot(db: Database, visibleOnly = false): StatsSnapshot {
  const byMonth = entryCountByMonth(db, visibleOnly)
  const totalEntries = entryCountTotal(db, visibleOnly)
  // 与既有 `hasLocked` 同口径：只有锁定态并且真有被隐藏条目时才为真。
  const hidden = visibleOnly && statsHasHidden(db)

  const scope = visibleOnly
    ? '当前按可见口径统计：以下数字仅覆盖可见（public / shared）条目，不含锁定内容。'
    : '以下数字覆盖全部现存条目；已删除条目不参与统计。'

  return {
    totalEntries,
    byMonth,
    monthSpan: byMonth.length,
    byRole: entryCountByRoleAll(db, visibleOnly),
    byBranch: entryCountByBranchAll(db, visibleOnly),
    visibleOnly,
    hasHidden: hidden,
    scope
  }
}
