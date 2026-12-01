import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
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

export function publishCaptureSet({ output, destination }) {
  mkdirSync(destination, { recursive: true })
  for (const name of CAPTURE_NAMES) copyFileSync(resolve(output, name), resolve(destination, name))
}
