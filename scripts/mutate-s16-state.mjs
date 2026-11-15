import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const file = new URL('../renderer/src/App.vue', import.meta.url)
const original = readFileSync(file, 'utf8')
const eol = original.includes('\r\n') ? '\r\n' : '\n'
const browseFailure = '✗ 浏览分支保留展开、标签、正文和脏状态'
const mutations = [
  {
    name: '浏览分支清空编辑标签',
    from: ['async function selectBranch(branchId: string): Promise<void> {', '  activeBranchId.value = branchId'],
    to: ['async function selectBranch(branchId: string): Promise<void> {', '  cancelEdit()', '  activeBranchId.value = branchId'],
    expect: browseFailure
  },
  {
    name: '点分支自动收起树',
    from: ['async function pickBranch(branchId: string): Promise<void> {'],
    to: ['async function pickBranch(branchId: string): Promise<void> {', '  treeOpen.value = false'],
    expect: browseFailure
  },
  {
    name: '编辑器浮层选择改动浏览分支',
    from: ['function onFloatTreeSelect(branchId: string): void {', '  draft.primaryBranchId = branchId'],
    to: ['function onFloatTreeSelect(branchId: string): void {', '  void selectBranch(branchId)'],
    expect: '✗ 编辑器目标选择不改变浏览分支和标签'
  }
]

function verify() {
  execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root, stdio: 'pipe' })
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/verify-s16-state.mjs'], {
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
  const from = mutation.from.join(eol)
  if (original.split(from).length !== 2) throw new Error(`变异点必须唯一：${mutation.name}`)
  try {
    writeFileSync(file, original.replace(from, mutation.to.join(eol)))
    const result = verify()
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
console.log(final.output.trimEnd())
console.log(`S16 状态变异：${caught}/${mutations.length} 条如期变红，恢复后退出码 ${final.status}`)
if (caught !== mutations.length || final.status !== 0) process.exitCode = 1
