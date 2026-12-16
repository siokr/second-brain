import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B 关系图锁定投影的变异证明：把旧泄漏放回主进程，验收必须变红。
 * 只跑 tsc -p tsconfig.verify.json（夹具直接 require out/verify 的产物）+ verify-s23b-graph-ipc.mjs。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = {
  view: 'main/graph/view-model.ts',
  index: 'main/graph/index.ts'
}
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) {
    throw new Error(`${label}: tsc failed (build error, not a graph assertion):\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
  }
}
const verifyGraph = (label) => {
  const result = run(process.execPath, ['scripts/verify-s23b-graph-ipc.mjs'], 180000)
  if (result.error || result.status === null) throw new Error(`${label}: verify did not finish: ${result.error?.message ?? ''}`)
  return result
}
function restore() {
  for (const [key, relative] of Object.entries(files)) writeFileSync(join(root, relative), originals[key])
}
function assertRestored() {
  for (const [key, relative] of Object.entries(files)) {
    assert.ok(readFileSync(join(root, relative)).equals(originals[key]), `${relative}: source bytes were not restored`)
  }
}

const mutations = [
  {
    name: 'entryCounts 无视 vaultLocked（聚合数泄漏敏感条目数）',
    file: 'view',
    before: 'const entryCounts = repos.entries.countByBranches(branchIds, vaultLocked)',
    after: 'const entryCounts = repos.entries.countByBranches(branchIds)',
    expect: /AssertionError \[ERR_ASSERTION\]: locked one-vs-two sensitive entries must be indistinguishable/
  },
  {
    name: '展开分支不再过滤敏感条目（逐条节点泄漏）',
    file: 'view',
    before: 'const expandedEntries = expandedEntriesRaw.filter((entry) => !hiddenEntry(entry))',
    after: 'const expandedEntries = expandedEntriesRaw',
    expect: /AssertionError \[ERR_ASSERTION\]: locked one-vs-two sensitive entries must be indistinguishable/
  },
  {
    name: '引用循环不再跳过敏感条目（引用数量/标识泄漏）',
    file: 'view',
    before: '    if (hiddenEntry(entry)) { hasLocked = true; continue }\n    references.push({ ...ref, locked: entry.locked === true })',
    after: '    references.push({ ...ref, locked: entry.locked === true })',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_GRAPH_LOCKED_COUNTS/
  },
  {
    name: 'counts 里重新带回 lockedEntries 数量',
    file: 'view',
    before: '    hasLocked,\n    skippedDeletedReferences\n  }',
    after: '    hasLocked,\n    ...{ lockedEntries: 1 },\n    skippedDeletedReferences\n  }',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_GRAPH_LOCKED_COUNTS/
  },
  {
    name: 'legacy 锁定提示重新报出加密数量',
    file: 'index',
    before: "  if (hasLocked) parts.push('有加密内容未显示，解锁后可显示')",
    after: '  if (hasLocked) parts.push(`有 ${layout.nodes.length} 个加密内容未显示，解锁后可显示`)',
    expect: /AssertionError \[ERR_ASSERTION\]: CHECK_GRAPH_LAYOUT_NO_COUNT/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = originals[mutation.file].toString('utf8')
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    const mutated = source.replace(mutation.before, mutation.after)
    writeFileSync(join(root, files[mutation.file]), mutated, 'utf8')
    try {
      compile(label)
      const result = verifyGraph(label)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed`)
      assert.match(output, mutation.expect, `${mutation.name}: failed at the wrong assertion, expected ${mutation.expect}, got:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map((text) => text.trim()).find((text) => text.startsWith('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line.slice(0, 150)}`)
    } finally {
      restore()
    }
  }
  assertRestored()
  compile('restored green')
  const green = verifyGraph('restored green')
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  assert.match(greenOutput, /PASS S23B graph lock projection/, `restored verification did not print PASS:\n${tail(greenOutput)}`)
  console.log(`PASS restored code: S23B graph lock projection green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restore()
}
assertRestored()
