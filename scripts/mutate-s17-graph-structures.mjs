import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const mutations = [
  { name: 'leaf-overlap', from: 'const CROSS_GAP = 216', to: 'const CROSS_GAP = 1', expected: '节点盒不重叠' },
  { name: 'level-overlap', from: 'LEVEL_GAP = 216', to: 'LEVEL_GAP = 1', expected: '节点盒不重叠' },
  { name: 'pin-leak', from: "const { x: _x, y: _y, z: _z, fx: _fx, fy: _fy, fz: _fz, width: _width, height: _height, ...semantic } = node as GraphViewNode & Record<string, unknown>\n  return { ...semantic, x, y, width: nodeWidth(node), height: NODE_HEIGHT } as PositionedNode", to: 'return { ...(node as GraphViewNode), x, y, width: nodeWidth(node), height: NODE_HEIGHT } as PositionedNode', expected: '忽略 3D 固定坐标' },
  { name: 'radial-leaf-span', from: 'const angle = ((tree.start + tree.end + 1) / (2 * slots)) * Math.PI * 2 - Math.PI / 2', to: 'const angle = 0', expected: 'radial 节点盒不重叠' },
  { name: 'mindmap-one-side', from: 'right = root.children.filter((_, index) => index % 2 === 1)', to: 'right: Tree[] = []', expected: 'mind-map 不丢节点' },
  { name: 'edge-loss', from: 'edges: model.edges.map(edge => ({ ...edge }))', to: "edges: model.edges.filter(edge => edge.kind === 'reference').map(edge => ({ ...edge }))", expected: '保留真实语义边' },
  { name: 'nondeterministic', from: 'const forest = buildForest(model), nodes =', to: 'const forest = buildForest(model); if (forest[0]) forest[0].node.id += Math.random(); const nodes =', expected: '相同输入确定输出' }
  ,{ name: 'recursive-depth', from: 'function measure(trees: Tree[], start = 0): number {', to: 'function recursiveDepth(tree: Tree): number { return tree.children.length ? recursiveDepth(tree.children[0]!) + 1 : 1 }\nfunction measure(trees: Tree[], start = 0): number { if (trees[0]) recursiveDepth(trees[0])', expected: 'Maximum call stack' }
  ,{ name: 'radial-component-spacing', from: 'center += previousRadius + component.radius + COMPONENT_GAP', to: 'center += previousRadius * 0 + component.radius * 0 + COMPONENT_GAP', expected: 'radial 悬殊组件包围盒不重叠' }
  ,{ name: 'bounds-ignore-box', from: 'node.x - node.width / 2', to: 'node.x', expected: 'bounds 纳入截断后的长标签盒' }
]
const uiMutations = [
  { name: 'hover-label-disabled', file: 'renderer/src/graph/StructureGraph.vue', from: ' || hoveredNode.value === node.id', to: '', expected: 'CHECK_STRUCTURE_HOVER_LABEL' },
  { name: 'theme-fixed', file: 'renderer/src/graph/StructureGraph.vue', from: "const palette = computed(() => props.appearance === 'paper'\n  ? { background: '#f4f0e6', line: '#aaa79f', mix: '#111827' }\n  : { background: '#111318', line: '#59606b', mix: '#f8fafc' })", to: "const palette = computed(() => ({ background: '#111318', line: '#59606b', mix: '#f8fafc' }))", expected: 'CHECK_STRUCTURE_THEME' },
  { name: 'color-theme-ignored', file: 'renderer/src/graph/StructureGraph.vue', from: "props.theme === 'role'", to: 'false', expected: 'CHECK_STRUCTURE_COLOR_THEME' },
  { name: 'fit-disabled', file: 'renderer/src/graph/StructureGraph.vue', from: 'transform.value = { x: width / 2 - (box.minX + box.maxX) / 2 * k, y: height / 2 - (box.minY + box.maxY) / 2 * k, k }', to: 'void k', expected: 'CHECK_STRUCTURE_FIT' },
  { name: 'keyboard-disabled', file: 'renderer/src/graph/StructureGraph.vue', from: 'function keydown(event: KeyboardEvent): void { graphA11y.keydown(event, positioned.value.nodes, id => emit(\'select\', { kind: \'node\', id }), node => emit(\'open-node\', node)) }', to: 'function keydown(_event: KeyboardEvent): void { void graphA11y }', expected: 'CHECK_STRUCTURE_A11Y' },
  { name: 'structure-writes-pin', file: 'renderer/src/graph/StructureGraph.vue', from: 'function pointerDown(event: PointerEvent): void {', to: "function pointerDown(event: PointerEvent): void {\n  void window.bridge.graphSavePosition({ scopeKey: 'all', layoutKey: 'force-3d', nodeId: 'branch:b1', x: 0, y: 0, z: 0, fixed: true })", expected: 'CHECK_STRUCTURE_PIN_ISOLATION' },
  { name: 'pin-return-hidden', file: 'renderer/src/components/GraphPanel.vue', from: ":mode=\"structural ? 'structure' : use3d ? '3d' : '2d'\"", to: ":mode=\"'structure'\"", expected: 'CHECK_STRUCTURE_PIN_PRESERVE' }
]
const mutationFilter = new Set((process.env.S17_MUTATION_FILTER ?? '').split(',').filter(Boolean))
const activeMutations = mutationFilter.size ? mutations.filter(item => mutationFilter.has(item.name)) : mutations
const activeUiMutations = mutationFilter.size ? uiMutations.filter(item => mutationFilter.has(item.name)) : uiMutations
const workspace = mkdtempSync(resolve(tmpdir(), 's17-structure-mutate-'))
let linked = false, caught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of ['main/graph/structure-layouts.ts', 'scripts/verify-s17-structure-layouts.ts', 'scripts/verify-s17-graph-data.ts', 'scripts/verify-s17-graph-ui.mjs', 'scripts/fixtures/s17-graph-ui-electron-structures.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'renderer/src/graph/StructureGraph.vue', 'renderer/src/components/GraphPanel.vue', 'tsconfig.verify.json']) {
    const target = resolve(workspace, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  const target = resolve(workspace, 'main/graph/structure-layouts.ts')
  for (const mutation of activeMutations) {
    const original = readFileSync(target, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing mutation point: ${mutation.name}`)
    writeFileSync(target, original.replace(mutation.from, mutation.to))
    const result = spawnSync('npm', ['run', 'verify:s17:graph-data'], { cwd: workspace, encoding: 'utf8', shell: true })
    const output = `${result.stdout}${result.stderr}`, detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → ${mutation.expected}`)
    if (detected) caught += 1; else console.log(output.slice(-1000))
    writeFileSync(target, original)
  }
  for (const mutation of activeUiMutations) {
    const path = resolve(workspace, mutation.file), original = readFileSync(path, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing UI mutation point: ${mutation.name}`)
    writeFileSync(path, original.replace(mutation.from, mutation.to))
    const build = spawnSync('npm', ['run', 'build'], { cwd: workspace, encoding: 'utf8', shell: true })
    const result = build.status === 0 ? spawnSync(process.execPath, ['scripts/verify-s17-graph-ui.mjs', '--renderer', 'structures'], { cwd: workspace, encoding: 'utf8' }) : build
    const output = `${result.stdout}${result.stderr}`, detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → real Electron ${mutation.expected}`)
    if (detected) caught += 1; else console.log(output.slice(-1200))
    writeFileSync(path, original)
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
const total = activeMutations.length + activeUiMutations.length
if (caught !== total) process.exitCode = 1
else console.log(`PASS s17 structure mutations ${caught}/${total}`)
