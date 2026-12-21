import type { QaCandidate } from '@shared/qa'

/** 纯关键词检索沿用旧结果结构，没有 match 字段。 */
export function qaMatchLabel(match: QaCandidate['match']): string {
  return match === 'semantic' ? '语义相关' : '关键词命中'
}
