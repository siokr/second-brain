import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const file = join(root, 'scripts/fixtures/s18-graph-label-scenario.cjs')
const source = readFileSync(file, 'utf8')
const guarded = "hit=await visibleLabelPoint('branch:b1')"
assert.ok(source.includes(guarded))
try {
  writeFileSync(file, source.replace(guarded, "hit=await labelPoint('branch:b1')"))
  const red = spawnSync(process.execPath, ['scripts/verify-s18-label-wait.mjs'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(red.status, 0, 'old null-coordinate behavior must fail')
  assert.match(red.stderr, /AssertionError/, 'behavior assertion must catch old behavior')
} finally { writeFileSync(file, source) }
const green = spawnSync(process.execPath, ['scripts/verify-s18-label-wait.mjs'], { cwd: root, encoding: 'utf8' })
assert.equal(green.status, 0, green.stderr || green.stdout)
console.log('PASS s18 graph label wait mutation: red, restored green')
