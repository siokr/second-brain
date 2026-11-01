/**
 * 权重计算（D28）。
 *
 *   auto      = 0.45·recency + 0.35·frequency + 0.20·inrefs
 *   recency   = 0.5 ^ (距上次访问天数 / 半衰期)
 *   frequency = min(1, log10(1 + visit_count) / log10(1 + frequencyCap))
 *   inrefs    = min(1, ln(1 + ref_in_count) / ln(1 + inrefsCap))
 *
 * 常数集中在这里，调参不涉及改表。纯函数，主进程与渲染进程都能用。
 */

export const WEIGHT_CONFIG = {
  /** 半衰期：两周不看，权重掉一半 */
  halfLifeDays: 14,
  /** 访问次数到达这个数，frequency 记满分 */
  frequencyCap: 100,
  /** 被引用次数到达这个数，inrefs 记满分 */
  inrefsCap: 5,
  /** 三者的配比，和为 1 */
  mix: { recency: 0.45, frequency: 0.35, inrefs: 0.2 }
} as const

const DAY_MS = 86_400_000
const FREQUENCY_SCALE = Math.log10(1 + WEIGHT_CONFIG.frequencyCap)
const INREFS_SCALE = Math.log(1 + WEIGHT_CONFIG.inrefsCap)

export interface WeightInput {
  visitCount: number
  lastVisitAt: number | null
  refInCount: number
  /** 当前时间，传进来便于测试 */
  now: number
}

export function computeAutoWeight(input: WeightInput): number {
  const { visitCount, lastVisitAt, refInCount, now } = input

  const recency =
    lastVisitAt === null ? 0 : Math.pow(0.5, Math.max(0, now - lastVisitAt) / DAY_MS / WEIGHT_CONFIG.halfLifeDays)

  const frequency = Math.min(1, Math.log10(1 + Math.max(0, visitCount)) / FREQUENCY_SCALE)
  const inrefs = Math.min(1, Math.log(1 + Math.max(0, refInCount)) / INREFS_SCALE)

  const { recency: wr, frequency: wf, inrefs: wi } = WEIGHT_CONFIG.mix
  const weight = wr * recency + wf * frequency + wi * inrefs

  return clamp01(weight)
}

/** 手填优先，其次自动（D28）。 */
export function resolveWeight(manual: number | null, auto: number): number {
  return clamp01(manual ?? auto)
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}
