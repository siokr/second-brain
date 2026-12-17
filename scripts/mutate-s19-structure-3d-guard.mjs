import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), scratch = mkdtempSync(join(tmpdir(), 's19-structure-3d-mutate-')), worktree = join(scratch, 'worktree')
const copied = ['renderer/src/components/GraphPanel.vue', 'scripts/fixtures/s19-structure-3d-guard-electron.cjs', 'scripts/fixtures/s17-graph-ui-preload.cjs', 'scripts/verify-s19-structure-3d-guard.mjs']
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })
const verifyFailure = marker => {
  const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], worktree)
  assert.equal(build.status, 0, build.stderr || build.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-structure-3d-guard.mjs'], worktree), output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, `${marker} mutant unexpectedly passed`); assert.match(output, new RegExp(marker), output)
}
try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD']); assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) { const target = join(worktree, relative); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, relative), target) }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const file = join(worktree, 'renderer/src/components/GraphPanel.vue'), source = readFileSync(file, 'utf8')
  const enabled3d = source.replace('disabled: structural.value', 'disabled: false')
  assert.notEqual(enabled3d, source); writeFileSync(file, enabled3d); verifyFailure('CHECK_STRUCTURE_3D_DISABLED')
  const stalePreference = source.replace("if (value && state.ui.value.rendererPreference === '3d')", "if (value && false && state.ui.value.rendererPreference === '3d')")
  assert.notEqual(stalePreference, source); writeFileSync(file, stalePreference); verifyFailure('CHECK_STRUCTURE_3D_RESET')
  console.log('PASS s19 structure 3D guard mutations 2/2 (enabled 3D option, stale 3D preference)')
} finally { run('git', ['worktree', 'remove', '--force', worktree]); rmSync(scratch, { recursive: true, force: true }) }
