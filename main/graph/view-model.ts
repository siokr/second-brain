import { isSensitiveLevel, type SecurityLevel } from '../../shared/domain'
import type {
  SemanticBranchGraphNodeView,
  SemanticEntryGraphNodeView,
  SemanticGraphEdgeView,
  SemanticGraphNodeView,
  SemanticRoleGraphNodeView
} from '../../shared/graph-semantic'
import type { Repositories } from '../repos'

export type RoleGraphNode = SemanticRoleGraphNodeView
export type BranchGraphNode = SemanticBranchGraphNodeView
export type EntryGraphNode = SemanticEntryGraphNodeView
export type GraphViewNode = SemanticGraphNodeView
export type GraphViewEdge = SemanticGraphEdgeView

export interface GraphViewCounts {
  roles: number
  branches: number
  entries: number
  references: number
  /** 锁定时以上计数只覆盖可见（public/shared）条目，不代表全库总数。 */
  visibleOnly: boolean
  /** 有内容因保险库锁定没画出来（只给布尔，不给数量——D51）。 */
  hasLocked: boolean
  skippedDeletedReferences: number
}

export interface GraphView {
  nodes: GraphViewNode[]
  edges: GraphViewEdge[]
  counts: GraphViewCounts
}

export type GraphScope = { kind: 'all' } | { kind: 'current'; roleId: string }

export interface BuildGraphViewOptions {
  repos: Repositories
  vaultLocked: boolean
  scope: GraphScope
  expandedBranchIds?: readonly string[]
  showParentEdges?: boolean
  showReferenceEdges?: boolean
  query?: string
  focusNodeId?: string | null
  hops?: 0 | 1 | 2
  /** Legacy adapter only: materialize referenced entries, never whole branches. */
  includeReferencedEntries?: boolean
}

const roleNodeId = (id: string): string => `role:${id}`
const branchNodeId = (id: string): string => `branch:${id}`
const entryNodeId = (id: string): string => `entry:${id}`

/**
 * Assemble renderer-neutral graph semantics. This object deliberately contains
 * neither coordinates nor entry content/fields/reference notes.
 */
