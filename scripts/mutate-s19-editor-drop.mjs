import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's19-editor-drop-mutate-'))
const worktree = join(scratch, 'worktree')
const copied = [
  "renderer/src/lib/clipboard-images.ts",
  "renderer/src/components/EditorInlineBody.vue",
  'renderer/src/App.vue',
  'renderer/src/components/EntryEditor.vue',
  'renderer/src/composables/useEditorFileDrop.ts',
  'renderer/src/lib/markdown.ts',
  'renderer/src/lib/markdown-images.ts',
  'scripts/verify-s19-editor-drop.mjs'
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
  const editorFile = join(worktree, 'renderer/src/components/EntryEditor.vue')
  const dropFile = join(worktree, 'renderer/src/composables/useEditorFileDrop.ts')
  const editorSource = readFileSync(editorFile, 'utf8')
  const dropSource = readFileSync(dropFile, 'utf8')

  const mutations = [
    ['missing drop handler', dropFile, dropSource.replace("const files = Array.from(event.dataTransfer?.files ?? [])", "const files: File[] = []"), 'CHECK_FILE_DROP_PREVENTED'],
    ['wrong image classification', dropFile, dropSource.replace("const images = files.filter(file => file.type.startsWith('image/'))", "const images = files.filter(file => !file.type.startsWith('image/'))"), 'CHECK_DROP_IMAGE_ATTACHMENT']
  ]
  for (const [label, target, mutant, marker] of mutations) {
    assert.notEqual(mutant, target === editorFile ? editorSource : dropSource, `${label} mutation was not applied`)
    writeFileSync(editorFile, editorSource); writeFileSync(dropFile, dropSource); writeFileSync(target, mutant)
    const compile = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npx tsc -p tsconfig.verify.json && npm run build'], worktree)
    assert.equal(compile.status, 0, compile.stderr || compile.stdout)
    const result = run(process.execPath, ['scripts/verify-s19-editor-drop.mjs'], worktree)
    const output = `${result.stdout}\n${result.stderr}`
    assert.notEqual(result.status, 0, `${label} mutant unexpectedly passed`)
    assert.match(output, new RegExp(marker), `${label} failed at wrong assertion: ${output}`)
  }
  console.log('PASS s19 editor drop mutations 2/2 (missing handler, wrong image classification)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
