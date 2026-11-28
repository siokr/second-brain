import { randomUUID } from 'node:crypto'
import type { Ref } from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'
import { resolveWeight } from '../../shared/weight'
import { findActiveBranch } from './branches'
import type { WeightRepo } from './weights'
import { sqlInChunks } from './sql-batch'

export interface AddRefInput {
  entryId: string
  branchId: string
  /** 手填权重 0–1；不填 = 按公式自动 */
  weightManual?: number | null
  note?: string | null
}

/** 带"最终权重"的引用视图（手填优先，否则按条目统计自动算） */
export interface RefWithWeight extends Ref {
  weight: number
  autoWeight: number
}

export interface RefRepo {
  add(input: AddRefInput): RefWithWeight
  get(id: string): Ref | null
  /** 某条目的所有旁支（按权重降序） */
  listByEntry(entryId: string): RefWithWeight[]
  /** 某分支下挂着的旁支条目（按权重降序，列表默认只显示主路径，展开才看这个） */
  listByBranch(branchId: string): RefWithWeight[]
  listByBranches(branchIds: readonly string[]): RefWithWeight[]
  setWeight(id: string, weightManual: number | null): RefWithWeight
  setNote(id: string, note: string | null): RefWithWeight
  softDelete(id: string): void
}

export function createRefRepo(db: Database, now: () => number, weights: WeightRepo): RefRepo {
  function get(id: string): Ref | null {
    return camelize<Ref>(db.prepare('SELECT * FROM ref WHERE id = :id AND deleted_at IS NULL').get({ id }))
  }

  function requireTarget(branchId: string): void {
    if (!findActiveBranch(db, branchId)) throw new Error(`branch not found: ${branchId}`)
  }

  function assertActiveRefTarget(id: string): void {
    const ref = get(id)
    if (!ref) throw new Error(`ref not found: ${id}`)
    requireTarget(ref.branchId)
  }

  function withWeight(ref: Ref): RefWithWeight {
    const autoWeight = weights.autoWeight('entry', ref.entryId)
    return { ...ref, autoWeight, weight: resolveWeight(ref.weightManual, autoWeight) }
  }

  function decorateAll(refs: Ref[]): RefWithWeight[] {
    return refs.map(withWeight).sort((a, b) => b.weight - a.weight)
  }

  function decorateMany(refs: Ref[]): RefWithWeight[] {
    const autoWeights = weights.autoWeights('entry', [...new Set(refs.map((ref) => ref.entryId))])
    return refs.map((ref) => {
      const autoWeight = autoWeights.get(ref.entryId) ?? 0
      return { ...ref, autoWeight, weight: resolveWeight(ref.weightManual, autoWeight) }
    }).sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
  }

  return {
    add: (input) => db.transaction(() => {
      const entry = db.prepare('SELECT id FROM entry WHERE id = :id AND deleted_at IS NULL').get({ id: input.entryId })
      if (!entry) throw new Error(`entry not found: ${input.entryId}`)
      requireTarget(input.branchId)

      const existing = db
        .prepare(
          'SELECT * FROM ref WHERE entry_id = :entryId AND branch_id = :branchId AND deleted_at IS NULL LIMIT 1'
        )
        .get({ entryId: input.entryId, branchId: input.branchId })
      const found = camelize<Ref>(existing)
      if (found) return withWeight(found)

      const id = randomUUID()
      const ts = now()
      db.prepare(
        `INSERT INTO ref (id, entry_id, branch_id, weight_manual, note, created_at, updated_at)
         VALUES (:id, :entryId, :branchId, :weightManual, :note, :ts, :ts)`
      ).run(
        toParams({
          id,
          entryId: input.entryId,
          branchId: input.branchId,
          weightManual: input.weightManual ?? null,
          note: input.note ?? null,
          ts
        })
      )
      weights.addRefIn('entry', input.entryId, 1)
      weights.addRefIn('branch', input.branchId, 1)
      return withWeight(get(id) as Ref)
    }),

    get,

    listByEntry(entryId) {
      return decorateAll(
        camelizeAll<Ref>(
          db
            .prepare('SELECT * FROM ref WHERE entry_id = :entryId AND deleted_at IS NULL ORDER BY created_at ASC')
            .all({ entryId })
        )
      )
    },

    listByBranch(branchId) {
      return decorateAll(
        camelizeAll<Ref>(
          db
            .prepare('SELECT * FROM ref WHERE branch_id = :branchId AND deleted_at IS NULL ORDER BY created_at ASC')
            .all({ branchId })
        )
      )
    },

    listByBranches(branchIds) {
      const refs = sqlInChunks(branchIds).flatMap((chunk) => {
        const params = Object.fromEntries(chunk.map((id, index) => [`branch${index}`, id]))
        const placeholders = chunk.map((_, index) => `:branch${index}`).join(', ')
        return camelizeAll<Ref>(db.prepare(`SELECT * FROM ref WHERE branch_id IN (${placeholders}) AND deleted_at IS NULL`).all(params))
      })
      return decorateMany(refs)
    },

    setWeight: (id, weightManual) => db.transaction(() => {
      assertActiveRefTarget(id)
      db.prepare('UPDATE ref SET weight_manual = :weightManual, updated_at = :ts WHERE id = :id').run({
        id,
        weightManual,
        ts: now()
      })
      return withWeight(get(id) as Ref)
    }),

    setNote: (id, note) => db.transaction(() => {
      assertActiveRefTarget(id)
      db.prepare('UPDATE ref SET note = :note, updated_at = :ts WHERE id = :id').run({ id, note, ts: now() })
      return withWeight(get(id) as Ref)
    }),

    softDelete: (id) => db.transaction(() => {
      const ref = get(id)
      if (!ref) return
      const ts = now()
      db.prepare('UPDATE ref SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
        id,
        ts
      })
      weights.addRefIn('entry', ref.entryId, -1)
      weights.addRefIn('branch', ref.branchId, -1)
    })
  }
}