export function buildGraphView(options: BuildGraphViewOptions): GraphView {
  const { repos } = options
  const roles = repos.roles
    .list()
    .filter((role) => options.scope.kind === 'all' || role.id === options.scope.roleId)
  const branches = repos.branches.listByRoles(roles.map((role) => role.id))
  const branchesById = new Map(branches.map((branch) => [branch.id, branch]))
  const expanded = new Set((options.expandedBranchIds ?? []).filter((id) => branchesById.has(id)))
  const nodes: GraphViewNode[] = []
  const edges: GraphViewEdge[] = []
  const entriesById = new Map<string, EntryGraphNode>()
  const vaultLocked = options.vaultLocked
  const branchIds = branches.map((branch) => branch.id)
  /* 锁定时聚合数只统计可见条目。敏感条目的数量仅用于判断「有没有缺口」，不出主进程。 */
  const entryCounts = repos.entries.countByBranches(branchIds, vaultLocked)
  let hasLocked = false
  if (vaultLocked) {
    const allEntryCounts = repos.entries.countByBranches(branchIds)
    hasLocked = branches.some((branch) => (allEntryCounts.get(branch.id) ?? 0) > (entryCounts.get(branch.id) ?? 0))
  }
  /* 锁定态：敏感条目（及读不出来的条目）不成为逐条节点，合并进所属分支占位——D51。 */
  const hiddenEntry = (entry: { security: SecurityLevel; locked?: boolean }): boolean =>
    vaultLocked && (isSensitiveLevel(entry.security) || entry.locked === true)
  const entryReferenceCounts = new Map<string, number>()
  const branchReferenceCounts = new Map<string, number>()
  const roleReferenceCounts = new Map<string, number>()
  const references: Array<{
    id: string
    entryId: string
    branchId: string
    note: string | null
    weight: number
    locked: boolean
  }> = []
  let skippedDeletedReferences = 0

  const expandedEntriesRaw = repos.entries.listByBranches([...expanded])
  const expandedEntries = expandedEntriesRaw.filter((entry) => !hiddenEntry(entry))
  if (expandedEntries.length !== expandedEntriesRaw.length) hasLocked = true
  const visibleEntries = new Map(expandedEntries.map((entry) => [entry.id, entry]))
  const rawRefs = repos.refs.listByBranches(branches.map((branch) => branch.id))
  const referencedEntryIds = [...new Set(rawRefs.map((ref) => ref.entryId))]
    .filter((id) => !visibleEntries.has(id))
  const fetchedReferencedEntries = repos.entries.getMany(referencedEntryIds)
  const referencedById = new Map(expandedEntries.map((entry) => [entry.id, entry]))
  for (const entry of fetchedReferencedEntries) referencedById.set(entry.id, entry)
  const visibleEntriesByBranch = new Map<string, typeof expandedEntries>()
  for (const ref of rawRefs) {
    const entry = referencedById.get(ref.entryId)
    if (!entry) {
      skippedDeletedReferences += 1
      continue
    }
    const home = branchesById.get(entry.primaryBranchId)
    if (!home || entry.primaryBranchId === ref.branchId) continue
    if (hiddenEntry(entry)) { hasLocked = true; continue }
    references.push({ ...ref, locked: entry.locked === true })
    entryReferenceCounts.set(entry.id, (entryReferenceCounts.get(entry.id) ?? 0) + 1)
    branchReferenceCounts.set(ref.branchId, (branchReferenceCounts.get(ref.branchId) ?? 0) + 1)
    const target = branchesById.get(ref.branchId)!
    for (const roleId of new Set([home.roleId, target.roleId])) {
      roleReferenceCounts.set(roleId, (roleReferenceCounts.get(roleId) ?? 0) + 1)
    }
  }

  if (options.includeReferencedEntries) {
    for (const entry of referencedById.values()) {
      if (!branchesById.has(entry.primaryBranchId)) continue
      if (hiddenEntry(entry)) { hasLocked = true; continue }
      visibleEntries.set(entry.id, entry)
    }
  }
  for (const entry of visibleEntries.values()) {
    const branchEntries = visibleEntriesByBranch.get(entry.primaryBranchId) ?? []
    branchEntries.push(entry)
    visibleEntriesByBranch.set(entry.primaryBranchId, branchEntries)
  }

  for (const role of roles) {
    const roleBranches = branches.filter((branch) => branch.roleId === role.id)
    const entryCount = roleBranches.reduce((sum, branch) => sum + (entryCounts.get(branch.id) ?? 0), 0)
    nodes.push({
      id: roleNodeId(role.id), sourceId: role.id, kind: 'role', label: role.name,
      roleId: role.id, color: role.color, entryCount,
      referenceCount: roleReferenceCounts.get(role.id) ?? 0, locked: false
    })
  }

  for (const branch of branches) {
    nodes.push({
      id: branchNodeId(branch.id), sourceId: branch.id, kind: 'branch', label: branch.name,
      roleId: branch.roleId, parentId: branch.parentId, security: branch.security,
      entryCount: entryCounts.get(branch.id) ?? 0, sort: branch.sort,
      referenceCount: branchReferenceCounts.get(branch.id) ?? 0,
      locked: options.vaultLocked && isSensitiveLevel(branch.security)
    })
    if (options.showParentEdges !== false) {
      const from = branch.parentId && branchesById.has(branch.parentId)
        ? branchNodeId(branch.parentId)
        : roleNodeId(branch.roleId)
      edges.push({ id: `parent:${from}:${branchNodeId(branch.id)}`, kind: 'parent', source: from, target: branchNodeId(branch.id), weight: null, note: null, entryId: null })
    }

    for (const entry of visibleEntriesByBranch.get(branch.id) ?? []) {
      const node: EntryGraphNode = {
        id: entryNodeId(entry.id), sourceId: entry.id, kind: 'entry',
        label: entry.locked ? null : entry.title, roleId: branch.roleId,
        branchId: branch.id, security: entry.security, locked: entry.locked === true,
        referenceCount: entryReferenceCounts.get(entry.id) ?? 0
      }
      nodes.push(node)
      entriesById.set(entry.id, node)
      if (expanded.has(branch.id) && options.showParentEdges !== false) {
        edges.push({
          id: `parent:${branchNodeId(branch.id)}:${node.id}`,
          kind: 'parent', source: branchNodeId(branch.id), target: node.id, weight: null, note: null, entryId: null
        })
      }
    }
  }

  for (const ref of references) {
    if (options.showReferenceEdges === false) continue
    const source = entriesById.get(ref.entryId)
    if (!source) continue
    edges.push({
      id: `reference:${ref.id}`, kind: 'reference', source: source.id,
      target: branchNodeId(ref.branchId), weight: ref.weight,
      note: ref.locked ? null : ref.note, entryId: ref.entryId
    })
  }

  const counts: GraphViewCounts = {
    roles: roles.length,
    branches: branches.length,
    entries: nodes.filter((node) => node.kind === 'entry').length,
    references: references.length,
    visibleOnly: vaultLocked,
    hasLocked,
    skippedDeletedReferences
  }
  return filterView({ nodes, edges, counts }, options)
}

function filterView(view: GraphView, options: BuildGraphViewOptions): GraphView {
  let selected: Set<string> | null = null
  const query = options.query?.trim().toLocaleLowerCase()
  if (query) {
    selected = new Set(view.nodes.filter((node) => node.label?.toLocaleLowerCase().includes(query)).map((node) => node.id))
  }
  if (options.focusNodeId) {
    const neighborhood = neighborhoodOf(view, options.focusNodeId, options.hops ?? 0)
    selected = selected === null ? neighborhood : new Set([...selected].filter((id) => neighborhood.has(id)))
  }
  if (selected === null) return view
  return {
    nodes: view.nodes.filter((node) => selected.has(node.id)),
    edges: view.edges.filter((edge) => selected.has(edge.source) && selected.has(edge.target)),
    counts: view.counts
  }
}

function neighborhoodOf(view: GraphView, focus: string, hops: 0 | 1 | 2): Set<string> {
  if (!view.nodes.some((node) => node.id === focus)) return new Set()
  const found = new Set([focus])
  let frontier = new Set([focus])
  for (let distance = 0; distance < hops; distance += 1) {
    const next = new Set<string>()
    for (const edge of view.edges) {
      if (frontier.has(edge.source) && !found.has(edge.target)) next.add(edge.target)
      if (frontier.has(edge.target) && !found.has(edge.source)) next.add(edge.source)
    }
    for (const id of next) found.add(id)
    frontier = next
  }
  return found
}
