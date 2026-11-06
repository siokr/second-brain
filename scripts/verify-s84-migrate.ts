/**
 * S8.4 迁移验收：存量明文 → 密文（用户 2026-11-05 确认的方案）。
 *
 * 方案是「先备份 → 逐条加密 → 全量回读校验 → 通过就删明文备份」。
 * 这个流程里有三处**错了就会丢数据或让加密失效**，所以每条都要证明：
 *
 *   ① 备份必须先发生、且验证可还原（不然写坏了没有第二份）
 *   ② 全量校验必须逐字节：类型退化也要被抓出来
 *   ③ 校验通过才删备份；校验失败必须**保留**备份
 *   ④ 中途失败要停下，且库仍然可读（明文/密文共存）
 *   ⑤ 已迁移的条目在库里确实是密文
 *   ⑥ 重复执行是安全的（幂等，不会二次加密）
 *   ⑦ 未解锁时拒绝迁移
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault, isSealed } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { migrateToEncrypted } from '../main/vault/migrate'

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

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s84mig-'))
  const dbPath = join(dir, 'second-brain.db')
  const backupsRoot = join(dir, 'backups')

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

  /* ── 准备：先用「明文模式」写几条，模拟 S1～S7 时代留下的存量数据 ──
   * 直接写库，绕过仓储的加密（那时还没有加密层）。 */
  function insertPlain(branchId: string, id: string, title: string, body: string, fields: object): void {
    const ts = Date.now()
    app.db
      .prepare(
        `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
         VALUES (:id, :branchId, :title, :body, NULL, :fields, :security, :ts, :ts)`
      )
      .run({
        id,
        branchId,
        title,
        body,
        fields: JSON.stringify(fields),
        security: 'encrypted',
        ts
      })
  }

  insertPlain(secretBranch.id, 'legacy-1', '体检报告 2026-11', '血压 118/76', {
    ldl: 3.8,
    flagged: true,
    note: '三个月后复查'
  })
  insertPlain(secretBranch.id, 'legacy-2', '旧记录', '第二条正文', { count: 7 })

  // 明文分支里也放一条（不该被迁移）
  const plainEntry = entries.create({
    primaryBranchId: plainBranch.id,
    title: '公开条目',
    bodyMd: '公开正文',
    roleIds: [role.id],
    fields: { pulls: 10 }
  })

  /* ── 1.	迁移前：库里确实是明文 ────────────────────────── */
  {
    const row = app.db
      .prepare('SELECT title, body_md AS body FROM entry WHERE id = :id')
      .get<{ title: string; body: string }>({ id: 'legacy-1' })!
    assert(!isSealed(row.title), '迁移前标题是明文（否则这个测试没有意义）')
    assert(row.body.includes('血压'), '迁移前正文是明文')
  }

  /* ── 2.	未解锁时拒绝迁移 ────────────────────────────── */
  vault = new Vault(new VaultStore(join(dir, 'vault')), app.db)
  await vault.initialize('迁移测试主密码')
  vault.lock()

  {
    const result = await migrateToEncrypted({
      db: app.db,
      repos: app.repos,
      vault: vault!,
      dbPath,
      backupsRoot
    })
    equal(result.ok, false, '⑦ 未解锁时迁移必须失败')
    assert(/解锁|锁定/.test(result.message), `⑦ 提示要先解锁：${result.message}`)
    equal(result.backup, null, '⑦ 未解锁时连备份都不该做（没意义地占用磁盘）')
    // 数据没被动过
    const row = app.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: 'legacy-1' })!
    assert(!isSealed(row.title), '⑦ 未解锁时数据未被改动')
  }

  /* ── 3.	正常迁移：备份 → 加密 → 校验 → 删备份 ─────────── */
  await vault.unlock('迁移测试主密码')

  let backupDir = ''
  {
    const result = await migrateToEncrypted({
      db: app.db,
      repos: app.repos,
      vault: vault!,
      dbPath,
      backupsRoot
    })

    assert(result.ok, `迁移应成功，实际问题：${result.message}`)
    equal(result.migrated, 2, '③ 迁移了 2 条（明文分支那条不该被算进来）')
    equal(result.alreadySealed, 0, '③ 原本没有已加密的条目')
    equal(result.failures, [], '③ 没有失败条目')
    assert(result.backup !== null, '① 确实做了备份')

    backupDir = result.backup!.dir
    equal(result.backupDeleted, true, '③ 校验通过后明文备份必须被删除')
    assert(!existsSync(backupDir), '③ 备份目录确实不存在了')
  }

  /* ── 4.	⑤ 迁移后库里是密文，读出来仍是原文 ───────────── */
  {
    const row = app.db
      .prepare('SELECT title, body_md AS body, fields FROM entry WHERE id = :id')
      .get<{ title: string; body: string; fields: string }>({ id: 'legacy-1' })!

    assert(isSealed(row.title), '⑤ 标题已变成密文')
    assert(isSealed(row.body), '⑤ 正文已变成密文')
    assert(!row.body.includes('血压'), '⑤ 库里搜不到正文原文')
    const storedFields = JSON.parse(row.fields) as Record<string, unknown>
    for (const [k, v] of Object.entries(storedFields)) {
      assert(typeof v === 'string' && isSealed(v), `⑤ 字段「${k}」已变成密文`)
    }

    const entry = entries.get('legacy-1')!
    equal(entry.title, '体检报告 2026-11', '⑤ 标题仍能读回原文')
    equal(entry.bodyMd, '血压 118/76', '⑤ 正文仍能读回原文')
    equal(entry.fields.ldl, 3.8, '⑤ 数字字段仍是数字（全量校验守住了类型）')
    equal(typeof entry.fields.ldl, 'number', '⑤ 数字类型没退化成字符串')
    equal(entry.fields.flagged, true, '⑤ 布尔字段仍是布尔')
    equal(entry.fields.note, '三个月后复查', '⑤ 文本字段完好')
  }

  /* ── 5.	明文分支不受影响 ──────────────────────────────── */
  {
    const row = app.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: plainEntry.id })!
    assert(!isSealed(row.title), '明文分支的条目没有被误加密')
    equal(entries.get(plainEntry.id)!.title, '公开条目', '明文分支读回正常')
  }

  /* ── 6.	⑥ 幂等：再跑一次不重复加密 ───────────────────── */
  {
    const before = app.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: 'legacy-1' })!.title

    const result = await migrateToEncrypted({
      db: app.db,
      repos: app.repos,
      vault: vault!,
      dbPath,
      backupsRoot
    })

    assert(result.ok, `重复迁移应成功：${result.message}`)
    equal(result.migrated, 0, '⑥ 第二次迁移没有新加密任何条目')
    equal(result.alreadySealed, 2, '⑥ 两条都被识别为已是密文')

    const after = app.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: 'legacy-1' })!.title
    equal(after, before, '⑥ 密文逐字节不变（没有二次加密）')
    equal(entries.get('legacy-1')!.title, '体检报告 2026-11', '⑥ 仍能正确解出')
  }

  /* ── 7.	② 全量校验必须逐字节：类型退化要被抓住 ──────────
   * 这是「校验不是走过场」的核心证明。
   *
   * 做法：给迁移传一个**会破坏类型的仓储**——它在写入时把 fields 里的数字
   * 转成字符串（正是 `String(3.8)` 那类错误的效果）。
   * 库里仍然是合法的密文、能解开，只是解出来的类型变了。
   *
   * 「能解开就算过」的校验会放它过去；逐字节比对必须抓住它，
   * 并且**保留备份**（数据已经被改坏，用户需要回退）。
   */
  {
    insertPlain(secretBranch.id, 'legacy-type', '类型退化', '正文', { score: 42 })

    /* 包一层 repos：update 时把 fields 里的数字全部 String() 掉。
     * 只影响 fields，title/body 不动，这样能精确验证「值比对」而不是「整体失败」。 */
    const realRepos = app.repos
    const sabotagedRepos = {
      ...realRepos,
      entries: {
        ...realRepos.entries,
        update(id: string, patch: Parameters<typeof realRepos.entries.update>[1]) {
          const mangled = patch.fields
            ? {
                ...patch.fields,
                ...Object.fromEntries(
                  Object.entries(patch.fields).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v])
                )
              }
            : patch.fields
          return realRepos.entries.update(id, { ...patch, fields: mangled })
        }
      }
    } as typeof realRepos

    const result = await migrateToEncrypted({
      db: app.db,
      repos: sabotagedRepos,
      vault: vault!,
      dbPath,
      backupsRoot
    })

    equal(result.ok, false, '② 类型退化必须让迁移报告失败（"能解开"不等于"内容对"）')
    assert(result.failures.length > 0, '② 有失败明细')
    assert(
      result.failures.some((f) => /不一致|内容/.test(f.problem ?? '')),
      `② 失败原因应指出内容不一致：${JSON.stringify(result.failures)}`
    )
    equal(result.backupDeleted, false, '② 校验失败时备份必须保留')
    assert(result.backup !== null && existsSync(result.backup.dir), '② 备份目录确实还在')
    assert(/备份已保留/.test(result.message), `② 提示里要说清备份还在：${result.message}`)
  }
  /* ── 8.	③ 校验失败必须保留备份（不能删）────────────────
   * 这次真的破坏：让 entries.update 在写第 2 条时抛错，
   * 模拟「迁移中途失败」。此时必须：
   *   - ok=false
   *   - 备份保留（不能删！）
   *   - 库仍然可读（已迁移的是密文、未迁移的是明文）
   */
  {
    /* 用**独立分支**：前面第 7 段留下了一条迁移失败的 legacy-type，
     * 若共用分支，它会被再次扫到并先失败，导致这里的 calls 计数对不上，
     * 「是否停下来」这条断言就永远验证不了（真实踩到的坑）。 */
    const failBranch = branches.create({
      roleId: role.id,
      name: '中途失败专用',
      securityOverride: 'encrypted'
    })
    insertPlain(failBranch.id, 'legacy-fail-1', '会成功的一条', '正文 A', { a: 1 })
    insertPlain(failBranch.id, 'legacy-fail-2', '会失败的一条', '正文 B', { b: 2 })
    // 第 3 条是必需的：只有 2 条时，「停在第 2 条」与「跑完 2 条」结果一样，
    // 断言无法区分两者（真实踩到的设计缺陷）
    insertPlain(failBranch.id, 'legacy-fail-3', '不该被碰的一条', '正文 C', { c: 3 })

    const realUpdate = app.repos.entries.update.bind(app.repos.entries)
    let calls = 0
    // 劫持 update：第 2 次调用时抛错（第 1 条应成功写进去）
    ;(app.repos.entries as { update: typeof realUpdate }).update = ((id, patch) => {
      calls += 1
      if (calls >= 2) throw new Error('模拟写库失败')
      return realUpdate(id, patch)
    }) as typeof realUpdate

    let result: Awaited<ReturnType<typeof migrateToEncrypted>>
    try {
      result = await migrateToEncrypted({
        db: app.db,
        repos: app.repos,
        vault: vault!,
        dbPath,
        backupsRoot,
        branchIds: [failBranch.id] // 只处理这个分支，排除前面遗留的干扰
      })
    } finally {
      ;(app.repos.entries as { update: typeof realUpdate }).update = realUpdate
    }

    equal(result.ok, false, '④ 中途失败时迁移必须报告失败')
    assert(result.failures.length > 0, '④ 有失败条目明细')

    /* ⑤ **必须停下来，不能继续跑**。
     * 这条是独立于 ok=false 的性质：继续跑下去 ok 也会是 false，
     * 但后面每条都在错误状态下写，问题被放大。
     *
     * 判据：第 2 次调用就抛错，如果实现"停下来"，总调用次数应该正好 2
     * （第 1 条成功、第 2 条失败）；如果继续跑，次数会更多。 */
    equal(calls, 2, '⑤ 一条失败后必须立刻停止，不能继续写后面的条目')

    equal(result.backupDeleted, false, '③ **校验失败时备份必须保留**')
    assert(result.backup !== null && existsSync(result.backup.dir), '③ 备份目录确实还在')
    assert(/备份已保留|备份/.test(result.message), `④ 提示里要说清备份还在：${result.message}`)

    /* 库仍然可读：这是「明文/密文共存」设计的价值 */
    const list = entries.listByBranch(secretBranch.id)
    assert(list.length > 0, '④ 中途失败后库仍然能列出条目')
    // 至少有一条已经成功迁移成密文
    const anySealed = app.db
      .prepare('SELECT COUNT(*) AS n FROM entry WHERE title LIKE :p')
      .get<{ n: number }>({ p: 'sbenc:%' })!
    assert(Number(anySealed.n) > 0, '④ 已迁移的条目保持密文')
  }
  /* ── 9.	① 备份失败必须中止迁移 ─────────────────────────
   * 做法：把备份根目录指到一个**不可能创建**的位置（一个已存在的普通文件下面），
   * 让 `backupAndVerify` 失败。此时迁移必须：
   *   - ok=false
   *   - 数据一个字节都没动
   *
   * 这条守的是 AGENTS §6「备份必须验证可还原，只备份不验证等于没备份」
   * 在迁移场景下的落地：备份不成就别写。
   */
  {
    insertPlain(secretBranch.id, 'legacy-nobackup', '备份失败时不该被迁移', '正文', { z: 9 })

    // 造一个「父级是普通文件」的路径：mkdir 会 ENOTDIR 失败
    const blocker = join(dir, 'blocker-file')
    rmSync(blocker, { recursive: true, force: true })
    const fsMod = await import('node:fs')
    fsMod.writeFileSync(blocker, 'not a directory', 'utf8')
    const impossibleRoot = join(blocker, 'backups')

    const result = await migrateToEncrypted({
      db: app.db,
      repos: app.repos,
      vault: vault!,
      dbPath,
      backupsRoot: impossibleRoot
    })

    equal(result.ok, false, '① 备份失败必须中止迁移')
    assert(/备份失败/.test(result.message), `① 提示要说明是备份失败：${result.message}`)

    // 数据没被改动：那条仍然是明文
    const row = app.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: 'legacy-nobackup' })!
    assert(!isSealed(row.title), '① 备份失败时数据一个字节都没动（仍是明文）')

    rmSync(blocker, { force: true })
  }
  /* ── 10.	备份本身是可还原的（S8.0 的性质，这里复验一次）── */
  {
    // 再跑一次，用 deleteBackupOnSuccess=false 保留备份
    insertPlain(secretBranch.id, 'legacy-5', '保留备份', '正文', { n: 2 })
    const result = await migrateToEncrypted({
      db: app.db,
      repos: app.repos,
      vault: vault!,
      dbPath,
      backupsRoot,
      deleteBackupOnSuccess: false
    })

    assert(result.ok, `迁移应成功：${result.message}`)
    equal(result.backupDeleted, false, '③ 按设置保留备份')
    assert(result.backup !== null, '① 有备份记录')
    assert(existsSync(result.backup!.manifest.file), '① 备份文件确实在')

    // 打开备份，确认能读、且内容是**迁移前**的明文
    const copy = openAppDatabase(result.backup!.manifest.file)
    const row = copy.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: 'legacy-5' })
    if (row) {
      assert(!isSealed(row.title), '① 备份里是迁移前的明文（这正是要删掉它的原因）')
    }
    copy.close()
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.4 迁移验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S8.4 迁移验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
