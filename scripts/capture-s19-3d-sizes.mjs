import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-3d-size-capture-'))
const resultFile = join(temporary, 'result.json')
const outputDir = join(root, 'docs', 'assets')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

try {
  const capture = spawnSync(electron, ['scripts/fixtures/s19-3d-sizes-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`, `--screenshot-dir=${outputDir}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(capture.status, 0, `capture 3D sizes: ${capture.stderr || capture.stdout}`)
  const files = ['compact', 'normal', 'large'].map(size => join(outputDir, `s19-3d-size-${size}.png`))
  for (const file of files) assert.ok(statSync(file).size <= 100 * 1024, `${file} exceeds 100 KB`)
  console.log('PASS s19 3D size captures', JSON.stringify({ metrics: JSON.parse(readFileSync(resultFile, 'utf8')).sizes, files: files.map(file => ({ file, bytes: statSync(file).size })) }, null, 2))
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
