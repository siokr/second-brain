/**
 * 关键词检索（S11，用户 2026-11-06 定：加密分支解锁后在内存里搜）。
 *
 * ## 为什么一定是两条路径
 *
 * D31 已记录的已知后果：加密分支的 title / body_md / fields 在库里都是
 * `sbenc:v1:…` 密文。`WHERE title LIKE '%q%'` 对它们永远 0 命中。
 *
 * 所以：
 * - **非加密分支**：走 SQL（明文列，可以索引、快）
 * - **加密分支**：留下明文只存在于内存中（解锁后解密），用 JS 匹配
 *
 * ## 为什么两条路径必须共用「怎么算命中」这一个函数
 *
 * 如果 SQL 用 `LIKE '%q%'`，内存用 `String.includes`，看似一样，
 * 但一旦有一边改了（大小写、分词、字段范围），用户会看到
 * 「同样的词，明文分支搜得到、加密分支搜不到」——
 * 而且没有任何报错，只会被当成"加密分支的搜索坏掉了"。
 * 所以判定逻辑只有 `matchesEntry` 一处，SQL 只负责**粗筛**（把该分支的行取出来）。
 *
 * ## 锁定时的行为
 *
 * 加密分支整段跳过，并在结果里**显式报告**「N 个分支因锁定未搜索」。
 * 与 S9 导出同一个理由：用户不该拿到一个看起来完整、实际残缺的结果，
 * 却以为库是空的。
 */
import type { Entry, FieldValue, SecurityLevel } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import { isSealed } from '../crypto/box'
import type { Repositories } from '../repos'

export interface SearchOptions {
  repos: Repositories
  /** 查询词。空串 = 不按关键词过滤（只按字段筛选） */
  query: string
  /** 保险库是否锁定。锁定时加密分支不参与检索 */
  vaultLocked: boolean
  /** 字段筛选：同一字段多个条件之间是 AND */
  fieldFilters?: FieldFilter[]
  /** 最多返回多少条 */
  limit?: number
  /** 只在这些分支里搜（不给 = 全部） */
  branchIds?: string[]
}

/** 字段筛选。`op` 决定怎么比 */
export interface FieldFilter {
  key: string
  op: 'eq' | 'gt' | 'lt' | 'gte' | 'lte' | 'contains'
  value: string | number | boolean
}

export interface SearchHit {
  entryId: string
  branchId: string
  branchPath: string
  roleName: string
  title: string
  /** 命中的片段（已截断），用来说明"为什么这条被搜到" */
  snippet: string
  /** 哪些字段命中了：title / body / fields.<key> */
  matchedIn: string[]
  security: SecurityLevel
  createdAt: number
}

export interface SearchResult {
  hits: SearchHit[]
  /** 搜了多少条（含加密分支解出来的） */
  scanned: number
  /** 因锁定未搜索的分支数量 */
  skippedBranches: number
  /** 因锁定未搜索的条目数量（估算，按分支内的条数） */
  skippedEntries: number
  /** 是否完整（有锁定分支时为 false） */
  complete: boolean
  message: string
}

/**
 * 判断一条条目是否命中。**这是唯一的判定来源**。
 *
 * 返回命中位置列表；空数组 = 不命中。
 * - 关键词是小写比较（用户不关心大小写）
 * - 关键词在标题、正文、任一字段的字符串值里出现即命中
 * - 字段筛选与关键词是 AND 关系
 */
