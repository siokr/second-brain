import type { FieldValue } from '../../shared/domain'

/** 移动写入必须拒绝损坏数据，不能沿用展示时的空对象降级。 */
export function parseMoveFields(raw: string): Record<string, FieldValue> {
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new Error('条目或历史字段数据已损坏，请先备份数据库并修复后再移动。') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('条目或历史字段数据格式错误，请先备份数据库并修复后再移动。')
  }
  return value as Record<string, FieldValue>
}
