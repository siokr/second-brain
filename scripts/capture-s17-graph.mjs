import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { statSync } from 'node:fs'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/s17-graph-capture.cjs', import.meta.url))
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(electron, [fixture, '--no-sandbox'], { encoding: 'utf8', timeout: 120000, env })
assert.equal(result.status, 0, result.stderr || result.stdout)
for (const name of ['s17-graph-force-paper.png', 's17-graph-force-dark.png', 's17-graph-structures.png']) {
  const path = fileURLToPath(new URL(`../docs/assets/${name}`, import.meta.url)), size = statSync(path).size
  assert.ok(size > 1000 && size < 100_000, `${name} must be a real PNG below 100KB, got ${size}`)
  console.log(`${name}: ${(size / 1024).toFixed(1)}KB`)
}
console.log('PASS s17 graph capture 3/3')
