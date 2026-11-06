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

      /* 不传 sort = 排到最后。默认给 0 会让所有角色都挤在同一个 sort 上，
       * 顺序只能靠 id 兜底 —— 用户建了三个角色，看到的却是随机排列。
       * 存量数据不动（它们的 sort 已经是 0），只有新建的往后排。 */
      const next =
        input.sort ??
        (db
          .prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM role WHERE deleted_at IS NULL')
          .get<{ n: number }>()?.n ?? 0)

      db.prepare(
        `INSERT INTO role (id, name, icon, color, sort, created_at, updated_at)
         VALUES (:id, :name, :icon, :color, :sort, :ts, :ts)`
      ).run(
        toParams({
          id,
          name: input.name,
          icon: input.icon ?? null,
          color: input.color ?? null,
          sort: Number(next),
          ts
        })
      )
      return get(id) as Role
    },

    get,

    list() {
      /* `id` 是最后一级兜底：`sort` 和创建时间都可能相同（同一毫秒里连建几个角色，
       * 或者用户从没改过顺序），只按前两个排的话顺序由 SQLite 的行序决定，
       * 表现为「同一个库每次打开排列不一样」——分支树和关系图都会跟着跳。
       * id 是随机 UUID，顺序任意但**稳定**，这就够用了。 */
      return camelizeAll<Role>(
        db
          .prepare('SELECT * FROM role WHERE deleted_at IS NULL ORDER BY sort ASC, created_at ASC, id ASC')
          .all()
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
