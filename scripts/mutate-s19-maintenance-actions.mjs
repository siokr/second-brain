import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), scratch = mkdtempSync(join(tmpdir(), 's19-maintenance-mutate-')), worktree = join(scratch, 'worktree')
const copied = ['renderer/src/components/GraphPanel.vue', 'scripts/fixtures/s19-maintenance-actions-electron.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/verify-s19-maintenance-actions.mjs']
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })
const mutate = (source, from, to, marker) => {
  const changed = source.replace(from, to); assert.notEqual(changed, source, `mutation not applied: ${marker}`); return changed
}
const expectFailure = marker => {
  const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], worktree); assert.equal(build.status, 0, build.stderr || build.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-maintenance-actions.mjs'], worktree), output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, `mutant unexpectedly passed: ${marker}`); assert.match(output, new RegExp(marker), output)
}
try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD']); assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) { const target = join(worktree, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, relative), target) }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const file = join(worktree, 'renderer/src/components/GraphPanel.vue'), source = readFileSync(file, 'utf8')
  writeFileSync(file, mutate(source, '.maintenance-actions{display:flex;flex-direction:column', '.maintenance-actions{display:grid;grid-template-columns:1fr 1fr', 'CHECK_MAINTENANCE_VERTICAL'))
  expectFailure('CHECK_MAINTENANCE_VERTICAL')
  writeFileSync(file, mutate(source, '.maintenance-danger{border:1px solid currentColor', '.maintenance-danger{border:0', 'CHECK_MAINTENANCE_DANGER_BORDER'))
  expectFailure('CHECK_MAINTENANCE_DANGER_BORDER')
  console.log('PASS s19 maintenance action mutations 2/2 (cramped grid, borderless danger)')
} finally { run('git', ['worktree', 'remove', '--force', worktree]); rmSync(scratch, { recursive: true, force: true }) }
