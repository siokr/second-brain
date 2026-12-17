import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's20-history-mutate-'))
const worktree = join(scratch, 'worktree')
const copied = [
  'shared/ipc.ts', 'preload/index.ts', 'main/ipc/data.ts', 'renderer/src/App.vue',
  'renderer/src/composables/useEditorTabs.ts', 'renderer/src/components/EditorInspector.vue',
  'renderer/src/components/EditorSurfaces.vue', 'renderer/src/components/EntryHistoryPanel.vue',
  'scripts/verify-s20-entry-history-ui.mjs', 'tsconfig.verify.json'
]
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 240000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })

try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD'])
  assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) {
    const target = join(worktree, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(root, relative), target)
  }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const file = join(worktree, 'renderer/src/components/EntryHistoryPanel.vue')
  const source = readFileSync(file, 'utf8')
  const mutant = source.replace('data-test="history-restore" :disabled="dirty"', 'data-test="history-restore" :disabled="false"')
  assert.notEqual(mutant, source, 'dirty restore mutation was not applied')
  writeFileSync(file, mutant)
  const compile = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npx tsc -p tsconfig.verify.json && npm run build'], worktree)
  assert.equal(compile.status, 0, compile.stderr || compile.stdout)
  const result = run(process.execPath, ['scripts/verify-s20-entry-history-ui.mjs'], worktree)
  const output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, 'dirty restore mutant unexpectedly passed')
  assert.match(output, /CHECK_HISTORY_DIRTY_BLOCKS_RESTORE/, `mutation failed at wrong assertion: ${output}`)
  console.log('PASS s20 history UI mutation 1/1 (dirty draft restore guard)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
