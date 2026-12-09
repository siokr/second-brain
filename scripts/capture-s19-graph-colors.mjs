import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-graph-colors-capture-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const captures = [
  ['3d', join(root, 'docs/assets/s19-graph-colors-3d-dark.png')],
  ['structures', join(root, 'docs/assets/s19-graph-colors-structure-dark.png')]
]

try {
  for (const [renderer, screenshot] of captures) {
    const resultFile = join(temporary, `${renderer}.json`)
    const result = spawnSync(electron, ['scripts/fixtures/s18-graph-visuals-ui-electron.cjs', '--no-sandbox', `--renderer=${renderer}`, `--result-file=${resultFile}`, `--screenshot-file=${screenshot}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
    assert.equal(result.status, 0, `capture ${renderer}: ${result.stderr || result.stdout}`)
    assert.ok(statSync(screenshot).size <= 100 * 1024, `${screenshot} exceeds 100 KB`)
  }
  console.log('PASS s19 graph color captures', captures.map(([renderer, file]) => ({ renderer, file, bytes: statSync(file).size })))
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
