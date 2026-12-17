import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 's19-popover-mutate-'))
const run = (command, args, options = {}) => spawnSync(command, args, { cwd: work, encoding: 'utf8', timeout: 180000, shell: command === 'npm', ...options })
let linked = false
try {
  const added = spawnSync('git', ['worktree', 'add', '--detach', work, 'HEAD'], { cwd: root, encoding: 'utf8' })
  assert.equal(added.status, 0, added.stderr || added.stdout)
  if (existsSync(resolve(root, 'node_modules'))) {
    symlinkSync(resolve(root, 'node_modules'), resolve(work, 'node_modules'), 'junction')
    linked = true
  }
  for (const file of [
    'renderer/src/composables/usePopover.ts',
    'renderer/src/components/SelectField.vue',
    'renderer/src/components/NumberCombo.vue',
    'scripts/fixtures/s18-graph-workbench-electron.cjs',
    'scripts/verify-s18-graph-workbench.mjs'
  ]) copyFileSync(resolve(root, file), resolve(work, file))

  const target = resolve(work, 'renderer/src/composables/usePopover.ts')
  const source = readFileSync(target, 'utf8')
  const fixed = 'const height = Math.min(maxHeight, measuredHeight, Math.max(32, viewportHeight - margin * 2))'
  assert.ok(source.includes(fixed), 'missing popover mutation point')
  writeFileSync(target, source.replace(fixed, 'const height = Math.min(maxHeight, measuredHeight, 120)'), 'utf8')

  const build = run('npm', ['exec', 'electron-vite', 'build'])
  assert.equal(build.status, 0, build.stderr || build.stdout)
  const verify = run(process.execPath, ['scripts/verify-s18-graph-workbench.mjs'])
  const output = `${verify.stdout || ''}\n${verify.stderr || ''}`
  assert.notEqual(verify.status, 0, 'viewport mutation unexpectedly survived')
  assert.match(output, /CHECK_ALL_SELECT_OPTIONS_VISIBLE_/, output.slice(-2500))
  console.log('PASS popover mutation: the old one-option/short-menu cap failed in real 240/320px Electron windows')
} finally {
  if (linked) rmSync(resolve(work, 'node_modules'), { recursive: true, force: true })
  spawnSync('git', ['worktree', 'remove', '--force', work], { cwd: root, encoding: 'utf8' })
  rmSync(work, { recursive: true, force: true })
}
