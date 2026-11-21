import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const electronEnv = { ...process.env }; delete electronEnv.ELECTRON_RUN_AS_NODE
const resultDir = mkdtempSync(join(tmpdir(), 's17-graph-ui-')), resultFile = join(resultDir, 'result.json')
const probe = spawnSync(electron, ['scripts/fixtures/s17-graph-ui-app', '--no-sandbox', `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 60000, env: electronEnv })
assert.equal(probe.status, 0, `CHECK_ELECTRON: ${probe.stderr || probe.stdout}`)
const actual = JSON.parse(readFileSync(resultFile, 'utf8')); rmSync(resultDir, { recursive: true, force: true })
console.log('S17 graph UI probe', actual)
assert.equal(actual.fallback, true, 'CHECK_FALLBACK: forced WebGL-unavailable document must show 2D fallback')
assert.deepEqual({ preserved: actual.rejectedPreserved, retried: actual.retryRecovered }, { preserved: true, retried: true }, 'CHECK_REJECT_RECOVERY: rejected bridge query must preserve last-good graph and remain retryable')
assert.ok(actual.changed > 0, 'CHECK_PIXELS: real Canvas must contain non-background pixels')
assert.equal(actual.centerHitCanvas, true, 'CHECK_CENTER_HIT: node center must hit the Canvas, not its accessible label')
assert.equal(actual.labelClicked, true, 'CHECK_LABEL_CLICK: accessible label click must select its node')
assert.equal(actual.labelDoubleOpened, true, 'CHECK_LABEL_DOUBLE_CLICK: accessible label double click must navigate')
assert.equal(actual.singleSelected, true, 'CHECK_SINGLE_CLICK: single click selects without navigation')
assert.equal(actual.doubleOpened, true, 'CHECK_DOUBLE_CLICK: branch double click must navigate')
assert.deepEqual({ temporary: actual.temporaryExpanded, pin: actual.pinned, unpin: actual.unpinned }, { temporary: true, pin: true, unpin: true }, 'CHECK_EXPANSION_UI: temporary/pin/unpin must reach real IPC queries')
assert.deepEqual({ unlocked: actual.unlockedTitle, locked: actual.lockedAnonymous, leaked: actual.leaked }, { unlocked: true, locked: true, leaked: false }, 'CHECK_LOCK_REFRESH: same selected id must resolve to fresh anonymous payload')
assert.equal(actual.searchSafe, true, `CHECK_SEARCH_RACE: empty/debounced keyboard search failed: ${actual.errors}`)
assert.deepEqual({ filters: actual.filtersApplied, hops: actual.hopsApplied }, { filters: true, hops: true }, 'CHECK_FILTER_UI: parent/reference filters and hops must change real graph queries')
assert.deepEqual({ size: actual.sizeChanged, theme: actual.themeChanged }, { size: true, theme: true }, 'CHECK_STYLE_UI: size and theme controls must repaint real pixels')
assert.equal(actual.panned, true, 'CHECK_PAN: background pointer drag must persist the 2D camera')
assert.equal(actual.zoomed, true, 'CHECK_ZOOM: wheel must update persisted 2D camera')
assert.deepEqual({ overlay: actual.dragMoved, pixels: actual.dragPixelsChanged }, { overlay: true, pixels: true }, 'CHECK_DRAG_UI: Canvas node drag must move both overlay and rendered pixels')
assert.equal(actual.hidpi, true, 'CHECK_HIDPI: backing store must scale above CSS pixels')
assert.equal(actual.appearanceRedraw, true, 'CHECK_APPEARANCE_UI: idle paper switch must repaint real pixels')
assert.equal(actual.edgeReadable, true, 'CHECK_EDGE_UI: edge hit must show labels, note and entry id')
assert.equal(actual.positionWrites, 0, 'CHECK_DRAG_PERSIST: 2D renderer must not write 3D positions')
assert.deepEqual({ raf: actual.activeRaf, observers: actual.observers, listeners: actual.pointerListeners }, { raf: 0, observers: 0, listeners: 0 }, 'CHECK_CLEANUP: repeated mount/unmount leaked resources')
assert.equal(actual.leaked, false, 'CHECK_PRIVACY: locked title leaked to DOM or bridge serialization')
console.log('PASS s17 graph ui Electron probe', actual)