export function matchesEntry(
  entry: Pick<Entry, 'title' | 'bodyMd' | 'fields'>,
  query: string,
  fieldFilters: FieldFilter[]
): string[] {
  const matchedIn: string[] = []
  const q = query.trim().toLowerCase()

  if (q) {
    if (entry.title.toLowerCase().includes(q)) matchedIn.push('title')
    if (entry.bodyMd.toLowerCase().includes(q)) matchedIn.push('body')
    for (const [key, value] of Object.entries(entry.fields)) {
      const text = fieldToString(value)
      if (text && text.toLowerCase().includes(q)) matchedIn.push(`fields.${key}`)
    }
    /* 有关键词但任何位置都没命中 → 不命中 */
    if (matchedIn.length === 0) return []
  }

  /* 字段筛选：全部条件都要满足 */
  for (const filter of fieldFilters) {
    const value = entry.fields[filter.key]
    if (!satisfies(value, filter)) return []
  }

  /* 空关键词 + 有字段筛选且全满足 → 命中，但没有"关键词命中位置"。
   * 用一个 `filter` 标记让调用方能区分「关键词命中」与「仅筛选命中」，
   * 同时保留"返回非空数组 = 命中"这个约定（调用方靠它判断）。 */
  if (matchedIn.length === 0 && fieldFilters.length > 0) {
    matchedIn.push('filter')
  }

  return matchedIn
}

function fieldToString(value: FieldValue): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

/** 单个字段是否满足筛选条件 */
export function satisfies(value: FieldValue | undefined, filter: FieldFilter): boolean {
  if (value === undefined || value === null) return false

  /* 数值比较：两个都要是数字才能比大小。
   * 字符串 "50" 不当数字用——否则用户输入 "50" 会意外匹配到文本字段。 */
  const numericOps = ['gt', 'lt', 'gte', 'lte'] as const
  if ((numericOps as readonly string[]).includes(filter.op)) {
    if (typeof value !== 'number' || typeof filter.value !== 'number') return false
    switch (filter.op) {
      case 'gt':
        return value > filter.value
      case 'lt':
        return value < filter.value
      case 'gte':
        return value >= filter.value
      case 'lte':
        return value <= filter.value
    }
  }

  if (filter.op === 'eq') {
    /* eq 允许跨类型比较字符串形式：用户输入都是字符串，
     * 但字段可能是 boolean/number。统一转字符串比较，
     * 这样 "true" 能匹配 true、50 能匹配 "50"。
     * 这是**有意放松**：搜索框里输入的都是文本。 */
    return fieldToString(value).toLowerCase() === fieldToString(filter.value).toLowerCase()
  }

  if (filter.op === 'contains') {
    return fieldToString(value).toLowerCase().includes(fieldToString(filter.value).toLowerCase())
  }

  return false
}

/** 从正文里截一段包含关键词的片段，给用户看"为什么这条被搜到" */
export function buildSnippet(bodyMd: string, query: string, radius = 40): string {
  const text = bodyMd.replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const q = query.trim().toLowerCase()
  if (!q) return text.slice(0, radius * 2)

  const index = text.toLowerCase().indexOf(q)
  if (index < 0) return text.slice(0, radius * 2)

  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + q.length + radius)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/**
 * 执行搜索。
 *
 * 流程：
 * 1. 列出所有（或指定）分支，按密级分成两条路径
 * 2. 明文分支：交给仓储读（它自己走 SQL）
 * 3. 加密分支：锁定时跳过并计数；解锁时读出来（仓储已负责解密）、在内存里匹配
 * 4. 两边的命中都用 `matchesEntry` 判定，合并排序
 */
