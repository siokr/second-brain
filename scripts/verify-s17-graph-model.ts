import type { openAppDatabase } from '../main/db/index'
import { adaptGraphViewToLayout, buildGraph } from '../main/graph/index'
import { buildGraphView } from '../main/graph/view-model'
import { SQL_IN_CHUNK_SIZE, sqlInChunks } from '../main/repos/sql-batch'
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
  /* 直接改列：创建加密条目需要已解锁的加密层，这里只要语义层看到的 security 是 encrypted */
  app.db.prepare("UPDATE entry SET security = 'encrypted' WHERE id = :id").run({ id: lockedEntry.id })
  lockedEntry.security = 'encrypted'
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
      getMany(ids: readonly string[]) {
        return app.repos.entries.getMany(ids).map((entry) =>
          entry.id === lockedEntry.id ? { ...entry, locked: true as const } : entry
        )
      },
      listByBranch(id: string, options?: { limit?: number; offset?: number }) {
        return app.repos.entries.listByBranch(id, options).map((entry) =>
          entry.id === lockedEntry.id ? { ...entry, locked: true as const } : entry
        )
      },
      listByBranches(ids: readonly string[]) {
        return app.repos.entries.listByBranches(ids).map((entry) =>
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
  equal(expanded.nodes.find((node) => node.id === `entry:${lockedEntry.id}`), undefined, '锁定时敏感条目不成为逐条节点（D51 合并进分支占位）')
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
  equal(expanded.edges.find((edge) => edge.id === `reference:${lockedRef.id}`), undefined, '锁定时指向敏感条目的引用不画（否则可反推数量与标识）')
  equal(expanded.counts.hasLocked, true, '锁定时以布尔说明有内容被隐藏，不给数量')
  equal(expanded.counts.visibleOnly, true, '锁定时聚合数标明只覆盖可见内容')
  equal(expanded.nodes.find((node) => node.id === `entry:${visibleEntry.id}`)?.referenceCount, 1, 'entry referenceCount 统计旁支引用')
  equal(expanded.nodes.find((node) => node.id === `branch:${childBranch.id}`)?.referenceCount, 1, 'branch referenceCount 统计流入旁支引用')
  equal(expanded.nodes.find((node) => node.id === `role:${roleId}`)?.referenceCount, 2, 'role referenceCount 只统计可见引用（锁定时不含指向敏感条目的那条）')
  equal(expanded.nodes.find((node) => node.id === `role:${otherRole.id}`)?.referenceCount, 1, '跨角色引用在 all scope 同时计入两端角色')
  equal(expanded.counts, { roles: 2, branches: 4, entries: 2, references: 2, visibleOnly: true, hasLocked: true, skippedDeletedReferences: 1 }, 'all scope counts 只统计可见 scope 内真实引用边（锁定时只含可见条目）')
  for (const node of expanded.nodes) assertSemanticNodeExhaustive(node)
  for (const edge of expanded.edges) assertSemanticEdgeExhaustive(edge)

  const referencesHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: true, showReferenceEdges: false })
  assert(referencesHidden.edges.every((edge) => edge.kind === 'parent'), 'reference edge 显隐不影响 parent edge')
  equal(referencesHidden.counts.references, 1, '隐藏 reference edge 不改变业务计数（锁定时只算可见引用）')
  equal(referencesHidden.counts.skippedDeletedReferences, 0, 'current scope 不把外部角色删除目标计入 skipped')
  const currentSerialized = JSON.stringify(referencesHidden)
  for (const outsideSecret of ['外部标题绝不能越界', '外部正文绝不能越界', '外部字段绝不能越界', '外部备注绝不能越界']) {
    assert(!currentSerialized.includes(outsideSecret), `current scope 不泄漏跨角色数据：${outsideSecret}`)
  }
  const parentsHidden = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId }, expandedBranchIds: [branchId, childBranch.id], showParentEdges: false, showReferenceEdges: true })
  assert(parentsHidden.edges.every((edge) => edge.kind === 'reference'), 'parent edge 显隐不影响 reference edge')

  const legacy = adaptGraphViewToLayout(expanded)
  equal(legacy.edges.find((edge) => edge.id === `r:${liveRef.id}`)?.note, '可见引用备注', 'legacy adapter 保留未锁定引用备注')
  equal(legacy.edges.find((edge) => edge.id === `r:${lockedRef.id}`), undefined, 'legacy adapter 不复制锁定隐私判断（敏感条目的引用已经不在语义层）')
  const search = buildGraphView({ repos: lockedRepos, vaultLocked: true, scope: { kind: 'all' }, expandedBranchIds: [branchId], query: '可搜索' })
  equal(search.nodes.map((node) => node.id), [`entry:${visibleEntry.id}`], 'search 只返回匹配 label 的 semantic node')
  const focusOptions = { repos: lockedRepos, vaultLocked: true, scope: { kind: 'current', roleId } as const, expandedBranchIds: [branchId, childBranch.id] }
  const focus0 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 0 })
  equal(ids(focus0.nodes), [`entry:${visibleEntry.id}`], 'focus hops=0 精确只有焦点')
  const focus1 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 1 })
  equal(ids(focus1.nodes), [`branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`].sort(), 'focus hops=1 精确包含双向 parent/reference 邻居')
  const focus2 = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 2 })
  equal(ids(focus2.nodes), [`role:${roleId}`, `branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`].sort(), 'focus hops=2 精确集合且不越 current scope（锁定时不含敏感条目）')
  const reverse = buildGraphView({ ...focusOptions, focusNodeId: `branch:${childBranch.id}`, hops: 1 })
  equal(ids(reverse.nodes), [`branch:${branchId}`, `branch:${childBranch.id}`, `entry:${visibleEntry.id}`].sort(), '从 target 反向遍历 parent 与 reference（锁定时不含敏感条目）')
  const queryFocus = buildGraphView({ ...focusOptions, focusNodeId: `entry:${visibleEntry.id}`, hops: 1, query: '子节点' })
  equal(ids(queryFocus.nodes), [`branch:${childBranch.id}`], 'query 与 focus neighborhood 取交集')
  assert(!JSON.stringify(focus2).includes(outsideEntry.id), 'focus hops 不越 current role scope')
  verifyBoundedGraphQueries(app, roleId, [branchId, childBranch.id], equal)
  verifyStableEntryPaging(app, roleId, assert, equal)
  verifySqlBatchChunking(equal)
  verifyRepositoriesAcrossChunks(app, roleId, branchId, assert, equal)
  return { entryIds: [visibleEntry.id, lockedEntry.id, deletedEntry.id, outsideEntry.id], childBranchId: childBranch.id }
}

