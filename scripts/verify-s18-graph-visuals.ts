import assert from 'node:assert/strict'
import {
  graphPalette,
  nodeHitRadiusPx,
  nodeRadiusPx,
  normalizeGraphVisuals
} from '../renderer/src/graph/graphVisuals'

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

console.log('S18 graph visual preferences verification passed.')
