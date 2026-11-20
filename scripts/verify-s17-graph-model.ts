import type { openAppDatabase } from '../main/db/index'
import { adaptGraphViewToLayout } from '../main/graph/index'
import { buildGraphView } from '../main/graph/view-model'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '../shared/graph-semantic'

type App = ReturnType<typeof openAppDatabase>
type Assert = (condition: unknown, message: string) => asserts condition
type Equal = <T>(actual: T, expected: T, message: string) => void

export function verifyGraphModel(
  app: App,
  roleId: string,
  branchId: string,
  assert: Assert,
  equal: Equal
): { entryIds: string[]; childBranchId: string } {
  const childBranch = app.repos.branches.create({ roleId, parentId: branchId, name: '子节点分支' })
  const otherRole = app.repos.roles.create({ name: '图数据其它角色' })
  const outsideBranch = app.repos.branches.create({ roleId: otherRole.id, name: '外部节点分支' })
  const visibleEntry = app.repos.entries.create({
    primaryBranchId: branchId, title: '可搜索标题', bodyMd: '正文绝不能进入图',
    fields: { privateField: '字段绝不能进入图' }, roleIds: [roleId]
  })
  const lockedEntry = app.repos.entries.create({
    primaryBranchId: childBranch.id, title: '绝密标题不应泄漏', bodyMd: '绝密正文不应泄漏',
    fields: { privateField: '绝密字段不应泄漏' }, roleIds: [roleId]
  })
  const outsideEntry = app.repos.entries.create({
    primaryBranchId: outsideBranch.id, title: '外部标题绝不能越界',
    bodyMd: '外部正文绝不能越界', fields: { secret: '外部字段绝不能越界' }, roleIds: [otherRole.id]
  })
  const deletedEntry = app.repos.entries.create({ primaryBranchId: branchId, title: '删除目标', roleIds: [roleId] })
  const liveRef = app.repos.refs.add({ entryId: visibleEntry.id, branchId: childBranch.id, note: '可见引用备注' })
  const lockedRef = app.repos.refs.add({ entryId: lockedEntry.id, branchId, note: '锁定备注绝不能进入图' })
  const crossScopeRef = app.repos.refs.add({ entryId: outsideEntry.id, branchId, note: '外部备注绝不能越界' })
  app.repos.refs.add({ entryId: deletedEntry.id, branchId: outsideBranch.id, note: '删除引用备注' })
  app.repos.entries.softDelete(deletedEntry.id)

  const lockedRepos = {
    ...app.repos,
    entries: {
      ...app.repos.entries,
      get(id: string) {
        const entry = app.repos.entries.get(id)
        return entry?.id === lockedEntry.id
          ? { ...entry, locked: true as const }
          : entry
      },
      listByBranch(id: string, options?: { limit?: number; offset?: number }) {
        return app.repos.entries.listByBranch(id, options).map((entry) =>
          entry.id === lockedEntry.id ? { ...entry, locked: true as const } : entry
        )
      }
    }
  } as typeof app.repos

  const collapsed = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId } })
  assert(collapsed.nodes.filter((node) => node.kind === 'role').length === 1 && collapsed.nodes.every((node) => node.kind !== 'entry'), 'current scope 默认只含当前角色骨架，折叠分支不含 entry')
  assert(collapsed.nodes.every((node) => /^(role|branch|entry):/.test(node.id)), '所有 semantic node ID 都有 kind 前缀')
  assert(!allKeys(collapsed).some((key) => ['x', 'y', 'z', 'bodyMd', 'fields', 'entryTitle'].includes(key)), 'GraphView 无坐标与敏感正文/字段键')
  assert(!JSON.stringify(collapsed).includes('外部标题绝不能越界'), 'current scope 不加载外部角色 entry')

  const expanded = buildGraphView({
    repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' },
    expandedBranchIds: [branchId, childBranch.id, outsideBranch.id], showParentEdges: true, showReferenceEdges: true
  })
  assert(expanded.nodes.some((node) => node.id === `role:${otherRole.id}`), 'all scope 包含其它角色')
  assert(expanded.nodes.some((node) => node.id === `entry:${visibleEntry.id}`), 'entry semantic node ID 保持 entry kind 前缀')
  equal(expanded.nodes.find((node) => node.id === `entry:${lockedEntry.id}`)?.label, null, '锁定 entry label 必须为 null')
  const serialized = JSON.stringify(expanded)
  for (const secret of ['绝密标题不应泄漏', '绝密正文不应泄漏', '绝密字段不应泄漏', '锁定备注绝不能进入图']) {
    assert(!serialized.includes(secret), `GraphView 深序列化不得泄漏：${secret}`)
  }
  const rootEdge = expanded.edges.find((edge) => edge.id === `parent:role:${roleId}:branch:${branchId}`)
  equal(rootEdge, { id: `parent:role:${roleId}:branch:${branchId}`, kind: 'parent', source: `role:${roleId}`, target: `branch:${branchId}`, weight: null, note: null, entryId: null }, 'parent edge 使用 source/target 且非引用字段固定为 null')
  const liveEdge = expanded.edges.find((edge) => edge.id === `reference:${liveRef.id}`)
  assert(liveEdge?.kind === 'reference', '可见引用输出 reference edge')
  equal(liveEdge.source, `entry:${visibleEntry.id}`, 'reference source 是来源 entry')
  equal(liveEdge.target, `branch:${childBranch.id}`, 'reference target 是旁支 branch')
  equal(liveEdge.entryId, visibleEntry.id, 'reference entryId 保留领域 entry ID')
  equal(liveEdge.weight, liveRef.weight, 'reference weight 必为 number 或 null 并保留仓储值')
  const crossEdge = expanded.edges.find((edge) => edge.id === `reference:${crossScopeRef.id}`)
  assert(crossEdge?.kind === 'reference' && crossEdge.source === `entry:${outsideEntry.id}` && crossEdge.target === `branch:${branchId}`, 'all scope 保留跨角色 reference 方向')
  equal(expanded.edges.find((edge) => edge.id === `reference:${liveRef.id}`)?.note, '可见引用备注', '未锁定 reference 保留检查器备注')
  equal(expanded.edges.find((edge) => edge.id === `reference:${lockedRef.id}`)?.note, null, '锁定 reference 在语义层统一抹除备注')
  equal(expanded.nodes.find((node) => node.id === `entry:${visibleEntry.id}`)?.referenceCount, 1, 'entry referenceCount 统计旁支引用')
  equal(expanded.nodes.find((node) => node.id === `branch:${childBranch.id}`)?.referenceCount, 1, 'branch referenceCount 统计流入旁支引用')
  equal(expanded.nodes.find((node) => node.id === `role:${roleId}`)?.referenceCount, 3, 'role referenceCount 统计本 scope 内 incident 引用')
  equal(expanded.nodes.find((node) => node.id === `role:${otherRole.id}`)?.referenceCount, 1, '跨角色引用在 all scope 同时计入两端角色')
  equal(expanded.counts, { roles: 2, branches: 4, entries: 3, references: 3, lockedEntries: 1, skippedDeletedReferences: 1 }, 'all scope counts 只统计可见 scope 内真实引用边')
  for (const node of expanded.nodes) assertSemanticNodeExhaustive(node)
  for (const edge of expanded.edges) assertSemanticEdgeExhaustive(edge)

  const referencesHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: true, showReferenceEdges: false })
  assert(referencesHidden.edges.every((edge) => edge.kind === 'parent'), 'reference edge 显隐不影响 parent edge')
  equal(referencesHidden.counts.references, 2, '隐藏 reference edge 不改变业务计数')
  equal(referencesHidden.counts.skippedDeletedReferences, 0, 'current scope 不把外部角色删除目标计入 skipped')
  const currentSerialized = JSON.stringify(referencesHidden)
  for (const outsideSecret of ['外部标题绝不能越界', '外部正文绝不能越界', '外部字段绝不能越界', '外部备注绝不能越界']) {
    assert(!currentSerialized.includes(outsideSecret), `current scope 不泄漏跨角色数据：${outsideSecret}`)
  }
  const parentsHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: false, showReferenceEdges: true })
  assert(parentsHidden.edges.every((edge) => edge.kind === 'reference'), 'parent edge 显隐不影响 reference edge')

  const legacy = adaptGraphViewToLayout(expanded)
  equal(legacy.edges.find((edge) => edge.id === `r:${liveRef.id}`)?.note, '可见引用备注', 'legacy adapter 保留未锁定引用备注')
  equal(legacy.edges.find((edge) => edge.id === `r:${lockedRef.id}`)?.note, null, 'legacy adapter 不复制锁定隐私判断')
  const search = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId], query: '可搜索' })
  equal(search.nodes.map((node) => node.id), [`entry:${visibleEntry.id}`], 'search 只返回匹配 label 的 semantic node')
  const focusOptions = { repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId } as const, expandedBranchIds: [branchId, childBranch.id] }
  const focus0 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 0 })
  equal(ids(focus0.nodes), [`entry:${visibleEntry.id}`], 'focus hops=0 精确只有焦点')
  const focus1 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 1 })
  equal(ids(focus1.nodes), [`branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`].sort(), 'focus hops=1 精确包含双向 parent/reference 邻居')
  const focus2 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 2 })
  equal(ids(focus2.nodes), [`role:${roleId}`, `branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`, `entry:${lockedEntry.id}`].sort(), 'focus hops=2 精确集合且不越 current scope')
  const reverse = buildGraphView({ ...focusOptions, focusNodeId: `branch:${childBranch.id}`, hops: 1 })
  equal(ids(reverse.nodes), [`branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`, `entry:${lockedEntry.id}`].sort(), '从 target 反向遍历 parent 与 reference')
  const queryFocus = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 1, query: '子节点' })
  equal(ids(queryFocus.nodes), [`branch:${childBranch.id}`], 'query 与 focus neighborhood 取交集')
  assert(!JSON.stringify(focus2).includes(outsideEntry.id), 'focus hops 不越 current role scope')
  return { entryIds: [visibleEntry.id, lockedEntry.id, deletedEntry.id, outsideEntry.id], childBranchId: childBranch.id }
}

function ids(nodes: SemanticGraphNodeView[]): string[] {
  return nodes.map((node) => node.id).sort()
}

function assertSemanticNodeExhaustive(node: SemanticGraphNodeView): void {
  switch (node.kind) {
    case 'role': void node.color; break
    case 'branch': void node.parentId; break
    case 'entry': void node.branchId; break
    default: { const neverNode: never = node; void neverNode }
  }
}

function assertSemanticEdgeExhaustive(edge: SemanticGraphEdgeView): void {
  switch (edge.kind) {
    case 'parent': { const value: null = edge.weight; void value; break }
    case 'reference': { const value: string = edge.entryId; void value; break }
    default: { const neverEdge: never = edge; void neverEdge }
  }
}

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)])
}
