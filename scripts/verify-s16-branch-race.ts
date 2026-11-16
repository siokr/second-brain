import { deepStrictEqual, equal, match } from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { createRepositories, openAppDatabase, openDatabase, type Database, type Repositories } from '../main/db'

interface Fixture {
  roleId: string
  sourceId: string
  targetId: string
  entryId: string
  refId?: string
}

type FirstWrite =
  | 'remove' | 'move-and-remove' | 'add-child' | 'add-entry' | 'add-ref' | 'soft-delete-target' | 'restrict'
  | 'soft-delete-source' | 'drop-source' | 'restrict-and-move-branch' | 'delete-ref'

type Scenario = {
  name: string
  first: FirstWrite
  operation: (repos: Repositories, data: Fixture) => unknown
  existingRef?: boolean
  existingChild?: boolean
} & (
  | { error: RegExp; check?: never }
  | { error?: never; check: (repos: Repositories, data: Fixture) => void }
)

interface WorkerData {
  file: string
  signal: SharedArrayBuffer
  first: FirstWrite
  fixture: Fixture
}

const writableRows = ['branch', 'entry', 'entry_history', 'entry_role', 'ref', 'weight_stat'] as const

function snapshot(db: Database): string[] {
  return writableRows.map((table) => JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()))
}

function lockHolder({ file, signal, first, fixture }: WorkerData): void {
  const db = openDatabase(file)
  const { branches, entries, refs } = createRepositories(db)
  const state = new Int32Array(signal)
  const { roleId, sourceId, targetId, entryId, refId } = fixture
  try {
    // 旧库可能曾绕开外键约束。其余场景保持外键启用。
    if (first === 'drop-source') db.exec('PRAGMA foreign_keys = OFF')
    const rows = db.transaction(() => {
      switch (first) {
        case 'remove':
          branches.remove(targetId)
          break
        case 'move-and-remove':
          entries.update(entryId, { primaryBranchId: targetId, title: '另一个连接已保存的标题' })
          branches.remove(sourceId)
          break
        case 'add-child':
          branches.create({ roleId, parentId: targetId, name: '并发新子分支' })
          break
        case 'add-entry':
          entries.create({ primaryBranchId: targetId, title: '并发新条目' })
          break
        case 'add-ref':
          refs.add({ entryId, branchId: targetId })
          break
        case 'soft-delete-target':
          // 模拟已经写出孤儿的旧连接。正常 remove 会保护有活跃引用的分支。
          db.prepare('UPDATE branch SET deleted_at = :ts WHERE id = :id').run({ id: targetId, ts: Date.now() })
          break
        case 'restrict':
          branches.update(targetId, { securityOverride: 'encrypted' })
          break
        case 'soft-delete-source':
          db.prepare('UPDATE branch SET deleted_at = :ts WHERE id = :id').run({ id: sourceId, ts: Date.now() })
          break
        case 'drop-source':
          db.prepare('DELETE FROM branch WHERE id = :id').run({ id: sourceId })
          break
        case 'restrict-and-move-branch':
          branches.update(targetId, { securityOverride: 'encrypted' })
          branches.move(sourceId, targetId)
          break
        case 'delete-ref':
          refs.softDelete(refId!)
          break
      }
      Atomics.store(state, 0, 1)
      Atomics.notify(state, 0)
      if (Atomics.wait(state, 1, 0, 5000) === 'timed-out') throw new Error('等待第二个连接开始写入超时')
      return snapshot(db)
    })
    parentPort!.postMessage(rows)
  } finally {
    db.close()
  }
}

const missing = /branch not found/
const updateEntry = (repos: Repositories, { entryId }: Fixture): unknown =>
  repos.entries.update(entryId, { bodyMd: '当前编辑的正文' })
const moveEntry = (repos: Repositories, { entryId, targetId }: Fixture): unknown =>
  repos.entries.update(entryId, { primaryBranchId: targetId, title: '移动并修改标题' })

