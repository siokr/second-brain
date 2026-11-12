/** S15 变异：把四种安静的数据损坏放回去，验收必须抓住。 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mutations = [
  {
    name: '内容变化也不留版',
    file: 'main/repos/entries.ts',
    from: 'const keepHistory = historyChanged(currentView, patch)',
    to: 'const keepHistory = false && historyChanged(currentView, patch)',
    expect: '内容变化时留一版'
  },
  {
    name: '原样保存也制造历史',
    file: 'main/repos/entries.ts',
    from: 'const keepHistory = historyChanged(currentView, patch)',
    to: 'const keepHistory = true || historyChanged(currentView, patch)',
    expect: '原样保存不新增历史'
  },
  {
    name: '敏感历史存解密后的标题',
    file: 'main/repos/entries.ts',
    from: 'title: current.title,\n        bodyMd: current.bodyMd,',
    to: 'title: (get(current.id) as Entry).title,\n        bodyMd: current.bodyMd,',
    expect: '敏感标题历史以密文落盘'
  },
  {
    name: '备份验证漏掉历史表',
    file: 'main/backup/index.ts',
    from: "  'entry_history',\n",
    to: '',
    expect: '备份可还原校验包含版本历史表'
  }
]

function runVerify() {
  try {
    execFileSync(
      process.execPath,
      [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }
    )
    return {
      ok: true,
      output: execFileSync(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s15.js'],
        { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }
      )
    }
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

let failed = false
for (const mutation of mutations) {
  const path = resolve(ROOT, mutation.file)
  const original = readFileSync(path, 'utf8')
  if (!original.includes(mutation.from)) {
    console.log(`✗ ${mutation.name}：找不到变异点`)
    failed = true
    continue
  }
  try {
    writeFileSync(path, original.replace(mutation.from, mutation.to), 'utf8')
    const result = runVerify()
    const caught = !result.ok && result.output.includes(mutation.expect)
    console.log(`${caught ? '✓' : '✗'} ${mutation.name}`)
    if (!caught) {
      console.log(result.output.slice(-800))
      failed = true
    }
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}

const final = runVerify()
if (!final.ok) {
  console.log(final.output)
  failed = true
}
console.log(`\n${failed ? '❌' : '✅'} S15 变异测试：${mutations.length} 条${failed ? '有遗漏' : '全部如期变红，源码已恢复并回绿'}`)
if (failed) process.exitCode = 1
