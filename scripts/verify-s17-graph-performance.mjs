import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/s17-graph-performance.cjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 's17-graph-performance-')), resultFile = join(dir, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, [fixture, '--no-sandbox', `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 180000, env })
  assert.equal(probe.status, 0, probe.stderr || probe.stdout)
  const actual = JSON.parse(readFileSync(resultFile, 'utf8'))
  assert.equal(actual.results.length, 18, 'must mount 100/500/1000 in 2D, 3D, and four structure renderers')
  for (const row of actual.results) {
    assert.ok(row.readyMs >= 0 && row.readyMs < 8000, `${row.mode}/${row.count} ready ${row.readyMs}ms`)
    assert.ok(row.idleMs >= row.readyMs && row.idleMs < 12000, `${row.mode}/${row.count} idle ${row.idleMs}ms`)
    assert.ok(row.interactionMs >= 0 && row.interactionMs < 500, `${row.mode}/${row.count} interaction ${row.interactionMs}ms`)
    assert.ok(row.frameSamples >= 10 && row.frameAvgMs >= 0 && row.frameAvgMs < 250 && row.frameMaxMs < 1000, `${row.mode}/${row.count} RAF ${row.frameSamples} samples ${row.frameAvgMs}/${row.frameMaxMs}ms`)
    assert.ok(row.memoryBytes >= 0 && row.memoryBytes < 1024 * 1024 * 1024, `${row.mode}/${row.count} renderer memory ${row.memoryBytes}`)
    assert.ok(row.dom > 0 && row.dom < 5000, `${row.mode}/${row.count} DOM ${row.dom}`)
    assert.deepEqual(row.errors, [], `${row.mode}/${row.count} console errors`)
  }
  assert.deepEqual(actual.degradation, { count: 1001, modePreserved: true, labelsReduced: true, prompted: true, rendererDegraded: true }, '1001-node UI must pass degradation to the active renderer without changing mode')
  console.log(JSON.stringify(actual, null, 2))
  console.log('PASS s17 real Electron graph performance 18/18 fixtures')
} finally { rmSync(dir, { recursive: true, force: true }) }
