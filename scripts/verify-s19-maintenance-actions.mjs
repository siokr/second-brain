import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-maintenance-')), resultFile = join(temporary, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, ['scripts/fixtures/s19-maintenance-actions-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(probe.status, 0, `CHECK_MAINTENANCE_ELECTRON: ${probe.stderr || probe.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8'))
  assert.equal(result.normal.group.display, 'flex', `CHECK_MAINTENANCE_VERTICAL: ${JSON.stringify(result)}`)
  assert.equal(result.normal.group.flexDirection, 'column', `CHECK_MAINTENANCE_VERTICAL: ${JSON.stringify(result)}`)
  assert.equal(result.vertical && result.contained && result.textFits, true, `CHECK_MAINTENANCE_FITS: ${JSON.stringify(result)}`)
  assert.deepEqual(result.labels, ['重新布局', '清除固定位置'], `CHECK_MAINTENANCE_LABELS: ${JSON.stringify(result.labels)}`)
  assert.ok(result.normal.group.borderStyle === 'solid' && result.normal.group.borderWidth > 0, `CHECK_MAINTENANCE_GROUP_BORDER: ${JSON.stringify(result.normal.group)}`)
  assert.ok(result.normal.clear.borderStyle === 'solid' && result.normal.clear.borderWidth > 0 && result.normal.clear.borderColor === result.normal.clear.color, `CHECK_MAINTENANCE_DANGER_BORDER: ${JSON.stringify(result.normal.clear)}`)
  assert.equal(result.normal.relayout.textAlign, 'left', `CHECK_MAINTENANCE_ALIGNMENT: ${JSON.stringify(result.normal.relayout)}`)
  assert.equal(result.hovered, true, 'CHECK_MAINTENANCE_HOVER: real pointer hover must reach the relayout action')
  assert.equal(result.focus.active && (result.focus.outlineStyle !== 'none' && result.focus.outlineWidth > 0 || result.focus.boxShadow !== 'none'), true, `CHECK_MAINTENANCE_FOCUS: ${JSON.stringify(result.focus)}`)
  assert.deepEqual(result.errors, [], `CHECK_MAINTENANCE_ERRORS: ${JSON.stringify(result.errors)}`)
  console.log('PASS s19 maintenance actions real Electron', JSON.stringify(result, null, 2))
} finally { rmSync(temporary, { recursive: true, force: true }) }