const scenarios: Scenario[] = [
  { name: '新建子分支', first: 'remove', error: missing,
    operation: (repos, f) => repos.branches.create({ roleId: f.roleId, parentId: f.targetId, name: '新子分支' }) },
  { name: '移动子分支', first: 'remove', error: missing,
    operation: (repos, f) => repos.branches.move(f.sourceId, f.targetId) },
  { name: '创建条目', first: 'remove', error: missing,
    operation: (repos, f) => repos.entries.create({ primaryBranchId: f.targetId, title: '新条目', roleIds: [f.roleId] }) },
  { name: '移动条目', first: 'remove', error: missing, operation: moveEntry },
  { name: '旧库条目源分支已软删除', first: 'soft-delete-source', error: /source branch not found/, operation: moveEntry },
  { name: '旧库条目源分支实质缺失', first: 'drop-source', error: /source branch not found/, operation: moveEntry },
  { name: '原地保存条目', first: 'move-and-remove', operation: updateEntry,
    check: ({ branches, entries }, { entryId, sourceId, targetId }) => {
      // 没点名目标时，保存沿用锁后读到的主分支，只修改补丁带来的正文。
      const saved = entries.get(entryId)
      deepStrictEqual(
        [saved?.primaryBranchId, saved?.title, saved?.bodyMd, branches.get(sourceId)],
        [targetId, '另一个连接已保存的标题', '当前编辑的正文', null],
        '原地保存条目必须保留并发移动后的主分支与标题'
      )
    } },
  { name: '分支移动到加密父级后重命名', first: 'restrict-and-move-branch',
    operation: (repos, f) => repos.branches.update(f.sourceId, { name: '并发重命名' }),
    check: ({ branches }, { sourceId, targetId }) => {
      const saved = branches.get(sourceId)
      deepStrictEqual([saved?.name, saved?.parentId, saved?.security], ['并发重命名', targetId, 'encrypted'],
        '重命名后继承移动后的加密父级密级')
    } },
  { name: '分支移动到加密父级后拒绝降级', first: 'restrict-and-move-branch', error: /子分支密级不能比父分支更公开/,
    operation: (repos, f) => repos.branches.update(f.sourceId, { securityOverride: 'public' }) },
  { name: '分支编辑时当前父级已软删除', first: 'soft-delete-target', error: /parent branch not found/, existingChild: true,
    operation: (repos, f) => repos.branches.update(f.sourceId, { name: '不应写入的名称' }) },
  { name: '条目移动后删除扣减新分支权重', first: 'move-and-remove',
    operation: (repos, f) => repos.entries.softDelete(f.entryId),
    check: ({ entries, weights }, { entryId, sourceId, targetId }) => {
      equal(entries.get(entryId), null, '移动后的条目已删除')
      deepStrictEqual([weights.get('branch', sourceId)?.refInCount, weights.get('branch', targetId)?.refInCount],
        [0, 0], '删除必须扣减移动后的分支权重')
    } },
  { name: '新增旁支引用', first: 'remove', error: missing,
    operation: (repos, f) => repos.refs.add({ entryId: f.entryId, branchId: f.targetId }) },
  { name: '编辑旁支权重', first: 'soft-delete-target', error: missing, existingRef: true,
    operation: (repos, f) => repos.refs.setWeight(f.refId!, 0.8) },
  { name: '编辑旁支备注', first: 'soft-delete-target', error: missing, existingRef: true,
    operation: (repos, f) => repos.refs.setNote(f.refId!, '更新备注') },
  { name: '重复取消旁支引用只扣一次权重', first: 'delete-ref', existingRef: true,
    operation: (repos, f) => repos.refs.softDelete(f.refId!),
    check: ({ refs, weights }, { refId, entryId, targetId }) => {
      equal(refs.get(refId!), null, '旁支引用已取消')
      deepStrictEqual([weights.get('entry', entryId)?.refInCount, weights.get('branch', targetId)?.refInCount],
        [1, 1], '同一旁支引用只扣减一次条目和分支权重')
    } },
  { name: '删除时已有子分支', first: 'add-child', error: /还有子分支/,
    operation: (repos, f) => repos.branches.remove(f.targetId) },
  { name: '删除时已有主条目', first: 'add-entry', error: /还挂着.*条目/,
    operation: (repos, f) => repos.branches.remove(f.targetId) },
  { name: '删除时已有旁支引用', first: 'add-ref', error: /还被.*旁支引用/,
    operation: (repos, f) => repos.branches.remove(f.targetId) },
  { name: '软删除时已有主条目', first: 'add-entry', error: /还挂着.*条目/,
    operation: (repos, f) => repos.branches.softDelete(f.targetId) },
  { name: '创建条目时密级已提高', first: 'restrict', error: /entry security public is more open/,
    operation: (repos, f) => repos.entries.create({ primaryBranchId: f.targetId, title: '新条目', security: 'public' }) }
]

