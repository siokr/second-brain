import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { statSync } from 'node:fs'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const output = fileURLToPath(new URL('../docs/assets/s19-popover-short-window.png', import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(electron, ['scripts/fixtures/s18-graph-workbench-app', '--no-sandbox', '--renderer=2d', '--width=900', '--height=320', `--screenshot=${output}`], {
  cwd: root, env, encoding: 'utf8', timeout: 90000
})
assert.equal(result.status, 0, result.stderr || result.stdout)
const size = statSync(output).size
assert.ok(size > 0 && size <= 100_000, `screenshot must be 1..100000 bytes, got ${size}`)
console.log(`CAPTURE ${output} ${size} bytes`)
