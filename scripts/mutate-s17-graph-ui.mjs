import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const mutations = [
  { name: 'privacy', file: 'renderer/src/graph/GraphInspector.vue', from: "node.value?.locked && node.value.kind === 'entry'", to: 'false', expected: 'CHECK_PRIVACY' },
  { name: 'fallback', file: 'renderer/src/graph/ForceGraph2D.vue', from: '<canvas ref="canvas"', to: '<div ref="canvas"', expected: 'CHECK_CANVAS' },
  { name: 'cleanup', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'cancelAnimationFrame(frame)', to: 'void frame', expected: 'CHECK_CLEANUP' },
  { name: 'single-click-opens', file: 'renderer/src/graph/ForceGraph2D.vue', from: "action.point.fixed = action.moved", to: "if (!action.moved) emit('open-node', action.point)", expected: 'CHECK_SINGLE_CLICK' },
  { name: 'drag-persists-3d', file: 'renderer/src/graph/ForceGraph2D.vue', from: "action.point.fixed = action.moved", to: "window.bridge.graphSavePosition({})", expected: 'CHECK_DRAG_PERSIST' },
  { name: 'query-loop', file: 'renderer/src/graph/useGraphState.ts', from: "if (!fresh) selection.value = null", to: "if (fresh) selection.value = { kind: 'node', value: fresh }", expected: 'CHECK_QUERY_LOOP' },
  { name: 'last-good-cleared', file: 'renderer/src/graph/useGraphState.ts', from: "if (!result.ok) { error.value = `${result.message} ${result.hint}`; return }", to: "if (!result.ok) { nodes.value = []; error.value = result.message; return }", expected: 'CHECK_LAST_GOOD' }
]
function run(cwd) { return spawnSync(process.execPath, ['scripts/verify-s17-graph-ui.mjs'], { cwd, encoding: 'utf8', env: { ...process.env, S17_GRAPH_UI_SKIP_ELECTRON: '1' } }) }
const workspace = mkdtempSync(join(tmpdir(), 's17-graph-ui-mutate-'))
let linked = false, caught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of ['scripts/verify-s17-graph-ui.mjs', 'scripts/fixtures/s17-graph-ui-electron.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/fixtures/s17-graph-ui-app/package.json', 'renderer/src/graph/ForceGraph2D.vue', 'renderer/src/graph/GraphInspector.vue', 'renderer/src/graph/useGraphState.ts', 'renderer/src/components/GraphPanel.vue', 'main/ipc/graph.ts']) {
    const target = resolve(workspace, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  for (const mutation of mutations) {
    const path = resolve(workspace, mutation.file), original = readFileSync(path, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing mutation point: ${mutation.name}`)
    writeFileSync(path, original.replace(mutation.from, mutation.to), 'utf8')
    const result = run(workspace), output = `${result.stdout}${result.stderr}`
    const detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → ${mutation.expected}`)
    if (detected) caught += 1
    writeFileSync(path, original, 'utf8')
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true })
}
if (caught !== mutations.length) process.exitCode = 1
else console.log(`PASS s17 graph ui mutations ${caught}/${mutations.length}`)
