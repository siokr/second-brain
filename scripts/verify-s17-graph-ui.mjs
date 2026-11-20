import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const read = path => readFile(path, 'utf8')
const [state, canvas, inspector, panel, ipc] = await Promise.all([
  read('renderer/src/graph/useGraphState.ts'), read('renderer/src/graph/ForceGraph2D.vue'),
  read('renderer/src/graph/GraphInspector.vue'), read('renderer/src/components/GraphPanel.vue'), read('main/ipc/graph.ts')
])
const onlyElectron = process.env.S17_GRAPH_UI_ONLY_ELECTRON === '1'

if (!onlyElectron) {
assert.match(panel, /getContext\('webgl2'\).*getContext\('webgl'\)/s, 'CHECK_FALLBACK: capability must be detected, not inferred')
assert.match(panel, /WebGL 不可用，已降级到 2D/, 'CHECK_FALLBACK: forced unavailable path needs an honest diagnosis')
assert.match(canvas, /<canvas/, 'CHECK_CANVAS: fallback must mount a real 2D canvas')
assert.match(canvas, /getImageData/, 'CHECK_PIXELS: canvas exposes backing pixels to the Electron probe')
assert.match(canvas, /@dblclick="doubleClick"/, 'CHECK_SINGLE_CLICK: navigation is double-click only')
const pointerUp = /function pointerUp[\s\S]*?\n}/.exec(canvas)?.[0] ?? ''
assert.doesNotMatch(pointerUp, /emit\('open-node'/, 'CHECK_SINGLE_CLICK: pointerup must never navigate')
assert.doesNotMatch(canvas, /graphSavePosition|save-position/, 'CHECK_DRAG_PERSIST: 2D drag must not write 3D positions')
assert.match(canvas, /update:camera/, 'CHECK_CAMERA: pan and zoom camera must be owned by UI state')
assert.match(canvas, /cancelAnimationFrame/, 'CHECK_CLEANUP: RAF must be cancelled')
assert.match(canvas, /removeEventListener/, 'CHECK_CLEANUP: global listeners must be removed')
assert.match(state, /readJson.*writeJson/s, 'CHECK_STORAGE: graph preferences must use lib/storage')
assert.doesNotMatch(state, /localStorage/, 'CHECK_STORAGE: direct localStorage access is forbidden')
assert.match(state, /if \(!result\.ok\).*return/s, 'CHECK_LAST_GOOD: failed queries must preserve the last graph')
assert.doesNotMatch(state, /!result\.ok[^}]+nodes\.value\s*=\s*\[\]/s, 'CHECK_LAST_GOOD: failed queries may not clear nodes')
assert.match(state, /if \(!fresh\) selection\.value = null/, 'CHECK_QUERY_LOOP: missing selection must clear')
assert.doesNotMatch(state, /if \(fresh\) selection\.value/, 'CHECK_QUERY_LOOP: equivalent selection must not be reassigned')
assert.match(state, /setTemporary/, 'CHECK_EXPANSION: temporary expansion is required')
assert.match(state, /setPinned\(branchId: string, pinned: boolean\)/, 'CHECK_EXPANSION: pin and unpin are required')
assert.match(ipc, /pinnedBranchIds.*expandedBranchIds/s, 'CHECK_EXPANSION: query must distinguish persisted and temporary expansion')
assert.match(inspector, /const title = computed\(\(\) => node\.value\?\.locked && node\.value\.kind === 'entry' \? '匿名加密条目'/, 'CHECK_PRIVACY: locked labels must be overridden')
assert.match(inspector, /labelOf\(edge\.source\).*labelOf\(edge\.target\)/s, 'CHECK_EDGE_SELECT: inspector must show endpoint labels')
assert.match(panel, /ArrowDown.*ArrowUp.*Enter/s, 'CHECK_SEARCH_KEYS: search results need keyboard selection')
assert.match(panel, /appearanceOptions.*dark.*paper/s, 'CHECK_APPEARANCE: dark and paper canvas modes are required')
}

if (process.env.S17_GRAPH_UI_SKIP_ELECTRON !== '1') {
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const electronEnv = { ...process.env }; delete electronEnv.ELECTRON_RUN_AS_NODE
const resultDir = mkdtempSync(join(tmpdir(), 's17-graph-ui-')), resultFile = join(resultDir, 'result.json')
const probe = spawnSync(electron, ['scripts/fixtures/s17-graph-ui-app', '--no-sandbox', `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 60000, env: electronEnv })
assert.equal(probe.status, 0, `CHECK_ELECTRON: ${probe.stderr || probe.stdout}`)
const actual = JSON.parse(readFileSync(resultFile, 'utf8')); rmSync(resultDir, { recursive: true, force: true })
console.log('S17 graph UI probe', actual)
assert.equal(actual.fallback, true, 'CHECK_FALLBACK: forced WebGL-unavailable document must show 2D fallback')
assert.ok(actual.changed > 0, 'CHECK_PIXELS: real Canvas must contain non-background pixels')
assert.equal(actual.singleSelected, true, 'CHECK_SINGLE_CLICK: single click selects without navigation')
assert.equal(actual.doubleOpened, true, 'CHECK_DOUBLE_CLICK: branch double click must navigate')
assert.deepEqual({ temporary: actual.temporaryExpanded, pin: actual.pinned, unpin: actual.unpinned }, { temporary: true, pin: true, unpin: true }, 'CHECK_EXPANSION_UI: temporary/pin/unpin must reach real IPC queries')
assert.deepEqual({ unlocked: actual.unlockedTitle, locked: actual.lockedAnonymous, leaked: actual.leaked }, { unlocked: true, locked: true, leaked: false }, 'CHECK_LOCK_REFRESH: same selected id must resolve to fresh anonymous payload')
assert.equal(actual.searchSafe, true, `CHECK_SEARCH_RACE: empty/debounced keyboard search failed: ${actual.errors}`)
assert.deepEqual({ filters: actual.filtersApplied, hops: actual.hopsApplied }, { filters: true, hops: true }, 'CHECK_FILTER_UI: parent/reference filters and hops must change real graph queries')
assert.deepEqual({ size: actual.sizeChanged, theme: actual.themeChanged }, { size: true, theme: true }, 'CHECK_STYLE_UI: size and theme controls must repaint real pixels')
assert.equal(actual.panned, true, 'CHECK_PAN: background pointer drag must persist the 2D camera')
assert.equal(actual.zoomed, true, 'CHECK_ZOOM: wheel must update persisted 2D camera')
assert.equal(actual.appearanceRedraw, true, 'CHECK_APPEARANCE_UI: idle paper switch must repaint real pixels')
assert.equal(actual.edgeReadable, true, 'CHECK_EDGE_UI: edge hit must show labels, note and entry id')
assert.equal(actual.positionWrites, 0, 'CHECK_DRAG_PERSIST: 2D renderer must not write 3D positions')
assert.deepEqual({ raf: actual.activeRaf, observers: actual.observers, listeners: actual.pointerListeners }, { raf: 0, observers: 0, listeners: 0 }, 'CHECK_CLEANUP: repeated mount/unmount leaked resources')
assert.equal(actual.leaked, false, 'CHECK_PRIVACY: locked title leaked to DOM or bridge serialization')
console.log('PASS s17 graph ui Electron probe', actual)
}

console.log('PASS s17 graph ui behavioral guards')
