import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let caught = 0
const results = []
function record(name, detected, detail) {
  results.push({ name, detected, detail }); if (detected) caught += 1
  console.log(`${detected ? '✓' : '✗'} ${name} -> ${detail}`)
}
function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', shell: command === 'npm', timeout: 300000, ...options })
}
function runFocused(script, env, names, summary) {
  const result = run(process.execPath, [script], { cwd: root, env: { ...process.env, ...env }, timeout: 900000 })
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '')
  const ok = result.status === 0 && (result.stdout ?? '').includes(summary)
  for (const name of names) record(name, ok, ok ? 'focused real Electron gate caught mutation' : 'focused mutation suite failed')
}

runFocused('scripts/mutate-s18-graph-labels.mjs', {}, [
  '2D Canvas + DOM double display', '2D DOM transition ghost repaint',
  '2D label idle timer replacement', '2D label idle timer unmount cleanup'
], '4/4 real Electron gates failed as expected')
runFocused('scripts/mutate-s17-graph-ui.mjs', { S17_MUTATION_FILTER: 'cleanup-ui' }, [
  'session pointerup listener release'
], '1/1 real UI')

const workspace = mkdtempSync(join(tmpdir(), 's18-graph-ux-mutate-'))
let linked = false
const mutations = [
  {
    name: 'visual hit radius independent from visual radius', file: 'renderer/src/graph/graphVisuals.ts',
    from: 'export function nodeHitRadiusPx(_size: GraphNodeSize): number {\n  return 20\n}',
    to: 'export function nodeHitRadiusPx(size: GraphNodeSize): number {\n  return nodeRadiusPx(size)\n}',
    command: ['npm', ['run', 'verify:s18:graph-visuals']], expected: 'AssertionError'
  },
  {
    name: 'session drag must not auto-write DB', file: 'renderer/src/graph/ForceGraph3D.vue',
    from: "if (action.point && action.moved) emit('session-position', action.point.id, { x: action.point.x, y: action.point.y, z: action.point.z })",
    to: "if (action.point && action.moved) { emit('session-position', action.point.id, { x: action.point.x, y: action.point.y, z: action.point.z }); void window.bridge.graphSavePosition({ scopeKey: 'all', layoutKey: 'force-3d', nodeId: action.point.id, x: action.point.x, y: action.point.y, z: action.point.z, fixed: true }) }",
    command: [process.execPath, ['scripts/verify-s17-graph-ui.mjs', '--renderer', '3d']], expected: 'CHECK_3D_DRAG', build: true,
    env: { S17_GRAPH_UI_ONLY_ELECTRON: '1' }
  },
  {
    name: 'label pointer routing/event duplication', file: 'renderer/src/components/GraphPanel.vue',
    from: "function select(value: GraphSelection): void { if (value?.kind === 'node') countGraphProbe('Select'); state.selection.value = value }",
    to: "function select(value: GraphSelection): void { if (value?.kind === 'node') { countGraphProbe('Select'); countGraphProbe('Select') } state.selection.value = value }",
    command: [process.execPath, ['scripts/verify-s17-graph-ui.mjs', '--renderer', '3d']], expected: 'CHECK_3D_LABEL_EVENT_COUNTS', build: true,
    env: { S17_GRAPH_UI_ONLY_ELECTRON: '1' }
  },
  {
    name: 'balanced edge contrast degradation', file: 'renderer/src/graph/graphVisuals.ts',
    from: 'return PALETTES[appearance][contrast]',
    to: "return contrast === 'high' ? PALETTES[appearance].balanced : PALETTES[appearance].balanced",
    extra: { file: 'renderer/src/graph/ForceGraph3D.vue', from: "lineMaterial.opacity=props.contrast === 'high' ? .9 : .62", to: 'lineMaterial.opacity=.62' },
    command: [process.execPath, ['scripts/verify-s18-graph-visuals-ui.mjs']], expected: 'CHECK_CONTRAST_REAL_OUTPUT', build: true
  },
  {
    name: 'workbench settings returned to toolbar hierarchy', file: 'renderer/src/components/GraphPanel.vue',
    from: '<button type="button" class="btn-secondary" data-action="open-settings" @click="openSettings">显示设置</button>',
    to: '<button type="button" class="btn-secondary" data-action="open-settings" @click="openSettings">设置</button>',
    command: [process.execPath, ['scripts/verify-s18-graph-workbench.mjs']], expected: 'CHECK_COMPACT_TOOLBAR', build: true
  },
  {
    name: '3D resources missing dispose', file: 'renderer/src/graph/ForceGraph3D.vue',
    from: 'disposeSceneResources(resourceCache, lineGeometry, lineMaterial, mesh, glowMesh, resources);mesh=null;glowMesh=null;renderer?.dispose();renderer?.forceContextLoss()',
    to: 'void disposeSceneResources;mesh=null;glowMesh=null;renderer?.dispose();renderer?.forceContextLoss()',
    command: [process.execPath, ['scripts/verify-s18-graph-visuals-ui.mjs']], expected: 'CHECK_3D_RESOURCE_CLEANUP', build: true
  }
]
try {
  const added = run('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root })
  if (added.status !== 0) throw new Error(added.stderr)
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  for (const mutation of mutations) {
    const path = resolve(workspace, mutation.file), original = readFileSync(path, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing mutation point: ${mutation.name}`)
    writeFileSync(path, original.replace(mutation.from, mutation.to), 'utf8')
    const extraPath = mutation.extra ? resolve(workspace, mutation.extra.file) : null
    const extraOriginal = extraPath ? readFileSync(extraPath, 'utf8') : null
    if (extraPath && !extraOriginal.includes(mutation.extra.from)) throw new Error(`missing extra mutation point: ${mutation.name}`)
    if (extraPath) writeFileSync(extraPath, extraOriginal.replace(mutation.extra.from, mutation.extra.to), 'utf8')
    rmSync(resolve(workspace, 'out'), { recursive: true, force: true })
    let result = mutation.build ? run('npm', ['run', 'build'], { cwd: workspace, timeout: 300000 }) : null
    if (!result || result.status === 0) result = run(mutation.command[0], mutation.command[1], { cwd: workspace, env: { ...process.env, ...mutation.env }, timeout: 300000 })
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const detected = result.status !== 0 && output.includes(mutation.expected)
    record(mutation.name, detected, detected ? mutation.expected : `survived (exit ${result.status})`)
    if (!detected) console.log(output.slice(-1800))
    writeFileSync(path, original, 'utf8')
    if (extraPath) writeFileSync(extraPath, extraOriginal, 'utf8')
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  run('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
console.log(`S18 graph UX mutation summary: ${caught}/${results.length} caught`)
if (caught !== results.length) process.exitCode = 1
