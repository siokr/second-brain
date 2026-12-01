import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const workspace = mkdtempSync(resolve(tmpdir(), 's18-graph-labels-mutate-'))
const files = [
  'package.json',
  'scripts/verify-s18-graph-labels.mjs',
  'scripts/fixtures/s18-graph-labels-electron.cjs',
  'scripts/fixtures/s18-graph-labels-app/package.json',
  'scripts/fixtures/s17-graph-ui-preload.cjs',
  'renderer/src/graph/ForceGraph2D.vue'
]
const mutations = [
  {
    name: 'double display',
    from: "  if (labelPhase.value !== 'dom') { labelPositions.value = []; return }",
    to: "  if (labelPhase.value !== 'dom') { /* mutation: retain visible DOM labels */ }",
    expected: 'CHECK_LABEL_WHEEL_PHASE'
  },
  {
    name: 'skip transition repaint',
    from: "  if (labelPhase.value !== 'canvas') return",
    to: "  if (false) return /* mutation: keep Canvas text in DOM phase */",
    expected: 'CHECK_LABEL_GHOST'
  },
  {
    name: 'retain stale idle timer',
    from: 'function clearLabelIdle(): void { if (labelIdleTimer !== null) { const probe = labelIdleProbe(); if (probe) probe.clear(labelIdleTimer); else clearTimeout(labelIdleTimer); labelIdleTimer = null } }',
    to: 'function clearLabelIdle(): void { if (labelIdleTimer !== null) labelIdleTimer = labelIdleTimer /* mutation: stale timers may publish DOM labels */ }',
    expected: 'CHECK_LABEL_TIMER'
  },
  {
    name: 'skip unmount timer cleanup',
    from: 'frame = 0; clearLabelIdle(); host.value?.removeEventListener',
    to: 'frame = 0; host.value?.removeEventListener',
    expected: 'CHECK_LABEL_TIMER_CLEANUP'
  }
]
let linked = false, caught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of files) {
    const target = resolve(workspace, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) {
    symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction')
    linked = true
  }
  const target = resolve(workspace, 'renderer/src/graph/ForceGraph2D.vue')
  const original = readFileSync(target, 'utf8')
  for (const mutation of mutations) {
    if (!original.includes(mutation.from)) throw new Error(`missing label mutation point: ${mutation.name}`)
    writeFileSync(target, original.replace(mutation.from, mutation.to), 'utf8')
    rmSync(resolve(workspace, 'out'), { recursive: true, force: true })
    const result = spawnSync('npm', ['run', 'verify:s18:graph-labels'], { cwd: workspace, encoding: 'utf8', shell: true, timeout: 180000 })
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} -> ${mutation.expected}`)
    if (detected) caught += 1
    else console.log(output.slice(-1600))
    writeFileSync(target, original, 'utf8')
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
if (caught !== mutations.length) process.exitCode = 1
else console.log(`PASS s18 graph label mutations ${caught}/${mutations.length} real Electron gates failed as expected`)
