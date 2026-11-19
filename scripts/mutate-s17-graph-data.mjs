import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const file = resolve(ROOT, 'main/repos/graph-preferences.ts')
const original = readFileSync(file, 'utf8')
const from = "WHERE scope_key = :scopeKey AND layout_key = :layoutKey AND fixed = 1"
const to = "WHERE :scopeKey = :scopeKey AND layout_key = :layoutKey AND fixed = 1"

if (!original.includes(from)) throw new Error('找不到 scope 隔离变异点')

function run(command, args) {
  try {
    return { ok: true, output: execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

function runVerify() {
  const compiled = run(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'])
  if (!compiled.ok) return compiled
  return run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s17-graph-data.js'])
}

try {
  writeFileSync(file, original.replace(from, to), 'utf8')
  const mutated = runVerify()
  if (mutated.ok || !mutated.output.includes('不同 scope 隔离')) {
    throw new Error(`去掉 scope 过滤后没有在预期断言变红：\n${mutated.output}`)
  }
  console.log('✓ 去掉位置查询的 scope 过滤后，「不同 scope 隔离」断言如期变红')
} finally {
  writeFileSync(file, original, 'utf8')
}

const restored = runVerify()
if (!restored.ok) throw new Error(`源码恢复后没有回绿：\n${restored.output}`)
console.log('✅ S17 图数据变异测试：1 条如期变红，源码恢复后回绿')
