/** S24 验收脚本共用的断言工具与上下文类型（拆文件只为守住单文件 20KB 上限）。 */
import type { Database } from '../../main/db/database'
import type { Repositories } from '../../main/repos'
import type { Vault } from '../../main/crypto/vault'
import type { SemanticSearchOptions } from '../../main/search/semantic'
import type { FakeEmbedder } from './s24-fake-embedder'

export const counter = { checks: 0 }

export function assert(condition: unknown, message: string): asserts condition {
  counter.checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

export function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

export function close(actual: number, expected: number, message: string): void {
  assert(Math.abs(actual - expected) <= 1e-4, `${message}（期望 ${expected}，实际 ${actual}）`)
}

export const sortIds = (ids: readonly string[]): string[] => [...ids].sort()
export const hitIds = (hits: { entryId: string }[]): string[] => hits.map((hit) => hit.entryId)

export interface EmbeddingRow {
  id: string
  model: string
  dim: number
  hash: string
  vector: Uint8Array
}

export interface S24Ids {
  role: string
  plain: string
  plainChild: string
  shared: string
  enc: string
  strict: string
  p1: string
  p2: string
  pChild: string
  s1: string
  p3: string
  later: string
  gone: string
  enc1: string
  strict1: string
  legacy: string
}

/** 验收脚本各阶段共享的只读/工具句柄；数据准备在 verify 入口完成。 */
export interface S24Context {
  repos: Repositories
  db: Database
  vault: Vault
  password: string
  fake: FakeEmbedder
  ids: S24Ids
  markers: readonly string[]
  stamp: (id: string, ts: number) => void
  rows: () => EmbeddingRow[]
  rowIds: () => string[]
  hasSecret: (value: unknown) => boolean
  /** 默认 vaultLocked=true；按实际保险库状态用 over 覆盖 */
  searchOpts: (over: Partial<SemanticSearchOptions> & { query: string }) => SemanticSearchOptions
}
