import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), scratch = mkdtempSync(join(tmpdir(), 's19-2d-drag-mutate-')), worktree = join(scratch, 'worktree')
const copied = ['renderer/src/graph/ForceGraph2D.vue', 'renderer/src/graph/graphVisuals.ts', 'scripts/fixtures/s19-2d-drag-size-electron.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/verify-s19-2d-drag-size.mjs']
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })
try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD']); assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) { const target = join(worktree, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, relative), target) }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const sourceFile = join(worktree, 'renderer/src/graph/ForceGraph2D.vue'), source = readFileSync(sourceFile, 'utf8')
  const mutant = source.replace('const baseRadius = radius() / transform.k, drawRadius = baseRadius', 'const baseRadius = radius() / transform.k, drawRadius = baseRadius * (selected ? 1.35 : 1)')
  assert.notEqual(mutant, source, 'selected-radius mutation was not applied'); writeFileSync(sourceFile, mutant)
  const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], worktree); assert.equal(build.status, 0, build.stderr || build.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-2d-drag-size.mjs'], worktree), output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, 'selected-radius mutant unexpectedly passed'); assert.match(output, /CHECK_2D_DRAG_NO_GROWTH/)
  console.log('PASS s19 2D drag-size mutation 1/1 (selected node body grows 1.35x)')
} finally { run('git', ['worktree', 'remove', '--force', worktree]); rmSync(scratch, { recursive: true, force: true }) }
