import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const image = fileURLToPath(new URL('../docs/assets/s23b-visible-role-stats.jpg', import.meta.url))
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = spawnSync(electron, ['scripts/fixtures/s23b-role-stats-capture.cjs', '--no-sandbox', `--output=${image}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
assert.equal(run.status, 0, `capture failed: ${run.stderr || run.stdout}`)
assert.ok(statSync(image).size <= 100 * 1024, `screenshot exceeds 100 KB: ${statSync(image).size}`)
console.log(`PASS S23B real Electron screenshot ${image} (${statSync(image).size} bytes)`)
