import { randomUUID } from 'node:crypto'
import type { Role } from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'

export interface CreateRoleInput {
  name: string
  icon?: string | null
  color?: string | null
  sort?: number
}

export type UpdateRoleInput = Partial<CreateRoleInput>

export interface RoleRepo {
  create(input: CreateRoleInput): Role
  get(id: string): Role | null
  list(): Role[]
  update(id: string, patch: UpdateRoleInput): Role
  /** 软删除（D28）；不动其分支，分支由调用方决定 */
  softDelete(id: string): void
}

export function createRoleRepo(db: Database, now: () => number): RoleRepo {
  function get(id: string): Role | null {
    return camelize<Role>(db.prepare('SELECT * FROM role WHERE id = :id AND deleted_at IS NULL').get({ id }))
  }

  return {
    create(input) {
      const id = randomUUID()
      const ts = now()
      db.prepare(
        `INSERT INTO role (id, name, icon, color, sort, created_at, updated_at)
         VALUES (:id, :name, :icon, :color, :sort, :ts, :ts)`
      ).run(
        toParams({
          id,
          name: input.name,
          icon: input.icon ?? null,
          color: input.color ?? null,
          sort: input.sort ?? 0,
          ts
        })
      )
      return get(id) as Role
    },

    get,

    list() {
      return camelizeAll<Role>(
        db.prepare('SELECT * FROM role WHERE deleted_at IS NULL ORDER BY sort ASC, created_at ASC').all()
      )
    },

    update(id, patch) {
      const current = get(id)
      if (!current) throw new Error(`role not found: ${id}`)
      db.prepare(
        `UPDATE role SET name = :name, icon = :icon, color = :color, sort = :sort, updated_at = :ts
         WHERE id = :id`
      ).run(
        toParams({
          id,
          name: patch.name ?? current.name,
          icon: patch.icon === undefined ? current.icon : patch.icon,
          color: patch.color === undefined ? current.color : patch.color,
          sort: patch.sort ?? current.sort,
          ts: now()
        })
      )
      return get(id) as Role
    },

    softDelete(id) {
      const ts = now()
      db.prepare('UPDATE role SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
        id,
        ts
      })
    }
  }
}
