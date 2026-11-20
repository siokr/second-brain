import type { openAppDatabase } from '../main/db/index'
import { adaptGraphViewToLayout } from '../main/graph/index'
import { buildGraphView } from '../main/graph/view-model'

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
  const deletedEntry = app.repos.entries.create({ primaryBranchId: branchId, title: '删除目标', roleIds: [roleId] })
  const liveRef = app.repos.refs.add({ entryId: visibleEntry.id, branchId: childBranch.id, note: '可见引用备注' })
  const lockedRef = app.repos.refs.add({ entryId: lockedEntry.id, branchId, note: '锁定备注绝不能进入图' })
  app.repos.refs.add({ entryId: deletedEntry.id, branchId: outsideBranch.id, note: '删除引用备注' })
  app.repos.entries.softDelete(deletedEntry.id)

  const lockedRepos = {
    ...app.repos,
    entries: {
      ...app.repos.entries,
      get(id: string) {
        const entry = app.repos.entries.get(id)
        return entry?.id === lockedEntry.id
          ? { ...entry, title: '', bodyMd: '', fields: {}, locked: true as const }
          : entry
      },
      listByBranch(id: string, options?: { limit?: number; offset?: number }) {
        return app.repos.entries.listByBranch(id, options).map((entry) =>
          entry.id === lockedEntry.id ? { ...entry, title: '', bodyMd: '', fields: {}, locked: true as const } : entry
        )
      }
    }
  } as typeof app.repos

  const collapsed = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId } })
  assert(collapsed.nodes.filter((node) => node.kind === 'role').length === 1 && collapsed.nodes.every((node) => node.kind !== 'entry'), 'current scope 默认只含当前角色骨架，折叠分支不含 entry')
  assert(collapsed.nodes.every((node) => /^(role|branch|entry):/.test(node.id)), '所有 semantic node ID 都有 kind 前缀')
  assert(!allKeys(collapsed).some((key) => ['x', 'y', 'z', 'bodyMd', 'fields', 'entryTitle'].includes(key)), 'GraphView 无坐标与敏感正文/字段键')

  const expanded = buildGraphView({
    repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' },
    expandedBranchIds: [branchId, childBranch.id], showParentEdges: true, showReferenceEdges: true
  })
  assert(expanded.nodes.some((node) => node.id === `role:${otherRole.id}`), 'all scope 包含其它角色')
  assert(expanded.nodes.some((node) => node.id === `entry:${visibleEntry.id}`), 'entry semantic node ID 保持 entry kind 前缀')
  equal(expanded.nodes.find((node) => node.id === `entry:${lockedEntry.id}`)?.label, null, '锁定 entry label 必须为 null')
  const serialized = JSON.stringify(expanded)
  for (const secret of ['绝密标题不应泄漏', '绝密正文不应泄漏', '绝密字段不应泄漏', '锁定备注绝不能进入图']) {
    assert(!serialized.includes(secret), `GraphView 深序列化不得泄漏：${secret}`)
  }
  assert(expanded.edges.some((edge) => edge.kind === 'parent' && edge.from === `role:${roleId}` && edge.to === `branch:${branchId}`), 'role→root branch parent edge')
  assert(expanded.edges.some((edge) => edge.kind === 'parent' && edge.from === `branch:${branchId}` && edge.to === `entry:${visibleEntry.id}`), 'expanded branch→entry parent edge')
  assert(expanded.edges.some((edge) => edge.kind === 'reference' && edge.id === `reference:${liveRef.id}`), '可见引用输出 reference edge')
  equal(expanded.edges.find((edge) => edge.id === `reference:${liveRef.id}`)?.note, '可见引用备注', '未锁定 reference 保留检查器备注')
  equal(expanded.edges.find((edge) => edge.id === `reference:${lockedRef.id}`)?.note, null, '锁定 reference 在语义层统一抹除备注')
  equal(expanded.nodes.find((node) => node.id === `entry:${visibleEntry.id}`)?.referenceCount, 1, 'entry referenceCount 统计旁支引用')
  equal(expanded.nodes.find((node) => node.id === `branch:${childBranch.id}`)?.referenceCount, 1, 'branch referenceCount 统计流入旁支引用')
  equal(expanded.nodes.find((node) => node.id === `role:${roleId}`)?.referenceCount, 2, 'role referenceCount 汇总范围内引用')
  equal(expanded.counts, { roles: 2, branches: 4, entries: 2, references: 2, lockedEntries: 1, skippedDeletedReferences: 1 }, 'all scope counts 区分骨架、展开条目、引用、锁定与删除目标')

  const referencesHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: true, showReferenceEdges: false })
  assert(referencesHidden.edges.every((edge) => edge.kind === 'parent'), 'reference edge 显隐不影响 parent edge')
  equal(referencesHidden.counts.references, 2, '隐藏 reference edge 不改变业务计数')
  const parentsHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: false, showReferenceEdges: true })
  assert(parentsHidden.edges.every((edge) => edge.kind === 'reference'), 'parent edge 显隐不影响 reference edge')

  const legacy = adaptGraphViewToLayout(expanded)
  equal(legacy.edges.find((edge) => edge.id === `r:${liveRef.id}`)?.note, '可见引用备注', 'legacy adapter 保留未锁定引用备注')
  equal(legacy.edges.find((edge) => edge.id === `r:${lockedRef.id}`)?.note, null, 'legacy adapter 不复制锁定隐私判断')
  const search = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId], query: '可搜索' })
  equal(search.nodes.map((node) => node.id), [`entry:${visibleEntry.id}`], 'search 只返回匹配 label 的 semantic node')
  const focus0 = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId, childBranch.id], focusNodeId: `entry:${visibleEntry.id}`, hops: 0 })
  equal(focus0.nodes.map((node) => node.id), [`entry:${visibleEntry.id}`], 'focus hops=0 只有焦点')
  const focus1 = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId, childBranch.id], focusNodeId: `entry:${visibleEntry.id}`, hops: 1 })
  assert(focus1.nodes.some((node) => node.id === `branch:${branchId}`) && focus1.nodes.some((node) => node.id === `branch:${childBranch.id}`), 'focus hops=1 包含 parent 与 reference 邻居')
  const focus2 = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId, childBranch.id], focusNodeId: `entry:${visibleEntry.id}`, hops: 2 })
  assert(focus2.nodes.some((node) => node.id === `role:${roleId}`), 'focus hops=2 包含二跳 role')
  return { entryIds: [visibleEntry.id, lockedEntry.id, deletedEntry.id], childBranchId: childBranch.id }
}

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)])
}
