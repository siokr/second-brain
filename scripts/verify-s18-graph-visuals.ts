import assert from 'node:assert/strict'
import {
  graphPalette,
  graphNodeColorCss,
  nodeHitRadiusPx,
  nodeRadiusPx,
  normalizeGraphUiPreferences,
  normalizeGraphVisuals
} from '../renderer/src/graph/graphVisuals'

const branchNode = { id: 'branch:b1', sourceId: 'b1', kind: 'branch', label: '分支', roleId: 'r1', locked: false, referenceCount: 0, parentId: null, security: 'public', entryCount: 0, sort: 0 } as const
assert.notEqual(graphNodeColorCss(branchNode, 'role', 'dark', '#050505'), '#050505')
assert.notEqual(graphNodeColorCss(branchNode, 'kind', 'dark'), graphNodeColorCss(branchNode, 'kind', 'paper'))
assert.equal(graphPalette('dark', 'balanced').label, '#e8edf5')

assert.deepEqual(normalizeGraphVisuals({}), {
  nodeStyle: 'constellation',
  contrast: 'balanced',
  nodeSize: 'normal'
})

assert.deepEqual(normalizeGraphVisuals({
  nodeStyle: 'unknown',
  contrast: 'strong',
  nodeSize: 'huge'
}), {
  nodeStyle: 'constellation',
  contrast: 'balanced',
  nodeSize: 'normal'
})

assert.deepEqual(
  (['compact', 'normal', 'large'] as const).map((size) => nodeRadiusPx(size)),
  [3, 4.5, 6.5]
)
assert.ok(nodeRadiusPx('compact') < nodeRadiusPx('normal'))
assert.ok(nodeRadiusPx('normal') < nodeRadiusPx('large'))
assert.deepEqual(
  (['compact', 'normal', 'large'] as const).map((size) => nodeHitRadiusPx(size)),
  [20, 20, 20]
)

for (const appearance of ['paper', 'dark'] as const) {
  for (const contrast of ['balanced', 'high'] as const) {
    const palette = graphPalette(appearance, contrast)
    assert.ok(palette.canvas)
    assert.ok(palette.parentEdge)
    assert.ok(palette.referenceEdge)
    assert.ok(palette.selectionRing)
  }
}
assert.notEqual(graphPalette('dark', 'balanced').parentEdge, graphPalette('dark', 'high').parentEdge)
assert.notEqual(graphPalette('dark', 'balanced').referenceEdge, graphPalette('dark', 'high').referenceEdge)

const migrated = normalizeGraphUiPreferences({})
assert.deepEqual(migrated, {
  scope: 'current', query: '', hops: 0, showParentEdges: true, showReferenceEdges: true,
  nodeSize: 'normal', nodeStyle: 'constellation', contrast: 'balanced', workbenchTab: 'details',
  theme: 'role', rendererPreference: 'auto', camera: { x: 0, y: 0, k: 1 },
  camera3d: { yaw: 0, pitch: 0, distance: 180, targetX: 0, targetY: 0, targetZ: 0 },
  appearance: 'dark', mode: 'force'
})

const invalid = normalizeGraphUiPreferences({
  scope: 'nearby', query: 'must clear', hops: 3,
  showParentEdges: 'false', showReferenceEdges: 0,
  nodeSize: 'huge', nodeStyle: 'glow', contrast: 'strong', workbenchTab: 'search',
  theme: 'color', rendererPreference: 'webgl', appearance: 'sepia', mode: 'grid',
  camera: { x: 1, y: 2, k: Number.NaN },
  camera3d: { yaw: 1, pitch: 2, distance: Number.NaN, targetX: 3, targetY: 4, targetZ: 5 }
})
assert.deepEqual(invalid, migrated)

const valid = normalizeGraphUiPreferences({
  scope: 'all', query: 'still clears', hops: 2,
  showParentEdges: false, showReferenceEdges: false,
  nodeSize: 'large', nodeStyle: 'shape', contrast: 'high', workbenchTab: 'settings',
  theme: 'kind', rendererPreference: '3d', appearance: 'paper', mode: 'radial',
  camera: { x: 12, y: -8, k: 20 },
  camera3d: { yaw: .5, pitch: -20, distance: 2_000, targetX: 3, targetY: 4, targetZ: 5 }
})
assert.deepEqual(valid, {
  scope: 'all', query: '', hops: 2,
  showParentEdges: false, showReferenceEdges: false,
  nodeSize: 'large', nodeStyle: 'shape', contrast: 'high', workbenchTab: 'settings',
  theme: 'kind', rendererPreference: '3d', appearance: 'paper', mode: 'radial',
  camera: { x: 12, y: -8, k: 4 },
  camera3d: { yaw: .5, pitch: -1.45, distance: 900, targetX: 3, targetY: 4, targetZ: 5 }
})

const firstDefaults = normalizeGraphUiPreferences({})
firstDefaults.camera.x = 99
firstDefaults.camera3d.targetX = 99
assert.deepEqual(normalizeGraphUiPreferences({}).camera, { x: 0, y: 0, k: 1 })
assert.deepEqual(normalizeGraphUiPreferences({}).camera3d, { yaw: 0, pitch: 0, distance: 180, targetX: 0, targetY: 0, targetZ: 0 })

const originalParentEdge = graphPalette('paper', 'balanced').parentEdge
try {
  (graphPalette('paper', 'balanced') as { parentEdge: string }).parentEdge = '#polluted'
} catch {
  // Frozen palettes may reject mutation in strict mode.
}
assert.equal(graphPalette('paper', 'balanced').parentEdge, originalParentEdge)

console.log('S18 graph visual preferences verification passed.')
