import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * 使用反馈的图形三件事（真 Electron）：
 *  1. 2D 力导向拖动节点松手后，其他节点一动不动（不再整图重新热开）。
 *  2. 3D 深色画布上选中节点的标签：底仍是暗的、字仍是亮的，对比度够（不能再借应用面板的亮底）。
 *  3. 3D 三种节点外观下选中都有同一个选中环（不只是「稍微放大」）。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's19-graph-feedback-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

function probe(mode) {
  const resultFile = join(temporary, `${mode}.json`)
  const run = spawnSync(electron, ['scripts/fixtures/s19-graph-feedback-electron.cjs', '--no-sandbox', `--mode=${mode}`, `--result-file=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 180000 })
  assert.equal(run.status, 0, `CHECK_GRAPH_FEEDBACK_${mode.toUpperCase()}: ${run.stderr || run.stdout}`)
  return JSON.parse(readFileSync(resultFile, 'utf8'))
}

const rgb = value => (value?.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
const luminance = value => {
  const channels = Array.isArray(value) ? value : rgb(value)
  const linear = channels.map(channel => { const normalized = channel / 255; return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4 })
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2]
}
const contrastRatio = (foreground, background) => {
  const values = [luminance(foreground), luminance(background)]
  return (Math.max(...values) + .05) / (Math.min(...values) + .05)
}

try {
  /* ── ① 2D 拖动松手：未被拖的节点必须留在原地 ───────────────────── */
  const two = probe('2d')
  assert.deepEqual(two.errors, [], `CHECK_2D_DRAG_ERRORS: ${JSON.stringify(two.errors)}`)
  const roleBefore = two.baseline['role:r1']
  assert.ok(roleBefore?.length === 2, `CHECK_2D_DRAG_BASELINE: ${JSON.stringify(two.baseline)}`)
  for (const [index, state] of two.afterDrags.entries()) {
    const after = state['role:r1']
    const drift = Math.hypot(after[0] - roleBefore[0], after[1] - roleBefore[1])
    assert.ok(drift <= .75, `CHECK_2D_DRAG_RELEASE_NO_DRIFT: drag ${index + 1} moved role:r1 by ${drift.toFixed(2)}px (${JSON.stringify({ roleBefore, after })})`)
  }
  const dragged = two.afterDrags[two.afterDrags.length - 1]['branch:b1']
  assert.ok(Math.hypot(dragged[0] - two.baseline['branch:b1'][0], dragged[1] - two.baseline['branch:b1'][1]) > 10, `CHECK_2D_DRAG_MOVED: ${JSON.stringify(dragged)}`)
  assert.deepEqual({ selected: two.settled.selected, fixed: two.settled.fixed }, { selected: true, fixed: 'true' }, `CHECK_2D_DRAG_SETTLED: ${JSON.stringify(two.settled)}`)

  /* ── ② 3D 深色画布选中标签 ─────────────────────────────────────── */
  const three = probe('3d')
  assert.deepEqual(three.errors, [], `CHECK_3D_FEEDBACK_ERRORS: ${JSON.stringify(three.errors)}`)
  const label = three.selectedLabel
  assert.ok(label, 'CHECK_3D_SELECTED_LABEL_MISSING')
  const background = rgb(label.background)
  const foreground = rgb(label.color)
  assert.ok(luminance(background) < .15, `CHECK_3D_SELECTED_LABEL_BACKDROP: selected label backdrop must stay dark on a dark canvas, got ${label.background}`)
  assert.ok(luminance(foreground) > .6, `CHECK_3D_SELECTED_LABEL_INK: selected label text must stay light, got ${label.color}`)
  assert.ok(contrastRatio(foreground, background) >= 7, `CHECK_3D_SELECTED_LABEL_CONTRAST: ${JSON.stringify(label)}`)
  assert.ok(rgb(label.outlineColor).join() === '143,199,255', `CHECK_3D_SELECTED_LABEL_RING_COLOR: ${label.outlineColor}`)
  assert.ok(parseFloat(label.outlineWidth) >= 1, `CHECK_3D_SELECTED_LABEL_OUTLINE: ${label.outlineWidth}`)

  /* ── ③ 3D 选中环：三种外观都要有，取消选中就消失 ───────────────── */
  for (const [style, ring] of Object.entries(three.rings)) {
    assert.equal(ring.flag, 'true', `CHECK_3D_SELECTION_RING_FLAG_${style.toUpperCase()}: ${JSON.stringify(ring)}`)
    assert.ok(ring.pixels >= 80, `CHECK_3D_SELECTION_RING_PIXELS_${style.toUpperCase()}: ${JSON.stringify(ring)}`)
  }
  assert.equal(three.deselected.flag, 'false', `CHECK_3D_SELECTION_RING_HIDES: ${JSON.stringify(three.deselected)}`)
  assert.ok(three.deselected.pixels < Math.min(...Object.values(three.rings).map(ring => ring.pixels)) / 4, `CHECK_3D_SELECTION_RING_HIDES_PIXELS: ${JSON.stringify({ rings: three.rings, deselected: three.deselected })}`)

  console.log('PASS s19 graph feedback: 2D drag release keeps layout still; dark 3D selected label stays dark; 3D selection ring on all three styles', JSON.stringify({
    drift2d: two.afterDrags.map(state => Number(Math.hypot(state['role:r1'][0] - roleBefore[0], state['role:r1'][1] - roleBefore[1]).toFixed(2))),
    selectedLabel: label,
    rings: Object.fromEntries(Object.entries(three.rings).map(([key, ring]) => [key, { flag: ring.flag, pixels: ring.pixels }])),
    deselected: three.deselected
  }, null, 2))
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
