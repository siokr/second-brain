import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const app = 'renderer/src/App.vue'
const properties = 'renderer/src/composables/useDraftProperties.ts'
const stateVerifier = 'scripts/verify-s16-state.mjs'
const electronVerifier = 'scripts/verify-s16-electron.mjs'
const floatSelect = [
  'function onFloatTreeSelect(branchId: string): void {',
  '  if (branchId === editorBranchId.value) return',
  '  ensureDraftTab()',
  '  draft.primaryBranchId = branchId'
].join('\n')
const closeRemoved = [
  '    const removedTab = editorTabs.value.find(tab => tab.entryId === entryId)',
  '    if (removedTab) closeEditorTab(removedTab.id)'
].join('\n')
const mutations = [
  {
    name: '浏览分支清空编辑标签',
    file: app,
    from: 'async function selectBranch(branchId: string): Promise<void> {\n  activeBranchId.value = branchId',
    to: 'async function selectBranch(branchId: string): Promise<void> {\n  resetEditorForRole()\n  activeBranchId.value = branchId',
    expect: '✗ 浏览分支保留展开、标签、正文和脏状态'
  },
  {
    name: '编辑器浮层选择改动浏览分支',
    file: app,
    from: floatSelect,
    to: 'function onFloatTreeSelect(branchId: string): void {\n  void selectBranch(branchId)',
    expect: '✗ 编辑器目标选择不改变浏览分支和标签'
  },
  {
    name: '仅选分支不创建草稿标签',
    file: app,
    from: floatSelect,
    to: floatSelect.replace('  ensureDraftTab()\n', ''),
    expect: '✗ 空编辑器仅改分支立即创建脏标签'
  },
  ...[
    ['角色', '    draft.roleIds = on'],
    ['密级', '    draft.security = security'],
    ['模板', '    draftTemplateId.value = value']
  ].map(([label, edit]) => ({
    name: `仅改${label}不创建草稿标签`,
    file: properties,
    from: `    ensureDraftTab()\n${edit}`,
    to: edit,
    expect: `✗ 空编辑器仅改${label}立即创建脏标签`
  })),
  ...[
    ['密级', 'draft.security === security'],
    ['模板', 'draftTemplateId.value === value']
  ].map(([label, condition]) => ({
    name: `重复选择当前${label}却创建一个标签`,
    file: properties,
    from: `    if (${condition}) return\n`,
    to: '',
    expect: `✗ 空编辑器重复选择当前${label}不创建标签`
  })),
  {
    name: '模板字段改动未进入草稿',
    file: properties,
    from: '    draftFields.value = { ...draftFields.value, [key]: value }',
    to: '    // mutation: retain the old field values',
    expect: '✗ 打开条目后保留模板字段'
  },
  {
    name: '取消编辑重置所有标签',
    file: app,
    from: '  if (activeTabId.value) requestCloseTab(activeTabId.value)',
    to: '  resetEditorForRole()',
    expect: '✗ 取消干净 B 仅关闭 B，保留 A 草稿'
  },
  {
    name: '取消编辑静默丢弃脏标签',
    file: app,
    from: '  if (activeTabId.value) requestCloseTab(activeTabId.value)',
    to: '  if (activeTabId.value) closeEditorTab(activeTabId.value)',
    expect: '✗ 取消脏 B 显示现有三选项确认'
  },
  {
    name: '删除条目重置所有标签',
    file: app,
    from: closeRemoved,
    to: '    resetEditorForRole()',
    expect: '✗ 删除激活的 B 仅移除 B，保留 A 草稿'
  },
  {
    name: '删除完成后关闭当时激活的标签',
    file: app,
    from: closeRemoved,
    to: '    if (activeTabId.value) closeEditorTab(activeTabId.value)',
    expect: '✗ 删除请求返回时 B 已非激活，只移除 B，保留 A 草稿'
  },
  {
    name: 'Electron 改回固定调试端口',
    file: 'scripts/electron-ui-fixture.mjs',
    from: "'--remote-debugging-port=0'",
    to: "'--remote-debugging-port=9486'",
    verifier: electronVerifier,
    expect: 'Error: 等不到本轮 Electron 写入动态调试端口'
  },
  {
    name: 'Electron 跳过调试进程身份验证',
    file: 'scripts/electron-ui-cdp.mjs',
    from: '    if (browserPid !== pid) throw',
    to: '    if (false) throw',
    verifier: electronVerifier,
    expect: '✗ 拒绝来自非预期进程的调试端点'
  }
]

function verify(script = stateVerifier, build = true) {
  if (build) execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root, stdio: 'pipe' })
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 45000
  })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root, stdio: 'inherit' })
let caught = 0
for (const mutation of mutations) {
  const file = new URL('../' + mutation.file, import.meta.url)
  const original = readFileSync(file, 'utf8')
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const from = mutation.from.replaceAll('\n', eol)
  if (original.split(from).length !== 2) throw new Error(`变异点必须唯一：${mutation.name}`)
  try {
    writeFileSync(file, original.replace(from, mutation.to.replaceAll('\n', eol)))
    const result = verify(mutation.verifier, !mutation.verifier)
    const assertion = result.output.split(/\r?\n/).find((line) => line.startsWith(mutation.expect))
    if (result.status === 1 && assertion) {
      caught += 1
      console.log(`✓ ${mutation.name}（退出码 ${result.status}）\n${assertion}`)
    } else {
      console.log(`✗ ${mutation.name}\n${result.output}`)
    }
  } finally {
    writeFileSync(file, original)
  }
}

const final = verify()
const electron = verify(electronVerifier, false)
console.log(final.output.trimEnd())
console.log(electron.output.trimEnd())
console.log(`S16 状态变异：${caught}/${mutations.length} 条如期变红，恢复后退出码 ${final.status} / ${electron.status}`)
if (caught !== mutations.length || final.status !== 0 || electron.status !== 0) process.exitCode = 1
