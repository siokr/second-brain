import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
function run(command, args, cwd = ROOT) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell: command === 'npm' })
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}` }
}

function verifyCase(root, name) {
  const build = run('npm', ['run', 'build'], root)
  if (!build.ok) return build
  return run(process.execPath, ['scripts/verify-s17-controls.mjs', '--case', name], root)
}

const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')

const mutations = [
  {
    label: '移除 TemplateModal NavIcon import',
    file: 'renderer/src/components/TemplateModal.vue',
    from: "import NavIcon from './NavIcon.vue'\n",
    to: '',
    case: 'template-icons',
    expectedId: 'S17-TEMPLATE-ICONS'
  },
  {
    label: '恢复 raised tab 边框与背景',
    file: 'renderer/src/components/EditorTabs.vue',
    from: `  border: 0;\n  border-radius: 0;\n  background: transparent;`,
    to: `  border: 1px solid var(--line);\n  border-radius: var(--ctl-radius);\n  background: var(--panel-raised);`,
    case: 'editor-tabs',
    expectedId: 'S17-FLAT-TABS'
  },
  {
    label: '禁用 propertiesPinned 持久化',
    file: 'renderer/src/composables/useEditorInspectorState.ts',
    from: `    propertiesPinned.value = true\n    writeBool(PINNED_KEY, true)`,
    to: `    propertiesPinned.value = true\n    // mutation: intentionally skip persistence`,
    case: 'property-surfaces',
    expectedId: 'S17-PIN-PREFERENCE'
  },
  {
    label: '窄屏错误覆盖 pinned=false',
    file: 'renderer/src/composables/useEditorInspectorState.ts',
    from: `    narrowViewport.value = window.innerWidth <= NARROW_WIDTH\n    if (propertiesPinned.value && inspectorOpen.value) propertiesPopoverOpen.value = narrowViewport.value`,
    to: `    narrowViewport.value = window.innerWidth <= NARROW_WIDTH\n    if (narrowViewport.value) {\n      propertiesPinned.value = false\n      writeBool(PINNED_KEY, false)\n    }\n    if (propertiesPinned.value && inspectorOpen.value) propertiesPopoverOpen.value = narrowViewport.value`,
    case: 'property-surfaces',
    expectedId: 'S17-PIN-PREFERENCE'
  },
  {
    label: 'container query 失效',
    file: 'renderer/src/components/EntryList.vue',
    from: '@container entry-list (max-width: 260px)',
    to: '@container entry-list (max-width: 0px)',
    case: 'responsive-actions',
    expectedId: 'S17-RESPONSIVE-CONTAINER'
  }
]

const protectedFiles = [...new Set(mutations.map(mutation => resolve(ROOT, mutation.file)))]
const before = new Map(protectedFiles.map(file => [file, digest(file)]))
const workspace = mkdtempSync(join(tmpdir(), 'second-brain-s17-mutate-'))
const linkedModules = join(workspace, 'node_modules')
let worktreeAdded = false
let caught = 0
let failed = false

try {
  const added = run('git', ['worktree', 'add', '--detach', workspace, 'HEAD'])
  if (!added.ok) throw new Error(`无法创建隔离 worktree：${added.output}`)
  worktreeAdded = true

  const changed = run('git', ['diff', '--name-only', 'HEAD'])
  if (!changed.ok) throw new Error(`无法枚举当前改动：${changed.output}`)
  for (const relative of changed.output.split(/\r?\n/).filter(Boolean)) {
    const source = resolve(ROOT, relative)
    if (!existsSync(source)) continue
    const target = resolve(workspace, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
  }
  symlinkSync(resolve(ROOT, 'node_modules'), linkedModules, 'junction')
  const compiled = run(process.execPath, [resolve(linkedModules, 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.verify.json'], workspace)
  if (!compiled.ok) throw new Error(`无法编译隔离验收依赖：${compiled.output}`)
  console.log(`✓ 隔离 worktree 已创建，复用根 node_modules：${workspace}`)

  for (const mutation of mutations) {
    const file = resolve(workspace, mutation.file)
    const original = readFileSync(file, 'utf8')
    if (!original.includes(mutation.from)) throw new Error(`找不到变异点：${mutation.label}`)
    try {
      writeFileSync(file, original.replace(mutation.from, mutation.to), 'utf8')
      const result = verifyCase(workspace, mutation.case)
      const detected = !result.ok && result.output.includes(`✗ [${mutation.expectedId}]`)
      console.log(`${detected ? '✓' : '✗'} ${mutation.label} → ${mutation.expectedId}`)
      if (detected) caught += 1
      else {
        console.log(result.output.slice(-1800))
        failed = true
      }
    } finally {
      writeFileSync(file, original, 'utf8')
    }
  }

  const restoredBuild = run('npm', ['run', 'build'], workspace)
  const restored = restoredBuild.ok
    ? run(process.execPath, ['scripts/verify-s17-controls.mjs'], workspace)
    : restoredBuild
  if (!restored.ok) {
    console.log(restored.output.slice(-2500))
    failed = true
  }
  console.log(`${!failed && caught === mutations.length ? '✅' : '❌'} S17 控件变异：${caught}/${mutations.length} 条变异如期变红，隔离源码恢复后${restored.ok ? '通过' : '未通过'}`)
} finally {
  if (existsSync(linkedModules)) unlinkSync(linkedModules)
  if (worktreeAdded) {
    const removed = run('git', ['worktree', 'remove', '--force', workspace])
    if (!removed.ok) console.error(removed.output)
  }
  rmSync(workspace, { recursive: true, force: true })
}

const untouched = protectedFiles.every(file => digest(file) === before.get(file))
console.log(`${untouched ? '✓' : '✗'} 主工作树受保护源码哈希前后一致`)
if (!untouched) failed = true
if (failed || caught !== mutations.length) process.exitCode = 1
