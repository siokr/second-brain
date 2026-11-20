import { deepStrictEqual, equal, match } from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { createRepositories, openAppDatabase, openDatabase, type Database } from '../main/db'

type Operation = 'expansion' | 'position'
interface Fixture { roleId: string; branchId: string }
interface WorkerInput { file: string; signal: SharedArrayBuffer; fixture: Fixture }

function holdDelete({ file, signal, fixture }: WorkerInput): void {
  const db = openDatabase(file)
  const state = new Int32Array(signal)
  try {
    db.transaction(() => {
      db.prepare('UPDATE branch SET deleted_at = 1 WHERE id = :id').run({ id: fixture.branchId })
      Atomics.store(state, 0, 1); Atomics.notify(state, 0)
      if (Atomics.wait(state, 1, 0, 5000) === 'timed-out') throw new Error('等待第二连接尝试写锁超时')
    })
  } finally { db.close() }
  parentPort!.postMessage('committed')
}

async function race(operation: Operation): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `s17-graph-${operation}-race-`))
  const file = join(dir, 'race.db')
  const app = openAppDatabase(file)
  let worker: Worker | undefined
  try {
    const roleId = app.repos.roles.create({ name: `图偏好竞态-${operation}` }).id
    const branchId = app.repos.branches.create({ roleId, name: '即将软删' }).id
    const fixture = { roleId, branchId }
    const signal = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT)
    const state = new Int32Array(signal)
    worker = new Worker(__filename, { workerData: { file, signal, fixture } satisfies WorkerInput })
    const committed = new Promise<string>((resolve, reject) => {
      worker!.on('message', resolve); worker!.on('error', reject)
      worker!.on('exit', (code) => { if (code !== 0) reject(new Error(`持锁连接退出：${code}`)) })
    })
    let sawBusy = false
    let reachedTransaction = false
    const base = app.db
    function releaseWriter(): void {
      base.exec('PRAGMA busy_timeout = 0')
      try {
        base.exec('BEGIN IMMEDIATE'); base.exec('ROLLBACK')
        throw new Error('第二连接意外取得写锁')
      } catch (error) {
        if (!(error instanceof Error) || !('errcode' in error) || error.errcode !== 5) throw error
        sawBusy = true
      } finally { base.exec('PRAGMA busy_timeout = 5000') }
      Atomics.store(state, 1, 1); Atomics.notify(state, 1)
    }
    const guarded: Database = {
      file,
      close: () => base.close(),
      exec: (sql) => base.exec(sql),
      prepare: (sql) => base.prepare(sql),
      transaction: (run) => {
        releaseWriter()
        return base.transaction(() => { reachedTransaction = true; return run() })
      }
    }
    const prefs = createRepositories(guarded).graphPreferences
    if (Atomics.wait(state, 0, 0, 5000) === 'timed-out') throw new Error('等待首连接取得写锁超时')
    let error: unknown
    try {
      if (operation === 'expansion') prefs.setExpanded(`role:${roleId}`, branchId, true)
      else prefs.upsertPosition({ scopeKey: `role:${roleId}`, layoutKey: 'force-3d', nodeId: `branch:${branchId}`, x: 1, y: 2, z: 3, fixed: true })
    } catch (caught) { error = caught }
    await committed
    equal(sawBusy, true, `${operation} 必须尝试 BEGIN IMMEDIATE`)
    equal(reachedTransaction, true, `${operation} 在锁释放后进入事务复核`)
    match(error instanceof Error ? error.message : '', /active|not found|scope/, `${operation} 拒绝已并发软删节点`)
    deepStrictEqual(app.db.prepare('SELECT * FROM graph_expansion').all(), [], '竞态不写 expansion')
    deepStrictEqual(app.db.prepare('SELECT * FROM graph_node_position').all(), [], '竞态不写 position')
  } finally {
    if (worker) await worker.terminate()
    app.close(); rmSync(dir, { recursive: true, force: true })
  }
}

async function verify(): Promise<void> {
  for (const operation of ['expansion', 'position'] as const) {
    await race(operation)
    console.log(`✓ graph ${operation} 写锁后复核竞态`)
  }
  console.log('S17 图偏好竞态验收：2/2 场景通过')
}

if (isMainThread) void verify().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
else holdDelete(workerData as WorkerInput)
