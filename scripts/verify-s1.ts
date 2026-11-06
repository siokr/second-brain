/**
 * S1 验收脚本（m1-plan）：建角色 → 建分支 → 建条目 → 重启 → 读回。
 *
 * 不依赖 Electron GUI，直接用 Node 跑：
 *   npm run verify:s1
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { LATEST_VERSION } from '../main/db/migrations'
import { createNoopCryptoProvider } from '../main/crypto/provider'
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

function throws(fn: () => unknown, message: string): void {
  let threw = false
  try {
    fn()
  } catch {
    threw = true
  }
  assert(threw, message)
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s1-'))
  const file = join(dir, 'verify.db')

  /* 加密分支里的条目需要加密层（S8.4）。用快速适配器：真 AES-GCM，但跳过 scrypt——
   * S1 测的是数据层，KDF 由 S8.1 单独验。 */
  const entryCrypto = createTestEntryCrypto()

  console.log(`临时库：${file}`)
  console.log(`目标 schema 版本：${LATEST_VERSION}`)

  let roleId = ''
  let branchId = ''
  let childId = ''
  let otherBranchId = ''
  let entryId = ''
  let refId = ''

  // ── 第一次打开：写入 ────────────────────────────────
  {
    const app = openAppDatabase(file, { crypto: entryCrypto })
    console.log(`迁移：${JSON.stringify(app.migration)}`)
    assert(app.migration.to === LATEST_VERSION, '迁移到最新版本')
    assert(app.migration.applied[0] === 1, '首次打开应用了 v1')

    const { roles, branches, templates, entries, refs, weights } = app.repos
    const crypto = createNoopCryptoProvider()
    assert(crypto.encrypts === false, 'no-op 加密实现默认不加密')


    const role = roles.create({ name: 'gamer', icon: '🎮', sort: 1 })
    roleId = role.id
    assert(role.name === 'gamer' && role.deletedAt === null, '建角色')

    branchId = branches.create({ roleId, name: '游戏' }).id
    childId = branches.create({ roleId, parentId: branchId, name: '抽卡' }).id
    otherBranchId = branches.create({ roleId, name: '独立抽卡' }).id
    const secretBranchId = branches.create({ roleId, name: '严密', securityOverride: 'encrypted' }).id

    const child = branches.get(childId)
    assert(child?.security === 'public', '子分支继承父分支密级')
    assert(child?.parentId === branchId, '分支父子关系')

    throws(
      () => branches.create({ roleId, parentId: secretBranchId, name: '泄密', securityOverride: 'public' }),
      '子分支越级放开密级应被拒绝'
    )

    const template = templates.create({
      name: '抽卡记录',
      fields: [
        { key: 'game', type: 'text' },
        { key: 'pulls', type: 'number' },
        { key: 'got', type: 'boolean' }
      ]
    })
    assert(template.fields.length === 3, '模板字段持久化')

    const entry = entries.create({
      primaryBranchId: childId,
      title: '十连双黄',
      bodyMd: '这是正文',
      templateId: template.id,
      fields: { game: '原神', pulls: 10, got: true },
      roleIds: [roleId],
      security: 'shared'
    })
    entryId = entry.id
    assert(entry.roleIds.length === 1 && entry.roleIds[0] === roleId, '条目的角色多值')

    throws(
      () => entries.create({ primaryBranchId: secretBranchId, title: '越级', security: 'public' }),
      '条目密级不能比所在分支更公开'
    )

    const secretEntry = entries.create({ primaryBranchId: secretBranchId, title: '不该外泄的一条' })
    equal(secretEntry.security, 'encrypted', '条目默认继承分支密级')

    const ref = refs.add({ entryId, branchId: otherBranchId, note: '跨分支聚合一次抽卡' })
    refId = ref.id
    assert(ref.note === '跨分支聚合一次抽卡', 'ref 备注')
    assert(ref.weight > 0 && ref.weight <= 1, '自动权重落在 0–1')

    // 权重统计：条目被 1 条 ref 指向；主分支挂 1 条（主路径）；旁支分支挂 1 条（旁支）
    weights.touchVisit('entry', entryId)
    equal(weights.get('entry', entryId)?.visitCount, 1, '条目访问计数 +1')
    equal(weights.get('entry', entryId)?.refInCount, 1, '条目被引用数 = 1')
    equal(weights.get('branch', childId)?.refInCount, 1, '主分支挂着 1 条条目')
    equal(weights.get('branch', otherBranchId)?.refInCount, 1, '旁支分支挂着 1 条引用')

    assert(weights.autoWeight('entry', entryId) > 0, '访问后自动权重 > 0')

    app.close()
  }

  // ── 第二次打开：重启读回 ────────────────────────────
  {
    const app = openAppDatabase(file, { crypto: entryCrypto })
    assert(app.migration.applied.length === 0, '重启后不再重复迁移')
    equal(app.migration.from, LATEST_VERSION, '重启时 schema 版本已是最新')

    const { roles, branches, entries, refs, attachments } = app.repos


    const role = roles.get(roleId)
    assert(role?.name === 'gamer', '重启后角色还在')

    const entry = entries.get(entryId)
    assert(entry !== null, '重启后条目还在')
    equal(entry?.title, '十连双黄', '标题读回')
    equal(entry?.bodyMd, '这是正文', '正文读回')
    equal(entry?.fields, { game: '原神', pulls: 10, got: true }, '结构化字段读回')
    equal(entry?.security, 'shared', '密级读回')
    equal(entry?.roleIds, [roleId], '角色关联读回')

    const list = entries.listByBranch(childId)
    equal(list.length, 1, '按分支列条目')

    const refsOfEntry = refs.listByEntry(entryId)
    equal(refsOfEntry.length, 1, '重启后旁支引用还在')
    equal(refsOfEntry[0]?.note, '跨分支聚合一次抽卡', '引用备注读回')

    const weighted = refs.setWeight(refId, 0.9)
    equal(weighted.weight, 0.9, '手填权重覆盖自动值')

    const attachment = attachments.add({
      entryId,
      sha256: 'a'.repeat(64),
      filename: 'shot.png',
      mime: 'image/png',
      size: 2048
    })
    assert(attachment.parsed === false, '附件默认不解析')
    equal(attachments.add({ entryId, sha256: 'a'.repeat(64), filename: 'again.png', size: 2048 }).id, attachment.id, '同 sha256 不重复登记')

    refs.softDelete(refId)
    equal(refs.listByEntry(entryId).length, 0, '软删除后不再列出')
    equal(app.repos.weights.get('entry', entryId)?.refInCount, 0, '软删除引用后条目被引用数回落')

    const branchesOfRole = branches.listByRole(roleId)
    equal(branchesOfRole.length, 4, '按角色列分支')

    // countByRole（S4.6 · U20）：命令面板的「N 条」不能靠 listByBranch().length 数，
    // 后者默认 limit=200，超过 200 条的分支会数少。
    equal(entries.countByRole(roleId), 1, 'countByRole 统计该角色下的条目数')

    const bulkRole = roles.create({ name: '批量', sort: 9 })
    equal(entries.countByRole(bulkRole.id), 0, '没有条目的角色统计为 0')
    const bulkBranch = branches.create({ roleId: bulkRole.id, name: '批量' })
    for (let i = 0; i < 205; i += 1) {
      entries.create({ primaryBranchId: bulkBranch.id, title: `第 ${i + 1} 条`, roleIds: [bulkRole.id] })
    }
    equal(entries.listByBranch(bulkBranch.id).length, 200, 'listByBranch 默认上限 200（这正是不能拿它数条目的原因）')
    equal(entries.countByRole(bulkRole.id), 205, 'countByRole 越过 200 上限，数满 205 条')

    app.close()
  }

  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S1 验收通过：${checks} 项断言`)
}

try {
  main()
} catch (err) {
  console.error('\n❌ S1 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
}
