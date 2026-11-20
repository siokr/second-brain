import type { openAppDatabase } from '../main/db/index'
import { registerGraphIpc, type GraphIpcRegistrar } from '../main/ipc/graph'
import { IPC, type GraphQuery } from '../shared/ipc'

type Assert = (condition: unknown, message: string) => asserts condition
type Equal = <T>(actual: T, expected: T, message: string) => void

export async function verifyGraphIpc(
  app: ReturnType<typeof openAppDatabase>, roleId: string, branchId: string,
  assertCheck: Assert, equalCheck: Equal
): Promise<void> {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const registrar: GraphIpcRegistrar = {
    handle(channel, listener) { handlers.set(channel, listener as (...args: unknown[]) => unknown) }
  }
  registerGraphIpc({ getRepos: () => app.repos, isVaultLocked: () => true }, registrar)
  const invoke = async (channel: string, input?: unknown): Promise<unknown> => {
    const handler = handlers.get(channel)
    assertCheck(handler, `IPC ${channel} 已真实注册`)
    return handler({}, input)
  }
  for (const channel of [IPC.GRAPH_LAYOUT, IPC.GRAPH_QUERY, IPC.GRAPH_SAVE_POSITION, IPC.GRAPH_CLEAR_POSITIONS, IPC.GRAPH_SET_EXPANDED]) {
    assertCheck(handlers.has(channel), `${channel} handler 存在`)
  }

  const base: GraphQuery = { scopeKey: `role:${roleId}`, showParentEdges: true, showReferenceEdges: true, query: '', focusNodeId: null, hops: 0 }
  const current = await invoke(IPC.GRAPH_QUERY, base) as { ok: boolean; graph?: { nodes: Array<{ roleId: string }> } }
  assertCheck(current.ok && current.graph?.nodes.every((node) => node.roleId === roleId), 'current role query 只返回 scope 内节点')
  const all = await invoke(IPC.GRAPH_QUERY, { ...base, scopeKey: 'all' }) as { ok: boolean; graph?: { nodes: unknown[] } }
  assertCheck(all.ok && (all.graph?.nodes.length ?? 0) >= (current.graph?.nodes.length ?? 0), 'all scope query 返回全局图')

  const expanded = await invoke(IPC.GRAPH_SET_EXPANDED, { scopeKey: base.scopeKey, branchId, pinned: true }) as { ok: boolean }
  assertCheck(expanded.ok, '固定展开写入成功')
  const afterExpand = await invoke(IPC.GRAPH_QUERY, base) as { ok: boolean; graph?: { nodes: Array<{ id: string; kind: string }> } }
  assertCheck(afterExpand.ok && afterExpand.graph?.nodes.some((node) => node.kind === 'entry'), 'query 合并持久化 expanded branch')
  assertCheck(!JSON.stringify(afterExpand).includes('加密标题'), 'locked graph query 不泄漏标题')
  const expandedEntryId = afterExpand.graph?.nodes.find((node) => node.kind === 'entry')?.id
  assertCheck(expandedEntryId, '展开 fixture 至少产生一个 entry node')
  const foldedBranch = app.repos.branches.create({ roleId, name: '随后折叠的坐标分支' })
  const staleIds = [expandedEntryId, `branch:${foldedBranch.id}`, 'branch:forged-history']
  const insertStale = app.db.prepare(
    `INSERT INTO graph_node_position (scope_key, layout_key, node_id, x, y, z, fixed, updated_at)
     VALUES (:scopeKey, 'force-3d', :nodeId, 9, 9, 9, 1, 1)`
  )
  for (const staleId of staleIds) insertStale.run({ scopeKey: base.scopeKey, nodeId: staleId })
  await invoke(IPC.GRAPH_SET_EXPANDED, { scopeKey: base.scopeKey, branchId, pinned: false })
  app.repos.branches.softDelete(foldedBranch.id)
  const hiddenPositions = await invoke(IPC.GRAPH_QUERY, base) as { ok: boolean; positions?: Array<{ nodeId: string }> }
  assertCheck(hiddenPositions.ok && staleIds.every((id) => !hiddenPositions.positions?.some((item) => item.nodeId === id)),
    'query positions 只返回本次 graph.nodes 可见节点，过滤折叠、软删与伪造历史坐标')
  await invoke(IPC.GRAPH_SET_EXPANDED, { scopeKey: base.scopeKey, branchId, pinned: true })

  const filtered = await invoke(IPC.GRAPH_QUERY, { ...base, query: '不存在的图检索词' }) as { graph?: { nodes: unknown[] } }
  equalCheck(filtered.graph?.nodes, [], 'query filter 在 IPC 路径生效')
  const nodeId = `branch:${branchId}`
  const saved = await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: 1, y: 2, z: 3, fixed: true }) as { ok: boolean; changed?: number }
  assertCheck(saved.ok && saved.changed === 1, '固定坐标保存成功')
  const unchangedSave = await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: 1, y: 2, z: 3, fixed: true }) as { ok: boolean; changed?: number }
  assertCheck(unchangedSave.ok && unchangedSave.changed === 0, '相同固定坐标重复保存 changed=0')
  const queriedPosition = await invoke(IPC.GRAPH_QUERY, base) as { positions?: Array<{ nodeId: string }> }
  assertCheck(queriedPosition.positions?.some((item) => item.nodeId === nodeId), 'query 返回当前 scope 固定坐标')
  const unpinned = await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: 0, y: 0, z: 0, fixed: false }) as { ok: boolean; changed?: number }
  assertCheck(unpinned.ok && unpinned.changed === 1, 'fixed=false 明确删除单节点固定坐标')
  const narrowHandlers = new Map<string, (...args: unknown[]) => unknown>()
  registerGraphIpc({
    getRepos: () => ({ ...app.repos,
      roles: { ...app.repos.roles, list() { throw new Error('write IPC must not scan roles') } },
      branches: { ...app.repos.branches, listByRoles() { throw new Error('write IPC must not scan branches') } }
    }),
    isVaultLocked: () => false
  }, { handle(channel, listener) { narrowHandlers.set(channel, listener as (...args: unknown[]) => unknown) } })
  const narrowSave = await narrowHandlers.get(IPC.GRAPH_SAVE_POSITION)?.({}, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: 1, y: 2, z: 3, fixed: true }) as { ok: boolean }
  const narrowExpand = await narrowHandlers.get(IPC.GRAPH_SET_EXPANDED)?.({}, { scopeKey: base.scopeKey, branchId, pinned: true }) as { ok: boolean }
  assertCheck(narrowSave.ok && narrowExpand.ok, '写 IPC 只调用原子偏好仓储，不构图或扫描 roles/branches')
  const unchangedExpand = await narrowHandlers.get(IPC.GRAPH_SET_EXPANDED)?.({}, { scopeKey: base.scopeKey, branchId, pinned: true }) as { ok: boolean; changed?: number }
  assertCheck(unchangedExpand.ok && unchangedExpand.changed === 0, '已展开分支重复 pinned changed=0')

  for (const [label, channel, input] of [
    ['invalid scope', IPC.GRAPH_QUERY, { ...base, scopeKey: 'role:' }],
    ['unknown clear scope', IPC.GRAPH_CLEAR_POSITIONS, { scopeKey: 'role:missing' }],
    ['unknown focus node', IPC.GRAPH_QUERY, { ...base, focusNodeId: 'branch:missing', hops: 1 }],
    ['unknown node', IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId: 'branch:missing', x: 0, y: 0, z: 0, fixed: true }],
    ['unknown unpin node', IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId: 'branch:missing', x: 0, y: 0, z: 0, fixed: false }],
    ['nonfinite', IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: Number.NaN, y: 0, z: 0, fixed: false }],
    ['structural layout', IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'tree-vertical', nodeId, x: 0, y: 0, z: 0, fixed: true }],
    ['bad pinned', IPC.GRAPH_SET_EXPANDED, { scopeKey: base.scopeKey, branchId, pinned: 1 }]
  ] as const) {
    const outcome = await invoke(channel, input) as { ok: boolean; code?: string; message?: string }
    assertCheck(!outcome.ok && outcome.code === 'INVALID_INPUT', `${label} 拒绝且归一为安全错误`)
    assertCheck(!/sql|select|insert|delete|pragma/i.test(outcome.message ?? ''), `${label} outcome 不泄 SQL`)
  }

  const otherRole = app.repos.roles.create({ name: 'IPC scope 隔离' })
  const otherBranch = app.repos.branches.create({ roleId: otherRole.id, name: '其它 scope 分支' })
  const outside = await invoke(IPC.GRAPH_SET_EXPANDED, { scopeKey: base.scopeKey, branchId: otherBranch.id, pinned: true }) as { ok: boolean; code?: string }
  assertCheck(!outside.ok && outside.code === 'INVALID_INPUT', 'active branch 仍必须属于目标 scope')
  const outsideUnpin = await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId: `branch:${otherBranch.id}`, x: 0, y: 0, z: 0, fixed: false }) as { ok: boolean; code?: string }
  assertCheck(!outsideUnpin.ok && outsideUnpin.code === 'INVALID_INPUT', 'fixed=false 也拒绝 scope 外节点')
  app.repos.branches.remove(otherBranch.id)
  const deleted = await invoke(IPC.GRAPH_SET_EXPANDED, { scopeKey: `role:${otherRole.id}`, branchId: otherBranch.id, pinned: true }) as { ok: boolean; code?: string }
  assertCheck(!deleted.ok && deleted.code === 'INVALID_INPUT', '软删 branch 拒绝 pinned')
  const deletedUnpin = await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: `role:${otherRole.id}`, layoutKey: 'force-3d', nodeId: `branch:${otherBranch.id}`, x: 0, y: 0, z: 0, fixed: false }) as { ok: boolean; code?: string }
  assertCheck(!deletedUnpin.ok && deletedUnpin.code === 'INVALID_INPUT', 'fixed=false 拒绝软删节点')
  app.repos.roles.softDelete(otherRole.id)
  const deletedClear = await invoke(IPC.GRAPH_CLEAR_POSITIONS, { scopeKey: `role:${otherRole.id}` }) as { ok: boolean; code?: string }
  assertCheck(!deletedClear.ok && deletedClear.code === 'INVALID_INPUT', 'clear 拒绝软删 role scope')

  const faultHandlers = new Map<string, (...args: unknown[]) => unknown>()
  registerGraphIpc({
    getRepos: () => ({ ...app.repos, graphPreferences: {
      ...app.repos.graphPreferences,
      listExpanded() { throw new Error('SQLITE_CORRUPT SELECT secret_table') }
    } }),
    isVaultLocked: () => false
  }, { handle(channel, listener) { faultHandlers.set(channel, listener as (...args: unknown[]) => unknown) } })
  const fault = await faultHandlers.get(IPC.GRAPH_QUERY)?.({}, base) as { ok: boolean; code?: string; message?: string }
  assertCheck(!fault.ok && fault.code === 'INTERNAL', '非输入类内部故障归一为 INTERNAL')
  assertCheck(!/sqlite|select|secret/i.test(fault.message ?? ''), 'INTERNAL outcome 不泄漏底层细节')

  await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: base.scopeKey, layoutKey: 'force-3d', nodeId, x: 4, y: 5, z: 6, fixed: true })
  await invoke(IPC.GRAPH_SAVE_POSITION, { scopeKey: 'all', layoutKey: 'force-3d', nodeId, x: 7, y: 8, z: 9, fixed: true })
  const cleared = await invoke(IPC.GRAPH_CLEAR_POSITIONS, { scopeKey: base.scopeKey }) as { ok: boolean; changed?: number }
  assertCheck(cleared.ok && (cleared.changed ?? 0) >= 1 && app.repos.graphPreferences.listPositions(base.scopeKey, 'force-3d').length === 0,
    'clear 只清目标 scope 的 force-3d')
  assertCheck(app.repos.graphPreferences.listPositions('all', 'force-3d').some((item) => item.nodeId === nodeId), 'clear 不影响 all scope')
}
