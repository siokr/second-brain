import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const mutations = [
  { name: 'leaf-overlap', from: 'const LEAF_GAP = 128', to: 'const LEAF_GAP = 1', expected: '节点盒不重叠' },
  { name: 'level-overlap', from: 'const LEVEL_GAP = 112', to: 'const LEVEL_GAP = 1', expected: '节点盒不重叠' },
  { name: 'pin-leak', from: "const { x: _x, y: _y, z: _z, fx: _fx, fy: _fy, fz: _fz, ...semantic } = node as GraphViewNode & Record<string, unknown>\n  return { ...semantic, x, y } as PositionedNode", to: 'return { ...(node as GraphViewNode), x, y } as PositionedNode', expected: '忽略 3D 固定坐标' },
  { name: 'radial-leaf-span', from: 'const angle = ((tree.start + tree.end + 1) / (2 * slots)) * Math.PI * 2 - Math.PI / 2', to: 'const angle = 0', expected: 'radial 节点盒不重叠' },
  { name: 'mindmap-one-side', from: 'const right = root.children.filter((_, index) => index % 2 === 1)', to: 'const right: Tree[] = []', expected: 'mind-map 不丢节点' },
  { name: 'edge-loss', from: 'edges: model.edges.map(edge => ({ ...edge }))', to: "edges: model.edges.filter(edge => edge.kind === 'reference').map(edge => ({ ...edge }))", expected: '保留真实语义边' },
  { name: 'nondeterministic', from: 'const forest = buildForest(model)', to: 'const forest = buildForest(model); if (forest[0]) forest[0].node.id += Math.random()', expected: '相同输入确定输出' }
]
const workspace = mkdtempSync(resolve(tmpdir(), 's17-structure-mutate-'))
let linked = false, caught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of ['main/graph/structure-layouts.ts', 'scripts/verify-s17-structure-layouts.ts', 'scripts/verify-s17-graph-data.ts', 'tsconfig.verify.json']) {
    const target = resolve(workspace, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  const target = resolve(workspace, 'main/graph/structure-layouts.ts')
  for (const mutation of mutations) {
    const original = readFileSync(target, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing mutation point: ${mutation.name}`)
    writeFileSync(target, original.replace(mutation.from, mutation.to))
    const result = spawnSync('npm', ['run', 'verify:s17:graph-data'], { cwd: workspace, encoding: 'utf8', shell: true })
    const output = `${result.stdout}${result.stderr}`, detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → ${mutation.expected}`)
    if (detected) caught += 1; else console.log(output.slice(-1000))
    writeFileSync(target, original)
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
if (caught !== mutations.length) process.exitCode = 1
else console.log(`PASS s17 structure mutations ${caught}/${mutations.length}`)
