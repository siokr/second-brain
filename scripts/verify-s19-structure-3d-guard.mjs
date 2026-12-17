import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-structure-3d-')), resultFile = join(temporary, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, ['scripts/fixtures/s19-structure-3d-guard-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(probe.status, 0, `CHECK_STRUCTURE_3D_ELECTRON: ${probe.stderr || probe.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8'))
  assert.equal(result.results.length, 4, 'CHECK_STRUCTURE_3D_ALL_LAYOUTS')
  for (const item of result.results) {
    assert.deepEqual({ structure: item.structure, rendererText: item.rendererText, storedMode: item.storedMode, storedRenderer: item.storedRenderer }, { structure: true, rendererText: '自动', storedMode: item.value, storedRenderer: 'auto' }, `CHECK_STRUCTURE_3D_RESET_${item.value}: ${JSON.stringify(item)}`)
    assert.deepEqual(item.disabled, { disabled: true, ariaDisabled: 'true', hint: '仅力导向', inert: true }, `CHECK_STRUCTURE_3D_DISABLED_${item.value}: ${JSON.stringify(item)}`)
    assert.deepEqual(item.forceReturn, { rendererText: '自动', storedMode: 'force', storedRenderer: 'auto', real3d: true }, `CHECK_FORCE_3D_AVAILABLE_${item.value}: ${JSON.stringify(item)}`)
  }
  assert.deepEqual(result.final, { layout: '纵向树', renderer: '自动', structure: true, popover: true }, `CHECK_STRUCTURE_3D_CAPTURE_STATE: ${JSON.stringify(result.final)}`)
  assert.deepEqual(result.errors, [], `CHECK_STRUCTURE_3D_ERRORS: ${JSON.stringify(result.errors)}`)
  console.log('PASS s19 structure layouts guard 3D renderer', JSON.stringify(result, null, 2))
} finally { rmSync(temporary, { recursive: true, force: true }) }
