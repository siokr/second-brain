import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const workspace = mkdtempSync(join(tmpdir(), 's17-graph-performance-mutate-'))
const mutations = [
  { name: 'performance-zero-edges', file: 'scripts/fixtures/s17-graph-ui-preload.cjs', from: "const allEdges=window.__largeCount?(performanceFixture?[...largeParent,...largeReferences]:[])", to: 'const allEdges=window.__largeCount?(performanceFixture?[]:[])', expected: 'CHECK_PERF_EDGES' },
  { name: 'performance-interaction-noop', file: 'renderer/src/graph/ForceGraph2D.vue', from: 'transform.k = Math.max(.25, Math.min(4, transform.k * factor))', to: 'transform.k = Math.max(.25, Math.min(4, transform.k + factor * 0))', expected: 'CHECK_PERF_INTERACTION' },
  { name: 'performance-frame-noop', file: 'scripts/fixtures/s17-graph-ui-preload.cjs', from: 'if(isGraph)window.__graphFrameDurations.push({at:t,duration:performance.now()-started})', to: 'if(false&&isGraph)window.__graphFrameDurations.push({at:t,duration:performance.now()-started})', expected: 'CHECK_PERF_FRAME' }
]
let linked = false, caught = 0
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', workspace, 'HEAD'], { cwd: root, encoding: 'utf8' })
  if (added.status !== 0) throw new Error(added.stderr)
  for (const relative of ['scripts/verify-s17-graph-performance.mjs', 'scripts/fixtures/s17-graph-performance.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs']) {
    const target = resolve(workspace, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(root, relative), target)
  }
  if (existsSync(resolve(root, 'node_modules'))) { symlinkSync(resolve(root, 'node_modules'), resolve(workspace, 'node_modules'), 'junction'); linked = true }
  for (const mutation of mutations) {
    const path = resolve(workspace, mutation.file), original = readFileSync(path, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`missing performance mutation point: ${mutation.name}`)
    writeFileSync(path, original.replace(mutation.from, mutation.to), 'utf8')
    const build = spawnSync('npm', ['run', 'build'], { cwd: workspace, shell: true, encoding: 'utf8', timeout: 180000 })
    const result = build.status === 0 ? spawnSync(process.execPath, ['scripts/verify-s17-graph-performance.mjs'], { cwd: workspace, encoding: 'utf8', timeout: 180000 }) : build
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`, detected = result.status !== 0 && output.includes(mutation.expected)
    console.log(`${detected ? '✓' : '✗'} ${mutation.name} → real Electron ${mutation.expected}`)
    if (detected) caught += 1; else console.log(output.slice(-1600))
    writeFileSync(path, original, 'utf8')
  }
} finally {
  if (linked) unlinkSync(resolve(workspace, 'node_modules'))
  spawnSync('git', ['worktree', 'remove', '--force', workspace], { cwd: root })
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
}
if (caught !== mutations.length) process.exitCode = 1
else console.log(`PASS s17 graph performance mutations ${caught}/${mutations.length}`)
