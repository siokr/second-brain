import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's19-editor-image-mutate-'))
const worktree = join(scratch, 'worktree')
const copied = [
  'renderer/src/components/EntryEditor.vue',
  'renderer/src/lib/markdown.ts',
  'renderer/src/lib/markdown-images.ts',
  'scripts/verify-s19-editor-image-preview.mjs'
]
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, cwd = root, timeout = 180000) => spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })

try {
  const added = run('git', ['worktree', 'add', '--detach', worktree, 'HEAD'])
  assert.equal(added.status, 0, added.stderr || added.stdout)
  for (const relative of copied) {
    const target = join(worktree, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(root, relative), target)
  }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')
  const target = join(worktree, 'renderer/src/components/EntryEditor.vue')
  const source = readFileSync(target, 'utf8')
  const mutant = source.replace("emit('body-change', setMarkdownImageWidth(props.bodyMd, selectedImageKey.value, width))", "void setMarkdownImageWidth(props.bodyMd, selectedImageKey.value, width)")
  assert.notEqual(mutant, source, 'image resize mutation was not applied')
  writeFileSync(target, mutant)
  const compile = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npx tsc -p tsconfig.verify.json && npm run build'], worktree)
  assert.equal(compile.status, 0, compile.stderr || compile.stdout)
  const result = run(process.execPath, ['scripts/verify-s19-editor-image-preview.mjs'], worktree)
  const output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, 'image resize mutant unexpectedly passed')
  assert.match(output, /CHECK_IMAGE_SIZE_WRITES_DRAFT/)
  console.log('PASS s19 editor image mutation 1/1 (size selection no longer writes draft)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
