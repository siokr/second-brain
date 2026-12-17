import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const sourceFile = fileURLToPath(new URL('../main/ipc/data.ts', import.meta.url))
const original = readFileSync(sourceFile, 'utf8')
const cwd = fileURLToPath(new URL('..', import.meta.url))
const verify = () => {
  const compile = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd, encoding: 'utf8', timeout: 120000 })
  if (compile.status !== 0) return compile
  return spawnSync(process.execPath, ['scripts/verify-s23b-count-ipc.mjs'], { cwd, encoding: 'utf8', timeout: 120000 })
}
const mutations = [
  ['role count', 'r.entries.countByRole(role.id, visibleOnly)', 'r.entries.countByRole(role.id)'],
  ['branch heat', 'if (isVaultLocked()) return {}', 'if (false) return {}']
]
try {
  for (const [name, before, after] of mutations) {
    assert.ok(original.includes(before), `${name}: target not found`)
    writeFileSync(sourceFile, original.replace(before, after))
    const run = verify()
    assert.notEqual(run.status, 0, `${name}: old behavior unexpectedly passed`)
    assert.match(run.stderr + run.stdout, /AssertionError|locked branch heat/, `${name}: wrong failure cause`)
    console.log(`PASS mutation ${name}: restored old behavior fails the IPC assertion`)
    writeFileSync(sourceFile, original)
  }
} finally {
  writeFileSync(sourceFile, original)
}
const green = verify()
assert.equal(green.status, 0, `restored code failed: ${green.stderr || green.stdout}`)
console.log('PASS restored code: IPC assertion green')
