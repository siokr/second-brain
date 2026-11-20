import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const files = {
  state: 'renderer/src/graph/useGraphState.ts',
  canvas: 'renderer/src/graph/ForceGraph2D.vue',
  inspector: 'renderer/src/graph/GraphInspector.vue',
  panel: 'renderer/src/components/GraphPanel.vue'
}

const source = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, path]) => [key, await readFile(path, 'utf8')])))

assert.match(source.canvas, /<canvas/, 'CHECK_CANVAS: graph fallback must render a real Canvas')
assert.match(source.canvas, /devicePixelRatio/, 'CHECK_HIDPI: backing store must respect devicePixelRatio')
assert.match(source.canvas, /ResizeObserver/, 'CHECK_RESIZE: canvas must track its container')
assert.match(source.canvas, /cancelAnimationFrame/, 'CHECK_CLEANUP: pending RAF must be cancelled')
assert.match(source.canvas, /removeEventListener/, 'CHECK_CLEANUP: global listeners must be removed')
assert.match(source.canvas, /getImageData/, 'CHECK_PIXELS: renderer must expose real pixel evidence')
assert.match(source.canvas, /hitEdge/, 'CHECK_EDGE_SELECT: edges must support hit testing')
assert.match(source.canvas, /pointermove/, 'CHECK_DRAG: pointer interaction must be wired')
assert.doesNotMatch(source.canvas, /WebGLRenderingContext|THREE\./, 'CHECK_FALLBACK: 2D path must not depend on WebGL')

assert.match(source.state, /graphQuery/, 'CHECK_DATA: useGraphState must query semantic graph data')
assert.match(source.state, /graphSetExpanded/, 'CHECK_EXPAND: expansion must persist through SQLite IPC')
assert.match(source.state, /graphSavePosition/, 'CHECK_POSITION: pinned positions must persist through SQLite IPC')
assert.match(source.state, /localStorage/, 'CHECK_UI_STATE: renderer-only preferences should persist locally')
assert.doesNotMatch(source.state, /bodyMd|contentCiphertext|encryptedDek/, 'CHECK_PRIVACY: graph UI may not consume entry content')
assert.match(source.inspector, /匿名加密条目/, 'CHECK_PRIVACY: locked entries must be anonymous')
assert.match(source.inspector, /locked\s*&&\s*node\.value\.kind\s*===\s*'entry'\s*\?\s*'匿名加密条目'/, 'CHECK_PRIVACY: locked title must override every supplied label')
assert.match(source.panel, /ForceGraph2D/, 'CHECK_FALLBACK: GraphPanel must always mount the 2D renderer')
assert.match(source.panel, /open-entry/, 'CHECK_OPEN: entry nodes must open entries')
assert.match(source.panel, /show-parent/, 'CHECK_FILTER: parent edge filter is required')
assert.match(source.panel, /show-reference/, 'CHECK_FILTER: reference edge filter is required')

console.log('PASS s17 graph ui')