function verifySqlBatchChunking(equal: Equal): void {
  const ids = Array.from({ length: SQL_IN_CHUNK_SIZE * 2 + 5 }, (_, index) => `id-${index}`)
  const chunks = sqlInChunks([...ids, ids[0], ids.at(-1)!])
  equal(chunks.map((chunk) => chunk.length), [SQL_IN_CHUNK_SIZE, SQL_IN_CHUNK_SIZE, 5], '动态 IN 使用统一安全批大小并跨三块执行')
  equal(chunks.flat(), ids, '动态 IN 分块去重且无遗漏并保持输入顺序')
}

function verifyRepositoriesAcrossChunks(app: App, roleId: string, homeBranchId: string, assert: Assert, equal: Equal): void {
  const count = SQL_IN_CHUNK_SIZE * 2 + 5
  const entryIds = Array.from({ length: count }, (_, index) => `chunk-entry-${String(index).padStart(4, '0')}`)
  const branchIds = Array.from({ length: count }, (_, index) => `chunk-branch-${String(index).padStart(4, '0')}`)
  app.db.transaction(() => {
    const insertEntry = app.db.prepare(`INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
      VALUES (:id, :branchId, :id, '', NULL, '{}', 'public', 777, 777)`)
    const insertRole = app.db.prepare('INSERT INTO entry_role (entry_id, role_id, created_at) VALUES (:id, :roleId, 777)')
    const insertWeight = app.db.prepare(`INSERT INTO weight_stat (target_type, target_id, visit_count, last_visit_at, ref_in_count, updated_at)
      VALUES ('entry', :id, 1, 777, 1, 777)`)
    const insertBranch = app.db.prepare(`INSERT INTO branch (id, role_id, parent_id, name, security, sort, created_at, updated_at)
      VALUES (:id, :roleId, NULL, :id, 'public', 0, 777, 777)`)
    const insertRef = app.db.prepare(`INSERT INTO ref (id, entry_id, branch_id, weight_manual, note, created_at, updated_at)
      VALUES (:id, :entryId, :branchId, NULL, :id, 777, 777)`)
    for (let index = 0; index < count; index += 1) {
      insertEntry.run({ id: entryIds[index], branchId: homeBranchId })
      insertRole.run({ id: entryIds[index], roleId })
      insertWeight.run({ id: entryIds[index] })
      insertBranch.run({ id: branchIds[index], roleId })
      insertRef.run({ id: `chunk-ref-${String(index).padStart(4, '0')}`, entryId: entryIds[0], branchId: branchIds[index] })
    }
  })
  const entries = app.repos.entries.getMany([...entryIds].reverse())
  equal(entries.map((entry) => entry.id), entryIds, 'entry 与 entry_role 跨多块查询后全局稳定排序且无遗漏')
  assert(entries.every((entry) => entry.roleIds.includes(roleId)), 'entry_role 跨多块装饰完整')
  const weights = app.repos.weights.autoWeights('entry', [...entryIds, entryIds[0]])
  equal(weights.size, count, 'weight 跨多块查询去重且装饰完整')
  assert([...weights.values()].every((weight) => weight > 0), '每块 weight 均参与自动权重计算')
  const refs = app.repos.refs.listByBranches([...branchIds].reverse())
  equal(refs.length, count, 'ref 分支 ID 跨多块查询无重复遗漏')
  equal(new Set(refs.map((ref) => ref.id)).size, count, 'ref 跨块合并保持唯一')
  app.db.transaction(() => {
    for (const ids of sqlInChunks(branchIds)) {
      const params = Object.fromEntries(ids.map((id, index) => [`id${index}`, id]))
      const placeholders = ids.map((_, index) => `:id${index}`).join(', ')
      app.db.prepare(`DELETE FROM ref WHERE branch_id IN (${placeholders})`).run(params)
      app.db.prepare(`DELETE FROM branch WHERE id IN (${placeholders})`).run(params)
    }
    for (const ids of sqlInChunks(entryIds)) {
      const params = Object.fromEntries(ids.map((id, index) => [`id${index}`, id]))
      const placeholders = ids.map((_, index) => `:id${index}`).join(', ')
      app.db.prepare(`DELETE FROM weight_stat WHERE target_id IN (${placeholders})`).run(params)
      app.db.prepare(`DELETE FROM entry_role WHERE entry_id IN (${placeholders})`).run(params)
      app.db.prepare(`DELETE FROM entry WHERE id IN (${placeholders})`).run(params)
    }
  })
}

