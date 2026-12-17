import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runLabelScenario = require('./fixtures/s18-graph-label-scenario.cjs')
const stop = new Error('first click reached')
let calls = 0
let clicked = null
try {
  await runLabelScenario({
    js: async () => null,
    wait: async () => {},
    until: async () => true,
    mouse: async () => {},
    click: async (point) => { clicked = point; throw stop },
    drag: async () => {},
    nodePoint: async () => ({ x: 1, y: 1 }),
    labelPoint: async () => (++calls < 3 ? null : { x: 12, y: 34, path: 'auto' }),
    prefs: async () => ({ camera3d: {} }),
    inspectorHas: async () => true,
    farRect: { x: 0, y: 0, width: 100, height: 100 }
  })
  assert.fail('first click must be reached')
} catch (error) {
  if (error !== stop) throw error
}
assert.equal(calls, 3, 'transient missing label must be retried')
assert.deepEqual(clicked, { x: 12, y: 34, path: 'auto' })
console.log('PASS s18 graph label waits for a real hit point')
