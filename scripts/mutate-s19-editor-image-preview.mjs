import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/* 编辑框内嵌图片 + 八向自由缩放：旧行为放回去必须让验收变红。 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's19-editor-image-mutate-'))
const worktree = join(scratch, 'worktree')
const copied = [
  'renderer/src/components/EntryEditor.vue',
  'renderer/src/components/EditorInlineBody.vue',
  'renderer/src/composables/useEditorFileDrop.ts',
  'renderer/src/lib/clipboard-images.ts',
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
  const bodyFile = join(worktree, 'renderer/src/components/EditorInlineBody.vue')
  const markdownFile = join(worktree, 'renderer/src/lib/markdown.ts')
  const bodySource = readFileSync(bodyFile, 'utf8')
  const markdownSource = readFileSync(markdownFile, 'utf8')
  const mutations = [
    {
      label: 'resize no longer writes draft',
      file: bodyFile, source: bodySource,
      from: "emit('body-change', setMarkdownImageWidth(props.bodyMd, key, percent))",
      to: 'void setMarkdownImageWidth(props.bodyMd, key, percent)',
      marker: 'CHECK_IMAGE_RESIZE_WRITES_DRAFT'
    },
    {
      label: 'renderer only accepts the old four presets',
      file: markdownFile, source: markdownSource,
      from: '\\{width=(\\d{1,3})%\\}', to: '\\{width=(25|50|75|100)%\\}',
      marker: 'CHECK_IMAGE_SIZE_RENDERED'
    },
    {
      label: 'image block gets its own background (two surfaces)',
      file: bodyFile, source: bodySource,
      from: '.body-image { position:relative;display:block;align-self:flex-start;',
      to: '.body-image { background:var(--panel);position:relative;display:block;align-self:flex-start;',
      marker: 'CHECK_IMAGE_SHARED_SURFACE'
    }
  ]
  for (const mutation of mutations) {
    const mutant = mutation.source.replace(mutation.from, mutation.to)
    assert.notEqual(mutant, mutation.source, `${mutation.label}: mutation was not applied`)
    writeFileSync(mutation.file, mutant)
    const compile = run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npx tsc -p tsconfig.verify.json && npm run build'], worktree)
    assert.equal(compile.status, 0, `${mutation.label}: ${compile.stderr || compile.stdout}`)
    const result = run(process.execPath, ['scripts/verify-s19-editor-image-preview.mjs'], worktree)
    const output = `${result.stdout}\n${result.stderr}`
    assert.notEqual(result.status, 0, `${mutation.label}: mutant unexpectedly passed`)
    assert.match(output, new RegExp(`AssertionError \\[ERR_ASSERTION\\]: ${mutation.marker}`), `${mutation.label}: failed at the wrong assertion: ${output}`)
    writeFileSync(mutation.file, mutation.source)
    console.log(`PASS ${mutation.label} -> ${mutation.marker}`)
  }
  console.log('PASS s19 editor inline image mutations 3/3')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
