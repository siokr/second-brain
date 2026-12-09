import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-memory-sort-')), resultFile = join(temporary, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, ['scripts/fixtures/s19-memory-sort-electron.cjs', '--no-sandbox', `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  assert.equal(probe.status, 0, `CHECK_SORT_ELECTRON: ${probe.stderr || probe.stdout}`)
  const result = JSON.parse(readFileSync(resultFile, 'utf8'))
  for (const [name, state] of Object.entries({ wide: result.wide, narrow: result.narrow })) {
    assert.ok(state.contained && state.keyFits && state.directionFits, `CHECK_SORT_${name.toUpperCase()}_FIT: ${JSON.stringify(state)}`)
    assert.ok(state.key.width >= 82 && state.direction.width >= 52, `CHECK_SORT_${name.toUpperCase()}_WIDTH: ${JSON.stringify(state)}`)
    assert.ok(state.key.paddingLeft >= 8 && state.key.paddingRight >= 8 && state.direction.paddingLeft >= 8 && state.direction.paddingRight >= 8, `CHECK_SORT_${name.toUpperCase()}_PADDING: ${JSON.stringify(state)}`)
    assert.ok(state.key.height >= 24 && state.direction.height >= 24, `CHECK_SORT_${name.toUpperCase()}_HIT_AREA: ${JSON.stringify(state)}`)
    assert.notEqual(state.key.borderRadius, '0px', `CHECK_SORT_${name.toUpperCase()}_PRODUCT_STYLE: ${JSON.stringify(state)}`)
  }
  assert.equal(result.keyboardKey, '标题', `CHECK_SORT_KEYBOARD_KEY: ${JSON.stringify(result)}`)
  assert.ok(result.keyboardDirection.focused && result.keyboardDirection.before !== result.keyboardDirection.pressed && /^(↑升序|↓降序)$/.test(result.keyboardDirection.text), `CHECK_SORT_KEYBOARD_DIRECTION: ${JSON.stringify(result.keyboardDirection)}`)
  assert.equal(result.errors.length, 0, `CHECK_SORT_ERRORS: ${JSON.stringify(result.errors)}`)
  console.log('PASS s19 memory sort controls real Electron', JSON.stringify(result, null, 2))
} finally { rmSync(temporary, { recursive: true, force: true }) }
