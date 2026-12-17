import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B · BRANCHES_IMPACT 的锁定投影（真实主进程 IPC）：
 *  锁定时 entries / sideRefs 只统计 public / shared，标 visibleOnly 并只给 hasLocked 布尔；
 *  1 条与 2 条敏感条目对外逐字节一致；锁定时删除报错不报数量，空分支仍能删；
 *  解锁后恢复精确计数与原来的数字报错。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's23b-impact-ipc-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env, ELECTRON_USER_DATA: temporary }
delete env.ELECTRON_RUN_AS_NODE

try {
  const run = spawnSync(electron, ['scripts/fixtures/s23b-impact-ipc.cjs', '--no-sandbox', `--user-data-dir=${temporary}`, `--result=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  if (run.status !== 0) throw new Error(`Electron impact IPC fixture failed: ${run.stderr || run.stdout}`)
  const r = JSON.parse(readFileSync(resultFile, 'utf8'))

  assert.equal(JSON.stringify(r.one), JSON.stringify(r.two), 'CHECK_IMPACT_LOCKED_ONE_TWO: locked 1-vs-2 sensitive entries must be indistinguishable')
  assert.equal(JSON.stringify(r.one).includes('仅测试敏感'), false, 'CHECK_IMPACT_LOCKED_NO_TEXT: no sensitive title/note may leak')
  assert.equal(r.ids.secret.some((id) => JSON.stringify(r.one).includes(id)), false, 'CHECK_IMPACT_LOCKED_NO_IDS: no sensitive ids may leak')

  assert.deepEqual(r.one.sec, { childBranches: 0, entries: 0, sideRefs: 1, visibleOnly: true, hasLocked: true }, `CHECK_IMPACT_LOCKED_SECRET_BRANCH: ${JSON.stringify(r.one.sec)}`)
  assert.deepEqual(r.one.pub, { childBranches: 1, entries: 1, sideRefs: 0, visibleOnly: true, hasLocked: true }, `CHECK_IMPACT_LOCKED_PUBLIC_BRANCH: ${JSON.stringify(r.one.pub)}`)
  assert.deepEqual(r.one.empty, { childBranches: 0, entries: 0, sideRefs: 0, visibleOnly: true, hasLocked: false }, `CHECK_IMPACT_LOCKED_EMPTY_BRANCH: ${JSON.stringify(r.one.empty)}`)

  assert.deepEqual(r.unlocked.sec, { childBranches: 0, entries: 1, sideRefs: 1, visibleOnly: false, hasLocked: false }, `CHECK_IMPACT_UNLOCKED_SECRET_BRANCH: ${JSON.stringify(r.unlocked.sec)}`)
  assert.deepEqual(r.unlocked.pub, { childBranches: 1, entries: 1, sideRefs: 1, visibleOnly: false, hasLocked: false }, `CHECK_IMPACT_UNLOCKED_PUBLIC_BRANCH: ${JSON.stringify(r.unlocked.pub)}`)
  assert.equal(r.restored.sec.entries, 2, 'CHECK_IMPACT_RESTORED: unlocking restores the exact 2-entry count')
  assert.equal(r.restored.pub.sideRefs, 1, 'CHECK_IMPACT_RESTORED_REFS: unlocking restores the reference count')
  assert.equal(r.restored.sec.hasLocked, false, 'CHECK_IMPACT_RESTORED_FLAG: unlocked hasLocked must be false')

  assert.equal(r.lockedRemoveSec.ok, false, 'CHECK_IMPACT_LOCKED_REMOVE_REFUSES: locked branch with hidden entries is still not removable')
  assert.equal(/\d/.test(r.lockedRemoveSec.message), false, `CHECK_IMPACT_LOCKED_REMOVE_NO_COUNT: locked remove must not echo numbers: ${r.lockedRemoveSec.message}`)
  assert.ok(/还挂着条目/.test(r.lockedRemoveSec.message), `CHECK_IMPACT_LOCKED_REMOVE_TEXT: ${r.lockedRemoveSec.message}`)
  assert.equal(r.lockedRemovePub.ok, false, 'CHECK_IMPACT_LOCKED_REMOVE_CHILD: child branches still block')
  assert.equal(/\d/.test(r.lockedRemovePub.message), false, `CHECK_IMPACT_LOCKED_REMOVE_CHILD_NO_COUNT: ${r.lockedRemovePub.message}`)
  assert.equal(r.lockedRemoveEmpty.ok, true, 'CHECK_IMPACT_LOCKED_EMPTY_REMOVABLE: a truly empty branch can still be removed while locked')
  assert.equal(r.emptyAfterLockedRemove, false, 'CHECK_IMPACT_LOCKED_EMPTY_GONE: the empty branch is soft-deleted')
  assert.match(r.unlockedRemoveSec.message, /还挂着 2 条条目/, `CHECK_IMPACT_UNLOCKED_REMOVE_COUNT: unlocked keeps the numeric message: ${r.unlockedRemoveSec.message}`)

  console.log('PASS S23B branch impact lock projection: locked one-vs-two identical; entries/sideRefs visible-only with hasLocked boolean; remove errors carry no numbers; unlocked restores exact counts')
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
