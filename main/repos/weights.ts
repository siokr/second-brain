import type { Database } from '../db/database'
import { camelize } from '../db/rows'
import type { WeightStat, WeightTarget } from '../../shared/domain'
import { computeAutoWeight } from '../../shared/weight'
import { sqlInChunks } from './sql-batch'

export interface WeightRepo {
  get(target: WeightTarget, id: string): WeightStat | null
  /** 打开条目 / 进入分支时调用 */
  touchVisit(target: WeightTarget, id: string): WeightStat
  /** ref 或被引用关系增减时调用；delta 可为负 */
  addRefIn(target: WeightTarget, id: string, delta: number): void
  /** 自动权重（不含手填覆盖，手填在 ref 上） */
  autoWeight(target: WeightTarget, id: string): number
  autoWeights(target: WeightTarget, ids: readonly string[]): Map<string, number>
}

export function createWeightRepo(db: Database, now: () => number): WeightRepo {
  function get(target: WeightTarget, id: string): WeightStat | null {
    return camelize<WeightStat>(
      db
        .prepare('SELECT * FROM weight_stat WHERE target_type = :targetType AND target_id = :targetId')
        .get({ targetType: target, targetId: id })
    )
  }

  function autoOf(stat: WeightStat | null): number {
    return computeAutoWeight({
      visitCount: stat?.visitCount ?? 0,
      lastVisitAt: stat?.lastVisitAt ?? null,
      refInCount: stat?.refInCount ?? 0,
      now: now()
    })
  }

  return {
    get,

    touchVisit(target, id) {
      const ts = now()
      db.prepare(
        `INSERT INTO weight_stat (target_type, target_id, visit_count, last_visit_at, ref_in_count, updated_at)
         VALUES (:targetType, :targetId, 1, :ts, 0, :ts)
         ON CONFLICT (target_type, target_id) DO UPDATE SET
           visit_count   = visit_count + 1,
           last_visit_at = :ts,
           updated_at    = :ts`
      ).run({ targetType: target, targetId: id, ts })
      return get(target, id) as WeightStat
    },

    addRefIn(target, id, delta) {
      const ts = now()
      db.prepare(
        `INSERT INTO weight_stat (target_type, target_id, visit_count, last_visit_at, ref_in_count, updated_at)
         VALUES (:targetType, :targetId, 0, NULL, MAX(0, :delta), :ts)
         ON CONFLICT (target_type, target_id) DO UPDATE SET
           ref_in_count = MAX(0, ref_in_count + :delta),
           updated_at   = :ts`
      ).run({ targetType: target, targetId: id, delta, ts })
    },

    autoWeight(target, id) {
      return autoOf(get(target, id))
    },

    autoWeights(target, ids) {
      const result = new Map(ids.map((id) => [id, autoOf(null)]))
      const rows = sqlInChunks(ids).flatMap((chunk) => {
        const params = { targetType: target, ...Object.fromEntries(chunk.map((id, index) => [`id${index}`, id])) }
        const placeholders = chunk.map((_, index) => `:id${index}`).join(', ')
        return db.prepare(`SELECT * FROM weight_stat WHERE target_type = :targetType AND target_id IN (${placeholders})`).all(params)
      })
      for (const row of rows) {
        const stat = camelize<WeightStat>(row)
        if (stat) result.set(stat.targetId, autoOf(stat))
      }
      return result
    }
  }
}
