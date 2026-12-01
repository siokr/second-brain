import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { CAPTURE_NAMES, sha256, validateCaptureManifest } from './fixtures/s18-capture-utils.mjs'
import { classifyMutationResult } from './fixtures/s18-evidence-utils.mjs'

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
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
console.log('PASS s18 evidence infrastructure negatives: null/signal/ETIMEDOUT, stale asset, partial capture')
