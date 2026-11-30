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
assert.deepEqual({ click: actual.clicked, double: actual.doubleOpened, keyboard: actual.keyboardOpened, a11y: actual.keyboardA11y }, { click: true, double: true, keyboard: true, a11y: true }, 'CHECK_LABEL_INTERACTION: DOM labels and hidden listbox must preserve click, double-click, focus/Enter and active-descendant navigation')
assert.deepEqual(actual.errors, [], 'CHECK_LABEL_ERRORS: label phasing must not raise page errors')
console.log('PASS s18 graph 2D label phases')
