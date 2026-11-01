import { randomUUID } from 'node:crypto'
import type { Template, TemplateField } from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'

export interface TemplateRepo {
  create(input: { name: string; fields?: TemplateField[] }): Template
  get(id: string): Template | null
  list(): Template[]
  update(id: string, patch: { name?: string; fields?: TemplateField[] }): Template
  /** 模板合并（D8）：把 fromId 的历史数据指向 toId，再软删 fromId */
  merge(fromId: string, toId: string): void
  softDelete(id: string): void
}

function parse<T>(raw: Template, key: 'fields'): T {
  const value = raw[key] as unknown
  if (typeof value !== 'string') return value as T
  try {
    return JSON.parse(value) as T
  } catch {
    return [] as unknown as T
  }
}

function fromRow(row: Record<string, unknown> | undefined): Template | null {
  const mapped = camelize<Template>(row)
  if (!mapped) return null
  return { ...mapped, fields: parse<TemplateField[]>(mapped, 'fields') }
}

export function createTemplateRepo(db: Database, now: () => number): TemplateRepo {
  function get(id: string): Template | null {
    return fromRow(db.prepare('SELECT * FROM template WHERE id = :id AND deleted_at IS NULL').get({ id }))
  }

  return {
    create(input) {
      const id = randomUUID()
      const ts = now()
      db.prepare(
        `INSERT INTO template (id, name, fields, merged_into, created_at, updated_at)
         VALUES (:id, :name, :fields, NULL, :ts, :ts)`
      ).run(toParams({ id, name: input.name, fields: JSON.stringify(input.fields ?? []), ts }))
      return get(id) as Template
    },

    get,

    list() {
      return camelizeAll<Template>(
        db.prepare('SELECT * FROM template WHERE deleted_at IS NULL ORDER BY created_at ASC').all()
      ).map((row) => ({ ...row, fields: parse<TemplateField[]>(row, 'fields') }))
    },

    update(id, patch) {
      const current = get(id)
      if (!current) throw new Error(`template not found: ${id}`)
      db.prepare('UPDATE template SET name = :name, fields = :fields, updated_at = :ts WHERE id = :id').run(
        toParams({
          id,
          name: patch.name ?? current.name,
          fields: JSON.stringify(patch.fields ?? current.fields),
          ts: now()
        })
      )
      return get(id) as Template
    },

    merge(fromId, toId) {
      if (fromId === toId) throw new Error('不能把模板合并到自己身上')
      const from = get(fromId)
      const to = get(toId)
      if (!from) throw new Error(`template not found: ${fromId}`)
      if (!to) throw new Error(`target template not found: ${toId}`)

      // 字段对齐：同名 key 直接用目标模板的；源模板独有的字段追加过去，避免丢数据
      const mergedFields = [...to.fields]
      for (const field of from.fields) {
        if (!mergedFields.some((existing) => existing.key === field.key)) mergedFields.push(field)
      }

      const ts = now()
      db.transaction(() => {
        db.prepare('UPDATE template SET fields = :fields, updated_at = :ts WHERE id = :toId').run({
          toId,
          fields: JSON.stringify(mergedFields),
          ts
        })
        // 历史数据重映射：条目与分支上引用旧模板的，一起指向新模板
        db.prepare('UPDATE entry SET template_id = :toId WHERE template_id = :fromId').run({ fromId, toId })
        db.prepare('UPDATE branch SET template_id = :toId WHERE template_id = :fromId').run({ fromId, toId })
        db.prepare(
          'UPDATE template SET merged_into = :toId, deleted_at = :ts, updated_at = :ts WHERE id = :fromId'
        ).run({ fromId, toId, ts })
      })
    },

    softDelete(id) {
      const ts = now()
      db.prepare('UPDATE template SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
        id,
        ts
      })
    }
  }
}
