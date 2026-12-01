import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = resolve(root, 'docs/assets')
mkdirSync(output, { recursive: true })
const electron = resolve(root, 'node_modules/electron/dist/electron.exe')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(electron, ['scripts/fixtures/s18-graph-capture-app', '--no-sandbox', `--output=${output}`], {
  cwd: root, env, encoding: 'utf8', timeout: 120000
})
process.stdout.write(result.stdout ?? '')
process.stderr.write(result.stderr ?? '')
assert.equal(result.status, 0, 'CHECK_S18_CAPTURE: real Electron capture must exit cleanly')
for (const name of ['s18-graph-workbench-paper.png', 's18-graph-constellation-dark.png', 's18-graph-high-contrast.png']) {
  const size = statSync(resolve(output, name)).size
  assert.ok(size > 10_000 && size <= 100_000, `CHECK_S18_CAPTURE_SIZE: ${name} is ${size} bytes`)
  console.log(`CAPTURE ${name} ${size} bytes`)
}
