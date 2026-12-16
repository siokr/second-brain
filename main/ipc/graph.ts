import { ipcMain } from 'electron'
import { IPC, type GraphFailure, type GraphOutcome, type GraphQuery, type GraphQueryOutcome, type GraphWriteOutcome } from '../../shared/ipc'
import { buildGraph, buildGraphView, type GraphScope } from '../graph/index'
import { LAYOUT } from '../graph/layout'
import { InputError } from '../errors'
import type { Repositories } from '../repos'

export interface GraphIpcOptions { getRepos: () => Repositories | null; isVaultLocked: () => boolean }
export interface GraphIpcRegistrar { handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void }

const invalid = (): GraphFailure => ({ ok: false, code: 'INVALID_INPUT', message: '关系图请求无效。', hint: '请刷新关系图后重试。' })
const internal = (): GraphFailure => ({ ok: false, code: 'INTERNAL', message: '关系图暂时不可用。', hint: '请稍后重试。' })

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new InputError('invalid object')
  return value as Record<string, unknown>
}
function token(value: unknown, max = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max || value !== value.trim() || /[\u0000-\u001f\u007f]/u.test(value)) throw new InputError('invalid token')
  return value
}
function scope(value: unknown): { key: string; model: GraphScope } {
  const key = token(value, 128)
  if (key === 'all') return { key, model: { kind: 'all' } }
  const match = /^role:([^:\s]+)$/u.exec(key)
  if (!match) throw new InputError('invalid scope')
  return { key, model: { kind: 'current', roleId: match[1] } }
}
function strictBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new InputError('invalid boolean')
  return value
}
function requireActiveRoleScope(repos: Repositories, scoped: ReturnType<typeof scope>): void {
  if (scoped.model.kind === 'current' && !repos.roles.get(scoped.model.roleId)) throw new InputError('invalid scope')
}
function queryInput(value: unknown, repos: Repositories): { input: GraphQuery; graphScope: GraphScope } {
  const raw = object(value)
  const scoped = scope(raw.scopeKey)
  requireActiveRoleScope(repos, scoped)
  if (typeof raw.query !== 'string' || raw.query.length > 500) throw new InputError('invalid query')
  const focusNodeId = raw.focusNodeId === null ? null : token(raw.focusNodeId)
  if (raw.hops !== 0 && raw.hops !== 1 && raw.hops !== 2) throw new InputError('invalid hops')
  const expandedBranchIds = raw.expandedBranchIds === undefined ? [] : raw.expandedBranchIds
  if (!Array.isArray(expandedBranchIds) || expandedBranchIds.length > 500) throw new InputError('invalid expansion')
  return { input: { scopeKey: scoped.key as GraphQuery['scopeKey'], showParentEdges: strictBoolean(raw.showParentEdges),
    showReferenceEdges: strictBoolean(raw.showReferenceEdges), query: raw.query, focusNodeId, hops: raw.hops,
    expandedBranchIds: expandedBranchIds.map((id) => token(id, 64)) }, graphScope: scoped.model }
}
function safely<T extends GraphQueryOutcome | GraphWriteOutcome>(run: () => T): T {
  try { return run() } catch (error) { return (error instanceof InputError ? invalid() : internal()) as T }
}

export function registerGraphIpc(options: GraphIpcOptions, registrar: GraphIpcRegistrar = ipcMain): void {
  registrar.handle(IPC.GRAPH_LAYOUT, async (): Promise<GraphOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    try {
      const data = buildGraph({ repos, vaultLocked: options.isVaultLocked() })
      return { ok: true, nodes: data.layout.nodes, edges: data.layout.edges, bounds: data.layout.bounds, nodeHeight: LAYOUT.nodeHeight,
        vaultLocked: data.vaultLocked, hasLockedBranches: data.hasLockedBranches, skippedRefs: data.layout.skippedRefs, message: data.message }
    } catch { return internal() }
  })
  registrar.handle(IPC.GRAPH_QUERY, async (_event, value): Promise<GraphQueryOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const parsed = queryInput(value, repos)
      const pinnedBranchIds = repos.graphPreferences.listExpanded(parsed.input.scopeKey)
      const expandedBranchIds = [...new Set([...pinnedBranchIds, ...(parsed.input.expandedBranchIds ?? [])])]
      if (parsed.input.focusNodeId) {
        const unfiltered = buildGraphView({ repos, vaultLocked: options.isVaultLocked(), scope: parsed.graphScope,
          expandedBranchIds, showParentEdges: parsed.input.showParentEdges, showReferenceEdges: parsed.input.showReferenceEdges })
        if (!unfiltered.nodes.some((node) => node.id === parsed.input.focusNodeId)) throw new InputError('unknown focus node')
      }
      const graph = buildGraphView({ repos, vaultLocked: options.isVaultLocked(), scope: parsed.graphScope, expandedBranchIds,
        showParentEdges: parsed.input.showParentEdges, showReferenceEdges: parsed.input.showReferenceEdges,
        query: parsed.input.query, focusNodeId: parsed.input.focusNodeId, hops: parsed.input.hops })
      const visibleNodeIds = new Set(graph.nodes.map((node) => node.id))
      const positions = repos.graphPreferences.listPositions(parsed.input.scopeKey, 'force-3d')
        .filter((position) => visibleNodeIds.has(position.nodeId))
      return { ok: true, graph, positions, pinnedBranchIds }
    })
  })
  registrar.handle(IPC.GRAPH_SAVE_POSITION, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const raw = object(value); const scoped = scope(raw.scopeKey)
      if (raw.layoutKey !== 'force-3d') throw new InputError('invalid layout')
      const nodeId = token(raw.nodeId); const fixed = strictBoolean(raw.fixed); const coordinates = [raw.x, raw.y, raw.z]
      if (!coordinates.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))) throw new InputError('invalid coordinate')
      const changed = repos.graphPreferences.upsertPosition({ scopeKey: scoped.key, layoutKey: 'force-3d', nodeId,
        x: coordinates[0] as number, y: coordinates[1] as number, z: coordinates[2] as number, fixed })
      return { ok: true, changed }
    })
  })
  registrar.handle(IPC.GRAPH_CLEAR_POSITIONS, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const scoped = scope(object(value).scopeKey)
      requireActiveRoleScope(repos, scoped)
      return { ok: true, changed: repos.graphPreferences.clearPositions(scoped.key, 'force-3d') }
    })
  })
  registrar.handle(IPC.GRAPH_SET_EXPANDED, async (_event, value): Promise<GraphWriteOutcome> => {
    const repos = options.getRepos()
    if (!repos) return internal()
    return safely(() => {
      const raw = object(value); const scoped = scope(raw.scopeKey); const branchId = token(raw.branchId); const pinned = strictBoolean(raw.pinned)
      return { ok: true, changed: repos.graphPreferences.setExpanded(scoped.key, branchId, pinned) }
    })
  })
}
