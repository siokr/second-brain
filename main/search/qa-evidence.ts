import type { Branch, Entry, SecurityLevel } from '../../shared/domain'
import { SECURITY_LEVELS, isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'
import { buildPaths, isSealed } from './index'
import { firstPassage, semanticPassages, type Passage } from './qa-passage'

export interface QaScope {
  roleId: string
  roots: Set<string>
  includeDescendants: boolean
}

export interface Evidence extends Passage {
  entryId: string
  branchId: string
  title: string
  createdAt: number
  updatedAt: number
}

const PAGE_SIZE = 200
const MAX_SOURCES = 3
export { MAX_SOURCES }

function ordinary(level: SecurityLevel): boolean {
  return SECURITY_LEVELS.includes(level) && !isSensitiveLevel(level)
}

/** 即使已经命中手选分支，也必须继续核查祖先直至树根。 */
function inScope(branch: Branch, branches: Map<string, Branch>, scope: QaScope): boolean {
  const seen = new Set<string>()
  let selected = scope.roots.has(branch.id)
  let current: Branch | undefined = branch
  while (current) {
    if (seen.has(current.id) || current.roleId !== scope.roleId || current.deletedAt !== null ||
        !ordinary(current.security) || (current.securityOverride !== null && !ordinary(current.securityOverride))) {
      return false
    }
    seen.add(current.id)
    if (scope.includeDescendants && scope.roots.has(current.id)) selected = true
    if (current.parentId === null) return selected
    current = branches.get(current.parentId)
  }
  return false // 祖先缺失或跨角色
}

/** 展示路径前先排除整条不可用的祖先链，包括损坏的环。 */
export function qaBranchOptions(repos: Repositories, roleId: string) {
  const role = repos.roles.list().find(item => item.id === roleId)
  if (!role) return []
  const rows = repos.branches.listByRole(roleId)
  const branches = new Map(rows.map(branch => [branch.id, branch]))
  const scope = { roleId, roots: new Set(branches.keys()), includeDescendants: false }
  const visible = rows.filter(branch => inScope(branch, branches, scope))
  return Array.from(buildPaths(visible, [role]), ([value, label]) => ({ value, label }))
}

/** D56：关联角色没有独立密级。主分支决定归属，所有显式关联均须仍有效。 */
function permissions(repos: Repositories, scope: QaScope) {
  const roles = new Set(repos.roles.list().map(role => role.id))
  const branches = new Map(repos.branches.listByRole(scope.roleId).map(branch => [branch.id, branch]))
  const allowed = new Set<string>()
  if (roles.has(scope.roleId)) {
    for (const branch of branches.values()) {
      if (inScope(branch, branches, scope)) allowed.add(branch.id)
    }
  }
  function accepts(entry: Entry): boolean {
    return allowed.has(entry.primaryBranchId) && entry.deletedAt === null &&
      ordinary(entry.security) && !entry.locked && !isSealed(entry.bodyMd) && !isSealed(entry.title) &&
      entry.roleIds.every(id => roles.has(id))
  }
  return { allowed, accepts }
}

function* permittedEntries(repos: Repositories, scope: QaScope): Generator<Entry> {
  const { allowed, accepts } = permissions(repos, scope)
  // 每条记录只有一个主分支。重叠选区已由 allowed 去重，不按角色关联展开。
  for (const branchId of allowed) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = repos.entries.listByBranch(branchId, { visibleOnly: true, limit: PAGE_SIZE, offset })
      for (const entry of page) {
        if (accepts(entry)) yield entry
      }
      if (page.length < PAGE_SIZE) break
    }
  }
}

export type CorpusPassage = Passage & Pick<Evidence, 'entryId' | 'branchId' | 'updatedAt'>

/** 仅 text 供后续本地嵌入，其余属性留在主进程用于复核与定位。 */
export function* corpusPassages(repos: Repositories, scope: QaScope, check: () => void): Generator<CorpusPassage> {
  check()
  for (const entry of permittedEntries(repos, scope)) {
    for (const passage of semanticPassages(entry.bodyMd)) {
      yield { ...passage, entryId: entry.id, branchId: entry.primaryBranchId, updatedAt: entry.updatedAt }
      // 调用方可能在两次 next 之间让出事件循环，继续读缓存页前先检查失效。
      check()
    }
  }
}

export function collectEvidence(repos: Repositories, scope: QaScope, query: string): Evidence[] {
  const best: Evidence[] = []
  for (const entry of permittedEntries(repos, scope)) {
    const passage = firstPassage(entry.bodyMd, query)
    if (!passage) continue
    best.push({
      ...passage, entryId: entry.id, branchId: entry.primaryBranchId, title: entry.title,
      createdAt: entry.createdAt, updatedAt: entry.updatedAt
    })
    best.sort((a, b) => b.createdAt - a.createdAt || a.entryId.localeCompare(b.entryId))
    if (best.length > MAX_SOURCES) best.pop()
  }
  return best
}

export function readEvidence(repos: Repositories, scope: QaScope, source: CorpusPassage | Evidence): Entry | null {
  const { allowed, accepts } = permissions(repos, scope)
  if (!allowed.has(source.branchId)) return null
  const entry = repos.entries.get(source.entryId)
  if (!entry || !accepts(entry) || entry.primaryBranchId !== source.branchId ||
      entry.updatedAt !== source.updatedAt || ('title' in source && entry.title !== source.title) ||
      entry.bodyMd.slice(source.start, source.end) !== source.text) return null
  return entry
}
