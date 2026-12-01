import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { CAPTURE_NAMES, publishCaptureSet, sha256, validateCaptureManifest } from './fixtures/s18-capture-utils.mjs'
import { classifyMutationResult, cleanupMutationWorkspace } from './fixtures/s18-evidence-utils.mjs'

const expected = 'EXPECTED_GATE'
for (const result of [
  { status: null, stdout: expected },
  { status: null, signal: 'SIGTERM', stdout: expected },
  { status: null, error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), stdout: expected }
]) {
  const outcome = classifyMutationResult(result, expected)
  assert.equal(outcome.caught, false, `infra result must not count: ${outcome.detail}`)
  assert.equal(outcome.infra, true)
}
assert.equal(classifyMutationResult({ status: 1, stdout: expected }, expected).caught, true)
assert.equal(classifyMutationResult({ status: 0, stdout: expected }, expected).caught, false)

const temp = mkdtempSync(resolve(tmpdir(), 's18-evidence-selftest-'))
try {
  const startedAt = Date.now(), files = CAPTURE_NAMES.map(name => {
    const path = resolve(temp, name), bytes = Buffer.alloc(12_000, name.charCodeAt(0))
    writeFileSync(path, bytes)
    return { name, size: bytes.length, sha256: sha256(path), width: 900, height: 570, layout: { settingsSelected: true, groups: ['scope', 'layout', 'nodes', 'edges', 'canvas', 'maintenance'], keyControlsVisible: true, workbenchWidth: 300, rectContained: true } }
  })
  const valid = { timestamp: Date.now(), files }
  validateCaptureManifest({ manifest: valid, output: temp, startedAt })
  assert.throws(() => validateCaptureManifest({ manifest: { ...valid, timestamp: startedAt - 1 }, output: temp, startedAt }), /FRESH/)
  assert.throws(() => validateCaptureManifest({ manifest: { ...valid, files: files.slice(0, 2) }, output: temp, startedAt }), /MANIFEST_EXACT/)
  assert.throws(() => validateCaptureManifest({ manifest: { ...valid, files: files.map((file, index) => index === 2 ? { ...file, sha256: 'stale' } : file) }, output: temp, startedAt }), /MANIFEST_HASH/)

  const source = resolve(temp, 'source'), destination = resolve(temp, 'destination')
  mkdirSync(source); mkdirSync(destination)
  const originals = new Map()
  for (const [index, name] of CAPTURE_NAMES.entries()) {
    const oldBytes = Buffer.from(`old-${index}`), newBytes = Buffer.from(`new-${index}`)
    writeFileSync(resolve(destination, name), oldBytes); writeFileSync(resolve(source, name), newBytes)
    originals.set(name, oldBytes)
  }
  assert.throws(() => publishCaptureSet({ output: source, destination, fault: (phase, count) => { if (phase === 'published' && count === 1) throw new Error('injected rename failure') } }), /injected rename failure/)
  for (const name of CAPTURE_NAMES) assert.deepEqual(readFileSync(resolve(destination, name)), originals.get(name), `rollback must restore ${name}`)
  assert.equal(readdirSync(destination).some(name => name.startsWith('.s18-capture-')), false, 'transaction staging must be removed')

  const restoreDestination = resolve(temp, 'restore-failure')
  mkdirSync(restoreDestination)
  for (const [index, name] of CAPTURE_NAMES.entries()) writeFileSync(resolve(restoreDestination, name), Buffer.from(`restore-old-${index}`))
  let restoreFailed = false
  const injectedRename = (from, to) => {
    if (from.includes('.s18-capture-backup-') && !restoreFailed) { restoreFailed = true; throw new Error('injected restore rename failure') }
    return renameSync(from, to)
  }
  let restoreError
  try { publishCaptureSet({ output: source, destination: restoreDestination, rename: injectedRename, fault: (phase, count) => { if (phase === 'published' && count === 1) throw new Error('trigger rollback') } }) } catch (error) { restoreError = error }
  assert.match(restoreError?.message ?? '', /ROLLBACK FAIL.*recovery backup=.*stage=/)
  const recoveryBackup = readdirSync(restoreDestination).find(name => name.startsWith('.s18-capture-backup-'))
  assert.ok(recoveryBackup, 'failed rollback must preserve backup directory')
  assert.ok(readdirSync(resolve(restoreDestination, recoveryBackup)).length >= 1, 'unrestored originals must remain in backup')

  const workspace = mkdtempSync(resolve(temp, 'cleanup-worktree-')), calls = []
  writeFileSync(resolve(workspace, 'sentinel'), 'x')
  const fakeRun = (_command, args) => {
    calls.push(args.join(' '))
    if (args[1] === 'remove') return { status: 1, stderr: 'injected remove failure' }
    if (args[1] === 'prune') { assert.equal(existsSync(workspace), false, 'physical directory must be gone before prune'); return { status: 0, stdout: '' } }
    if (args[1] === 'list') return { status: 0, stdout: '' }
    throw new Error(`unexpected command ${args.join(' ')}`)
  }
  assert.deepEqual(cleanupMutationWorkspace({ root: temp, workspace, linked: false, run: fakeRun }), [])
  assert.deepEqual(calls, ['worktree remove --force ' + workspace, 'worktree remove --force ' + workspace, 'worktree prune', 'worktree list --porcelain'])
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
console.log('PASS s18 evidence infrastructure negatives: process infra, stale/partial capture, rollback and recovery preservation, remove-prune cleanup')
