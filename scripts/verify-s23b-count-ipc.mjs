import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's23b-count-ipc-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env, ELECTRON_USER_DATA: temporary }
delete env.ELECTRON_RUN_AS_NODE
try {
  const run = spawnSync(electron, ['scripts/fixtures/s23b-count-ipc.cjs', '--no-sandbox', `--user-data-dir=${temporary}`, `--result=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(run.status, 0, `Electron IPC fixture failed: ${run.stderr || run.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8'))
  assert.deepEqual(result.unlocked.stats, [{ roleId: result.roleId, branchCount: 2, entryCount: 2, visibleOnly: false }])
  assert.ok(result.unlocked.heat[result.privateBranchId] > 0, 'unlocked branch heat remains available')
  for (const state of [result.one, result.two]) {
    assert.deepEqual(state.stats, [{ roleId: result.roleId, branchCount: 2, entryCount: 1, visibleOnly: true }])
    assert.deepEqual(state.heat, {}, 'locked branch heat must not expose sensitive activity')
  }
  console.log('PASS S23B role stats and branch heat IPC: unlocked 2; locked visible 1 with one/two sensitive entries; heat suppressed')
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
