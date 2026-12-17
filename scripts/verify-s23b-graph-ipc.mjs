import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B 关系图锁定投影（真实主进程 IPC）：
 *  锁定态 —— 敏感条目不成为逐条节点/边/计数，聚合数只覆盖可见条目，
 *            一条与两条敏感条目对外逐字节一致，绝不出现 lockedEntries / 敏感 id / 标题。
 *  解锁态 —— 恢复全部节点、引用连线与精确计数。
 *  legacy graph:layout 同样只给布尔 hasLockedBranches，提示里不出现加密数量。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's23b-graph-ipc-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env, ELECTRON_USER_DATA: temporary }
delete env.ELECTRON_RUN_AS_NODE

const sorted = (list) => [...list].sort()
const nodeIds = (graph, kind) => sorted(graph.nodes.filter((node) => node.kind === kind).map((node) => node.id))
const branchOf = (graph, id) => graph.nodes.find((node) => node.id === `branch:${id}`)

try {
  const run = spawnSync(electron, ['scripts/fixtures/s23b-graph-ipc.cjs', '--no-sandbox', `--user-data-dir=${temporary}`, `--result=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  if (run.status !== 0) throw new Error(`Electron graph IPC fixture failed: ${run.stderr || run.stdout}`)
  const r = JSON.parse(readFileSync(resultFile, 'utf8'))
  const ids = r.ids
  const view = (state) => state.graph.graph
  const okLayout = (state) => state.layout

  /* ① 锁定时：1 条与 2 条敏感内容，对外逐字段完全一致 */
  assert.equal(JSON.stringify(r.one), JSON.stringify(r.two), 'locked one-vs-two sensitive entries must be indistinguishable')
  const locked = view(r.one)
  assert.deepEqual(locked.counts, { roles: 1, branches: 2, entries: 2, references: 1, visibleOnly: true, hasLocked: true, skippedDeletedReferences: 0 }, `CHECK_GRAPH_LOCKED_COUNTS: ${JSON.stringify(locked.counts)}`)
  assert.equal('lockedEntries' in locked.counts, false, 'CHECK_GRAPH_NO_LOCKED_COUNT: counts must not carry lockedEntries')
  assert.deepEqual(nodeIds(locked, 'entry'), sorted(ids.visible.map((id) => `entry:${id}`)), 'CHECK_GRAPH_LOCKED_NODES: only visible entries become nodes')
  assert.equal(locked.nodes.some((node) => ids.secret.some((id) => node.id.includes(id))), false, 'CHECK_GRAPH_LOCKED_NO_SECRET_NODE: sensitive entry ids must not appear')
  assert.equal(JSON.stringify(locked).includes('仅测试敏感'), false, 'CHECK_GRAPH_LOCKED_NO_SECRET_TEXT: sensitive titles/notes must not leak')
  assert.equal(branchOf(locked, ids.secId)?.entryCount, 0, 'CHECK_GRAPH_LOCKED_BRANCH_COUNT: locked branch entryCount must be visible-only (0)')
  assert.equal(branchOf(locked, ids.pubId)?.entryCount, 2, 'CHECK_GRAPH_VISIBLE_BRANCH_COUNT: public branch still counts its visible entries')
  assert.equal(branchOf(locked, ids.pubId)?.referenceCount, 0, 'CHECK_GRAPH_LOCKED_REFERENCE_COUNT: hidden references must not be counted')
  assert.equal(branchOf(locked, ids.secId)?.referenceCount, 1, 'CHECK_GRAPH_VISIBLE_REFERENCE_COUNT: visible→branch reference still counted')

  /* ② legacy graph:layout 同样只给布尔与不带数字的提示 */
  const layout = okLayout(r.one)
  assert.equal(layout.hasLockedBranches, true, 'CHECK_GRAPH_LAYOUT_HAS_LOCKED: legacy boolean flag')
  assert.equal(JSON.stringify(layout).includes('仅测试敏感'), false, 'CHECK_GRAPH_LAYOUT_NO_SECRET: legacy layout must not leak sensitive text')
  assert.equal(layout.nodes.some((node) => node.kind === 'entry'), false, 'CHECK_GRAPH_LAYOUT_NODES: legacy layout keeps role/branch structure only')
  assert.ok(/可见内容/.test(layout.message), `CHECK_GRAPH_LAYOUT_VISIBLE_WORDING: ${layout.message}`)
  assert.ok(/解锁/.test(layout.message), `CHECK_GRAPH_LAYOUT_UNLOCK_HINT: ${layout.message}`)
  assert.equal(/\d+\s*(个|条)[^，。]*加密/.test(layout.message), false, `CHECK_GRAPH_LAYOUT_NO_COUNT: ${layout.message}`)
  assert.equal(layout.hasLockedBranches, okLayout(r.two).hasLockedBranches, 'CHECK_GRAPH_LAYOUT_ONE_TWO: boolean identical for 1 and 2 sensitive entries')
  assert.equal(JSON.stringify(r.one.layout), JSON.stringify(r.two.layout), 'CHECK_GRAPH_LAYOUT_ONE_TWO_PAYLOAD: locked legacy payload identical for 1 and 2 sensitive entries')

  /* ③ 解锁恢复精确行为 */
  const unlocked = view(r.unlocked)
  assert.deepEqual(unlocked.counts, { roles: 1, branches: 2, entries: 3, references: 2, visibleOnly: false, hasLocked: false, skippedDeletedReferences: 0 }, `CHECK_GRAPH_UNLOCKED_COUNTS: ${JSON.stringify(unlocked.counts)}`)
  assert.equal(branchOf(unlocked, ids.secId)?.entryCount, 1, 'CHECK_GRAPH_UNLOCKED_BRANCH_COUNT: unlocked restores real branch count')
  assert.equal(unlocked.nodes.some((node) => node.id === `entry:${ids.secret[0]}`), true, 'CHECK_GRAPH_UNLOCKED_NODE: unlocked restores the sensitive entry node')
  assert.equal(okLayout(r.unlocked).hasLockedBranches, false, 'CHECK_GRAPH_UNLOCKED_LAYOUT_FLAG: unlocked has no hidden content flag')
  const reUnlocked = view(r.reUnlocked)
  assert.equal(reUnlocked.counts.entries, 4, 'CHECK_GRAPH_REUNLOCKED_ENTRIES: after unlocking both sensitive entries return')
  assert.equal(reUnlocked.counts.references, 2, 'CHECK_GRAPH_REUNLOCKED_REFERENCES: reference from the second sensitive entry returns')

  console.log('PASS S23B graph lock projection: locked one-vs-two identical; no per-entry sensitive nodes, edges or counts; unlocked restores exact 4 entries')
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
