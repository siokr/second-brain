import type { Entry, FieldValue, SecurityLevel } from '@shared/domain'

export const SECURITY_LABEL: Record<SecurityLevel, string> = {
  public: '公开',
  shared: '可展示',
  encrypted: '加密',
  strict: '严密'
}

export const SECURITY_CLASS: Record<SecurityLevel, string> = {
  public: 's-public',
  shared: 's-shared',
  encrypted: 's-enc',
  strict: 's-strict'
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** 列表里的「修改」列：MM-DD */
export function formatShortDate(ms: number): string {
  const date = new Date(ms)
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatDateTime(ms: number): string {
  const date = new Date(ms)
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 「字段」列：非空字段值的个数 */
export function fieldCount(entry: Entry): number {
  return Object.values(entry.fields ?? {}).filter((value: FieldValue) => value !== null && value !== '').length
}
