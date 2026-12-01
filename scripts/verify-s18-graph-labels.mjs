import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const resultDir = mkdtempSync(join(tmpdir(), 's18-graph-labels-'))
const resultFile = join(resultDir, 'result.json')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const probe = spawnSync(electron, ['scripts/fixtures/s18-graph-labels-app', '--no-sandbox', `--result-file=${resultFile}`], { encoding: 'utf8', timeout: 60000, env })
assert.equal(probe.status, 0, `CHECK_LABEL_ELECTRON: ${probe.stderr || probe.stdout}`)
const actual = JSON.parse(readFileSync(resultFile, 'utf8')); rmSync(resultDir, { recursive: true, force: true })
console.log('S18 graph label probe', actual)
assert.equal(actual.timerPhase, 'canvas', 'CHECK_LABEL_TIMER: repeated motion must cancel the prior bounded idle timer')
assert.deepEqual({ phase: actual.movingPhase, labels: actual.movingDom }, { phase: 'canvas', labels: 0 }, 'CHECK_LABEL_WHEEL_PHASE: wheel motion must synchronously use Canvas labels without visible DOM labels')
assert.ok(actual.domReturned && actual.stableDom > 0 && actual.clearedPixels > 0 && actual.clearedLabelInk > 5, `CHECK_LABEL_GHOST: the original Canvas-label region must be repainted to background before interactive DOM labels appear (${JSON.stringify(actual)})`)
assert.deepEqual({ phase: actual.panPhase, labels: actual.panDom }, { phase: 'canvas', labels: 0 }, 'CHECK_LABEL_PAN_PHASE: pointer motion must use Canvas labels without visible DOM labels')
assert.ok(actual.simulation.phase === 'canvas' && actual.simulation.dom === 0 && actual.simulation.frameDelta > 0, `CHECK_LABEL_SIMULATION_PHASE: a real reheated simulation tick must synchronously hide DOM labels (${JSON.stringify(actual.simulation)})`)
assert.ok(actual.dragDuring.phase === 'canvas' && actual.dragDuring.dom === 0 && actual.dragDuring.pixels !== actual.dragBeforePixels && actual.dragAfter.phase === 'dom' && actual.dragAfter.dom > 0 && actual.dragAfter.point && Math.hypot(actual.dragAfter.point.x - actual.dragStart.x, actual.dragAfter.point.y - actual.dragStart.y) > 20, `CHECK_LABEL_NODE_DRAG_PHASE: real Electron node press/move/release must use Canvas labels, move pixels and position, then restore DOM (${JSON.stringify({ dragDuring: actual.dragDuring, dragAfter: actual.dragAfter })})`)
assert.ok(actual.labelWheelDuring.k > actual.labelWheelStart.k && actual.labelWheelDuring.phase === 'canvas' && actual.labelWheelDuring.dom === 0 && actual.labelWheelAfter.phase === 'dom' && actual.labelWheelAfter.dom > 0, `CHECK_LABEL_ROOT_WHEEL: a real wheel over a DOM label must zoom through the graph root, immediately phase to Canvas, and restore DOM (${JSON.stringify({ start: actual.labelWheelStart, during: actual.labelWheelDuring, after: actual.labelWheelAfter })})`)
assert.ok(Math.abs(actual.projection.actual.x - actual.projection.expected.x) < .6 && Math.abs(actual.projection.actual.y - actual.projection.expected.y) < .6 && Math.abs(actual.projection.rectDelta.x - actual.projection.styleDelta.x) < .6 && Math.abs(actual.projection.rectDelta.y - actual.projection.styleDelta.y) < .6 && Math.abs(actual.projection.dpr - 1.75) < .05, `CHECK_LABEL_PROJECTION_TRAILING: immediate resize/DPR and external camera updates must leave the stable DOM label at the final projection (${JSON.stringify(actual.projection)})`)
assert.deepEqual(actual.timerIsolation, { before: 0, during: 0, after: 0 }, 'CHECK_LABEL_TIMER_ISOLATION: an ordinary 180ms wait must not enter the label-idle counter')
assert.ok(actual.cleanupBefore.pending > 0 && actual.cleanupAfter.active === 0 && actual.cleanupAfter.callbacks === actual.cleanupBefore.callbacks && !actual.cleanupAfter.graph && actual.cleanupAfter.labels === 0 && actual.cleanupAfter.errors.length === 0, `CHECK_LABEL_TIMER_CLEANUP: unmount must clear the real pending label idle timer without a late callback (${JSON.stringify({ before: actual.cleanupBefore, after: actual.cleanupAfter })})`)
assert.deepEqual({ click: actual.clicked, double: actual.doubleOpened, keyboard: actual.keyboardOpened, a11y: actual.keyboardA11y }, { click: true, double: true, keyboard: true, a11y: true }, 'CHECK_LABEL_INTERACTION: DOM labels and hidden listbox must preserve click, double-click, focus/Enter and active-descendant navigation')
assert.deepEqual(actual.errors, [], 'CHECK_LABEL_ERRORS: label phasing must not raise page errors')
console.log('PASS s18 graph 2D label phases')
