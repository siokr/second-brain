import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-3d-sizes-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

try {
  const probe = spawnSync(electron, ['scripts/fixtures/s19-3d-sizes-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(probe.status, 0, `CHECK_3D_SIZE_ELECTRON: ${probe.stderr || probe.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8'))
  const { compact, normal, large } = result.sizes
  assert.ok(compact.medianArea < normal.medianArea && normal.medianArea < large.medianArea, `CHECK_3D_SIZE_ORDER: ${JSON.stringify(result.sizes)}`)
  assert.ok(normal.medianArea >= compact.medianArea * 1.35 && large.medianArea >= normal.medianArea * 1.35, `CHECK_3D_SIZE_GAPS: ${JSON.stringify(result.sizes)}`)
  assert.ok(normal.medianDiameter - compact.medianDiameter >= 2 && large.medianDiameter - normal.medianDiameter >= 2, `CHECK_3D_SIZE_DIAMETERS: ${JSON.stringify(result.sizes)}`)
  assert.ok(large.medianArea <= 900 && large.medianDiameter <= 24, `CHECK_3D_SMALLER_THAN_LEGACY: ${JSON.stringify(result.sizes)}`)
  /* 使用反馈（2026-12-16 晚）：3D 节点屏幕直径要和 2D 同档（6 / 9 / 13）接近，不再比 2D 大一圈。 */
  assert.ok(normal.medianDiameter <= 12 && large.medianDiameter <= 16, `CHECK_3D_NOT_OVERSIZED: 3D nodes must stay close to the 2D radii: ${JSON.stringify(result.sizes)}`)
  /* 标签是 DOM 文字：必须落在整数像素上，否则半像素坐标会把字画虚（「糊糊的」）。 */
  assert.ok(Array.isArray(result.labelStyles) && result.labelStyles.length === 3 && result.labelStyles.every(style => /^-?\d+px\|-?\d+px$/.test(style)), `CHECK_3D_LABELS_CRISP: 3D labels must land on whole pixels: ${JSON.stringify(result.labelStyles)}`)
  for (const [size, hit] of Object.entries(result.hitBySize)) {
    assert.ok(hit.distance > 500 && hit.cursor18 === 'grab' && hit.moved > 8 && hit.dragFixed === 'true' && hit.cameraStable, `CHECK_3D_HIT_AREA_${size.toUpperCase()}: ${JSON.stringify(hit)}`)
  }
  assert.equal(result.errors.length, 0, `CHECK_3D_SIZE_ERRORS: ${JSON.stringify(result.errors)}`)
  console.log('PASS s19 real 3D node sizes', JSON.stringify(result, null, 2))
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
