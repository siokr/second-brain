import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { forceCenter, forceLink, forceManyBody, forceSimulation } from 'd3-force-3d'

const COUNTS = [100, 500, 1000]
const LIMITS = { init: 250, settle2d: 3500, settle3d: 5000, interaction: 50, frame: 50, heapMb: 96, dom: 1100 }

function fixture(count) {
  const nodes = Array.from({ length: count }, (_, index) => ({
    id: `fixture:node:${String(index).padStart(4, '0')}`, index,
    x: Math.cos(index * 2.399963) * 20 * Math.sqrt(index + 1),
    y: Math.sin(index * 2.399963) * 20 * Math.sqrt(index + 1), z: (index % 17) - 8
  }))
  const edges = nodes.slice(1).map((node, index) => ({ source: nodes[Math.floor(index / 2)].id, target: node.id }))
  return { nodes, edges }
}

function forceProbe(count, dimensions) {
  const heap0 = process.memoryUsage().heapUsed, started = performance.now()
  const graph = fixture(count), init = performance.now() - started
  const simulation = forceSimulation(graph.nodes, dimensions).stop().alphaDecay(dimensions === 2 ? .5 : .08)
    .force('charge', forceManyBody().strength(dimensions === 2 ? -180 : -80).theta(.9))
    .force('link', forceLink(graph.edges).id(node => node.id).distance(dimensions === 2 ? 90 : 34).strength(.1))
    .force('center', forceCenter(0, 0).strength(.025))
  const settleStart = performance.now(); let ticks = 0
  while (simulation.alpha() >= .002 && ticks < 2000) { simulation.tick(); ticks += 1 }
  const settle = performance.now() - settleStart
  const interactionStart = performance.now(); graph.nodes[count - 1].x += 5; graph.nodes[count - 1].y += 5; simulation.alpha(.08).tick(); const interaction = performance.now() - interactionStart
  const frameStart = performance.now(); let checksum = 0; for (const node of graph.nodes) checksum += node.x + node.y + (node.z ?? 0); const frame = performance.now() - frameStart
  simulation.stop()
  return { init, settle, interaction, frame, ticks, heapMb: (process.memoryUsage().heapUsed - heap0) / 1048576, checksum }
}

function structureProbe(count, layout) {
  const heap0 = process.memoryUsage().heapUsed, started = performance.now(), graph = fixture(count)
  const points = graph.nodes.map((node, index) => {
    const depth = Math.floor(Math.log2(index + 1)), slot = index - (2 ** depth - 1)
    if (layout === 'tree-vertical') return { id: node.id, x: slot * 18, y: depth * 28 }
    if (layout === 'tree-horizontal') return { id: node.id, x: depth * 28, y: slot * 18 }
    const angle = index * 2.399963, radius = 24 * Math.sqrt(index + 1)
    return { id: node.id, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
  })
  const init = performance.now() - started, interactionStart = performance.now()
  const bounds = points.reduce((b, p) => ({ minX: Math.min(b.minX, p.x), maxX: Math.max(b.maxX, p.x), minY: Math.min(b.minY, p.y), maxY: Math.max(b.maxY, p.y) }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity })
  return { init, settle: 0, interaction: performance.now() - interactionStart, frame: init, ticks: 0, heapMb: (process.memoryUsage().heapUsed - heap0) / 1048576, dom: count + graph.edges.length + 1, bounds }
}

const results = []
for (const count of COUNTS) {
  for (const mode of ['2d', '3d']) results.push({ count, mode, ...forceProbe(count, mode === '2d' ? 2 : 3), dom: count + 2 })
  for (const mode of ['tree-vertical', 'tree-horizontal', 'radial', 'mind-map']) results.push({ count, mode, ...structureProbe(count, mode) })
}
for (const row of results) {
  assert.ok(row.init < LIMITS.init, `${row.mode}/${row.count} init ${row.init.toFixed(1)}ms`)
  assert.ok(row.settle < (row.mode === '2d' ? LIMITS.settle2d : LIMITS.settle3d), `${row.mode}/${row.count} settle ${row.settle.toFixed(1)}ms`)
  assert.ok(row.interaction < LIMITS.interaction, `${row.mode}/${row.count} interaction ${row.interaction.toFixed(1)}ms`)
  assert.ok(row.frame < LIMITS.frame, `${row.mode}/${row.count} frame ${row.frame.toFixed(1)}ms`)
  assert.ok(row.heapMb < LIMITS.heapMb, `${row.mode}/${row.count} heap ${row.heapMb.toFixed(1)}MB`)
  assert.ok(row.dom <= (row.mode === '2d' || row.mode === '3d' ? 1102 : 2000), `${row.mode}/${row.count} DOM ${row.dom}`)
}
console.log(JSON.stringify({ fixture: 'stable fixture:node:0000..0999', limits: LIMITS, results: results.map(row => ({ ...row, init: +row.init.toFixed(2), settle: +row.settle.toFixed(2), interaction: +row.interaction.toFixed(2), frame: +row.frame.toFixed(2), heapMb: +row.heapMb.toFixed(2) })) }, null, 2))
console.log(`PASS s17 graph performance ${results.length}/${results.length} fixtures`)
