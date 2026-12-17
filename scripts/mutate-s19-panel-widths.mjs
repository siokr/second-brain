import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const scratch = mkdtempSync(join(tmpdir(), 's19-panel-widths-mutate-'))
const worktree = join(scratch, 'worktree')
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })

function buildAndFail(marker) {
  const build = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npx tsc -p tsconfig.verify.json && npm run build'], worktree)
  assert.equal(build.status, 0, build.stderr || build.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-panel-widths.mjs'], worktree)
  const output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, `mutant unexpectedly passed: ${marker}`)
  assert.match(output, new RegExp(marker), output)
}

try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD'])
  assert.equal(added.status, 0, added.stderr || added.stdout)
  cpSync(join(root, 'renderer'), join(worktree, 'renderer'), { recursive: true, force: true })
  cpSync(join(root, 'scripts'), join(worktree, 'scripts'), { recursive: true, force: true })
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')

  const widthFile = join(worktree, 'renderer/src/composables/usePanelWidth.ts')
  const widthSource = readFileSync(widthFile, 'utf8')
  const noPersistence = widthSource.replace("writeNumber(currentSpec().key, width.value)", 'void writeNumber')
  assert.notEqual(noPersistence, widthSource, 'persistence mutation missing')
  writeFileSync(widthFile, noPersistence)
  buildAndFail('CHECK_WIDTH_SIDEBAR_PERSISTED')
  writeFileSync(widthFile, widthSource)

  const appFile = join(worktree, 'renderer/src/App.vue')
  const appSource = readFileSync(appFile, 'utf8')
  const noNarrowGuard = appSource.replace(':disabled="sidebarNarrow"', ':disabled="false"')
  assert.notEqual(noNarrowGuard, appSource, 'narrow guard mutation missing')
  writeFileSync(appFile, noNarrowGuard)
  buildAndFail('CHECK_WIDTH_NARROW_DISABLED')
  console.log('PASS s19 panel width mutations 2/2 (persistence, narrow guard)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
