import type { SecurityLevel } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'

export type GraphNodeKind = 'role' | 'branch' | 'entry'
export type GraphEdgeKind = 'parent' | 'reference'

interface GraphNodeBase {
  id: string
  sourceId: string
  kind: GraphNodeKind
  label: string | null
  roleId: string
  locked: boolean
  referenceCount: number
}

export interface RoleGraphNode extends GraphNodeBase {
  kind: 'role'
  color: string | null
  entryCount: number
}

export interface BranchGraphNode extends GraphNodeBase {
  kind: 'branch'
  parentId: string | null
  security: SecurityLevel
  entryCount: number
  sort: number
}

export interface EntryGraphNode extends GraphNodeBase {
  kind: 'entry'
  branchId: string
  security: SecurityLevel
}

export type GraphViewNode = RoleGraphNode | BranchGraphNode | EntryGraphNode

export interface GraphViewEdge {
  id: string
  kind: GraphEdgeKind
  from: string
  to: string
  weight?: number
  note: string | null
  entryId: string | null
}

export interface GraphViewCounts {
  roles: number
  branches: number
  entries: number
  references: number
  lockedEntries: number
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
  const branches = roles.flatMap((role) => repos.branches.listByRole(role.id))
  const branchesById = new Map(branches.map((branch) => [branch.id, branch]))
  const expanded = new Set(options.expandedBranchIds ?? [])
  const nodes: GraphViewNode[] = []
  const edges: GraphViewEdge[] = []
  const entriesById = new Map<string, EntryGraphNode>()
  const entryCounts = new Map<string, number>()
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
  let lockedEntries = 0
  let skippedDeletedReferences = 0

  for (const branch of branches) {
    for (const ref of repos.refs.listByBranch(branch.id)) {
      const entry = repos.entries.get(ref.entryId)
      if (!entry) {
        skippedDeletedReferences += 1
        continue
      }
      const home = branchesById.get(entry.primaryBranchId)
      if (!home || entry.primaryBranchId === branch.id) continue
      references.push({ ...ref, locked: entry.locked === true })
      entryReferenceCounts.set(entry.id, (entryReferenceCounts.get(entry.id) ?? 0) + 1)
      branchReferenceCounts.set(branch.id, (branchReferenceCounts.get(branch.id) ?? 0) + 1)
      for (const roleId of new Set([home.roleId, branch.roleId])) {
        roleReferenceCounts.set(roleId, (roleReferenceCounts.get(roleId) ?? 0) + 1)
      }
    }
  }

  for (const role of roles) {
    const roleBranches = branches.filter((branch) => branch.roleId === role.id)
    let entryCount = 0
    for (const branch of roleBranches) {
      const count = repos.entries.countByBranch(branch.id)
      entryCounts.set(branch.id, count)
      entryCount += count
    }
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
      edges.push({ id: `parent:${from}:${branchNodeId(branch.id)}`, kind: 'parent', from, to: branchNodeId(branch.id), note: null, entryId: null })
    }

    if (!expanded.has(branch.id)) continue
    for (const entry of listAllEntries(repos, branch.id)) {
      const node: EntryGraphNode = {
        id: entryNodeId(entry.id), sourceId: entry.id, kind: 'entry',
        label: entry.locked ? null : entry.title, roleId: branch.roleId,
        branchId: branch.id, security: entry.security, locked: entry.locked === true,
        referenceCount: entryReferenceCounts.get(entry.id) ?? 0
      }
      if (node.locked) lockedEntries += 1
      nodes.push(node)
      entriesById.set(entry.id, node)
      if (options.showParentEdges !== false) {
        edges.push({
          id: `parent:${branchNodeId(branch.id)}:${node.id}`,
          kind: 'parent', from: branchNodeId(branch.id), to: node.id, note: null, entryId: null
        })
      }
    }
  }

  for (const ref of references) {
    if (options.showReferenceEdges === false) continue
    const source = entriesById.get(ref.entryId)
    if (!source) continue
    edges.push({
      id: `reference:${ref.id}`, kind: 'reference', from: source.id,
      to: branchNodeId(ref.branchId), weight: ref.weight,
      note: ref.locked ? null : ref.note, entryId: ref.entryId
    })
  }

  const counts: GraphViewCounts = {
    roles: roles.length,
    branches: branches.length,
    entries: nodes.filter((node) => node.kind === 'entry').length,
    references: references.length,
    lockedEntries,
    skippedDeletedReferences
  }
  return filterView({ nodes, edges, counts }, options)
}

function listAllEntries(repos: Repositories, branchId: string): ReturnType<Repositories['entries']['listByBranch']> {
  const result: ReturnType<Repositories['entries']['listByBranch']> = []
  const limit = 200
  for (let offset = 0; ; offset += limit) {
    const page = repos.entries.listByBranch(branchId, { limit, offset })
    result.push(...page)
    if (page.length < limit) return result
  }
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
    edges: view.edges.filter((edge) => selected.has(edge.from) && selected.has(edge.to)),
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
      if (frontier.has(edge.from) && !found.has(edge.to)) next.add(edge.to)
      if (frontier.has(edge.to) && !found.has(edge.from)) next.add(edge.from)
    }
    for (const id of next) found.add(id)
    frontier = next
  }
  return found
}
