import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-2d-drag-size-')), resultFile = join(temporary, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, ['scripts/fixtures/s19-2d-drag-size-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(probe.status, 0, `CHECK_2D_DRAG_SIZE_ELECTRON: ${probe.stderr || probe.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8')), [baseline, ...after] = result.measurements
  const equivalentDiameter = measurement => 2 * Math.sqrt(measurement.area / Math.PI)
  for (const measurement of after) {
    assert.ok(measurement.area <= baseline.area * 1.12, `CHECK_2D_DRAG_NO_GROWTH: ${JSON.stringify(result.measurements)}`)
    assert.ok(equivalentDiameter(measurement) - equivalentDiameter(baseline) <= .75, `CHECK_2D_DRAG_STABLE_DIAMETER: ${JSON.stringify({ baseline: equivalentDiameter(baseline), after: after.map(equivalentDiameter), measurements: result.measurements })}`)
  }
  assert.ok(Math.max(...after.map(item => item.area)) - Math.min(...after.map(item => item.area)) <= baseline.area * .12, `CHECK_2D_DRAG_NO_ACCUMULATION: ${JSON.stringify(result.measurements)}`)
  assert.deepEqual({ selected: result.selected, fixed: result.fixed, errors: result.errors }, { selected: true, fixed: 'true', errors: [] }, `CHECK_2D_DRAG_COMPLETED: ${JSON.stringify(result)}`)
  console.log('PASS s19 real 2D drag keeps node body size stable', JSON.stringify(result, null, 2))
} finally { rmSync(temporary, { recursive: true, force: true }) }
