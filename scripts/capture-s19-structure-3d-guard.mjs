import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-structure-3d-capture-')), resultFile = join(temporary, 'result.json')
const screenshotFile = join(root, 'docs', 'assets', 's19-structure-3d-disabled.png')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const capture = spawnSync(electron, ['scripts/fixtures/s19-structure-3d-guard-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`, `--screenshot-file=${screenshotFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(capture.status, 0, capture.stderr || capture.stdout)
  assert.ok(statSync(screenshotFile).size <= 100 * 1024, 'screenshot exceeds 100 KB')
  console.log('PASS s19 structure 3D guard capture', { screenshotFile, bytes: statSync(screenshotFile).size })
} finally { rmSync(temporary, { recursive: true, force: true }) }
