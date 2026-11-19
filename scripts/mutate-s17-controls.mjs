import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', shell: command === 'npm' })
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}` }
}

function verifyCase(name) {
  const build = run('npm', ['run', 'build'])
  if (!build.ok) return build
  return run(process.execPath, ['scripts/verify-s17-controls.mjs', '--case', name])
}

const mutations = [
  {
    label: '移除 TemplateModal NavIcon import',
    file: 'renderer/src/components/TemplateModal.vue',
    from: "import NavIcon from './NavIcon.vue'\n",
    to: '',
    case: 'template-icons',
    expected: '模板关闭和字段删除按钮可见且有名称'
  },
  {
    label: '恢复 raised tab 边框与背景',
    file: 'renderer/src/components/EditorTabs.vue',
    from: `  border: 0;\n  border-radius: 0;\n  background: transparent;`,
    to: `  border: 1px solid var(--line);\n  border-radius: var(--ctl-radius);\n  background: var(--panel-raised);`,
    case: 'editor-tabs',
    expected: '八标签溢出时标签保持扁平且 active 仅底部强调'
  },
  {
    label: '禁用 propertiesPinned 持久化',
    file: 'renderer/src/composables/useEditorInspectorState.ts',
    from: `    propertiesPinned.value = true\n    writeBool(PINNED_KEY, true)`,
    to: `    propertiesPinned.value = true\n    // mutation: intentionally skip persistence`,
    case: 'property-surfaces',
    expected: '窄窗口临时使用浮层且保留固定偏好'
  },
  {
    label: '窄屏错误覆盖 pinned=false',
    file: 'renderer/src/composables/useEditorInspectorState.ts',
    from: `    narrowViewport.value = window.innerWidth <= NARROW_WIDTH\n    if (propertiesPinned.value && inspectorOpen.value) propertiesPopoverOpen.value = narrowViewport.value`,
    to: `    narrowViewport.value = window.innerWidth <= NARROW_WIDTH\n    if (narrowViewport.value) {\n      propertiesPinned.value = false\n      writeBool(PINNED_KEY, false)\n    }\n    if (propertiesPinned.value && inspectorOpen.value) propertiesPopoverOpen.value = narrowViewport.value`,
    case: 'property-surfaces',
    expected: '窄窗口临时使用浮层且保留固定偏好'
  },
  {
    label: 'container query 失效',
    file: 'renderer/src/components/EntryList.vue',
    from: '@container entry-list (max-width: 260px)',
    to: '@container entry-list (max-width: 0px)',
    case: 'responsive-actions',
    expected: '列表中宽仅保留文字新建且它是唯一主按钮'
  }
]

let caught = 0
let failed = false
for (const mutation of mutations) {
  const file = resolve(ROOT, mutation.file)
  const original = readFileSync(file, 'utf8')
  if (!original.includes(mutation.from)) throw new Error(`找不到变异点：${mutation.label}`)
  try {
    writeFileSync(file, original.replace(mutation.from, mutation.to), 'utf8')
    const result = verifyCase(mutation.case)
    const detected = !result.ok && result.output.includes(`✗ ${mutation.expected}`)
    console.log(`${detected ? '✓' : '✗'} ${mutation.label} → ${mutation.expected}`)
    if (detected) caught += 1
    else {
      console.log(result.output.slice(-1800))
      failed = true
    }
  } finally {
    writeFileSync(file, original, 'utf8')
  }
}

const restoredBuild = run('npm', ['run', 'build'])
const restored = restoredBuild.ok
  ? run(process.execPath, ['scripts/verify-s17-controls.mjs'])
  : restoredBuild
if (!restored.ok) {
  console.log(restored.output.slice(-2500))
  failed = true
}

console.log(`${!failed && caught === mutations.length ? '✅' : '❌'} S17 控件变异：${caught}/${mutations.length} 条变异如期变红，源码恢复后${restored.ok ? '通过' : '未通过'}`)
if (failed || caught !== mutations.length) process.exitCode = 1
