import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupAndVerify } from '../main/backup/index'
import { openAppDatabase, openDatabase } from '../main/db/index'
import { LATEST_VERSION, MIGRATIONS } from '../main/db/migrations'
import { collectExport } from '../main/export/collect'
import { renderJson } from '../main/export/json'
import { verifyGraphIpc } from './verify-s17-graph-ipc'
import { verifyGraphModel } from './verify-s17-graph-model'
import { verifyStructureLayouts } from './verify-s17-structure-layouts'

let checks = 0

function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`)
}

function throws(fn: () => unknown, pattern: RegExp, message: string): void {
  let caught: unknown = null
  try { fn() } catch (err) { caught = err }
  assert(caught instanceof Error, `${message}：应抛错`)
  assert(pattern.test(caught.message), `${message}：错误信息应匹配 ${pattern}，实际 ${caught.message}`)
}

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)])
}

async function main(): Promise<void> {
  verifyStructureLayouts(assert, equal)
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s17-graph-data-'))
  const dbPath = join(dir, 'second-brain.db')
  let scopeA = ''
  const scopeB = 'all'
  let branchId = ''
  let otherBranchId = ''

  {
    const legacyPath = join(dir, 'legacy-v3.db')
    const legacy = openDatabase(legacyPath)
    legacy.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
    for (const migration of MIGRATIONS.filter((item) => item.version <= 3)) {
      legacy.exec(migration.sql)
      legacy.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (:version, :name, 1)').run({
        version: migration.version,
        name: migration.name
      })
    }
    legacy.close()
    const upgraded = openAppDatabase(legacyPath)
    equal(upgraded.migration.from, 3, '存量 v3 库从实际旧版本升级')
    equal(upgraded.migration.applied, [4, 5, 6], '存量 v3 库依次应用图偏好迁移（v4）、S24 向量表（v5）与失效清理（v6）')
    upgraded.close()
  }

  {
    const app = openAppDatabase(dbPath)
    assert(LATEST_VERSION === 6, '图偏好迁移顺延后当前最新 schema v6（含 S24 entry_embedding）')
    equal(app.migration.to, 6, '新库迁移到 v6')
    equal(app.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'graph_%' ORDER BY name").all(), [{ name: 'graph_expansion' }, { name: 'graph_node_position' }], 'v4 创建两张图偏好表')
    equal(
      app.db.prepare('PRAGMA table_info(graph_node_position)').all<{ name: string; type: string; notnull: number; pk: number }>().map(({ name, type, notnull, pk }) => ({ name, type, notnull, pk })),
      [
        { name: 'scope_key', type: 'TEXT', notnull: 1, pk: 1 },
        { name: 'layout_key', type: 'TEXT', notnull: 1, pk: 2 },
        { name: 'node_id', type: 'TEXT', notnull: 1, pk: 3 },
        { name: 'x', type: 'REAL', notnull: 1, pk: 0 },
        { name: 'y', type: 'REAL', notnull: 1, pk: 0 },
        { name: 'z', type: 'REAL', notnull: 1, pk: 0 },
        { name: 'fixed', type: 'INTEGER', notnull: 1, pk: 0 },
        { name: 'updated_at', type: 'INTEGER', notnull: 1, pk: 0 }
      ],
      'position 完整列、NOT NULL 与复合主键顺序'
    )
    equal(
      app.db.prepare('PRAGMA table_info(graph_expansion)').all<{ name: string; type: string; notnull: number; pk: number }>().map(({ name, type, notnull, pk }) => ({ name, type, notnull, pk })),
      [
        { name: 'scope_key', type: 'TEXT', notnull: 1, pk: 1 },
        { name: 'branch_id', type: 'TEXT', notnull: 1, pk: 2 },
        { name: 'pinned', type: 'INTEGER', notnull: 1, pk: 0 },
        { name: 'updated_at', type: 'INTEGER', notnull: 1, pk: 0 }
      ],
      'expansion 完整列、NOT NULL 与复合主键顺序'
    )
    const positionPk = app.db.prepare('PRAGMA index_list(graph_node_position)').all<{ name: string; origin: string }>().find((row) => row.origin === 'pk')
    const expansionPk = app.db.prepare('PRAGMA index_list(graph_expansion)').all<{ name: string; origin: string }>().find((row) => row.origin === 'pk')
    assert(positionPk !== undefined && expansionPk !== undefined, '两表都有 SQLite 复合主键索引')
    equal(app.db.prepare(`PRAGMA index_info('${positionPk.name}')`).all<{ name: string }>().map((row) => row.name), ['scope_key', 'layout_key', 'node_id'], 'position PK 索引顺序')
    equal(app.db.prepare(`PRAGMA index_info('${expansionPk.name}')`).all<{ name: string }>().map((row) => row.name), ['scope_key', 'branch_id'], 'expansion PK 索引顺序')
    equal(
      app.db.prepare('PRAGMA foreign_key_list(graph_expansion)').all<{ table: string; from: string; to: string; on_delete: string }>().map(({ table, from, to, on_delete }) => ({ table, from, to, on_delete })),
      [{ table: 'branch', from: 'branch_id', to: 'id', on_delete: 'CASCADE' }],
      'expansion branch FK 且 ON DELETE CASCADE'
    )
    const graphSql = app.db.prepare("SELECT group_concat(sql, ' ') AS sql FROM sqlite_master WHERE type = 'table' AND name IN ('graph_node_position', 'graph_expansion')").get<{ sql: string }>()?.sql ?? ''
    assert(/fixed\s+IN\s*\(0,\s*1\)/iu.test(graphSql), 'position schema 含 fixed 0/1 CHECK')
    assert(/pinned\s+IN\s*\(0,\s*1\)/iu.test(graphSql), 'expansion schema 含 pinned 0/1 CHECK')

    const role = app.repos.roles.create({ name: '图数据测试' })
    scopeA = `role:${role.id}`
    branchId = app.repos.branches.create({ roleId: role.id, name: '节点分支' }).id
    otherBranchId = app.repos.branches.create({ roleId: role.id, name: '另一个节点分支' }).id
    const branchNode = `branch:${branchId}`
    const otherBranchNode = `branch:${otherBranchId}`
    const prefs = app.repos.graphPreferences
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: branchNode, x: 1, y: 2, z: 3, fixed: true })
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: branchNode, x: 4, y: 5, z: 6, fixed: true })
    equal(prefs.listPositions(scopeA, 'force-3d'), [{ nodeId: branchNode, x: 4, y: 5, z: 6, fixed: true }], '同 scope/layout/node upsert 覆盖')
    prefs.upsertPosition({ scopeKey: scopeB, layoutKey: 'force-3d', nodeId: branchNode, x: 7, y: 8, z: 9, fixed: true })
    equal(prefs.listPositions(scopeB, 'force-3d')[0]?.x, 7, '不同 scope 隔离')
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: otherBranchNode, x: 1, y: 1, z: 1, fixed: true })
    prefs.upsertPosition({ scopeKey: scopeB, layoutKey: 'force-3d', nodeId: otherBranchNode, x: 2, y: 2, z: 2, fixed: true })
    assert(prefs.deletePosition(scopeA, 'force-3d', otherBranchNode), 'delete 删除目标 scope/layout/node')
    assert(prefs.listPositions(scopeB, 'force-3d').some((item) => item.nodeId === otherBranchNode), 'delete 不影响其它 scope')

    equal(prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: otherBranchNode, x: 1, y: 1, z: 1, fixed: false }), 0, '未固定节点取消固定返回 0')
    equal(prefs.listPositions(scopeA, 'force-3d').map((item) => item.nodeId), [branchNode], 'fixed=false 不新增坐标')
    assert(prefs.deletePosition(scopeA, 'force-3d', branchNode), '删除已有固定位置返回 true')
    assert(!prefs.deletePosition(scopeA, 'force-3d', branchNode), '重复删除返回 false')
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: `role:${role.id}`, x: 1, y: 2, z: 3, fixed: true })
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: branchNode, x: 4, y: 5, z: 6, fixed: true })
    equal(prefs.clearPositions(scopeA, 'force-3d'), 2, 'clear 返回删除数量')
    equal(prefs.listPositions(scopeA, 'force-3d'), [], 'clear 清空指定 scope/layout')
    equal(prefs.listPositions(scopeB, 'force-3d').map((item) => item.nodeId), [branchNode, otherBranchNode].sort(), 'clear 不影响其它 scope')
    app.db.prepare(
      `INSERT INTO graph_node_position
         (scope_key, layout_key, node_id, x, y, z, fixed, updated_at)
       VALUES (:scopeKey, 'legacy-layout', 'legacy-node', 1, 2, 3, 1, 1)`
    ).run({ scopeKey: scopeA })
    prefs.clearPositions(scopeA, 'force-3d')
    equal(
      app.db.prepare("SELECT COUNT(*) AS n FROM graph_node_position WHERE scope_key = :scopeKey AND layout_key = 'legacy-layout'").get<{ n: number }>({ scopeKey: scopeA })?.n,
      1,
      'clear 的 layout 过滤不误删其它布局数据'
    )
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: otherBranchNode, x: 10, y: 20, z: 30, fixed: true })
    equal(prefs.listPositions(scopeA, 'force-3d').map((item) => item.nodeId), [otherBranchNode], 'layout 隔离：force-3d 不读其它 layout')

    prefs.setExpanded(scopeA, branchId, true)
    equal(prefs.listExpanded(scopeA), [branchId], '固定展开写入')
    prefs.setExpanded(scopeB, branchId, true)
    equal(prefs.listExpanded(scopeB), [branchId], '固定展开不同 scope 隔离')
    prefs.setExpanded(scopeA, otherBranchId, true)
    equal(prefs.listExpanded(scopeB), [branchId], 'expansion 查询严格按 scope 过滤')
    prefs.setExpanded(scopeA, otherBranchId, false)
    const softDeleted = app.repos.branches.create({ roleId: role.id, name: '软删除偏好清理' })
    prefs.setExpanded(scopeA, softDeleted.id, true)
    prefs.setExpanded(scopeB, softDeleted.id, true)
    app.repos.branches.remove(softDeleted.id)
    equal(
      app.db.prepare('SELECT COUNT(*) AS n FROM graph_expansion WHERE branch_id = :branchId').get<{ n: number }>({ branchId: softDeleted.id })?.n,
      0,
      'branches.remove 真实软删在同一产品路径清理 expansion'
    )
    assert(!prefs.listExpanded(scopeA).includes(softDeleted.id), 'listExpanded 不返回软删分支')
    throws(() => prefs.setExpanded(scopeA, softDeleted.id, true), /branch.*not found|活跃|active/i, '软删分支拒绝重新固定展开')

    const orphaned = app.repos.branches.create({ roleId: role.id, name: '旁路软删孤儿' })
    prefs.setExpanded(scopeA, orphaned.id, true)
    app.db.prepare('UPDATE branch SET deleted_at = 1 WHERE id = :id').run({ id: orphaned.id })
    assert(!prefs.listExpanded(scopeA).includes(orphaned.id), 'listExpanded 忽略旁路产生的软删孤儿')
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      throws(() => prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: 'bad', x: bad, y: 0, z: 0, fixed: true }), /有限|finite/i, '非有限坐标拒绝')
    }
    throws(() => prefs.listPositions(scopeA, 'tree-vertical' as 'force-3d'), /layout/i, '结构布局不得读写固定坐标')
    throws(() => prefs.clearPositions('role:', 'force-3d'), /scope/i, '非法 scope 拒绝')
    throws(() => prefs.deletePosition(scopeA, 'force-3d', '   '), /node/i, '空 node id 拒绝')
    throws(
      () => prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: 'bad-fixed', x: 0, y: 0, z: 0, fixed: 'true' as unknown as boolean }),
      /boolean/i,
      'fixed 必须是 runtime boolean'
    )
    throws(() => prefs.setExpanded(scopeA, branchId, 1 as unknown as boolean), /boolean/i, 'pinned 必须是 runtime boolean')
    const actualRoleScope = `role:${role.id}`
    throws(
      () => prefs.upsertPosition({ scopeKey: actualRoleScope, layoutKey: 'force-3d', nodeId: 'branch:missing', x: 0, y: 0, z: 0, fixed: true }),
      /node.*not found|active|scope/i,
      'position repo 在写事务内拒绝不存在节点'
    )
    const otherScopeRole = app.repos.roles.create({ name: 'position repo scope guard' })
    throws(
      () => prefs.upsertPosition({ scopeKey: `role:${otherScopeRole.id}`, layoutKey: 'force-3d', nodeId: `branch:${branchId}`, x: 0, y: 0, z: 0, fixed: true }),
      /node.*not found|active|scope/i,
      'position repo 在写事务内拒绝 scope 外节点'
    )
    throws(
      () => prefs.setExpanded(`role:${otherScopeRole.id}`, branchId, true),
      /branch.*not found|active|scope/i,
      'expansion repo 在写事务内拒绝 scope 外 active branch'
    )
    app.repos.roles.softDelete(otherScopeRole.id)

    const model = verifyGraphModel(app, role.id, branchId, assert, equal)
    await verifyGraphIpc(app, role.id, branchId, assert, equal)
    prefs.upsertPosition({ scopeKey: scopeA, layoutKey: 'force-3d', nodeId: otherBranchNode, x: 10, y: 20, z: 30, fixed: true })

    const ordinaryJson = renderJson(collectExport({ repos: app.repos, vaultLocked: false, scope: { kind: 'all' }, appVersion: 'test' }))
    const parsedExport = JSON.parse(ordinaryJson) as unknown
    const exportKeys = allKeys(parsedExport)
    assert(!exportKeys.some((key) => ['graphPositions', 'graphExpansion', 'expansion'].includes(key)), '普通 JSON 导出结构不含图偏好字段')
    assert(!JSON.stringify(parsedExport).includes(scopeA) && !JSON.stringify(parsedExport).includes(otherBranchNode), '普通 JSON 导出值不含图偏好 scope/node')
    const [visible, locked, deleted, outside] = model.entryIds
    const cleanupEntries = { visible, locked, deleted, outside }
    app.db.prepare('DELETE FROM ref WHERE entry_id IN (:visible, :locked, :deleted, :outside)').run(cleanupEntries)
    app.db.prepare('DELETE FROM entry_role WHERE entry_id IN (:visible, :locked, :deleted, :outside)').run(cleanupEntries)
    app.db.prepare('DELETE FROM entry WHERE id IN (:visible, :locked, :deleted, :outside)').run(cleanupEntries)
    app.db.prepare('DELETE FROM branch WHERE id = :id').run({ id: model.childBranchId })
    app.close()
  }

  {
    const reopened = openAppDatabase(dbPath)
    equal(reopened.migration.applied, [], 'reopen 不重复迁移')
    equal(reopened.repos.graphPreferences.listPositions(scopeA, 'force-3d'), [{ nodeId: `branch:${otherBranchId}`, x: 10, y: 20, z: 30, fixed: true }], '固定位置跨重启保留')
    equal(reopened.repos.graphPreferences.listExpanded(scopeA), [branchId], '固定展开跨重启保留')
    reopened.repos.graphPreferences.setExpanded(scopeA, branchId, false)
    equal(reopened.repos.graphPreferences.listExpanded(scopeA), [], '取消固定展开删除偏好')
    equal(reopened.repos.graphPreferences.listExpanded(scopeB), [branchId], '取消固定展开不影响其它 scope')
    reopened.repos.graphPreferences.setExpanded(scopeA, branchId, true)

    const backup = backupAndVerify({ db: reopened.db, sourcePath: dbPath, backupsRoot: join(dir, 'backups') })
    assert(backup.ok, `S10 备份应可恢复：${backup.verify.problem ?? '未知错误'}`)
    const expectedTables = backup.result.manifest.counts.map((item) => item.table)
    assert(expectedTables.includes('graph_node_position'), '备份 manifest 包含 graph_node_position')
    assert(expectedTables.includes('graph_expansion'), '备份 manifest 包含 graph_expansion')
    equal(backup.verify.actual, backup.verify.expected, '备份恢复逐表行数一致')

    reopened.db.prepare('DELETE FROM branch WHERE id = :id').run({ id: branchId })
    equal(reopened.repos.graphPreferences.listExpanded(scopeA), [], '物理删除 branch 时 expansion 外键级联')
    reopened.close()
  }

  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S17 图数据验收通过：${checks} 项断言`)
}

void main().catch((err: unknown) => {
  console.error('\n❌ S17 图数据验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