function verifyBoundedGraphQueries(app: App, roleId: string, expanded: string[], equal: Equal): void {
  const calls = { branches: 0, refs: 0, getMany: 0, counts: 0, expanded: 0 }
  let expandedIds = -1
  let fetchedEntryIds: string[] = []
  let expandedEntryIds: string[] = []
  const repos = {
    ...app.repos,
    branches: {
      ...app.repos.branches,
      listByRole() { throw new Error('graph assembler must not call scalar listByRole') },
      listByRoles(ids: readonly string[]) { calls.branches += 1; return app.repos.branches.listByRoles(ids) }
    },
    refs: {
      ...app.repos.refs,
      listByBranch() { throw new Error('graph assembler must not call scalar listByBranch') },
      listByBranches(ids: readonly string[]) { calls.refs += 1; return app.repos.refs.listByBranches(ids) }
    },
    entries: {
      ...app.repos.entries,
      get() { throw new Error('graph assembler must not call scalar get') },
      countByBranch() { throw new Error('graph assembler must not call scalar countByBranch') },
      listByBranch() { throw new Error('graph assembler must not page with scalar listByBranch') },
      getMany(ids: readonly string[]) { calls.getMany += 1; fetchedEntryIds = [...ids]; return app.repos.entries.getMany(ids) },
      countByBranches(ids: readonly string[], visibleOnly?: boolean) { calls.counts += 1; return app.repos.entries.countByBranches(ids, visibleOnly) },
      listByBranches(ids: readonly string[]) {
        calls.expanded += 1
        expandedIds = ids.length
        const entries = app.repos.entries.listByBranches(ids)
        expandedEntryIds = entries.map((entry) => entry.id)
        return entries
      }
    }
  } as typeof app.repos
  buildGraphView({ repos, vaultLocked: false, scope: { kind: 'current', roleId }, expandedBranchIds: expanded })
  equal(calls, { branches: 1, refs: 1, getMany: 1, counts: 1, expanded: 1 }, 'GraphView 仓储读取固定为五次批量调用，不随 branch/ref 数线性增长')
  equal(expandedIds, expanded.length, 'GraphView 只批量读取请求展开的分支')
  equal(fetchedEntryIds.filter((id) => expandedEntryIds.includes(id)), [], '展开条目与引用条目不重复查询')

  calls.branches = calls.refs = calls.getMany = calls.counts = calls.expanded = 0
  buildGraph({ repos, vaultLocked: false })
  equal(calls, { branches: 1, refs: 1, getMany: 1, counts: 1, expanded: 1 }, 'legacy 使用批量查询且不按全部分支展开条目')
  equal(expandedIds, 0, 'legacy 保持所有 entry 分支折叠')
}

function verifyStableEntryPaging(app: App, roleId: string, assert: Assert, equal: Equal): void {
  const branch = app.repos.branches.create({ roleId, name: '稳定分页夹具' })
  const ids = Array.from({ length: 205 }, (_, index) => `paging-${String(index).padStart(3, '0')}`)
  app.db.transaction(() => {
    const insert = app.db.prepare(`INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
      VALUES (:id, :branchId, :title, '', NULL, '{}', 'public', 123456, 123456)`)
    for (const id of [...ids].reverse()) insert.run({ id, branchId: branch.id, title: id })
  })
  const first = app.repos.entries.listByBranch(branch.id, { limit: 200, offset: 0 })
  const second = app.repos.entries.listByBranch(branch.id, { limit: 200, offset: 200 })
  const paged = [...first, ...second].map((entry) => entry.id)
  equal(paged, ids, '同 created_at 的 205 条跨页按 id 稳定排序')
  assert(new Set(paged).size === 205, '跨页无重复且无遗漏')
  app.db.prepare('DELETE FROM entry WHERE primary_branch_id = :branchId').run({ branchId: branch.id })
  app.db.prepare('DELETE FROM branch WHERE id = :branchId').run({ branchId: branch.id })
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
