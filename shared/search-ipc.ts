/**
 * 检索通道的载荷 / 结果（S11 关键词，S24 本地语义）。
 *
 * 从 `shared/ipc.ts` 拆出来：那个文件是 20KB 硬上限的运输总表，
 * 检索这一块还会随语义检索长大，单独成文件；`shared/ipc.ts` 里
 * `export * from './search-ipc'`，旧的 `from '@shared/ipc'` 导入仍然可用。
 */
import type { SecurityLevel } from './domain'
import type { VaultFailure } from './ipc'

/** keyword = S11 的子串 / 字段筛选；semantic = S24 的本地嵌入相似度 */
export type SearchMode = 'keyword' | 'semantic'

export interface SearchFieldFilterPayload {
  key: string
  op: 'eq' | 'gt' | 'lt' | 'gte' | 'lte' | 'contains'
  value: string | number | boolean
}

export interface SearchPayload {
  query: string
  /** 缺省 keyword：旧调用方行为不变。字段筛选只用于关键词模式。 */
  mode?: SearchMode
  fieldFilters?: SearchFieldFilterPayload[]
  limit?: number
  branchIds?: string[]
}

export interface SearchHitView {
  entryId: string
  branchId: string
  branchPath: string
  roleName: string
  title: string
  snippet: string
  /** 关键词命中位置（title / body / fields.* / filter）；语义命中为 ['semantic'] */
  matchedIn: string[]
  /** 命中来源；界面据此显示「语义命中」与相似度 */
  match: SearchMode
  /** 语义相似度（0–1 余弦）；只有语义命中才有 */
  score?: number
  security: SecurityLevel
  createdAt: number
}

export type SearchOutcome =
  | {
      ok: true
      hits: SearchHitView[]
      scanned: number
      /** false = 有内容因锁定/损坏没搜到（不报数量——D51） */
      complete: boolean
      message: string
    }
  | VaultFailure
