import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
function runUi(cwd, renderer = '2d') {
  rmSync(join(cwd, 'out'), { recursive: true, force: true })
  const build = spawnSync('npm', ['run', 'build'], { cwd, encoding: 'utf8', shell: true })
  if (build.status !== 0) return build
  return spawnSync(process.execPath, ['scripts/verify-s17-graph-ui.mjs', '--renderer', renderer], { cwd, encoding: 'utf8', env: { ...process.env, S17_GRAPH_UI_ONLY_ELECTRON: '1' } })
}
const uiMutations = [
  { name: 'locked-banner-hidden-ui', file: 'renderer/src/components/GraphPanel.vue', from: '<p v-if="state.counts.value.hasLocked" class="banner warn">', to: '<p v-if="false" class="banner warn">', expected: 'CHECK_LOCK_REFRESH' },
  { name: 'appearance-idle-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "props.appearance === 'paper' ? '#f4f0e6' : (getComputedStyle(el).getPropertyValue('--bg') || '#111318')", to: "getComputedStyle(el).getPropertyValue('--bg') || '#111318'", expected: 'CHECK_APPEARANCE_UI' },
  { name: 'cleanup-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "window.removeEventListener('pointerup', pointerUp)", to: 'void pointerUp', expected: 'CHECK_CLEANUP' },
  { name: 'single-open-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'action.point.fixed = action.moved', to: "action.point.fixed = action.moved; if (!action.moved) emit('open-node', action.point)", expected: 'CHECK_ELECTRON' },
  { name: 'reject-clears-ui', file: 'renderer/src/graph/useGraphState.ts', from: "if (serial === request) error.value = '关系图暂时无法刷新，请重试。'", to: "if (serial === request) { nodes.value = []; error.value = '关系图暂时无法刷新，请重试。' }", expected: 'CHECK_REJECT_RECOVERY' },
  { name: 'pin-reject-ui', file: 'renderer/src/graph/useGraphState.ts', from: "if (serial === pinRequests.get(token) && scope === scopeKey.value) error.value = '固定展开设置失败，请重试。'", to: "if (serial === pinRequests.get(token) && scope === scopeKey.value) error.value = ''", expected: 'CHECK_PIN_REJECT' },
  { name: 'large-a11y-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "else if (event.key === 'End') activeIndex.value = points.length - 1", to: "else if (event.key === 'End') activeIndex.value = 0", expected: 'CHECK_LARGE_A11Y' },
  { name: 'overlay-progressive-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "points.filter(point => !props.degraded && (points.length <= 24 || transform.k > 1.25) || props.selection?.kind === 'node' && props.selection.id === point.id).map", to: 'points.map', expected: 'CHECK_OVERLAY_THROTTLE' },
  { name: 'simulation-settle-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'theta(.9)', to: 'theta(.00001)', expected: 'CHECK_LARGE_PERF' },
  { name: 'large-timing-starts-after-refresh-ui', file: 'scripts/fixtures/s17-graph-ui-electron.cjs', from: "window.__largeCount=1000;const largeRafStart=window.__rafCalls;started=performance.now();[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新').click();", to: "window.__largeCount=1000;[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新').click();const largeRafStart=window.__rafCalls;started=performance.now();", expected: 'CHECK_TIMING_BOUNDARY' },
  { name: 'large-timing-includes-label-timeout-ui', file: 'scripts/fixtures/s17-graph-ui-electron.cjs', from: 'largeElapsed,largeFunctionalElapsed', to: 'largeElapsed:largeFunctionalElapsed,largeFunctionalElapsed', expected: 'CHECK_TIMING_BOUNDARY' },
  { name: 'zoom-disabled-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'transform.k = Math.max(.25, Math.min(4, transform.k * factor))', to: 'transform.k = Math.max(.25, Math.min(4, transform.k + factor * 0))', expected: 'CHECK_ZOOM' },
  { name: 'unpin-disabled-ui', file: 'renderer/src/graph/GraphInspector.vue', from: "emit('pin', node.sourceId, !pinned)", to: "emit('pin', node.sourceId, true)", expected: 'CHECK_EXPANSION_UI' },
  { name: 'size-theme-idle-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "watch(() => [props.nodeSize, props.theme], draw, { flush: 'post' })", to: '', expected: 'CHECK_STYLE_UI' },
  { name: 'edge-hit-disabled-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'return best?.edge', to: 'return undefined', expected: 'CHECK_EDGE_UI' },
  { name: 'pan-disabled-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'else { transform.x += dx; transform.y += dy }', to: 'else { transform.x += dx * 0; transform.y += dy * 0 }', expected: 'CHECK_PAN' },
  { name: 'drag-disabled-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "action = { mode: point ? 'node' : 'pan', point, x: event.clientX, y: event.clientY, moved: false }", to: "action = point ? null : { mode: 'pan', point, x: event.clientX, y: event.clientY, moved: false }", expected: 'CHECK_DRAG_UI' },
  { name: 'center-covered-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'transform:translate(-50%,-190%)', to: 'transform:translate(-50%,-50%)', expected: 'CHECK_CENTER_HIT' },
  { name: 'filter-disabled-ui', file: 'renderer/src/components/GraphPanel.vue', from: 'data-test="show-parent" type="checkbox"', to: 'data-test="show-parent" type="checkbox" disabled', expected: 'CHECK_FILTER_UI' },
  { name: 'hops-disabled-ui', file: 'renderer/src/components/GraphPanel.vue', from: 'state.ui.value.hops = Number($event) as 0 | 1 | 2', to: 'state.ui.value.hops = 0', expected: 'CHECK_FILTER_UI' },
  { name: 'hidpi-disabled-ui', file: 'renderer/src/graph/ForceGraph2D.vue', from: "window.addEventListener('resize', resize)", to: 'void resize', expected: 'CHECK_DPR_CHANGE' },
  { name: '3d-auto-pin-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: "emit('position', action.point.id, { x: hit.x, y: hit.y, z: hit.z })", to: "emit('position', action.point.id, { x: hit.x, y: hit.y, z: hit.z }); void window.bridge.graphSavePosition({ scopeKey: 'all', layoutKey: 'force-3d', nodeId: action.point.id, x: hit.x, y: hit.y, z: hit.z, fixed: true })", expected: 'CHECK_3D_DRAG' },
  { name: '3d-relayout-clears-pin-ui', renderer: '3d', file: 'renderer/src/graph/useGraphState.ts', from: 'async function relayout(): Promise<void> { await load(); layoutVersion.value += 1 }', to: 'async function relayout(): Promise<void> { await load(); positions.value = new Map(); layoutVersion.value += 1 }', expected: 'CHECK_3D_PIN' },
  { name: '3d-simulation-never-idles-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: 'if (alpha >= .002 || action || dirty) frame = requestAnimationFrame(tick)', to: 'if (alpha >= -1 || action || dirty) frame = requestAnimationFrame(tick)', expected: 'CHECK_3D_IDLE' },
  { name: '3d-context-fallback-disabled-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: "emit('unavailable', 'WebGL 上下文已丢失，已降级到 2D')", to: 'void event', expected: 'CHECK_3D_CONTEXT_LOSS' },
  { name: '3d-context-dispose-leak-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: 'renderer?.forceContextLoss()', to: 'void renderer', expected: 'CHECK_3D_CLEANUP' },
  { name: '3d-large-a11y-ui', renderer: '3d', file: 'renderer/src/graph/useGraphA11y.ts', from: "else if (event.key === 'End') activeIndex.value = points.length - 1", to: "else if (event.key === 'End') activeIndex.value = 0", expected: 'CHECK_3D_A11Y' },
  { name: '3d-camera-storage-ui', renderer: '3d', file: 'renderer/src/components/GraphPanel.vue', from: '@update:camera="state.ui.value.camera3d=$event"', to: '@update:camera="void $event"', expected: 'CHECK_3D_CAMERA' },
  { name: '3d-render-noop-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: 'renderer.render(scene, camera)', to: "renderer.setClearColor('#111318'); renderer.clear()", expected: 'CHECK_WEBGL_PIXELS' },
  { name: '2d-consumes-3d-pins-ui', renderer: '3d', file: 'renderer/src/components/GraphPanel.vue', from: '<ForceGraph2D v-else :nodes="state.nodes.value"', to: '<ForceGraph2D v-else :nodes="state.nodes.value.filter(node => !state.positions.value.has(node.id))"', expected: 'CHECK_2D_PIN_ISOLATION' },
  { name: '3d-position-scope-race-ui', renderer: '3d', file: 'renderer/src/graph/useGraphState.ts', from: 'if (!mounted || serial !== clearRequest || scope !== scopeKey.value) return false', to: 'if (!mounted || serial !== clearRequest) return false', expected: 'CHECK_3D_POSITION_RACE' },
  { name: '3d-aria-selection-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: ':aria-selected="selection?.kind === \'node\' && selection.id === point.id"', to: ':aria-selected="false"', expected: 'CHECK_3D_ARIA_SYNC' },
  { name: '3d-edge-update-ui', renderer: '3d', file: 'renderer/src/graph/ForceGraph3D.vue', from: 'watch(() => props.edges, rebuildEdges, { deep: false })', to: 'void rebuildEdges', expected: 'CHECK_3D_EDGE_UPDATE' },
  { name: '3d-camera-validation-ui', renderer: '3d', file: 'renderer/src/graph/useGraphState.ts', from: 'pitch: Math.max(-1.45, Math.min(1.45, raw.camera3d.pitch))', to: 'pitch: raw.camera3d.pitch', expected: 'CHECK_3D_CAMERA_VALIDATION' },
  { name: '3d-position-queue-ui', renderer: '3d', file: 'renderer/src/graph/useGraphState.ts', from: 'const previous = positionQueues.get(scope) ?? Promise.resolve()', to: 'const previous = Promise.resolve(); if (true) return task()', expected: 'CHECK_3D_POSITION_QUEUE' }
  ,{ name: 'threshold-auto-switch-ui', file: 'renderer/src/components/GraphPanel.vue', from: 'const degraded = computed(() => state.nodes.value.length > GRAPH_DEGRADE_THRESHOLD)', to: "const degraded = computed(() => { if (state.nodes.value.length > GRAPH_DEGRADE_THRESHOLD) state.ui.value.mode = 'tree-vertical'; return state.nodes.value.length > GRAPH_DEGRADE_THRESHOLD })", expected: 'CHECK_NO_AUTO_MODE' }
]
const mutationFilter = new Set((process.env.S17_MUTATION_FILTER ?? '').split(',').filter(Boolean))
const activeMutations = mutationFilter.size ? uiMutations.filter(item => mutationFilter.has(item.name)) : uiMutations
const workspace = mkdtempSync(join(tmpdir(), 's17-graph-ui-mutate-'))
let linked = false, uiCaught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of ['renderer/src/graph/graphThreeRing.ts', 'renderer/src/graph/graphThreeEdges.ts', 'renderer/src/graph/graphThreeVisuals.ts', 'scripts/verify-s12.ts', 'scripts/verify-s17-graph-model.ts', 'scripts/verify-s17-structure-layouts.ts', 'tsconfig.verify.json', 'main/graph/view-model.ts', 'main/graph/index.ts', 'main/repos/entry-batch.ts', 'main/repos/entries.ts', 'shared/ipc.ts', 'scripts/verify-s17-graph-ui.mjs', 'scripts/fixtures/s17-graph-ui-electron.cjs', 'scripts/fixtures/s17-graph-ui-electron-3d.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/fixtures/s17-graph-ui-app/package.json', 'renderer/src/d3-force-3d.d.ts', 'renderer/src/graph/ForceGraph2D.vue', 'renderer/src/graph/ForceGraph3D.vue', 'renderer/src/graph/GraphInspector.vue', 'renderer/src/graph/useGraphA11y.ts', 'renderer/src/graph/useGraphState.ts', 'renderer/src/graph/types.ts', 'renderer/src/components/GraphPanel.vue', 'main/ipc/graph.ts', 'shared/graph-ipc.ts']) {
    const target = resolve(workspace, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  for (const mutation of activeMutations) {
    const path = resolve(workspace, mutation.file), original = readFileSync(path, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing UI mutation point: ${mutation.name}`)
    writeFileSync(path, original.replace(mutation.from, mutation.to), 'utf8')
    const result = runUi(workspace, mutation.renderer), output = `${result.stdout}${result.stderr}`
    const detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → real Electron ${mutation.expected}`)
    if (detected) uiCaught += 1
    else console.log(output.slice(-1200))
    writeFileSync(path, original, 'utf8')
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
if (uiCaught !== activeMutations.length) process.exitCode = 1
else console.log(`PASS s17 graph ui mutations ${uiCaught}/${activeMutations.length} real UI`)
