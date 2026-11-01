import { randomUUID } from 'node:crypto'
import { SECURITY_RANK, type Branch, type SecurityLevel } from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'

export interface CreateBranchInput {
  roleId: string
  parentId?: string | null
  name: string
  templateId?: string | null
  /** 本分支自己的密级；不给则继承父分支 */
  securityOverride?: SecurityLevel | null
  sort?: number
}

export interface UpdateBranchInput {
  name?: string
  templateId?: string | null
  securityOverride?: SecurityLevel | null
  sort?: number
}

export interface BranchRepo {
  create(input: CreateBranchInput): Branch
  get(id: string): Branch | null
  listByRole(roleId: string): Branch[]
  children(parentId: string): Branch[]
  update(id: string, patch: UpdateBranchInput): Branch
  softDelete(id: string): void
}

interface BranchRow extends Omit<Branch, 'security' | 'securityOverride'> {
  security: SecurityLevel
  securityOverride: SecurityLevel | null
}

export function createBranchRepo(db: Database, now: () => number): BranchRepo {
  function get(id: string): Branch | null {
    return camelize<Branch>(db.prepare('SELECT * FROM branch WHERE id = :id AND deleted_at IS NULL').get({ id }))
  }

  /** 子分支密级不能比父分支更公开（D9 的继承规则）。 */
  function resolveSecurity(inherited: SecurityLevel, override: SecurityLevel | null): SecurityLevel {
    const effective = override ?? inherited
    if (SECURITY_RANK[effective] < SECURITY_RANK[inherited]) {
      throw new Error(`branch security ${effective} is more open than parent ${inherited}`)
    }
    return effective
  }

  return {
    create(input) {
      let inherited: SecurityLevel = 'public'
      if (input.parentId) {
        const parent = get(input.parentId)
        if (!parent) throw new Error(`parent branch not found: ${input.parentId}`)
        if (parent.roleId !== input.roleId) throw new Error('branch must stay inside one role tree')
        inherited = parent.security
      }

      const override = input.securityOverride ?? null
      const security = resolveSecurity(inherited, override)
      const id = randomUUID()
      const ts = now()

      db.prepare(
        `INSERT INTO branch
           (id, role_id, parent_id, name, template_id, security, security_override, crypto_ref, sort, created_at, updated_at)
         VALUES
           (:id, :roleId, :parentId, :name, :templateId, :security, :securityOverride, NULL, :sort, :ts, :ts)`
      ).run(
        toParams({
          id,
          roleId: input.roleId,
          parentId: input.parentId ?? null,
          name: input.name,
          templateId: input.templateId ?? null,
          security,
          securityOverride: override,
          sort: input.sort ?? 0,
          ts
        })
      )

      return get(id) as Branch
    },

    get,

    listByRole(roleId) {
      return camelizeAll<Branch>(
        db
          .prepare('SELECT * FROM branch WHERE role_id = :roleId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC')
          .all({ roleId })
      )
    },

    children(parentId) {
      return camelizeAll<Branch>(
        db
          .prepare('SELECT * FROM branch WHERE parent_id = :parentId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC')
          .all({ parentId })
      )
    },

    update(id, patch) {
      const current = get(id) as BranchRow | null
      if (!current) throw new Error(`branch not found: ${id}`)

      const inherited: SecurityLevel = current.parentId
        ? ((get(current.parentId)?.security ?? 'public') as SecurityLevel)
        : 'public'
      const override = patch.securityOverride === undefined ? current.securityOverride : patch.securityOverride
      const security = resolveSecurity(inherited, override)

      db.prepare(
        `UPDATE branch
            SET name = :name, template_id = :templateId, security = :security,
                security_override = :securityOverride, sort = :sort, updated_at = :ts
          WHERE id = :id`
      ).run(
        toParams({
          id,
          name: patch.name ?? current.name,
          templateId: patch.templateId === undefined ? current.templateId : patch.templateId,
          security,
          securityOverride: override,
          sort: patch.sort ?? current.sort,
          ts: now()
        })
      )
      return get(id) as Branch
    },

    softDelete(id) {
      const ts = now()
      db.prepare('UPDATE branch SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
        id,
        ts
      })
    }
  }
}
