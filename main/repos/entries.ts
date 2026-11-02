import { randomUUID } from 'node:crypto'
import {
  SECURITY_RANK,
  type Entry,
  type FieldValue,
  type SecurityLevel
} from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'
import type { WeightRepo } from './weights'

export interface CreateEntryInput {
  primaryBranchId: string
  title: string
  bodyMd?: string
  templateId?: string | null
  fields?: Record<string, FieldValue>
  roleIds?: string[]
  security?: SecurityLevel
}

export interface UpdateEntryInput {
  title?: string
  bodyMd?: string
  templateId?: string | null
  fields?: Record<string, FieldValue>
  roleIds?: string[]
  security?: SecurityLevel
}

export interface EntryRepo {
  create(input: CreateEntryInput): Entry
  get(id: string): Entry | null
  listByBranch(branchId: string, options?: { limit?: number; offset?: number }): Entry[]
  /**
   * 某个角色下的条目数（U20，命令面板统计用）。
   * 走 COUNT(*) 而不是 listByBranch().length：后者有 200 条上限，会数少。
   */
  countByRole(roleId: string): number
  update(id: string, patch: UpdateEntryInput): Entry
  softDelete(id: string): void
}

type EntryRow = Omit<Entry, 'fields' | 'roleIds'> & { fields: string }

function parseFields(raw: string): Record<string, FieldValue> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, FieldValue>
    }
  } catch {
    /* 损坏的 JSON 按空字段处理，不炸整页 */
  }
  return {}
}

export function createEntryRepo(db: Database, now: () => number, weights: WeightRepo): EntryRepo {
  function rolesOf(entryId: string): string[] {
    return db
      .prepare('SELECT role_id AS roleId FROM entry_role WHERE entry_id = :entryId')
      .all<{ roleId: string }>({ entryId })
      .map((row) => row.roleId)
  }

  function get(id: string): Entry | null {
    const row = db.prepare('SELECT * FROM entry WHERE id = :id AND deleted_at IS NULL').get({ id })
    const mapped = camelize<EntryRow>(row)
    if (!mapped) return null
    return { ...mapped, fields: parseFields(mapped.fields), roleIds: rolesOf(id) }
  }

  function setRoles(entryId: string, roleIds: string[]): void {
    db.prepare('DELETE FROM entry_role WHERE entry_id = :entryId').run({ entryId })
    const ts = now()
    for (const roleId of roleIds) {
      db.prepare('INSERT INTO entry_role (entry_id, role_id, created_at) VALUES (:entryId, :roleId, :ts)').run({
        entryId,
        roleId,
        ts
      })
    }
  }

  function assertSecurity(branchSecurity: SecurityLevel, security: SecurityLevel): void {
    if (SECURITY_RANK[security] < SECURITY_RANK[branchSecurity]) {
      throw new Error(`entry security ${security} is more open than its branch ${branchSecurity}`)
    }
  }

  return {
    create(input) {
      const branch = db
        .prepare('SELECT security FROM branch WHERE id = :id AND deleted_at IS NULL')
        .get<{ security: SecurityLevel }>({ id: input.primaryBranchId })
      if (!branch) throw new Error(`branch not found: ${input.primaryBranchId}`)

      const security = input.security ?? branch.security
      assertSecurity(branch.security, security)

      const id = randomUUID()
      const ts = now()
      const roleIds = input.roleIds ?? []

      db.transaction(() => {
        db.prepare(
          `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
           VALUES (:id, :primaryBranchId, :title, :bodyMd, :templateId, :fields, :security, :ts, :ts)`
        ).run(
          toParams({
            id,
            primaryBranchId: input.primaryBranchId,
            title: input.title,
            bodyMd: input.bodyMd ?? '',
            templateId: input.templateId ?? null,
            fields: JSON.stringify(input.fields ?? {}),
            security,
            ts
          })
        )
        setRoles(id, roleIds)
        weights.addRefIn('branch', input.primaryBranchId, 1)
      })

      return get(id) as Entry
    },

    get,

    listByBranch(branchId, options) {
      const limit = options?.limit ?? 200
      const offset = options?.offset ?? 0
      return camelizeAll<EntryRow>(
        db
          .prepare(
            `SELECT * FROM entry
              WHERE primary_branch_id = :branchId AND deleted_at IS NULL
              ORDER BY created_at DESC
              LIMIT :limit OFFSET :offset`
          )
          .all({ branchId, limit, offset })
      ).map((row) => ({ ...row, fields: parseFields(row.fields), roleIds: rolesOf(row.id) }))
    },

    countByRole(roleId) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n
             FROM entry_role er
             JOIN entry e ON e.id = er.entry_id
            WHERE er.role_id = :roleId AND e.deleted_at IS NULL`
        )
        .get<{ n: number }>({ roleId })
      return row ? Number(row.n) : 0
    },

    update(id, patch) {
      const current = get(id)
      if (!current) throw new Error(`entry not found: ${id}`)
      const branch = db
        .prepare('SELECT security FROM branch WHERE id = :id AND deleted_at IS NULL')
        .get<{ security: SecurityLevel }>({ id: current.primaryBranchId })
      const security = patch.security ?? current.security
      if (branch) assertSecurity(branch.security, security)

      db.transaction(() => {
        db.prepare(
          `UPDATE entry
              SET title = :title, body_md = :bodyMd, template_id = :templateId,
                  fields = :fields, security = :security, updated_at = :ts
            WHERE id = :id`
        ).run(
          toParams({
            id,
            title: patch.title ?? current.title,
            bodyMd: patch.bodyMd ?? current.bodyMd,
            templateId: patch.templateId === undefined ? current.templateId : patch.templateId,
            fields: JSON.stringify(patch.fields ?? current.fields),
            security,
            ts: now()
          })
        )
        if (patch.roleIds) setRoles(id, patch.roleIds)
      })

      return get(id) as Entry
    },

    softDelete(id) {
      const current = get(id)
      if (!current) return
      const ts = now()
      db.transaction(() => {
        db.prepare('UPDATE entry SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
          id,
          ts
        })
        // 主路径移走，分支的"挂了多少条目"要跟着减；旁支引用各自在 ref 里维护
        weights.addRefIn('branch', current.primaryBranchId, -1)
      })
    }
  }
}