async function race(scenario: Scenario): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 's16-branch-race-'))
  const file = join(dir, 'race.db')
  const app = openAppDatabase(file)
  let worker: Worker | undefined
  try {
    const { roles, branches, entries, refs } = app.repos
    const roleId = roles.create({ name: '测试角色' }).id
    const targetId = branches.create({ roleId, name: '目标分支' }).id
    const sourceId = branches.create({ roleId, name: '源分支', parentId: scenario.existingChild ? targetId : null }).id
    const entryId = entries.create({ primaryBranchId: sourceId, title: '旧标题', bodyMd: '旧正文' }).id
    const refId = scenario.existingRef ? refs.add({ entryId, branchId: targetId }).id : undefined
    if (scenario.first === 'delete-ref') {
      const otherEntry = entries.create({ primaryBranchId: sourceId, title: '仍有引用的条目' })
      refs.add({ entryId: otherEntry.id, branchId: targetId })
      refs.add({ entryId, branchId: sourceId })
    }
    const fixture = { roleId, sourceId, targetId, entryId, refId }
    const signal = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT)
    const state = new Int32Array(signal)
    const data: WorkerData = { file, signal, first: scenario.first, fixture }
    worker = new Worker(__filename, { workerData: data })
    const completion = new Promise<string[]>((resolve, reject) => {
      worker!.on('message', resolve)
      worker!.on('error', reject)
      worker!.on('exit', (code) => { if (code !== 0) reject(new Error(`持锁连接退出：${code}`)) })
    })

    const { db } = app
    let beganWrite = false
    let sawBusy = false
    let reachedWriteScope = false
    function allowCommit(): void {
      if (beganWrite) return
      beganWrite = true
      // 只有第二连接的真实加锁尝试得到 SQLITE_BUSY，才释放第一连接的提交屏障。
      db.exec('PRAGMA busy_timeout = 0')
      try {
        db.exec('BEGIN IMMEDIATE')
        db.exec('ROLLBACK')
        throw new Error('第二个连接意外取得写锁')
      } catch (error) {
        if (!(error instanceof Error) || !('errcode' in error) || error.errcode !== 5) throw error
        sawBusy = true
      } finally {
        db.exec('PRAGMA busy_timeout = 5000')
      }
      Atomics.store(state, 1, 1)
      Atomics.notify(state, 1)
    }
    const repos = createRepositories({
      file,
      close: () => db.close(),
      exec: (sql) => db.exec(sql),
      transaction: (run) => {
        allowCommit()
        return db.transaction(() => {
          reachedWriteScope = true
          return run()
        })
      },
      prepare: (sql) => {
        const statement = db.prepare(sql)
        return {
          ...statement,
          run: (params) => {
            allowCommit()
            const result = statement.run(params)
            reachedWriteScope = true
            return result
          }
        }
      }
    })

    let error: unknown
    try {
      if (Atomics.wait(state, 0, 0, 5000) === 'timed-out') throw new Error('等待第一个连接取得写锁超时')
      scenario.operation(repos, fixture)
    } catch (caught) {
      error = caught
    } finally {
      // 即使方法在进入写入路径之前报错，也允许 worker 退出。
      Atomics.store(state, 1, 1)
      Atomics.notify(state, 1)
    }
    const committed = await completion
    equal(sawBusy, true, '仓储进入写入路径，遇到另一个连接的写锁')
    equal(reachedWriteScope, true, '写锁释放后进入真实事务或执行自动提交写入')
    if (scenario.check) {
      equal(error, undefined, '仓储操作应成功')
      scenario.check(app.repos, fixture)
      return
    }
    // 比较先写连接提交时的完整快照，能发现孤儿和未回滚的历史、角色或权重。
    const changed = snapshot(db).flatMap((rows, index) => rows === committed[index] ? [] : [writableRows[index]])
    deepStrictEqual(changed, [], `发生额外写入：${changed.join(', ')}`)
    match(error instanceof Error ? error.message : '', scenario.error, '没有按当前分支状态拒绝')
  } finally {
    if (worker) await worker.terminate()
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

async function verify(): Promise<void> {
  let passed = 0
  const selected = process.argv.slice(2)
  const cases = selected.length ? scenarios.filter((scenario) => selected.includes(scenario.name)) : scenarios
  if (cases.length === 0) throw new Error('没有匹配的并发验收场景')
  for (const scenario of cases) {
    try {
      await race(scenario)
      console.log(`✓ ${scenario.name}`)
      passed++
    } catch (error) {
      console.error(`✗ ${scenario.name}：${error instanceof Error ? error.message.split('\n')[0] : String(error)}`)
    }
  }
  console.log(`S16 分支引用并发验收：${passed}/${cases.length} 个场景通过`)
  if (passed !== cases.length) process.exitCode = 1
}

if (isMainThread) {
  verify().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
} else {
  lockHolder(workerData as WorkerData)
}