export function search(options: SearchOptions): SearchResult {
  const { repos, vaultLocked, query, fieldFilters = [], limit = 200, branchIds } = options
  const q = query.trim()

  /* 空查询 + 无筛选 = 不做搜索（否则等于列全库，界面上没意义） */
  if (!q && fieldFilters.length === 0) {
    return {
      hits: [],
      scanned: 0,
      skippedBranches: 0,
      skippedEntries: 0,
      complete: true,
      message: '请输入关键词，或添加一个字段筛选条件。'
    }
  }

  const roles = repos.roles.list()
  const all = roles.flatMap((r) => repos.branches.listByRole(r.id))
  const targets = branchIds
    ? all.filter((b) => branchIds.includes(b.id) || isDescendantOf(b, branchIds, all))
    : all

  const paths = buildPaths(all, roles)

  const hits: SearchHit[] = []
  let scanned = 0
  let skippedBranches = 0
  let skippedEntries = 0

  for (const branch of targets) {
    const sensitive = isSensitiveLevel(branch.security)

    if (sensitive && vaultLocked) {
      /* 锁定的加密分支：不搜，但记下来要报告 */
      skippedBranches += 1
      skippedEntries += repos.entries.listByBranch(branch.id, { limit: 1000 }).length
      continue
    }

    /* 明文分支走 SQL 粗筛（仓储的 listByBranch）；
     * 加密分支解锁后同样是 listByBranch —— 仓储已经解密了。
     * 两条路径**拿到的是同一种对象**，所以判定可以共用。 */
    const entries = repos.entries.listByBranch(branch.id, { limit: 1000 })
    for (const entry of entries) {
      if (entry.primaryBranchId !== branch.id) continue
      scanned += 1

      /* 已解锁却读不出来 = 内容损坏，与"锁定"分开处理 */
      if (entry.locked) {
        skippedEntries += 1
        continue
      }

      const matchedIn = matchesEntry(entry, q, fieldFilters)
      if (matchedIn.length === 0) continue

      hits.push({
        entryId: entry.id,
        branchId: branch.id,
        branchPath: paths.get(branch.id) ?? branch.name,
        roleName: roles.find((r) => r.id === branch.roleId)?.name ?? '',
        title: entry.title,
        snippet: buildSnippet(entry.bodyMd, q),
        matchedIn,
        security: entry.security,
        createdAt: entry.createdAt
      })

      if (hits.length >= limit) break
    }
    if (hits.length >= limit) break
  }

  /* 按修改时间倒序：用户通常找最近的东西 */
  hits.sort((a, b) => b.createdAt - a.createdAt)

  const complete = skippedBranches === 0 && skippedEntries === 0
  return {
    hits,
    scanned,
    skippedBranches,
    skippedEntries,
    complete,
    message: buildMessage(hits.length, skippedBranches, skippedEntries)
  }
}

function buildMessage(hits: number, skippedBranches: number, skippedEntries: number): string {
  const base = `找到 ${hits} 条`
  if (skippedBranches === 0 && skippedEntries === 0) return `${base}。`
  const parts: string[] = []
  if (skippedBranches > 0) {
    parts.push(`${skippedBranches} 个加密分支因保险库锁定没有搜索（解锁后重试）`)
  }
  if (skippedEntries > 0 && skippedBranches === 0) {
    parts.push(`${skippedEntries} 条内容读不出来（可能已损坏），已跳过`)
  }
  return `${base}，但${parts.join('；')}。`
}

function buildPaths(branches: { id: string; name: string; parentId: string | null; roleId: string }[], roles: { id: string; name: string }[]): Map<string, string> {
  const byId = new Map(branches.map((b) => [b.id, b]))
  const roleName = new Map(roles.map((r) => [r.id, r.name]))
  const cache = new Map<string, string>()

  const pathOf = (branch: { id: string; name: string; parentId: string | null; roleId: string }): string => {
    const cached = cache.get(branch.id)
    if (cached) return cached
    const parent = branch.parentId ? byId.get(branch.parentId) : undefined
    const prefix = parent ? pathOf(parent) : (roleName.get(branch.roleId) ?? '未命名角色')
    const path = `${prefix} / ${branch.name}`
    cache.set(branch.id, path)
    return path
  }

  for (const b of branches) pathOf(b)
  return cache
}

function isDescendantOf(
  branch: { id: string; parentId: string | null },
  roots: string[],
  all: { id: string; parentId: string | null }[]
): boolean {
  let current = branch
  while (current.parentId) {
    if (roots.includes(current.parentId)) return true
    const parent = all.find((b) => b.id === current.parentId)
    if (!parent) return false
    current = parent
  }
  return false
}

export type { Repositories }
export { isSealed }
