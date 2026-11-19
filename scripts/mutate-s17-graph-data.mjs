import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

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

const mutations = [
  {
    id: 'position-scope-filter',
    file: 'main/repos/graph-preferences.ts',
    from: 'WHERE scope_key = :scopeKey AND layout_key = :layoutKey AND fixed = 1',
    to: 'WHERE :scopeKey = :scopeKey AND layout_key = :layoutKey AND fixed = 1',
    expect: '不同 scope 隔离'
  },
  {
    id: 'position-layout-filter',
    file: 'main/repos/graph-preferences.ts',
    from: "  const clearPositions = db.prepare(\n    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND layout_key = :layoutKey'\n  )",
    to: "  const clearPositions = db.prepare(\n    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND :layoutKey = :layoutKey'\n  )",
    expect: 'clear 的 layout 过滤不误删其它布局数据'
  },
  {
    id: 'expansion-scope-filter',
    file: 'main/repos/graph-preferences.ts',
    from: 'SELECT branch_id FROM graph_expansion WHERE scope_key = :scopeKey AND pinned = 1 ORDER BY branch_id ASC',
    to: 'SELECT branch_id FROM graph_expansion WHERE :scopeKey = :scopeKey AND pinned = 1 ORDER BY branch_id ASC',
    expect: '固定展开不同 scope 隔离'
  },
  {
    id: 'fixed-runtime-boolean',
    file: 'main/repos/graph-preferences.ts',
    from: "const fixed = boolean(input.fixed, 'fixed')",
    to: 'const fixed = input.fixed',
    expect: 'fixed 必须是 runtime boolean'
  },
  {
    id: 'ordinary-export-leaks-preferences',
    file: 'main/export/json.ts',
    from: '  return {\n    schemaVersion:',
    to: "  return {\n    ...({ graphPositions: ['role:r1'] } as Record<string, unknown>),\n    schemaVersion:",
    expect: '普通 JSON 导出结构不含图偏好字段'
  }
]

for (const mutation of mutations) {
  const file = resolve(ROOT, mutation.file)
  const original = readFileSync(file, 'utf8')
  if (!original.includes(mutation.from)) throw new Error(`[${mutation.id}] 找不到稳定变异点`)
  try {
    writeFileSync(file, original.replace(mutation.from, mutation.to), 'utf8')
    const mutated = runVerify()
    if (mutated.ok || !mutated.output.includes(mutation.expect)) {
      throw new Error(`[${mutation.id}] 未在预期断言变红：\n${mutated.output}`)
    }
    console.log(`✓ [${mutation.id}] ${mutation.expect}`)
  } finally {
    writeFileSync(file, original, 'utf8')
  }
}

const restored = runVerify()
if (!restored.ok) throw new Error(`源码恢复后没有回绿：\n${restored.output}`)
console.log(`✅ S17 图数据变异测试：${mutations.length} 条如期变红，源码恢复后回绿`)
