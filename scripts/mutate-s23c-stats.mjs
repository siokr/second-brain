import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* S23C 统计查询的变异证明：
 * 把「归月偏移错」「含已软删除」「跨角色重复计数」「锁定态不裁剪」
 * 「hasHidden 语义回退」「scope 不切换」等旧逻辑分别放回去，
 * verify-s23c-stats 必须都变红；恢复后必须绿。 */
const root = fileURLToPath(new URL('..', import.meta.url))
const file = 'main/repos/stats.ts'
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) =>
  spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
}

const verifyStats = () =>
  run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s23c-stats.js'], 120000)

const mutations = [
  {
    name: '归月偏移 8→0（北京时间月界塌成同月）',
    before: 'const BEIJING_OFFSET_HOURS = 8',
    after: 'const BEIJING_OFFSET_HOURS = 0'
  },
  {
    name: '月份分布不排除已软删除条目',
    before: ['       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}', '       GROUP BY month'].join('\n'),
    after: ['       WHERE ${VISIBLE_CLAUSE}', '       GROUP BY month'].join('\n')
  },
  {
    name: '总数不排除已软删除条目',
    before: '`SELECT COUNT(*) AS n FROM entry e\n       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}`',
    after: '`SELECT COUNT(*) AS n FROM entry e\n       WHERE ${VISIBLE_CLAUSE}`'
  },
  {
    name: '角色占比不排除已软删除条目',
    before: 'WHERE r.deleted_at IS NULL AND e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}',
    after: 'WHERE r.deleted_at IS NULL AND ${VISIBLE_CLAUSE}'
  },
  {
    name: '分支热度不排除已软删除条目',
    before: 'WHERE b.deleted_at IS NULL AND e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}',
    after: 'WHERE b.deleted_at IS NULL AND ${VISIBLE_CLAUSE}'
  },
  {
    name: '锁定态不裁剪：四组统计的 visibleOnly 实参改 false',
    before: `  const byMonth = entryCountByMonth(db, visibleOnly)
  const totalEntries = entryCountTotal(db, visibleOnly)
  // 与既有 \`hasLocked\` 同口径：只有锁定态并且真有被隐藏条目时才为真。
  const hidden = visibleOnly && statsHasHidden(db)

  const scope = visibleOnly
    ? '当前按可见口径统计：以下数字仅覆盖可见（public / shared）条目，不含锁定内容。'
    : '以下数字覆盖全部现存条目；已删除条目不参与统计。'

  return {
    totalEntries,
    byMonth,
    monthSpan: byMonth.length,
    byRole: entryCountByRoleAll(db, visibleOnly),
    byBranch: entryCountByBranchAll(db, visibleOnly),`,
    after: `  const byMonth = entryCountByMonth(db, false)
  const totalEntries = entryCountTotal(db, false)
  // 与既有 \`hasLocked\` 同口径：只有锁定态并且真有被隐藏条目时才为真。
  const hidden = visibleOnly && statsHasHidden(db)

  const scope = visibleOnly
    ? '当前按可见口径统计：以下数字仅覆盖可见（public / shared）条目，不含锁定内容。'
    : '以下数字覆盖全部现存条目；已删除条目不参与统计。'

  return {
    totalEntries,
    byMonth,
    monthSpan: byMonth.length,
    byRole: entryCountByRoleAll(db, false),
    byBranch: entryCountByBranchAll(db, false),`
  },
  {
    name: 'hasHidden 语义回退：解锁态也报有隐藏',
    before: 'const hidden = visibleOnly && statsHasHidden(db)',
    after: 'const hidden = statsHasHidden(db)'
  },
  {
    name: 'hasHidden 不排除已软删除的敏感条目',
    before: "WHERE deleted_at IS NULL AND security NOT IN ('public', 'shared')",
    after: "WHERE security NOT IN ('public', 'shared')"
  },
  {
    name: 'scope 文案不随锁定状态切换',
    before: '  const scope = visibleOnly\n    ?',
    after: '  const scope = !visibleOnly\n    ?'
  },
  {
    name: '总数按 entry_role 行数累加（跨角色重复计数）',
    before: '`SELECT COUNT(*) AS n FROM entry e\n       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}`',
    after:
      '`SELECT COUNT(*) AS n FROM entry_role er\n        JOIN entry e ON e.id = er.entry_id\n       WHERE e.deleted_at IS NULL AND ${VISIBLE_CLAUSE}`'
  }
]

const original = readFileSync(join(root, file), 'utf8')
const restore = () => writeFileSync(join(root, file), original, 'utf8')

const started = Date.now()
let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const at = Date.now()
    assert.equal(
      original.split(mutation.before).length - 1,
      1,
      `${mutation.name}: target must occur exactly once in ${file}`
    )
    writeFileSync(join(root, file), original.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifyStats()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: old behavior unexpectedly passed`)
      assert.match(output, /断言失败/, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line =
        output
          .split(/\r?\n/)
          .map((text) => text.trim())
          .find((text) => text.startsWith('Error: 断言失败')) ?? ''
      console.log(
        `PASS ${label} [${mutation.name}] (${((Date.now() - at) / 1000).toFixed(1)}s) -> ${line.slice(0, 150)}`
      )
    } finally {
      restore()
    }
  }
  assert.equal(readFileSync(join(root, file), 'utf8'), original, `${file}: source was not restored`)
  compile('restored green')
  const green = verifyStats()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  const passLine =
    greenOutput
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => text.includes('✅')) ?? ''
  console.log(
    `PASS restored code: S23C stats green (${caught}/${mutations.length} mutations caught) in ${(
      (Date.now() - started) /
      1000
    ).toFixed(1)}s`
  )
  if (passLine) console.log(passLine)
} finally {
  restore()
}
