/**
 * 行映射：数据库 snake_case ↔ 领域对象 camelCase。
 * 只有这一处知道命名风格，仓储层不必手写 mapper。
 */
import type { Params, Row, SqlValue } from './database'

export function camelize<T>(row: Row | undefined): T | null {
  if (!row) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    out[toCamel(key)] = value
  }
  return out as T
}

export function camelizeAll<T>(rows: Row[]): T[] {
  return rows.map((row) => camelize<T>(row) as T)
}

/**
 * 对象键转 SQL 命名参数。
 * 占位符统一写 camelCase（与 TS 侧一致），列名仍是 snake_case —— SQLite 不要求两者同名。
 * undefined 的键直接丢掉，让 SQL 用默认值；null 保留（表达"显式置空"）。
 */
export function toParams(input: Record<string, unknown>): Params {
  const out: Params = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    out[key] = normalize(value)
  }
  return out
}

function normalize(value: unknown): SqlValue {
  if (value === null) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Uint8Array) return value
  throw new TypeError(`unsupported sql value: ${typeof value}`)
}

function toCamel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase())
}
