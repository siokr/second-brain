import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const workspace = mkdtempSync(join(tmpdir(), 'second-brain-s17-graph-data-mutate-'))
const linkedModules = join(workspace, 'node_modules')

function run(command, args, cwd = ROOT) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell: command === 'npm', windowsHide: true })
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}` }
}

function runVerify(root) {
  const compiled = run(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'], root)
  if (!compiled.ok) return compiled
  const data = run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s17-graph-data.js'], root)
  if (!data.ok) return data
  return run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s17-graph-race.js'], root)
}

const mutations = [
  {
    id: 'position-scope-filter', file: 'main/repos/graph-preferences.ts',
    from: 'WHERE scope_key = :scopeKey AND layout_key = :layoutKey AND fixed = 1',
    to: 'WHERE :scopeKey = :scopeKey AND layout_key = :layoutKey AND fixed = 1', expect: '不同 scope 隔离'
  },
  {
    id: 'position-layout-filter', file: 'main/repos/graph-preferences.ts',
    from: "  const clearPositions = db.prepare(\n    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND layout_key = :layoutKey'\n  )",
    to: "  const clearPositions = db.prepare(\n    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND :layoutKey = :layoutKey'\n  )",
    expect: 'clear 的 layout 过滤不误删其它布局数据'
  },
  {
    id: 'expansion-scope-filter', file: 'main/repos/graph-preferences.ts',
    from: 'WHERE expansion.scope_key = :scopeKey AND expansion.pinned = 1',
    to: 'WHERE :scopeKey = :scopeKey AND expansion.pinned = 1', expect: '固定展开不同 scope 隔离'
  },
  {
    id: 'fixed-runtime-boolean', file: 'main/repos/graph-preferences.ts',
    from: "const fixed = boolean(input.fixed, 'fixed')", to: 'const fixed = input.fixed', expect: 'fixed 必须是 runtime boolean'
  },
  {
    id: 'finite-coordinate-domain-guard', file: 'main/repos/graph-preferences.ts',
    from: "if (!Number.isFinite(value)) throw new InputError('graph coordinates must be finite（有限数）')",
    to: "if (typeof value !== 'number') throw new InputError('graph coordinates must be finite（有限数）')",
    expect: '非有限坐标拒绝'
  },
  {
    id: 'ipc-clear-scope', file: 'main/ipc/graph.ts',
    from: "repos.graphPreferences.clearPositions(scoped.key, 'force-3d')",
    to: "repos.graphPreferences.clearPositions(scoped.key === 'all' ? scoped.key : 'all', 'force-3d')",
    expect: 'clear 只清目标 scope 的 force-3d'
  },
  {
    id: 'ipc-clear-active-role', file: 'main/ipc/graph.ts',
    from: '      requireActiveRoleScope(repos, scoped)\n      return { ok: true, changed: repos.graphPreferences.clearPositions',
    to: '      void repos\n      return { ok: true, changed: repos.graphPreferences.clearPositions',
    expect: 'unknown clear scope 拒绝且归一为安全错误'
  },
  {
    id: 'ipc-visible-position-filter', file: 'main/ipc/graph.ts',
    from: '.filter((position) => visibleNodeIds.has(position.nodeId))',
    to: '.filter((position) => visibleNodeIds.has(position.nodeId) || true)',
    expect: 'query positions 只返回本次 graph.nodes 可见节点'
  },
  {
    id: 'position-write-transaction', file: 'main/repos/graph-preferences.ts',
    from: "      return db.transaction(() => {\n        requireActiveNode(scope, nodeId)\n        if (!fixed) return deletePosition.run({ scopeKey: scope, layoutKey: layout, nodeId }).changes\n        return upsertPosition.run({ scopeKey: scope, layoutKey: layout, nodeId, x, y, z, updatedAt: now() }).changes\n      })",
    to: "      requireActiveNode(scope, nodeId)\n      if (!fixed) return deletePosition.run({ scopeKey: scope, layoutKey: layout, nodeId }).changes\n      return upsertPosition.run({ scopeKey: scope, layoutKey: layout, nodeId, x, y, z, updatedAt: now() }).changes",
    expect: '等待第二连接尝试写锁超时'
  },
  {
    id: 'position-active-scope-guard', file: 'main/repos/graph-preferences.ts',
    from: "    if (!statement.get(params)) throw new InputError(`active graph node not found in scope: ${nodeId}`)",
    to: "    if (!statement && params.nodeId === nodeId) throw new InputError(`active graph node not found in scope: ${nodeId}`)",
    expect: 'position repo 在写事务内拒绝不存在节点'
  },
  {
    id: 'expansion-write-transaction', file: 'main/repos/graph-preferences.ts',
    from: "      return db.transaction(() => {\n        if (!activeBranch.get({ branchId: base.branchId, scopeRoleId: scopeRoleId(base.scopeKey) })) {\n          throw new InputError(`active branch not found in scope: ${base.branchId}`)\n        }\n        if (expanded) return upsertExpanded.run({ ...base, updatedAt: now() }).changes\n        return deleteExpanded.run(base).changes\n      })",
    to: "      if (!activeBranch.get({ branchId: base.branchId, scopeRoleId: scopeRoleId(base.scopeKey) })) {\n        throw new InputError(`active branch not found in scope: ${base.branchId}`)\n      }\n      if (expanded) return upsertExpanded.run({ ...base, updatedAt: now() }).changes\n      return deleteExpanded.run(base).changes",
    expect: '等待第二连接尝试写锁超时'
  },
  {
    id: 'ipc-internal-error-classification', file: 'main/ipc/graph.ts',
    from: 'error instanceof InputError ? invalid() : internal()',
    to: 'error instanceof InputError ? invalid() : invalid()',
    expect: '非输入类内部故障归一为 INTERNAL'
  },
  {
    id: 'active-branch-write-guard', file: 'main/repos/graph-preferences.ts',
    from: '        if (!activeBranch.get({ branchId: base.branchId, scopeRoleId: scopeRoleId(base.scopeKey) })) {',
    to: '        if (!activeBranch && false) {', expect: '软删分支拒绝重新固定展开'
  },
  {
    id: 'soft-delete-expansion-cleanup', file: 'main/repos/branches.ts',
    from: '    clearGraphExpansion.run({ branchId: id })', to: '    void clearGraphExpansion',
    expect: 'branches.remove 真实软删在同一产品路径清理 expansion'
  },
  {
    id: 'ordinary-export-leaks-preferences', file: 'main/export/json.ts',
    from: '  return {\n    schemaVersion:',
    to: "  return {\n    ...({ graphPositions: ['role:r1'] } as Record<string, unknown>),\n    schemaVersion:",
    expect: '普通 JSON 导出结构不含图偏好字段'
  },
  {
    id: 'semantic-locked-label-privacy', file: 'main/graph/view-model.ts',
    from: 'label: entry.locked ? null : entry.title, roleId: branch.roleId,',
    to: 'label: entry.title, roleId: branch.roleId,',
    expect: '锁定 entry label 必须为 null'
  },
  {
    id: 'semantic-locked-note-privacy', file: 'main/graph/view-model.ts',
    from: 'note: ref.locked ? null : ref.note, entryId: ref.entryId',
    to: 'note: ref.note, entryId: ref.entryId',
    expect: 'GraphView 深序列化不得泄漏：锁定备注绝不能进入图'
  },
  {
    id: 'semantic-hop-undirected', file: 'main/graph/view-model.ts',
    from: "      if (frontier.has(edge.target) && !found.has(edge.source)) next.add(edge.source)\n",
    to: '',
    expect: 'focus hops=1 精确包含双向 parent/reference 邻居'
  },
  {
    id: 'semantic-reference-count', file: 'main/graph/view-model.ts',
    from: 'referenceCount: branchReferenceCounts.get(branch.id) ?? 0,',
    to: 'referenceCount: 0,',
    expect: 'branch referenceCount 统计流入旁支引用'
  },
  {
    id: 'semantic-reference-direction', file: 'main/graph/view-model.ts',
    from: 'id: `reference:${ref.id}`, kind: \'reference\', source: source.id,\n      target: branchNodeId(ref.branchId), weight: ref.weight,',
    to: 'id: `reference:${ref.id}`, kind: \'reference\', source: branchNodeId(ref.branchId),\n      target: source.id, weight: ref.weight,',
    expect: 'reference source 是来源 entry'
  },
  {
    id: 'semantic-reference-entry-id', file: 'main/graph/view-model.ts',
    from: 'note: ref.locked ? null : ref.note, entryId: ref.entryId',
    to: 'note: ref.locked ? null : ref.note, entryId: ref.branchId',
    expect: 'reference entryId 保留领域 entry ID'
  },
  {
    id: 'semantic-current-scope-count', file: 'main/graph/view-model.ts',
    from: 'const home = branchesById.get(entry.primaryBranchId)',
    to: "const home = branchesById.get(entry.primaryBranchId) ?? { roleId: 'outside-scope' }",
    expect: '隐藏 reference edge 不改变业务计数'
  },
  {
    id: 'semantic-query-focus-intersection', file: 'main/graph/view-model.ts',
    from: 'selected = selected === null ? neighborhood : new Set([...selected].filter((id) => neighborhood.has(id)))',
    to: 'selected = selected === null ? neighborhood : new Set([...selected, ...neighborhood])',
    expect: 'query 与 focus neighborhood 取交集'
  },
  {
    id: 'semantic-entry-id-prefix', file: 'main/graph/view-model.ts',
    from: 'const entryNodeId = (id: string): string => `entry:${id}`',
    to: 'const entryNodeId = (id: string): string => id',
    expect: 'entry semantic node ID 保持 entry kind 前缀'
  },
  {
    id: 'semantic-batch-branches', file: 'main/graph/view-model.ts',
    from: 'const branches = repos.branches.listByRoles(roles.map((role) => role.id))',
    to: 'const branches = roles.flatMap((role) => repos.branches.listByRole(role.id))',
    expect: 'graph assembler must not call scalar listByRole'
  },
  {
    id: 'legacy-expand-all-entries', file: 'main/graph/index.ts',
    from: 'expandedBranchIds: [],',
    to: 'expandedBranchIds: options.repos.roles.list().flatMap((role) => options.repos.branches.listByRole(role.id)).map((branch) => branch.id),',
    expect: 'graph assembler must not call scalar listByRole'
  },
  {
    id: 'entry-page-tie-break', file: 'main/repos/entry-batch.ts',
    from: 'ORDER BY created_at DESC, id ASC\n      LIMIT :limit OFFSET :offset',
    to: 'ORDER BY created_at DESC, id DESC\n      LIMIT :limit OFFSET :offset',
    expect: '同 created_at 的 205 条跨页按 id 稳定排序'
  },
  {
    id: 'duplicate-reference-entry-fetch', file: 'main/graph/view-model.ts',
    from: '.filter((id) => !visibleEntries.has(id))',
    to: '.filter(() => true)',
    expect: '展开条目与引用条目不重复查询'
  },
  {
    id: 'sql-in-first-chunk-only', file: 'main/repos/sql-batch.ts',
    from: 'return chunks',
    to: 'return chunks.slice(0, 1)',
    expect: '动态 IN 使用统一安全批大小并跨三块执行'
  }
]

const relativeProtected = [...new Set([
  ...mutations.map((mutation) => mutation.file),
  'scripts/verify-s17-graph-data.ts',
  'scripts/verify-s17-graph-model.ts',
  'scripts/mutate-s17-graph-data.mjs'
])]
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const before = new Map(relativeProtected.map((relative) => [relative, digest(resolve(ROOT, relative))]))
let worktreeAdded = false
let caught = 0
let failed = false

try {
  const added = run('git', ['worktree', 'add', '--detach', workspace, 'HEAD'])
  if (!added.ok) throw new Error(`无法创建隔离 detached worktree：${added.output}`)
  worktreeAdded = true

  const changed = run('git', ['status', '--porcelain'])
  if (!changed.ok) throw new Error(`无法枚举主工作树改动：${changed.output}`)
  for (const line of changed.output.split(/\r?\n/).filter(Boolean)) {
    const relative = line.slice(3)
    const source = resolve(ROOT, relative)
    if (!existsSync(source)) continue
    const target = resolve(workspace, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
  }
  symlinkSync(resolve(ROOT, 'node_modules'), linkedModules, 'junction')
  console.log(`✓ 隔离 detached worktree 已创建并复用 node_modules：${workspace}`)

  for (const mutation of mutations) {
    const file = resolve(workspace, mutation.file)
    const original = readFileSync(file, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`[${mutation.id}] 找不到稳定变异点`)
    try {
      writeFileSync(file, original.replace(mutation.from, mutation.to), 'utf8')
      const result = runVerify(workspace)
      const detected = !result.ok && result.output.includes(mutation.expect)
      console.log(`${detected ? '✓' : '✗'} [${mutation.id}] ${mutation.expect}`)
      if (detected) caught += 1
      else {
        console.log(result.output.slice(-2200))
        failed = true
      }
    } finally {
      writeFileSync(file, original, 'utf8')
    }
  }

  const restored = runVerify(workspace)
  if (!restored.ok) {
    console.log(restored.output.slice(-2500))
    failed = true
  }
  console.log(`${!failed && caught === mutations.length ? '✅' : '❌'} S17 图数据变异：${caught}/${mutations.length} 条如期变红，隔离源码恢复后${restored.ok ? '通过' : '未通过'}`)
} finally {
  try { if (existsSync(linkedModules)) unlinkSync(linkedModules) } catch (error) { console.error(`清理 node_modules junction 失败：${error}`) }
  try {
    if (worktreeAdded) {
      const removed = run('git', ['worktree', 'remove', '--force', workspace])
      if (!removed.ok) console.error(removed.output)
    }
  } catch (error) { console.error(`移除 worktree 失败：${error}`) }
  try { if (existsSync(workspace)) rmSync(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch (error) { console.error(`清理临时目录失败：${error}`) }
}

const untouched = relativeProtected.every((relative) => digest(resolve(ROOT, relative)) === before.get(relative))
console.log(`${untouched ? '✓' : '✗'} 主工作树受保护文件哈希前后一致`)
if (!untouched || failed || caught !== mutations.length) process.exitCode = 1
