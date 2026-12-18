/**
 * S23C 统计查询验收（D50 / D51）。
 *
 * 钉死六件事：
 * 1. 空库给全零 + 空数组，hasHidden=false；
 * 2. 录入月按北京时间归月：2026-01-31 23:59:59 +08 与 02-01 00:00:00 +08 分属两月；
 * 3. 已软删除条目不进总数 / 月分布 / 角色 / 分支；跨角色条目在总数只计一次；
 * 4. 锁定态（visibleOnly=true）只统计 public / shared，敏感条目不进任何数字；
 *    hasHidden 只在锁定且仍有敏感条目时为真，全部删完后回落 false；
 * 5. scope 文案随锁定状态切换，锁定态不回显数字；
 * 6. 分支热度只认 primary_branch_id（旁支 ref 不计）；统计查询纯只读。
 *
 * 不碰真实库：数据库只在临时目录里创建，结束后删除。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import {
  entryCountByBranchAll,
  entryCountByMonth,
  entryCountByRoleAll,
  entryCountTotal,
  statsHasHidden,
  statsSnapshot
} from '../main/repos/stats'
import { createTestEntryCrypto } from './lib/test-entry-crypto'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

/** 北京时间整点 → 毫秒时间戳（固定 UTC+8，无夏令时）。 */
function beijing(year: number, month: number, day: number, hour: number): number {
  return Date.UTC(year, month - 1, day, hour - 8)
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s23c-stats-'))
  const entryCrypto = createTestEntryCrypto()
  const app = openAppDatabase(join(dir, 'verify.db'), { crypto: entryCrypto })
  const { roles, branches, entries, refs } = app.repos

  try {
    // ── 空库 ──────────────────────────────────────────
    const emptyUnlocked = app.repos.stats.snapshot()
    equal(emptyUnlocked.totalEntries, 0, '空库总数 0')
    equal(emptyUnlocked.byMonth, [], '空库月分布为空数组')
    equal(emptyUnlocked.byRole, [], '空库角色占比为空数组')
    equal(emptyUnlocked.byBranch, [], '空库分支热度为空数组')
    equal(emptyUnlocked.monthSpan, 0, '空库 monthSpan=0')
    equal(emptyUnlocked.hasHidden, false, '空库 hasHidden=false')
    equal(emptyUnlocked.visibleOnly, false, '空库默认解锁口径')
    assert(!emptyUnlocked.scope.includes('可见'), '空库解锁 scope 不写「可见」')
    const emptyLocked = app.repos.stats.snapshot(true)
    equal(emptyLocked.totalEntries, 0, '空库锁定态总数 0')
    equal(emptyLocked.byMonth, [], '空库锁定态月分布为空数组')
    equal(emptyLocked.byRole, [], '空库锁定态角色占比为空数组')
    equal(emptyLocked.byBranch, [], '空库锁定态分支热度为空数组')
    equal(emptyLocked.hasHidden, false, '空库锁定态 hasHidden=false')
    equal(emptyLocked.visibleOnly, true, '锁定态回显 visibleOnly=true')
    assert(emptyLocked.scope.includes('可见'), '空库锁定 scope 含「可见」')
    equal(statsSnapshot(app.db, true), emptyLocked, '独立 statsSnapshot(true) 与仓储门面一致')

    // ── 造数据：两个角色 + 一个空角色，两个分支 ──────────
    const work = roles.create({ name: '工作' })
    const life = roles.create({ name: '生活' })
    roles.create({ name: '空角色' })
    const workBranch = branches.create({ roleId: work.id, name: '工作主分支' })
    const lifeBranch = branches.create({ roleId: life.id, name: '生活主分支' })

    const eJan = entries.create({ primaryBranchId: workBranch.id, title: '一月末', roleIds: [work.id, life.id] })
    const eFeb = entries.create({ primaryBranchId: workBranch.id, title: '二月初', roleIds: [work.id, life.id] })
    const eShared = entries.create({
      primaryBranchId: lifeBranch.id,
      title: '共享可见',
      roleIds: [life.id],
      security: 'shared'
    })
    const eEnc = entries.create({
      primaryBranchId: workBranch.id,
      title: '加密敏感',
      roleIds: [work.id],
      security: 'encrypted'
    })
    const eStrict = entries.create({
      primaryBranchId: lifeBranch.id,
      title: '严格敏感',
      roleIds: [life.id],
      security: 'strict'
    })
    const eDel = entries.create({ primaryBranchId: workBranch.id, title: '待软删', roleIds: [work.id] })
    entries.softDelete(eDel.id)
    // 旁支引用：eShared 主分支在生活，另挂到工作分支；分支热度不能把它算进工作。
    refs.add({ entryId: eShared.id, branchId: workBranch.id, weightManual: 1 })

    const stamp = (id: string, at: number): void => {
      app.db.prepare('UPDATE entry SET created_at = :c WHERE id = :id').run({ c: at, id })
    }
    // 北京时间 2026-01-31 23:59:59 = UTC 2026-01-31T15:59:59Z；下一秒即北京时间 02-01 00:00:00。
    stamp(eJan.id, Date.UTC(2026, 0, 31, 15, 59, 59))
    stamp(eFeb.id, Date.UTC(2026, 0, 31, 16, 0, 0))
    stamp(eShared.id, beijing(2026, 2, 15, 12))
    stamp(eEnc.id, beijing(2026, 3, 5, 10))
    stamp(eStrict.id, beijing(2026, 3, 20, 10))
    stamp(eDel.id, beijing(2026, 4, 10, 10))

    const monthsUnlocked = [
      { month: '2026-01', count: 1 },
      { month: '2026-02', count: 2 },
      { month: '2026-03', count: 2 }
    ]
    const monthsLocked = [
      { month: '2026-01', count: 1 },
      { month: '2026-02', count: 2 }
    ]
    const rolesUnlocked = [
      { roleId: life.id, roleName: '生活', count: 4 },
      { roleId: work.id, roleName: '工作', count: 3 }
    ]
    const rolesLocked = [
      { roleId: life.id, roleName: '生活', count: 3 },
      { roleId: work.id, roleName: '工作', count: 2 }
    ]
    const branchesUnlocked = [
      { branchId: workBranch.id, branchName: '工作主分支', roleId: work.id, count: 3 },
      { branchId: lifeBranch.id, branchName: '生活主分支', roleId: life.id, count: 2 }
    ]
    const branchesLocked = [
      { branchId: workBranch.id, branchName: '工作主分支', roleId: work.id, count: 2 },
      { branchId: lifeBranch.id, branchName: '生活主分支', roleId: life.id, count: 1 }
    ]
    const sumRoles = (slices: { count: number }[]): number => slices.reduce((n, slice) => n + slice.count, 0)
    const dbState = (): string =>
      JSON.stringify(
        app.db
          .prepare(
            `SELECT (SELECT COUNT(*) FROM entry) AS entries,
                    (SELECT COUNT(*) FROM entry_role) AS entryRoles,
                    (SELECT COUNT(*) FROM ref) AS refs,
                    (SELECT COUNT(*) FROM entry_history) AS history,
                    (SELECT COALESCE(SUM(updated_at), 0) FROM entry) AS updatedSum`
          )
          .get()
      )
    const beforeRead = dbState()

    // ── 解锁口径：软删、跨角色、北京时间月界 ──────────────
    equal(entryCountTotal(app.db), 5, '解锁总数 = 5（不含已软删除；跨角色条目只计一次）')
    equal(entryCountByMonth(app.db), monthsUnlocked, '解锁月分布：北京时间月界且无已删条目的 4 月')
    equal(entryCountByRoleAll(app.db), rolesUnlocked, '解锁角色占比：已删条目不计、空角色省略')
    equal(entryCountByBranchAll(app.db), branchesUnlocked, '解锁分支热度：只按 primary_branch_id，旁支 ref 不计、已删条目不计')
    assert(statsHasHidden(app.db), '存在敏感条目时 statsHasHidden=true')

    const unlocked = app.repos.stats.snapshot()
    equal(unlocked.totalEntries, 5, '解锁快照总数 5')
    equal(unlocked.byMonth, monthsUnlocked, '解锁快照月分布')
    equal(unlocked.byRole, rolesUnlocked, '解锁快照角色占比')
    equal(unlocked.byBranch, branchesUnlocked, '解锁快照分支热度')
    equal(unlocked.monthSpan, 3, '解锁快照覆盖 3 个月')
    equal(unlocked.visibleOnly, false, '解锁快照 visibleOnly=false')
    equal(unlocked.hasHidden, false, '解锁态 hasHidden=false（不报隐藏）')
    assert(!unlocked.scope.includes('可见'), '解锁 scope 不写「可见」')
    assert(sumRoles(unlocked.byRole) > unlocked.totalEntries, '同一 entry 属两个角色：byRole 之和大于 total')
    equal(app.repos.stats.snapshot(false), unlocked, '显式 visibleOnly=false 与默认一致')
    equal(statsSnapshot(app.db), unlocked, '独立 statsSnapshot 默认与仓储门面一致')

    // ── 锁定态：只统计 public / shared ───────────────────
    equal(entryCountTotal(app.db, true), 3, '锁定总数只含 public/shared')
    equal(entryCountByMonth(app.db, true), monthsLocked, '锁定月分布不含敏感条目所在的 3 月')
    equal(entryCountByRoleAll(app.db, true), rolesLocked, '锁定角色占比不含 encrypted/strict')
    equal(entryCountByBranchAll(app.db, true), branchesLocked, '锁定分支热度不含 encrypted/strict')

    const locked = app.repos.stats.snapshot(true)
    equal(locked.totalEntries, 3, '锁定快照总数 3（eJan + eFeb + eShared）')
    equal(locked.byMonth, monthsLocked, '锁定快照月分布')
    equal(locked.byRole, rolesLocked, '锁定快照角色占比')
    equal(locked.byBranch, branchesLocked, '锁定快照分支热度')
    equal(locked.monthSpan, 2, '锁定快照覆盖 2 个月')
    equal(locked.visibleOnly, true, '锁定快照 visibleOnly=true')
    equal(locked.hasHidden, true, '有敏感条目时锁定态 hasHidden=true（只给布尔）')
    assert(locked.scope.includes('可见'), '锁定 scope 明确标「可见」')
    assert(!/\d/.test(locked.scope), '锁定 scope 不带任何数字（不回显隐藏数量）')
    assert(locked.scope !== unlocked.scope, 'scope 随锁定状态切换')
    equal(statsSnapshot(app.db, true), locked, '独立 statsSnapshot(true) 与仓储门面一致')
    assert(sumRoles(locked.byRole) > locked.totalEntries, '锁定态 byRole 之和仍可大于 total')

    // ── 只读：所有统计调用前后库内状态不变（之后才做本用例自己的软删） ──
    equal(dbState(), beforeRead, '统计查询纯只读：entry / entry_role / ref / entry_history 与 updated_at 不变')

    // ── 敏感条目逐个软删：锁定数字不动，删光后 hasHidden 回落 ──
    entries.softDelete(eEnc.id)
    const oneLeft = app.repos.stats.snapshot(true)
    equal(oneLeft.hasHidden, true, '仍有 strict 敏感条目：锁定 hasHidden 仍为 true')
    equal(oneLeft.totalEntries, locked.totalEntries, '删掉一条敏感条目不改变锁定态可见总数')
    equal(oneLeft.byMonth, locked.byMonth, '删掉一条敏感条目不改变锁定态月分布')
    equal(oneLeft.byRole, locked.byRole, '删掉一条敏感条目不改变锁定态角色占比')
    equal(oneLeft.byBranch, locked.byBranch, '删掉一条敏感条目不改变锁定态分支热度')

    entries.softDelete(eStrict.id)
    equal(statsHasHidden(app.db), false, '敏感条目全删后 statsHasHidden=false')
    const noneLeftLocked = app.repos.stats.snapshot(true)
    const noneLeftUnlocked = app.repos.stats.snapshot()
    equal(noneLeftLocked.hasHidden, false, '敏感条目全删后锁定态 hasHidden=false')
    equal(noneLeftUnlocked.hasHidden, false, '解锁态 hasHidden 始终 false')
    equal(noneLeftLocked.totalEntries, 3, '删掉敏感条目后锁定总数回到 3 条可见现存')
    equal(noneLeftUnlocked.totalEntries, 3, '敏感条目软删后解锁总数只剩公开/共享 3 条')
    equal(noneLeftLocked.byMonth, noneLeftUnlocked.byMonth, '无敏感条目时锁定与解锁月分布一致')
    equal(noneLeftLocked.byRole, noneLeftUnlocked.byRole, '无敏感条目时锁定与解锁角色占比一致')
    equal(noneLeftLocked.byBranch, noneLeftUnlocked.byBranch, '无敏感条目时锁定与解锁分支热度一致')
    equal(noneLeftLocked.visibleOnly, true, '锁定态仍回显 visibleOnly=true')
    assert(
      noneLeftLocked.scope.includes('可见') && !noneLeftUnlocked.scope.includes('可见'),
      'scope 仍随锁定状态切换'
    )

    // ── 只读：敏感条目删完后的统计调用也不改库 ────────────
    const beforeFinalRead = dbState()
    app.repos.stats.snapshot()
    app.repos.stats.snapshot(true)
    equal(dbState(), beforeFinalRead, '全部删光后的统计调用仍不写库')

    console.log(`\n✅ S23C 统计查询验收通过：${checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('\n❌ S23C 统计查询验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
