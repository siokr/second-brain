import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { classifyMutationResult, cleanupMutationWorkspace, successfulRun } from './fixtures/s18-evidence-utils.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
let workspace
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
let linked = false, caught = 0, infraFailed = false
try {
  workspace = mkdtempSync(resolve(tmpdir(), 's18-graph-labels-mutate-'))
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  const addedOutcome = successfulRun({ ...added, stdout: `${added.stdout ?? ''}WORKTREE_ADDED` }, 'WORKTREE_ADDED')
  if (!addedOutcome.ok) throw new Error(`INFRA FAIL worktree add: ${addedOutcome.detail} ${addedOutcome.output}`)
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
    const outcome = classifyMutationResult(result, mutation.expected)
    console.log(`${outcome.caught ? '✓' : '✗'} ${mutation.name} -> ${outcome.caught ? mutation.expected : outcome.infra ? outcome.detail : `survived (${outcome.detail})`}`)
    if (outcome.caught) caught += 1
    else { if (outcome.infra) infraFailed = true; console.log(outcome.output.slice(-1600)) }
    writeFileSync(target, original, 'utf8')
  }
} catch (error) {
  infraFailed = true
  console.error(error.stack || error)
} finally {
  const cleanupFailures = cleanupMutationWorkspace({ root, workspace, linked })
  if (cleanupFailures.length) { infraFailed = true; console.error(`INFRA FAIL cleanup: ${cleanupFailures.join(' | ')}`) }
}
if (infraFailed || caught !== mutations.length) process.exitCode = 1
else console.log(`PASS s18 graph label mutations ${caught}/${mutations.length} real Electron gates failed as expected`)
