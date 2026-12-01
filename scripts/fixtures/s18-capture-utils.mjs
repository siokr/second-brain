import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'

export const CAPTURE_NAMES = ['s18-graph-workbench-paper.png', 's18-graph-constellation-dark.png', 's18-graph-high-contrast.png']
export const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex')

export function validateCaptureManifest({ manifest, output, startedAt }) {
  assert.deepEqual(manifest.files.map(file => file.name).sort(), [...CAPTURE_NAMES].sort(), 'CHECK_CAPTURE_MANIFEST_EXACT')
  assert.ok(Number.isFinite(manifest.timestamp) && manifest.timestamp >= startedAt, 'CHECK_CAPTURE_MANIFEST_FRESH')
  for (const file of manifest.files) {
    const path = resolve(output, file.name), stat = statSync(path)
    assert.equal(basename(path), file.name, 'CHECK_CAPTURE_NAME')
    assert.ok(stat.mtimeMs >= startedAt - 2000, `CHECK_CAPTURE_FILE_FRESH: ${file.name}`)
    assert.equal(stat.size, file.size, `CHECK_CAPTURE_MANIFEST_SIZE: ${file.name}`)
    assert.equal(sha256(path), file.sha256, `CHECK_CAPTURE_MANIFEST_HASH: ${file.name}`)
    assert.ok(file.size > 10_000 && file.size <= 100_000, `CHECK_CAPTURE_SIZE: ${file.name}`)
    assert.equal(file.width, 900); assert.equal(file.height, 570)
    assert.equal(file.layout.settingsSelected, true, `CHECK_CAPTURE_SETTINGS: ${file.name}`)
    assert.deepEqual(file.layout.groups, ['scope', 'layout', 'nodes', 'edges', 'canvas', 'maintenance'])
    assert.equal(file.layout.keyControlsVisible, true, `CHECK_CAPTURE_CONTROLS: ${file.name}`)
    assert.ok(file.layout.workbenchWidth >= 280 && file.layout.workbenchWidth <= 320, `CHECK_CAPTURE_WORKBENCH_WIDTH: ${file.name}`)
    assert.equal(file.layout.rectContained, true, `CHECK_CAPTURE_WORKBENCH_BOUNDS: ${file.name}`)
  }
}

function syncFile(path) {
  const fd = openSync(path, 'r+')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

export function publishCaptureSet({ output, destination, fault, rename = renameSync, remove = rmSync }) {
  mkdirSync(destination, { recursive: true })
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const stage = resolve(destination, `.s18-capture-stage-${token}`), backup = resolve(destination, `.s18-capture-backup-${token}`)
  const published = [], backedUp = []
  let cleanupAllowed = false
  mkdirSync(stage); mkdirSync(backup)
  try {
    for (const name of CAPTURE_NAMES) {
      const source = resolve(output, name), staged = resolve(stage, name)
      copyFileSync(source, staged); syncFile(staged)
      assert.equal(sha256(staged), sha256(source), `CHECK_CAPTURE_STAGE_HASH: ${name}`)
    }
    fault?.('staged', 0)
    for (const name of CAPTURE_NAMES) {
      const target = resolve(destination, name)
      if (existsSync(target)) { rename(target, resolve(backup, name)); backedUp.push(name) }
    }
    for (const [index, name] of CAPTURE_NAMES.entries()) {
      rename(resolve(stage, name), resolve(destination, name)); published.push(name)
      fault?.('published', index + 1)
    }
    for (const name of CAPTURE_NAMES) assert.equal(sha256(resolve(destination, name)), sha256(resolve(output, name)), `CHECK_CAPTURE_PUBLISH_HASH: ${name}`)
    cleanupAllowed = true
  } catch (error) {
    const rollback = []
    for (const name of published.reverse()) {
      try { remove(resolve(destination, name), { force: true }) } catch (cause) { rollback.push(`remove ${name}: ${cause.message}`) }
    }
    for (const name of backedUp) {
      try { rename(resolve(backup, name), resolve(destination, name)) } catch (cause) { rollback.push(`restore ${name}: ${cause.message}`) }
    }
    if (rollback.length) throw new Error(`${error.message}; ROLLBACK FAIL: ${rollback.join(' | ')}; recovery backup=${backup}; stage=${stage}`, { cause: error })
    cleanupAllowed = true
    throw error
  } finally {
    if (cleanupAllowed) {
      remove(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      remove(backup, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
}
