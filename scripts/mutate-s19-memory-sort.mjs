import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), scratch = mkdtempSync(join(tmpdir(), 's19-memory-sort-mutate-')), worktree = join(scratch, 'worktree')
const copied = ['renderer/src/components/EntryList.vue', 'renderer/src/components/SelectField.vue', 'renderer/src/composables/usePopover.ts', 'scripts/fixtures/s19-memory-sort-electron.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/verify-s19-memory-sort.mjs']
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })
try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD']); assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) { const target = join(worktree, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, relative), target) }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const file = join(worktree, 'renderer/src/components/EntryList.vue'), source = readFileSync(file, 'utf8')
  const mutant = source.replace('min-width: 82px;\n  padding: 0 9px;', 'min-width: 42px;\n  padding: 0 2px;')
  assert.notEqual(mutant, source, 'cramped sort mutation was not applied'); writeFileSync(file, mutant)
  const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], worktree); assert.equal(build.status, 0, build.stderr || build.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-memory-sort.mjs'], worktree), output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, 'cramped sort mutant unexpectedly passed'); assert.match(output, /CHECK_SORT_(WIDE|NARROW)_(WIDTH|PADDING|FIT)/)
  console.log('PASS s19 memory sort mutation 1/1 (cramped selector padding)')
} finally { run('git', ['worktree', 'remove', '--force', worktree]); rmSync(scratch, { recursive: true, force: true }) }
