import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const file = resolve(root, 'main/repos/entries.ts')
const mutations = [
  { name: '忽略当前字段损坏', from: 'if (moving) parseMoveFields(current.fields)', to: 'void current.fields', expect: 'entry 字段损坏时拒绝移动' },
  { name: '忽略历史字段损坏', from: 'parseMoveFields(row.fields)', to: 'void row.fields', expect: 'history 字段损坏时拒绝移动' },
  { name: '锁定时允许旧明文移动', from: '!requireCrypto().isUnlocked()) {', to: '(!moving && !requireCrypto().isUnlocked())) {', expect: '旧明文敏感条目锁定时拒绝移动' },
  { name: '当前空值误判为锁定', from: 'const opened = crypto.openValue(branchId, entryId, key, stored)\n        if (opened === undefined) locked = true', to: 'const opened = crypto.openValue(branchId, entryId, key, stored)\n        if (opened === null || opened === undefined) locked = true', expect: '当前合法空值可读取' },
  { name: '历史空值误判为锁定', from: 'const opened = crypto.openValue(branchId, row.entryId, key, stored)\n        if (opened === undefined) locked = true', to: 'const opened = crypto.openValue(branchId, row.entryId, key, stored)\n        if (opened === null || opened === undefined) locked = true', expect: '历史合法空值可读取' },
  { name: '跳过普通历史重写', from: "db.prepare('UPDATE entry_history SET title = :title, body_md = :bodyMd, fields = :fields WHERE id = :id')", to: "if (Object.values(view.fields).includes(null)) db.prepare('UPDATE entry_history SET title = :title, body_md = :bodyMd, fields = :fields WHERE id = :id')", expect: '加密目标原始行不含明文' },
  { name: '源权重提前写入事务外', from: '      db.transaction(() => {\n        if (keepHistory) insertHistory(current, ts)', to: "      if (moving) weights.addRefIn('branch', current.primaryBranchId, -1)\n      db.transaction(() => {\n        if (keepHistory) insertHistory(current, ts)", remove: "          weights.addRefIn('branch', current.primaryBranchId, -1)\n", expect: 'history 字段损坏全部回滚' }
]
function verify() {
  try {
    execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
    return { ok: true, output: execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s16-move.js'], { cwd: root, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (e) { return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` } }
}
let failed = false
for (const mutation of mutations) {
  const original = readFileSync(file, 'utf8')
  const normalized = original.replaceAll('\r\n', '\n')
  if (!normalized.includes(mutation.from) || (mutation.remove && !normalized.includes(mutation.remove))) throw new Error(`找不到变异点：${mutation.name}`)
  try {
    let modified = normalized.replace(mutation.from, mutation.to)
    if (mutation.remove) modified = modified.replace(mutation.remove, '')
    writeFileSync(file, modified)
    const result = verify()
    const caught = !result.ok && result.output.includes(mutation.expect)
    console.log(`${caught ? '✓' : '✗'} ${mutation.name}`)
    if (caught && mutation.name === '跳过普通历史重写') console.log(result.output.split('\n').find((line) => line.startsWith('Error: 断言失败：')))
    if (!caught) { console.log(result.output); failed = true }
  } finally { writeFileSync(file, original) }
}
const final = verify()
console.log(final.output)
if (!final.ok) failed = true
console.log(`${failed ? '❌' : '✅'} S16 变异测试：${mutations.length} 条${failed ? '有遗漏' : '全部如期变红，源码已恢复并回绿'}`)
if (failed) process.exitCode = 1




