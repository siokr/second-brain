import { ipcMain } from 'electron'
import { IPC, type GraphFailure, type GraphOutcome, type GraphQuery, type GraphQueryOutcome, type GraphWriteOutcome } from '../../shared/ipc'
import { buildGraph, buildGraphView, type GraphScope } from '../graph/index'
import { LAYOUT } from '../graph/layout'
import type { Repositories } from '../repos'

export interface GraphIpcOptions { getRepos: () => Repositories | null; isVaultLocked: () => boolean }
export interface GraphIpcRegistrar { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void }

const invalid = (): GraphFailure => ({ ok: false, code: 'INVALID_INPUT', message: '关系图请求无效。', hint: '请刷新关系图后重试。' })
const internal = (): GraphFailure => ({ ok: false, code: 'INTERNAL', message: '关系图暂时不可用。', hint: '请稍后重试。' })

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid object')
  return value as Record<string, unknown>
}
function token(value: unknown, max = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || value !== value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('invalid token')
  return value
}
function scope(value: unknown, repos: Repositories): { key: string; model: GraphScope } {
  const key = token(value, 128)
  if (key === 'all') return { key, model: { kind: 'all' } }
  const match = /^role:([^:\s]+)$/u.exec(key)
  if (!match || !repos.roles.list().some((role) => role.id === match[1])) throw new Error('invalid scope')
  return { key, model: { kind: 'current', roleId: match[1] } }
}
function strictBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('invalid boolean')
  return value
}
function queryInput(value: unknown, repos: Repositories): { input: GraphQuery; graphScope: GraphScope } {
  const raw = object(value)
  const scoped = scope(raw.scopeKey, repos)
  if (typeof raw.query !== 'string' || raw.query.length > 500) throw new Error('invalid query')
  const focusNodeId = raw.focusNodeId === null ? null : token(raw.focusNodeId)
  if (raw.hops !== 0 && raw.hops !== 1 && raw.hops !== 2) throw new Error('invalid hops')
  return { input: { scopeKey: scoped.key as GraphQuery['scopeKey'], showParentEdges: strictBoolean(raw.showParentEdges),
    showReferenceEdges: strictBoolean(raw.showReferenceEdges), query: raw.query, focusNodeId, hops: raw.hops }, graphScope: scoped.model }
}
function activeBranches(repos: Repositories, graphScope: GraphScope) {
  const roleIds = graphScope.kind === 'all' ? repos.roles.list().map((role) => role.id) : [graphScope.roleId]
  return repos.branches.listByRoles(roleIds)
}
function safely<T extends GraphQueryOutcome | GraphWriteOutcome>(run: () => T): T {
  try { return run() } catch { return invalid() as T }
}

export function registerGraphIpc(options: GraphIpcOptions, registrar: GraphIpcRegistrar = ipcMain): void {
  registrar.handle(IPC.GRAPH_LAYOUT, async (): Promise<GraphOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    try {
      const data = buildGraph({ repos, vaultLocked: options.isVaultLocked() })
      return { ok: true, nodes: data.layout.nodes, edges: data.layout.edges, bounds: data.layout.bounds, nodeHeight: LAYOUT.nodeHeight,
        vaultLocked: data.vaultLocked, lockedBranches: data.lockedBranches, skippedRefs: data.layout.skippedRefs, message: data.message }
    } catch { return internal() }
  })
  registrar.handle(IPC.GRAPH_QUERY, async (_event, value): Promise<GraphQueryOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const parsed = queryInput(value, repos)
      const expandedBranchIds = repos.graphPreferences.listExpanded(parsed.input.scopeKey)
      if (parsed.input.focusNodeId) {
        const unfiltered = buildGraphView({ repos, vaultLocked: options.isVaultLocked(), scope: parsed.graphScope,
          expandedBranchIds, showParentEdges: parsed.input.showParentEdges, showReferenceEdges: parsed.input.showReferenceEdges })
        if (!unfiltered.nodes.some((node) => node.id === parsed.input.focusNodeId)) throw new Error('unknown focus node')
      }
      const graph = buildGraphView({ repos, vaultLocked: options.isVaultLocked(), scope: parsed.graphScope, expandedBranchIds,
        showParentEdges: parsed.input.showParentEdges, showReferenceEdges: parsed.input.showReferenceEdges,
        query: parsed.input.query, focusNodeId: parsed.input.focusNodeId, hops: parsed.input.hops })
      const visibleNodeIds = new Set(graph.nodes.map((node) => node.id))
      const positions = repos.graphPreferences.listPositions(parsed.input.scopeKey, 'force-3d')
        .filter((position) => visibleNodeIds.has(position.nodeId))
      return { ok: true, graph, positions }
    })
  })
  registrar.handle(IPC.GRAPH_SAVE_POSITION, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const raw = object(value); const scoped = scope(raw.scopeKey, repos)
      if (raw.layoutKey !== 'force-3d') throw new Error('invalid layout')
      const nodeId = token(raw.nodeId); const fixed = strictBoolean(raw.fixed); const coordinates = [raw.x, raw.y, raw.z]
      if (!coordinates.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))) throw new Error('invalid coordinate')
      const graph = buildGraphView({ repos, vaultLocked: options.isVaultLocked(), scope: scoped.model,
        expandedBranchIds: repos.graphPreferences.listExpanded(scoped.key), showParentEdges: true, showReferenceEdges: true })
      if (!graph.nodes.some((node) => node.id === nodeId)) throw new Error('unknown node')
      if (!fixed) return { ok: true, changed: repos.graphPreferences.deletePosition(scoped.key, 'force-3d', nodeId) ? 1 : 0 }
      repos.graphPreferences.upsertPosition({ scopeKey: scoped.key, layoutKey: 'force-3d', nodeId,
        x: coordinates[0] as number, y: coordinates[1] as number, z: coordinates[2] as number, fixed: true })
      return { ok: true, changed: 1 }
    })
  })
  registrar.handle(IPC.GRAPH_CLEAR_POSITIONS, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => { const scoped = scope(object(value).scopeKey, repos); return { ok: true, changed: repos.graphPreferences.clearPositions(scoped.key, 'force-3d') } })
  })
  registrar.handle(IPC.GRAPH_SET_EXPANDED, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const raw = object(value); const scoped = scope(raw.scopeKey, repos); const branchId = token(raw.branchId); const pinned = strictBoolean(raw.pinned)
      if (!activeBranches(repos, scoped.model).some((branch) => branch.id === branchId)) throw new Error('branch outside scope')
      const existed = repos.graphPreferences.listExpanded(scoped.key).includes(branchId)
      repos.graphPreferences.setExpanded(scoped.key, branchId, pinned)
      return { ok: true, changed: existed === pinned ? 0 : 1 }
    })
  })
}
