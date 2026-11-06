/**
 * S8.4 验收：加密接进仓储。
 *
 * 这个切片之前，`main/crypto` 是个没人调用的模块（零调用方）。
 * 接上之后，**仓储层写入的就是密文、读出的就是明文**——加密从"能力"变成"事实"。
 *
 * 判据不是"能加能解"，而是这些**接错位置就会静默出错**的地方：
 *   ① 写进库的是密文（绕过仓储直查）
 *   ② 通过仓储读出来是明文，且类型对
 *   ③ 锁定时读不炸：返回 locked 占位，不是抛错、也不是漏密文
 *   ④ 未解锁时写必须报错（不能静默写明文）
 *   ⑤ 四个象限：改标题不改正文时，正文的密文不能被重写
 *   ⑥ 降密级（encrypted → public）要把密文解回明文，锁定时拒绝
 *   ⑦ 非加密分支完全不受影响
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault, VaultError, isSealed } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import type { FieldValue } from '../shared/domain'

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

function throws(fn: () => unknown, message: string): unknown {
  let caught: unknown = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s84-'))
  const dbPath = join(dir, 'second-brain.db')

  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
  const { roles, branches, entries } = app.repos

  const role = roles.create({ name: 'gamer' })
  const plainBranch = branches.create({ roleId: role.id, name: '游戏' })
  const secretBranch = branches.create({
    roleId: role.id,
    name: '体检',
    securityOverride: 'encrypted'
  })

  vault = new Vault(new VaultStore(join(dir, 'vault')), app.db)
  await vault.initialize('主密码 2026')

  /** 直查原始行（绕过仓储），验证"库里存的到底是什么" */
  function raw(id: string): { title: string; body: string; fields: string } {
    return app.db
      .prepare('SELECT title, body_md AS body, fields FROM entry WHERE id = :id')
      .get<{ title: string; body: string; fields: string }>({ id })!
  }

  /* ── 1.	① 写进库的是密文（不是靠界面遮住明文）──────────
   * 这条抓的是「加密只在显示层做」——那种实现界面上完全正常，
   * 但只要拿到 .db 文件就全漏。
   */
  {
    const entry = entries.create({
      primaryBranchId: secretBranch.id,
      title: '体检报告 2026-11',
      bodyMd: '血压 118/76，血脂偏高',
      roleIds: [role.id],
      fields: { ldl: 3.8, flagged: true, note: '医生说三个月后复查' }
    })

    const row = raw(entry.id)
    assert(isSealed(row.title), '① 标题在库里是密文')
    assert(isSealed(row.body), '① 正文在库里是密文')
    assert(!row.title.includes('体检'), '① 库里搜不到标题原文')
    assert(!row.body.includes('血压'), '① 库里搜不到正文原文')

    // fields 是**按 key** 密封（S8.1 定的），所以每个值都该是密文
    const storedFields = JSON.parse(row.fields) as Record<string, unknown>
    for (const [key, value] of Object.entries(storedFields)) {
      assert(typeof value === 'string' && isSealed(value), `① 字段「${key}」在库里是密文`)
    }
    assert(!row.fields.includes('三个月后复查'), '① 库里搜不到字段原文')
    assert(!row.fields.includes('3.8'), '① 库里搜不到数字原文')

    // 整个库文件里也搜不到
    app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const bytes = readFileSync(dbPath)
    assert(!bytes.includes(Buffer.from('血压 118/76', 'utf8')), '① 库文件字节里搜不到正文原文')
  }

  /* ── 2.	② 读出来是明文，类型也对 ─────────────────────── */
  {
    const list = entries.listByBranch(secretBranch.id)
    equal(list.length, 1, '② 能列出加密分支的条目')
    const entry = list[0]!

    equal(entry.title, '体检报告 2026-11', '② 标题读回明文')
    equal(entry.bodyMd, '血压 118/76，血脂偏高', '② 正文读回明文')
    equal(entry.fields.ldl, 3.8, '② 数字字段读回数字（不是字符串）')
    equal(typeof entry.fields.ldl, 'number', '② 数字字段类型正确')
    equal(entry.fields.flagged, true, '② 布尔字段读回布尔')
    equal(typeof entry.fields.flagged, 'boolean', '② 布尔字段类型正确')
    equal(entry.fields.note, '医生说三个月后复查', '② 文本字段读回明文')
    assert(entry.locked === undefined || entry.locked === false, '② 解锁状态下不应标记 locked')

    // get 与 listByBranch 必须一致
    equal(entries.get(entry.id)!.title, '体检报告 2026-11', '② get() 与 listByBranch() 结果一致')
  }

  /* ── 3.	⑦ 非加密分支完全不受影响 ──────────────────────── */
  {
    const open = entries.create({
      primaryBranchId: plainBranch.id,
      title: '公开的标题',
      bodyMd: '公开的正文',
      roleIds: [role.id],
      fields: { pulls: 10 }
    })
    const row = raw(open.id)
    assert(!isSealed(row.title), '⑦ 非加密分支的标题在库里是明文')
    equal(entries.get(open.id)!.title, '公开的标题', '⑦ 非加密分支读回正常')
    equal(entries.get(open.id)!.fields.pulls, 10, '⑦ 非加密分支字段类型正常')
  }

  /* ── 4.	③ 锁定时读不炸：占位而不是抛错、也不漏密文 ─────
   * 这条最容易被写错：抛错会让「列表里有一条加密条目」变成整页打不开。
   */
  {
    vault!.lock()

    const list = entries.listByBranch(secretBranch.id)
    equal(list.length, 1, '③ 锁定状态下仍能列出条目（不能整页失败）')
    const entry = list[0]!
    equal(entry.locked, true, '③ 锁定时条目标记 locked')
    equal(entry.title, '', '③ 锁定时标题清空（不把密文漏给界面）')
    equal(entry.bodyMd, '', '③ 锁定时正文清空')
    equal(entry.fields, {}, '③ 锁定时字段清空')
    assert(!JSON.stringify(entry).includes('sbenc:'), '③ 锁定时条目对象里不得出现任何密文前缀')

    // 非加密分支锁定时照常可读
    const openList = entries.listByBranch(plainBranch.id)
    equal(openList[0]!.title, '公开的标题', '③ 锁定时非加密分支仍可读')
    equal(openList[0]!.locked === undefined || openList[0]!.locked === false, true, '③ 非加密条目不应标 locked')

    // ④ 未解锁时写必须报错
    const e = throws(
      () =>
        entries.create({
          primaryBranchId: secretBranch.id,
          title: '锁着还想写',
          roleIds: [role.id]
        }),
      '④ 未解锁时写入加密分支必须报错（不能静默写明文）'
    )
    assert((e as VaultError).code === 'NO_KEY', '④ 未解锁写入报 NO_KEY')
    assert(
      /解锁|锁定/.test((e as VaultError).message),
      `④ 报错要说清要先解锁：${(e as VaultError).message}`
    )

    // 报错之后库里不该多出一条（不能写了一半）
    const count = app.db
      .prepare('SELECT COUNT(*) AS n FROM entry WHERE primary_branch_id = :b AND deleted_at IS NULL')
      .get<{ n: number }>({ b: secretBranch.id })!
    equal(Number(count.n), 1, '④ 写入失败后库里没有多出条目')
  }

  /* ── 5.	⑤ 改标题不能重写正文的密文 ─────────────────────
   * 读→改→写 的朴素实现会：解开正文 → 再加密 → 密文变了。
   * 密文变化本身不是错误，但**锁定时会直接丢正文**（解不开、写成空）。
   * 正确做法是「没改的字段原样保留」。
   */
  {
    await vault!.unlock('主密码 2026')
    const list = entries.listByBranch(secretBranch.id)
    const before = raw(list[0]!.id)

    entries.update(list[0]!.id, { title: '体检报告 2026-12' })
    const after = raw(list[0]!.id)

    equal(after.body, before.body, '⑤ 只改标题时，正文的密文逐字节不变（没被重写）')
    assert(after.title !== before.title, '⑤ 标题的密文确实变了')
    equal(entries.get(list[0]!.id)!.title, '体检报告 2026-12', '⑤ 新标题能读回')
    equal(entries.get(list[0]!.id)!.bodyMd, '血压 118/76，血脂偏高', '⑤ 正文仍然完好')

    // fields 同理：不动 fields 时密文不该变
    const fieldsBefore = before.fields
    entries.update(list[0]!.id, { title: '体检报告 2026-12' })
    equal(raw(list[0]!.id).fields, fieldsBefore, '⑤ 不动 fields 时字段密文逐字节不变')
  }

  /* ── 6.	⑥ 降密级：encrypted → public ────────────────────
   * 分支是 public，条目曾被标成 encrypted。改回 shared 时
   * 必须把密文解回明文，否则库里留下一条"security=shared 但内容是密文"的怪条目。
   */
  {
    const branch = branches.create({ roleId: role.id, name: '可降级' })
    const entry = entries.create({
      primaryBranchId: branch.id,
      title: '先加密',
      bodyMd: '机密内容',
      security: 'encrypted',
      roleIds: [role.id],
      fields: { lvl: 5 }
    })
    assert(isSealed(raw(entry.id).title), '⑥ 先确认它确实是密文')

    entries.update(entry.id, { security: 'shared' })
    const row = raw(entry.id)
    assert(!isSealed(row.title), '⑥ 降级后标题变回明文')
    assert(!isSealed(row.body), '⑥ 降级后正文变回明文')
    equal(row.title, '先加密', '⑥ 明文内容正确')
    equal(row.body, '机密内容', '⑥ 明文正文正确')
    const storedFields = JSON.parse(row.fields) as Record<string, FieldValue>
    equal(storedFields.lvl, 5, '⑥ 降级后字段还原成数字且不再是密文')

    /* 锁定状态下降级必须拒绝——否则只能把内容写成空，等于丢数据 */
    const lockedBranch = branches.create({ roleId: role.id, name: '锁着降级' })
    const lockedEntry = entries.create({
      primaryBranchId: lockedBranch.id,
      title: '锁前加密',
      security: 'encrypted',
      roleIds: [role.id]
    })
    vault!.lock()
    const err = throws(
      () => entries.update(lockedEntry.id, { security: 'shared' }),
      '⑥ 锁定状态下不能把密级降回公开'
    )
    assert((err as VaultError).code === 'NO_KEY', '⑥ 降级失败报 NO_KEY')
    // 库里那条不该被改坏
    await vault!.unlock('主密码 2026')
    assert(isSealed(raw(lockedEntry.id).title), '⑥ 降级失败后原密文仍在（没被写成空）')
    equal(entries.get(lockedEntry.id)!.title, '锁前加密', '⑥ 降级失败后内容仍可解出')
  }

  /* ── 7.	按 key 密封的 AAD 绑定：字段密文不能挪位置 ──────
   * 把 ldl 的密文塞到 note 的位置。AAD 里含字段名，所以它解不开。
   *
   * 关键断言是**不能整条读取都失败**：一条内容坏掉，
   * 后果应该是「这一条读不出来」，而不是「这个分支打不开」。
   */
  {
    const list = entries.listByBranch(secretBranch.id)
    const entry = list[0]!
    const storedFields = JSON.parse(raw(entry.id).fields) as Record<string, string>
    app.db
      .prepare('UPDATE entry SET fields = :f WHERE id = :id')
      .run({
        f: JSON.stringify({ ...storedFields, note: storedFields.ldl }),
        id: entry.id
      })

    let broken: ReturnType<typeof entries.get> = null
    let crashed: unknown = null
    try {
      broken = entries.get(entry.id)
    } catch (err) {
      crashed = err
    }
    assert(
      crashed === null,
      `③ 单个字段解不开不能拖垮整条读取——实际抛出：${
        crashed instanceof Error ? crashed.message : String(crashed)
      }`
    )
    assert(broken !== null, '③ 坏字段不应让整条条目消失')
    assert(broken!.locked === true, '③ 有字段解不开时整条标记为读不出来')
    equal(broken!.fields, {}, '③ 读不出来时不返回半截字段（免得界面显示错位数据）')
    // 其它条目不受影响
    equal(entries.listByBranch(plainBranch.id).length, 1, '③ 别的分支完全不受影响')
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.4 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S8.4 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
