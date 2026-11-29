import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const resultDir = mkdtempSync(join(tmpdir(), 's18-graph-visuals-ui-'))
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const results = []
try {
  for (const renderer of ['2d', '3d', 'structures']) {
    const resultFile = join(resultDir, `${renderer}.json`)
    const probe = spawnSync(electron, ['scripts/fixtures/s18-graph-visuals-ui-electron.cjs', '--no-sandbox', `--renderer=${renderer}`, `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 90000, env })
    assert.equal(probe.status, 0, `CHECK_VISUAL_ELECTRON_${renderer.toUpperCase()}: ${probe.stderr || probe.stdout}`)
    results.push(JSON.parse(readFileSync(resultFile, 'utf8')))
  }
} finally { rmSync(resultDir, { recursive: true, force: true }) }

const signature = value => JSON.stringify(value)
for (const result of results) {
  assert.deepEqual(result.controls, { style: true, contrast: true }, `CHECK_VISUAL_CONTROLS_${result.renderer}`)
  assert.deepEqual(result.final, { mode: result.initial.mode, rendererPreference: result.initial.rendererPreference }, `CHECK_VISUAL_ORTHOGONAL_${result.renderer}`)
  assert.equal(new Set(Object.values(result.styles).map(signature)).size, 3, `CHECK_NODE_STYLES_REAL_OUTPUT_${result.renderer}`)
  assert.notEqual(signature(result.balanced), signature(result.high), `CHECK_CONTRAST_REAL_OUTPUT_${result.renderer}`)
  assert.notEqual(signature(result.selected), signature(result.selectedHome), `CHECK_SELECTION_REAL_OUTPUT_${result.renderer}`)
  assert.equal(result.errors.length, 0, `CHECK_VISUAL_ERRORS_${result.renderer}: ${result.errors}`)
}
const twoD = results.find(result => result.renderer === '2d')
assert.ok(twoD.sizes.compact.changed < twoD.sizes.normal.changed && twoD.sizes.normal.changed < twoD.sizes.large.changed, `CHECK_SIZE_ORDER_2D: ${JSON.stringify(twoD.sizes)}`)
const structures = results.find(result => result.renderer === 'structures')
assert.equal(new Set(structures.styles.shape.shapes).size >= 3, true, `CHECK_STRUCTURE_SHAPES: ${JSON.stringify(structures.styles.shape)}`)
const threeD = results.find(result => result.renderer === '3d')
assert.ok(threeD.webglCaptureBytes > 1000, 'CHECK_WEBGL_CAPTURE: real WebGL output must be captured')
console.log('PASS s18 graph visuals UI Electron probe', results.map(({ renderer, final }) => ({ renderer, final })))
