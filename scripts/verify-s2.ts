/**
 * S2 验收脚本：分支树（移动 / 重命名 / 删除保护）+ 旁支软引用 + 权重。
 *
 * 覆盖 m1-plan S2 的数据侧行为；拖拽手势本身由界面端到端（CDP）验证。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'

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

function throws(fn: () => unknown, message: string): void {
  let caught: unknown = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s2-'))
  const file = join(dir, 'verify.db')
  const app = openAppDatabase(file)
  const { roles, branches, entries, refs, weights } = app.repos

  const gamer = roles.create({ name: 'gamer' })
  const work = roles.create({ name: '社畜' })

  const game = branches.create({ roleId: gamer.id, name: '游戏' })
  const gacha = branches.create({ roleId: gamer.id, parentId: game.id, name: '抽卡' })
  const luck = branches.create({ roleId: gamer.id, name: '独立抽卡' })
  const secret = branches.create({ roleId: gamer.id, name: '严密', securityOverride: 'encrypted' })
  const proj = branches.create({ roleId: work.id, name: '项目' })

  const entry = entries.create({ primaryBranchId: gacha.id, title: '十连双黄', bodyMd: '正文', roleIds: [gamer.id] })

  // ── 重命名 ─────────────────────────────────────────
  const renamed = branches.update(gacha.id, { name: '抽卡记录' })
  equal(renamed.name, '抽卡记录', '重命名生效')

  // ── 移动：防环 / 跨角色 / 密级重算 ──────────────────
  throws(() => branches.move(game.id, gacha.id), '不能把分支挂到自己的子分支下')
  throws(() => branches.move(gacha.id, gacha.id), '不能把分支挂到自己下')
  throws(() => branches.move(gacha.id, proj.id), '不能跨角色树移动')

  // 挂到加密分支下：抽卡自身与子树密级都应被抬到 encrypted
  const moved = branches.move(gacha.id, secret.id)
  equal(moved.security, 'encrypted', '移动到更严格的父级后，自身密级被抬高')
  equal(branches.children(secret.id).length, 1, '父子关系已更新')

  // 再移回公开分支下：显式覆盖为空 → 继承 public
  const back = branches.move(gacha.id, game.id)
  equal(back.security, 'public', '移回公开父级后密级回落')

  // ── 删除保护 ───────────────────────────────────────
  throws(() => branches.remove(game.id), '还有子分支时拒绝删除')
  throws(() => branches.remove(gacha.id), '还挂着条目时拒绝删除')

  const emptyBranch = branches.create({ roleId: gamer.id, name: '待删' })
  branches.remove(emptyBranch.id)
  equal(branches.get(emptyBranch.id), null, '空分支可以删除')

  // ── 旁支软引用 ─────────────────────────────────────
  const ref = refs.add({ entryId: entry.id, branchId: luck.id, note: '跨分支聚合', weightManual: 0.8 })
  equal(ref.weight, 0.8, '手填权重覆盖自动值')
  assert(ref.autoWeight >= 0 && ref.autoWeight <= 1, '自动权重在 0–1')

  const refsOfEntry = refs.listByEntry(entry.id)
  equal(refsOfEntry.length, 1, '条目有一条旁支引用')
  equal(refsOfEntry[0]?.note, '跨分支聚合', '引用备注读回')

  const sideOfLuck = refs.listByBranch(luck.id)
  equal(sideOfLuck.length, 1, '分支侧能列出挂过来的旁支')
  equal(sideOfLuck[0]?.entryId, entry.id, '旁支指向正确条目')

  equal(weights.get('entry', entry.id)?.refInCount, 1, '条目被引用计数 +1')
  equal(weights.get('branch', luck.id)?.refInCount, 1, '旁支分支挂载计数 +1')

  throws(() => branches.remove(luck.id), '还被旁支引用时拒绝删除')

  // 权重：访问一次后自动值上升
  const before = weights.autoWeight('branch', gacha.id)
  weights.touchVisit('branch', gacha.id)
  weights.touchVisit('branch', gacha.id)
  const after = weights.autoWeight('branch', gacha.id)
  assert(after > before, '访问后分支热度上升')

  // 取消引用后计数回落
  refs.softDelete(ref.id)
  equal(weights.get('entry', entry.id)?.refInCount, 0, '取消引用后条目被引用数回落')
  equal(weights.get('branch', luck.id)?.refInCount, 0, '取消引用后分支挂载数回落')
  branches.remove(luck.id)
  equal(branches.get(luck.id), null, '取消引用后空分支可以删除')

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S2 验收通过：${checks} 项断言`)
}

try {
  main()
} catch (err) {
  console.error('\n❌ S2 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
}
