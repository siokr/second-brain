import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * 使用反馈 · 关系图三件事的变异证明：
 *  ① 2D 拖动松手不再整图重热（把 watcher 换回 rebuild）
 *  ② 3D 深色画布选中标签仍用画布自己的底色（把 CSS 换回 --panel 亮底）
 *  ③④ 3D 选中环在所有外观下都出现（关掉 / 只给星座微光）
 * 每条：放回旧逻辑 → tsc + npm run build（必须成功）→ 跑 verify-s19-graph-feedback.mjs，必须红在预期断言。
 * 每轮按原始字节写回；最外层 finally 兜底。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = {
  graph2d: 'renderer/src/graph/ForceGraph2D.vue',
  graph3d: 'renderer/src/graph/ForceGraph3D.vue',
  ring: 'renderer/src/graph/graphThreeRing.ts',
  css3d: 'renderer/src/graph/ForceGraph3D.css'
}
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const comspec = process.env.ComSpec || 'cmd.exe'
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function completed(result, label) {
  if (result.error || result.status === null || result.signal) throw new Error(`${label} did not finish normally:\n${tail(`${result.stdout ?? ''}\n${result.stderr ?? ''}`)}`)
  return result
}
function compile(label) {
  const tsc = completed(run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000), `${label}: tsc`)
  if (tsc.status !== 0) throw new Error(`${label}: tsc failed (build error, not a graph assertion):\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
  const build = completed(run(comspec, ['/d', '/s', '/c', 'npm run build'], 240000), `${label}: npm run build`)
  if (build.status !== 0) throw new Error(`${label}: npm run build failed (build error, not a graph assertion):\n${tail(`${build.stdout ?? ''}\n${build.stderr ?? ''}`)}`)
}
const verifyGraph = (label) => completed(run(process.execPath, ['scripts/verify-s19-graph-feedback.mjs'], 300000), `${label}: verify graph feedback`)
function restoreSources() {
  for (const [key, relative] of Object.entries(files)) writeFileSync(join(root, relative), originals[key])
}
function assertRestored() {
  for (const [key, relative] of Object.entries(files)) assert.ok(readFileSync(join(root, relative)).equals(originals[key]), `${relative}: source bytes were not restored`)
}

const mutations = [
  {
    name: '2D 松手重新热开整图（sessionPositions watcher 换回 rebuild）',
    file: 'graph2d',
    before: 'watch(() => props.sessionPositions, syncSessionPins, { deep: false })',
    after: 'watch(() => props.sessionPositions, () => { void syncSessionPins; rebuild() }, { deep: false })',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_2D_DRAG_RELEASE_NO_DRIFT/
  },
  {
    name: '3D 选中标签借应用面板亮底（selected 换回 --panel）',
    file: 'css3d',
    before: '.node-label.selected,.node-label:focus-visible{outline:1px solid var(--graph-selection);background:var(--graph-label-bg);color:var(--graph-label)}',
    after: '.node-label.selected,.node-label:focus-visible{outline:1px solid var(--accent);background:var(--panel)}',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_3D_SELECTED_LABEL_BACKDROP/
  },
  {
    name: '3D 选中环整个关掉（只留 1.35 倍放大）',
    file: 'ring',
    before: '    ring.visible = visible',
    after: '    ring.visible = false',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_3D_SELECTION_RING_PIXELS_CONSTELLATION/
  },
  {
    name: '3D 选中环只给星座微光（另外两种外观没了）',
    file: 'graph3d',
    before: 'placeSelectionRing(ringMesh, points, props.selection, camera, nodeRadius())',
    after: "(props.nodeStyle === 'constellation' ? placeSelectionRing(ringMesh, points, props.selection, camera, nodeRadius()) : ((ringMesh.visible = false) && false))",
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_3D_SELECTION_RING_FLAG_OUTLINE/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = originals[mutation.file].toString('utf8')
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    const mutated = source.replace(mutation.before, mutation.after)
    assert.notEqual(mutated, source, `${mutation.name}: mutation must change the source`)
    writeFileSync(join(root, files[mutation.file]), mutated, 'utf8')
    try {
      compile(label)
      const result = verifyGraph(label)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed`)
      assert.match(output, mutation.expect, `${mutation.name}: failed at the wrong assertion, expected ${mutation.expect}, got:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map(text => text.trim()).find(text => text.startsWith('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line.slice(0, 160)} (exit ${result.status})`)
    } finally {
      restoreSources()
    }
  }
  assertRestored()
  const label = 'restored green'
  compile(label)
  const green = verifyGraph(label)
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  assert.match(greenOutput, /PASS s19 graph feedback/, `restored verification did not print PASS:\n${tail(greenOutput, 3000)}`)
  console.log(`PASS restored code: s19 graph feedback green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restoreSources()
}
assertRestored()
