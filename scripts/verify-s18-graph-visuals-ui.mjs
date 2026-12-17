import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const resultDir = mkdtempSync(join(tmpdir(), 's18-graph-visuals-ui-')), env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const results = []
try {
  for (const renderer of ['2d', '3d', 'structures']) {
    const resultFile = join(resultDir, `${renderer}.json`), probe = spawnSync(electron, ['scripts/fixtures/s18-graph-visuals-ui-electron.cjs', '--no-sandbox', `--renderer=${renderer}`, `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 120000, env })
    assert.equal(probe.status, 0, `CHECK_VISUAL_ELECTRON_${renderer.toUpperCase()}: ${probe.stderr || probe.stdout}`); results.push(JSON.parse(readFileSync(resultFile, 'utf8')))
  }
} finally { rmSync(resultDir, { recursive: true, force: true }) }

const signature = value => value.hash ?? JSON.stringify(value)
const rgb = value => (value?.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
const relativeLightness = value => { const channels = rgb(value); return channels.length === 3 ? channels.reduce((sum, channel) => sum + channel, 0) / (255 * 3) : -1 }
const luminance = value => {
  const channels = Array.isArray(value) ? value : rgb(value)
  const linear = channels.map(channel => { const normalized = channel / 255; return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4 })
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2]
}
const contrastRatio = (foreground, background) => {
  const values = [luminance(foreground), luminance(background)]
  return (Math.max(...values) + .05) / (Math.min(...values) + .05)
}
for (const result of results) {
  assert.deepEqual(result.controls, { style: true, contrast: true }, `CHECK_VISUAL_CONTROLS_${result.renderer}`)
  assert.deepEqual(result.final, { mode: result.initial.mode, rendererPreference: result.initial.rendererPreference }, `CHECK_VISUAL_ORTHOGONAL_${result.renderer}`)
  assert.equal(new Set(Object.values(result.styles).map(signature)).size, 3, `CHECK_NODE_STYLES_REAL_OUTPUT_${result.renderer}: ${JSON.stringify(result.styles)}`)
  assert.notEqual(signature(result.balanced), signature(result.high), `CHECK_CONTRAST_REAL_OUTPUT_${result.renderer}`)
  assert.ok(result.selectedNodeId, `CHECK_SELECTION_TARGET_${result.renderer}`)
  assert.notEqual(signature(result.deselected), signature(result.selected), `CHECK_SELECTION_SAME_NODE_${result.renderer}`)
  assert.equal(result.errors.length, 0, `CHECK_VISUAL_ERRORS_${result.renderer}: ${result.errors}`)
  const { compact, normal, large } = result.sizes, area = value => value.changed ?? value.area
  assert.ok(area(compact) < area(normal) && area(normal) < area(large), `CHECK_SIZE_ORDER_${result.renderer.toUpperCase()}: ${JSON.stringify(result.sizes)}`)
  assert.ok(result.darkAppearance.label && result.paperAppearance.label, `CHECK_LABEL_EVIDENCE_${result.renderer}: ${JSON.stringify({ dark: result.darkAppearance, paper: result.paperAppearance })}`)
  assert.equal(result.darkAppearance.label.canvasAppearance, 'dark', `CHECK_DARK_APPEARANCE_${result.renderer}`)
  assert.equal(result.paperAppearance.label.canvasAppearance, 'paper', `CHECK_PAPER_APPEARANCE_${result.renderer}`)
  assert.ok(relativeLightness(result.darkAppearance.label.color) > .65, `CHECK_DARK_LABEL_CONTRAST_${result.renderer}: ${JSON.stringify(result.darkAppearance.label)}`)
  assert.ok(relativeLightness(result.paperAppearance.label.color) < .35, `CHECK_PAPER_LABEL_CONTRAST_${result.renderer}: ${JSON.stringify(result.paperAppearance.label)}`)
  assert.ok(contrastRatio(result.darkAppearance.label.color, result.darkAppearance.label.background) >= 7, `CHECK_DARK_LABEL_WCAG_${result.renderer}: ${JSON.stringify(result.darkAppearance.label)}`)
  assert.ok(contrastRatio(result.paperAppearance.label.color, result.paperAppearance.label.background) >= 7, `CHECK_PAPER_LABEL_WCAG_${result.renderer}: ${JSON.stringify(result.paperAppearance.label)}`)
  for (const appearance of ['darkAppearance', 'paperAppearance']) {
    const evidence = result[appearance].nodes
    assert.ok(evidence.sampled.length >= 3, `CHECK_NODE_SAMPLE_COUNT_${result.renderer}_${appearance}: ${JSON.stringify(evidence)}`)
    assert.ok(evidence.sampled.every(sample => sample.delta > 55 && contrastRatio(sample.rgb, evidence.background) >= 3), `CHECK_NODE_CANVAS_CONTRAST_${result.renderer}_${appearance}: ${JSON.stringify(evidence)}`)
    assert.ok(new Set(evidence.sampled.map(sample => sample.rgb.join(','))).size >= 2, `CHECK_NODE_SEMANTIC_COLORS_${result.renderer}_${appearance}: ${JSON.stringify(evidence)}`)
  }
  assert.notEqual(result.darkAppearance.label.color, result.paperAppearance.label.color, `CHECK_LABEL_REPAINT_${result.renderer}`)
  assert.notDeepEqual(result.darkAppearance.nodes.sampled.map(sample => sample.rgb), result.paperAppearance.nodes.sampled.map(sample => sample.rgb), `CHECK_NODE_REPAINT_${result.renderer}`)
}
const structures = results.find(result => result.renderer === 'structures')
assert.equal(new Set(structures.styles.shape.shapes).size >= 3, true, `CHECK_STRUCTURE_SHAPES: ${JSON.stringify(structures.styles.shape)}`)
assert.deepEqual({ before: structures.deselected.ringCount, after: structures.selected.ringCount }, { before: 0, after: 1 }, 'CHECK_STRUCTURE_SELECTION_RING: same SVG node must gain one explicit ring')
assert.deepEqual(Object.keys(structures.structureLayouts).sort(), ['dark-mind-map', 'dark-radial', 'dark-tree-horizontal', 'dark-tree-vertical', 'paper-mind-map', 'paper-radial', 'paper-tree-horizontal', 'paper-tree-vertical'], 'CHECK_ALL_STRUCTURE_LAYOUTS_APPEARANCE_MATRIX')
for (const [key, evidence] of Object.entries(structures.structureLayouts)) {
  assert.ok(contrastRatio(evidence.label.color, evidence.label.background) >= 7, `CHECK_STRUCTURE_LABEL_MATRIX_${key}: ${JSON.stringify(evidence.label)}`)
  assert.ok(evidence.nodes.sampled.every(sample => sample.delta > 55 && contrastRatio(sample.rgb, evidence.nodes.background) >= 3), `CHECK_STRUCTURE_NODE_MATRIX_${key}: ${JSON.stringify(evidence.nodes)}`)
}
const threeD = results.find(result => result.renderer === '3d')
assert.ok(threeD.styles.constellation.width > 300 && threeD.styles.constellation.height > 300, `CHECK_WEBGL_CANVAS_CROP: ${JSON.stringify(threeD.styles.constellation)}`)
const styleAreas = Object.values(threeD.styles).map(value => value.changed)
assert.ok(Math.max(...styleAreas) - Math.min(...styleAreas) > 25, `CHECK_3D_STYLE_AREA: ${JSON.stringify(threeD.styles)}`)
const active = resources => Object.fromEntries(Object.entries(resources).filter(([key]) => key !== 'glow').map(([key, value]) => [key, value.active]))
assert.deepEqual(active(threeD.resourcesAfter), active(threeD.resourcesBefore), `CHECK_3D_RESOURCE_CACHE: ${JSON.stringify({ before: threeD.resourcesBefore, after: threeD.resourcesAfter })}`)
assert.deepEqual(active(threeD.resourcesAfter), { geometries: 5, materials: 5, instances: 2 }, `CHECK_3D_RESOURCE_INSTRUMENTATION: ${JSON.stringify(threeD.resourcesAfter)}`)
assert.ok(threeD.growthResources.every(item => JSON.stringify(active(item.resources)) === JSON.stringify(active(threeD.resourcesAfter))), `CHECK_3D_INSTANCE_CAPACITY_ACTIVE: ${JSON.stringify(threeD.growthResources)}`)
assert.ok(threeD.growthResources.every((item, index) => item.resources.instances.created === threeD.resourcesAfter.instances.created + (index + 1) * 2 && item.resources.instances.disposed === threeD.resourcesAfter.instances.disposed + (index + 1) * 2), `CHECK_3D_INSTANCE_CAPACITY_DISPOSE: ${JSON.stringify(threeD.growthResources)}`)
assert.deepEqual(active(threeD.resourcesUnmount), { geometries: 0, materials: 0, instances: 0 }, `CHECK_3D_RESOURCE_CLEANUP: ${JSON.stringify(threeD.resourcesUnmount)}`)
assert.equal(threeD.resourcesUnmount.glow, 'false', `CHECK_3D_GLOW_CLEANUP: ${JSON.stringify(threeD.resourcesUnmount)}`)
assert.notDeepEqual(threeD.balanced.sampled[0].rgb, threeD.balanced.sampled[1].rgb, `CHECK_3D_EDGE_SEMANTICS: ${JSON.stringify(threeD.balanced.sampled)}`)
assert.ok(threeD.balanced.sampled.every(sample => sample.delta > 30) && threeD.high.sampled.every(sample => sample.delta > 30), `CHECK_3D_EDGE_SAMPLES_VISIBLE: ${JSON.stringify({ balanced: threeD.balanced.sampled, high: threeD.high.sampled })}`)
assert.notDeepEqual(threeD.balanced.sampled, threeD.high.sampled, `CHECK_3D_EDGE_CONTRAST: ${JSON.stringify({ balanced: threeD.balanced.sampled, high: threeD.high.sampled })}`)
assert.ok(threeD.selected.changed > threeD.deselected.changed, `CHECK_3D_SELECTION_AREA: ${JSON.stringify({ deselected: threeD.deselected, selected: threeD.selected })}`)
console.log('PASS s18 graph visuals UI Electron probe', JSON.stringify({
  renderers: results.map(result => ({ renderer: result.renderer, sizes: Object.fromEntries(Object.entries(result.sizes).map(([key, value]) => [key, value.changed ?? value.area])), selectedNodeId: result.selectedNodeId })),
  webglEdges: { balanced: threeD.balanced.sampled, high: threeD.high.sampled },
  selectionArea: { deselected: threeD.deselected.changed, selected: threeD.selected.changed },
  webglResources: { before: threeD.resourcesBefore, after: threeD.resourcesAfter, growth: threeD.growthResources, unmount: threeD.resourcesUnmount }
}, null, 2))
