import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B · BRANCHES_IMPACT 锁定投影的变异证明：把旧泄漏放回主进程仓储，验收必须变红。
 * tsc -p tsconfig.verify.json（夹具直接 require out/verify 的产物）+ verify-s23b-impact-ipc.mjs。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const relative = 'main/repos/branches.ts'
const original = readFileSync(join(root, relative))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
}
const verifyImpact = () => run(process.execPath, ['scripts/verify-s23b-impact-ipc.mjs'], 180000)
const restore = () => writeFileSync(join(root, relative), original)
const assertRestored = () => assert.ok(readFileSync(join(root, relative)).equals(original), `${relative}: source bytes were not restored`)

const mutations = [
  {
    name: 'entries 计数不再过滤密级',
    before: 'const entries = count(`SELECT COUNT(*) AS c FROM entry WHERE primary_branch_id = :id AND deleted_at IS NULL AND ${visible}`)',
    after: "const entries = count('SELECT COUNT(*) AS c FROM entry WHERE primary_branch_id = :id AND deleted_at IS NULL')",
    expect: /CHECK_IMPACT_LOCKED_ONE_TWO|CHECK_IMPACT_LOCKED_SECRET_BRANCH/
  },
  {
    name: 'sideRefs 不再排除来自敏感条目的引用',
    before: 'const sideRefs = count(`SELECT COUNT(*) AS c FROM ref r JOIN entry e ON e.id = r.entry_id WHERE r.branch_id = :id AND r.deleted_at IS NULL AND e.deleted_at IS NULL AND e.${visible}`)',
    after: "const sideRefs = count('SELECT COUNT(*) AS c FROM ref WHERE branch_id = :id AND deleted_at IS NULL')",
    expect: /CHECK_IMPACT_LOCKED_PUBLIC_BRANCH/
  },
  {
    name: 'hasLocked 恒为 false（不再告知有隐藏内容）',
    before: 'hasLocked: entries !== all.entries || sideRefs !== all.sideRefs',
    after: 'hasLocked: false',
    expect: /CHECK_IMPACT_LOCKED_SECRET_BRANCH/
  },
  {
    name: 'visibleOnly 不标注（合计被当成全库总数）',
    before: '      visibleOnly: true,\n      hasLocked:',
    after: '      visibleOnly: false,\n      hasLocked:',
    expect: /CHECK_IMPACT_LOCKED_SECRET_BRANCH/
  },
  {
    name: '锁定时删除报错重新报出条目数量',
    before: "options?.vaultLocked ? '这个分支还挂着条目，先移走再删' : `这个分支还挂着 ${entries} 条条目，先移走再删`",
    after: '`这个分支还挂着 ${entries} 条条目，先移走再删`',
    expect: /CHECK_IMPACT_LOCKED_REMOVE_NO_COUNT/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = original.toString('utf8')
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    writeFileSync(join(root, relative), source.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifyImpact()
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
  const green = verifyImpact()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  assert.match(greenOutput, /PASS S23B branch impact lock projection/, `restored verification did not print PASS:\n${tail(greenOutput)}`)
  console.log(`PASS restored code: S23B branch impact lock projection green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restore()
}
assertRestored()
