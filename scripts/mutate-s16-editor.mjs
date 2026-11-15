import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const saving = 'renderer/src/composables/useEditorSave.ts'
const mutations = [
  { file: saving, from: '    event.preventDefault()', to: '    // mutation: browser default remains', expect: '✗ Ctrl+S 阻止默认并落库消除脏状态' },
  { file: saving, from: 'event.isComposing || ', to: '', expect: '✗ 输入法组字期间 Ctrl+S 不保存' },
  { file: saving, from: 'if (!event.repeat) void saveWithFeedback()', to: 'void saveWithFeedback()', expect: '✗ 长按 Meta+S 阻止默认且不重复保存' },
  { file: saving, from: 'requests.set(tabId, completed)', to: 'requests.set(activeTabId.value ?? tabId, completed)', expect: '✗ 保存 A 成功后 B 不显示 A 的反馈' },
  { file: saving, from: '      if (requests.get(tabId) !== request) return false', to: '      // mutation: publish an invalid request', expect: '✗ 失效保存请求不可发布反馈' },
  { file: 'renderer/src/components/EntryEditor.vue', from: "{{ saving ? '保存中…' : '保存' }}", to: "{{ busy ? '保存中…' : '保存' }}", expect: '✗ B 不显示 A 的保存中提示' },
  { file: 'renderer/src/components/EntryEditor.vue', from: '  writeBool(PROPS_OPEN_KEY, propertiesOpen.value)', to: '  // mutation: preference is not stored', expect: '✗ 属性刷新后保持展开' },
  { file: 'renderer/src/components/EntryEditor.vue', from: 'if (props.saveFeedback?.failed) return props.saveFeedback.message', to: "if (props.saveFeedback?.failed) return '已保存'", expect: '✗ 保存失败保留草稿与脏状态并显示原因' }
]
function build() {
  execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root, stdio: 'pipe' })
}
function verify() {
  const result = spawnSync(process.execPath, [
    '--disable-warning=ExperimentalWarning', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/verify-s16-editor.mjs'
  ], { cwd: root, encoding: 'utf8', timeout: 60000 })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root, stdio: 'inherit' })
let caught = 0
let needsRebuild = false
try {
  for (const mutation of mutations) {
    const file = new URL('../' + mutation.file, import.meta.url)
    const original = readFileSync(file, 'utf8')
    if (original.split(mutation.from).length !== 2) throw new Error(`变异点必须唯一: ${mutation.file}`)
    try {
      needsRebuild = true
      writeFileSync(file, original.replace(mutation.from, mutation.to))
      build()
      const result = verify()
      const assertion = result.output.split(/\r?\n/).find((line) => line.startsWith(mutation.expect))
      if (result.status === 1 && assertion) {
        caught += 1
        console.log(`✓ 如期变红\n${assertion}`)
      } else {
        console.log(`✗ 未捕获变异 ${mutation.expect}\n${result.output}`)
      }
    } finally {
      writeFileSync(file, original)
    }
  }
} finally {
  if (needsRebuild) {
    try {
      build()
    } catch (error) {
      console.error('恢复源码后的构建失败', error)
      process.exitCode = 1
    }
  }
}
if (!process.exitCode) {
  const final = verify()
  console.log(final.output.trimEnd())
  console.log(`S16 编辑器变异：${caught}/${mutations.length} 条如期变红，恢复后退出码 ${final.status}`)
  if (caught !== mutations.length || final.status !== 0) process.exitCode = 1
}
