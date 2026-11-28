import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/s17-graph-performance.cjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 's17-graph-performance-')), resultFile = join(dir, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
try {
  const probe = spawnSync(electron, [fixture, '--no-sandbox', `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 180000, env })
  assert.equal(probe.status, 0, probe.stderr || probe.stdout)
  const actual = JSON.parse(readFileSync(resultFile, 'utf8'))
  assert.equal(actual.results.length, 18, 'must mount 100/500/1000 in 2D, 3D, and four structure renderers')
  for (const row of actual.results) {
    const expectedEdges = row.count - 1 + Math.floor(row.count / 2)
    assert.equal(row.readyNodes, row.count, `CHECK_PERF_NODES: ${row.mode}/${row.count} must render the complete fixture`)
    assert.equal(row.readyEdges, expectedEdges, `CHECK_PERF_EDGES: ${row.mode}/${row.count} must retain the multi-level tree and reference edges`)
    assert.equal(row.invalidEndpoints, 0, `CHECK_PERF_ENDPOINTS: ${row.mode}/${row.count} every edge endpoint must exist`)
    assert.ok(row.maxParentDepth >= 3, `CHECK_PERF_DEPTH: ${row.mode}/${row.count} fixture must contain a multi-level parent tree`)
    assert.ok(row.readyMs >= 0 && row.readyMs < 8000, `${row.mode}/${row.count} ready ${row.readyMs}ms`)
    assert.ok(row.idleMs >= row.readyMs && row.idleMs < 12000, `${row.mode}/${row.count} idle ${row.idleMs}ms`)
    assert.ok(row.interactionChanged && row.interactionMs >= 0 && row.interactionMs < 500 && row.interactionEvidence.source === 'cdp-wheel-to-post-render-paint', `CHECK_PERF_INTERACTION: ${row.mode}/${row.count} one real CDP wheel must change persisted camera or SVG transform through post-render paint (${row.interactionMs}ms ${JSON.stringify(row.interactionEvidence)})`)
    if (row.mode === '2d') assert.ok(row.interactionPixelDelta > 64, `CHECK_PERF_INTERACTION: ${row.mode}/${row.count} CDP wheel must change rendered canvas pixels (${row.interactionPixelDelta})`)
    if (row.mode === '3d') assert.ok(row.interactionEvidence.graphFrameCompleted && row.interactionPixelDelta > 64, `CHECK_PERF_INTERACTION: ${row.mode}/${row.count} CDP wheel must complete a product RAF render and change WebGL pixels (${row.interactionPixelDelta})`)
    if (row.mode === '2d') assert.ok(row.frameSource === 'component-raf-callback' && row.frameSamples > 0 && row.frameP50Ms >= 0 && row.frameP95Ms <= 25 && row.frameMaxMs <= 50, `CHECK_PERF_FRAME: ${row.mode}/${row.count} active component RAF ${row.frameSamples} samples ${row.frameP50Ms}/${row.frameP95Ms}/${row.frameMaxMs}ms`)
    else if (row.mode === '3d') assert.ok(row.frameSource === 'component-raf-callback' && row.frameSamples > 0 && row.frameP50Ms >= 0 && row.frameP95Ms <= 50 && row.frameMaxMs <= 150, `CHECK_PERF_FRAME: ${row.mode}/${row.count} active component RAF ${row.frameSamples} samples ${row.frameP50Ms}/${row.frameP95Ms}/${row.frameMaxMs}ms`)
    else assert.equal(row.frameSource, 'synchronous-svg', `${row.mode} must truthfully report that it has no component RAF loop`)
    assert.ok(row.memoryBytes >= 0 && row.memoryBytes < 1024 * 1024 * 1024, `${row.mode}/${row.count} renderer memory ${row.memoryBytes}`)
    assert.equal(row.memoryScope, 'isolated-renderer-private', `${row.mode}/${row.count} memory must come from an isolated renderer process`)
    assert.ok(row.dom > 0 && row.dom < 5000, `${row.mode}/${row.count} DOM ${row.dom}`)
    if (row.mode === '2d' || row.mode === '3d') assert.ok(row.drawnPixels > 64, `CHECK_PERF_DRAWN: ${row.mode}/${row.count} canvas must contain non-background pixels`)
    else assert.deepEqual([row.svgNodes, row.svgEdges], [row.count, expectedEdges], `CHECK_PERF_DRAWN: ${row.mode}/${row.count} SVG must contain real node and edge DOM`)
    assert.deepEqual(row.errors, [], `${row.mode}/${row.count} console errors`)
  }
  assert.deepEqual(actual.degradation, { count: 1001, modePreserved: true, labelsReduced: true, prompted: true, rendererDegraded: true }, '1001-node UI must pass degradation to the active renderer without changing mode')
  console.log(JSON.stringify(actual, null, 2))
  console.log('PASS s17 real Electron graph performance 18/18 fixtures')
} finally { rmSync(dir, { recursive: true, force: true }) }
