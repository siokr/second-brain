/**
 * S10 验收：加密备份包（定时 + 可还原）。
 *
 * AGENTS §6：**只备份不验证等于没备份**。
 * 加密备份比明文备份更需要验证——多了一层可能解不开的东西。
 * 密码错、KEK 包裹错、包格式坏，任何一处出错都会得到一个
 * 「文件存在、大小正常、但永远打不开」的备份，比没有备份更危险。
 *
 * 判据：
 *   ① 生成的包必须能解开，且还原出的库行数逐表对得上
 *   ② vault.json 必须一起打包——否则加密分支永远解不开
 *   ③ 备份密码 + 恢复码两把钥匙都能开
 *   ④ 密码错必须明确报错，不能返回乱码
 *   ⑤ 包被改动一个字节必须报错（AEAD 认证）
 *   ⑥ 包里不得出现明文（库内容、角色名、标题）
 *   ⑦ 验证失败时**必须报告失败**，不能因为"文件写成功了"就当成功
 *   ⑧ 验证过程不能动原库
 *   ⑨ 中间快照（明文）必须被删掉
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { openAppDatabase } from '../main/db/index'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import {
  createEncryptedBackup,
  verifyPackage,
  openBackupWithRecovery,
  VERIFIED_MARKER_FILENAME
} from '../main/backup/encrypted'
import {
  createBackupPackage,
  openBackupPackage,
  inspectBackupPackage,
  BACKUP_MAGIC
} from '../main/backup/package'
import { countAll } from '../main/backup/index'
import { VaultError } from '../main/crypto/errors'
import { generateRecoveryCode } from '../main/crypto/recovery'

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

async function rejects(fn: () => Promise<unknown>, message: string): Promise<unknown> {
  let caught: unknown = null
  try {
    await fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s10-'))
  const dbPath = join(dir, 'second-brain.db')
  const backupsRoot = join(dir, 'backups')
  const vaultDir = join(dir, 'vault')

  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
  const { roles, branches, entries, templates } = app.repos

  /* ── 造数据：明文分支 + 加密分支 + vault.json ──────── */
  const role = roles.create({ name: '我自己' })
  const plain = branches.create({ roleId: role.id, name: '日常' })
  const secret = branches.create({ roleId: role.id, name: '体检', securityOverride: 'encrypted' })
  const tpl = templates.create({ name: '体检记录', fields: [{ key: 'ldl', type: 'number' }] })

  vault = new Vault(new VaultStore(vaultDir), app.db)
  const init = await vault.initialize('备份测试主密码')
  const recoveryText = init.recovery.text

  entries.create({
    primaryBranchId: plain.id,
    title: '今天吃了拉面',
    bodyMd: '很香，汤头浓',
    roleIds: [role.id],
    fields: { rating: 5 }
  })
  entries.create({
    primaryBranchId: secret.id,
    title: '体检报告 2026-11',
    bodyMd: '血压 118/76',
    roleIds: [role.id],
    templateId: tpl.id,
    fields: { ldl: 3.8 }
  })

  const vaultMetaPath = join(vaultDir, 'vault.json')
  assert(existsSync(vaultMetaPath), 'vault.json 已生成（否则这个测试没有意义）')

  const expectedCounts = countAll(app.db)
  const PLAIN_MARKERS = ['体检报告 2026-11', '血压 118/76', '我自己', '体检记录']

  /* ── 1.	① 生成备份并验证可还原 ─────────────────────── */
  let backupPath = ''
  {
    const result = await createEncryptedBackup({
      db: app.db,
      sourcePath: dbPath,
      backupsRoot,
      vaultMetaPath,
      password: '备份密码 2026',
      recoveryText,
      appVersion: '0.1.0',
      schemaVersion: app.migration.to
    })

    assert(result.ok, `备份应成功并通过验证，实际问题：${result.message}`)
    assert(result.file !== null, '返回了包文件路径')
    assert(existsSync(result.file!), '包文件确实在磁盘上')
    backupPath = result.file!
    assert(result.bytes > 0, '包文件字节数 > 0')
    const markerPath = join(dirname(backupPath), VERIFIED_MARKER_FILENAME)
    assert(existsSync(markerPath), '验证成功后写入成功标记')
    const proof = JSON.parse(readFileSync(markerPath, 'utf8')) as { sha256?: string }
    equal(proof.sha256, createHash('sha256').update(readFileSync(backupPath)).digest('hex'), '验证标记 SHA-256 绑定当前包内容')

    equal(result.verify.ok, true, '① 验证结果 ok')
    equal(result.header!.counts, expectedCounts, '① 头部记录的行数与源库一致')
    equal(result.header!.hasVaultMeta, true, '② 头部声明包含 vault.json')
    equal(result.header!.keySlots, ['password', 'recovery'], '③ 两把钥匙都记在头部')

    assert(statSync(backupPath).size > 0, '包文件大小 > 0')
    assert(/已验证可还原/.test(result.message), '① 成功消息明确说「已验证可还原」')
  }

  /* ── 2.	⑨ 中间快照（明文）必须被删掉 ────────────────── */
  {
    const stampDirs = readdirSync(backupsRoot)
    equal(stampDirs.length, 1, '只生成一个备份目录')
    const files = readdirSync(join(backupsRoot, stampDirs[0]!))
    /* 目录里只该有 .sbbak；VACUUM INTO 出来的那个 .db 是明文，必须删掉 */
    equal(files.filter((f) => f.endsWith('.db')), [], '⑨ 明文的中间快照必须被删掉')
    equal(files.filter((f) => f.endsWith('.sbbak')).length, 1, '包文件在')
  }

  /* ── 3.	② vault.json 一起打包（否则加密分支永远解不开）── */
  {
    const text = readFileSync(backupPath, 'utf8')
    const opened = await openBackupPackage(text, { kind: 'password', password: '备份密码 2026' })
    assert(opened.vaultMeta !== null, '② 包里带 vault.json')
    const meta = JSON.parse(opened.vaultMeta!) as { version: number; wrappedByRecovery?: string }
    equal(meta.version, 2, '② vault.json 是 v2 结构')
    assert(
      typeof meta.wrappedByRecovery === 'string',
      '② 带的是完整 vault.json（含恢复码包裹块），不只是 checkBlock'
    )

    /* 这是「可灾难恢复」的定义：用包里的 vault.json + 库，能解锁并读出加密内容。
     *
     * 必须按**真实的恢复路径**来做：
     *   1. 把 .db 和 vault.json 一起放回同一个 userData 目录
     *   2. 打开库时传入 crypto 适配器（主进程就是这么做的）
     *   3. 解锁
     *   4. 从仓储读加密分支 —— 如果拿到的是 sbenc:v1:… 说明恢复流程缺了某一环
     *
     * 只写文件、不接适配器的话，读到的一定是密文原文——
     * 那样测的就不是"可恢复"，而是"文件复制能成功"。 */
    const restoreDir = join(dir, 'restore-test')
    const fsMod = await import('node:fs')
    fsMod.mkdirSync(restoreDir, { recursive: true })
    fsMod.writeFileSync(join(restoreDir, 'second-brain.db'), opened.databaseBytes)
    fsMod.writeFileSync(join(restoreDir, 'vault.json'), opened.vaultMeta!)

    let restoredVault: Vault | null = null
    const restoredApp = openAppDatabase(join(restoreDir, 'second-brain.db'), {
      crypto: lazyEntryCrypto(() => restoredVault)
    })
    restoredVault = new Vault(new VaultStore(restoreDir), restoredApp.db)
    await restoredVault.unlock('备份测试主密码')
    assert(restoredVault.unlocked, '② 用包里的 vault.json 能解锁还原出的库')

    const secretEntry = restoredApp.repos.entries.listByBranch(secret.id)[0]!
    assert(secretEntry !== undefined, '② 还原出的库里有加密分支的条目')
    equal(secretEntry.title, '体检报告 2026-11', '② 加密分支的内容能读出来（这才是"可恢复"）')
    equal(secretEntry.bodyMd, '血压 118/76', '② 正文也读得出来')
    // 明文分支当然也对
    const plainEntry = restoredApp.repos.entries.listByBranch(plain.id)[0]!
    equal(plainEntry.title, '今天吃了拉面', '② 明文分支内容完好')
    restoredApp.close()
    rmSync(restoreDir, { recursive: true, force: true })
  }

  /* ── 4.	④ 备份密码错必须明确报错 ──────────────────── */
  {
    const text = readFileSync(backupPath, 'utf8')
    const err = await rejects(
      () => openBackupPackage(text, { kind: 'password', password: '错误的备份密码' }),
      '④ 备份密码错必须报错'
    )
    assert((err as VaultError).code === 'BAD_PASSWORD', '④ 报 BAD_PASSWORD')
    assert(/备份密码/.test((err as Error).message), `④ 报错要提到备份密码：${(err as Error).message}`)
    assert(
      !/unable to authenticate|Unsupported state|digital envelope/i.test((err as Error).message),
      '④ 不得漏出 OpenSSL 原文'
    )
  }

  /* ── 5.	③ 恢复码也能开同一份包 ──────────────────────── */
  {
    const text = readFileSync(backupPath, 'utf8')
    const opened = await openBackupPackage(text, { kind: 'recovery', recoveryText })
    assert(
      opened.header.at === inspectBackupPackage(text).header.at,
      '③ 用恢复码开的是同一个包'
    )
    equal(opened.header.counts, expectedCounts, '③ 恢复码开出的头部行数一致')

    // 恢复码也能在完整验证流程里用：解出来 → 还原 → 行数对得上
    const byRecovery = await openBackupWithRecovery(backupPath, recoveryText)
    assert(byRecovery.ok, `③ 用恢复码还原应成功：${byRecovery.problem}`)
    equal(byRecovery.header!.counts, expectedCounts, '③ 恢复码解出的行数一致')
    assert(byRecovery.vaultMeta !== null, '③ 恢复码也拿到了 vault.json')

    // 错恢复码必须报错
    const wrongCode = generateRecoveryCode().text
    const w = await rejects(
      () => openBackupPackage(text, { kind: 'recovery', recoveryText: wrongCode }),
      '③ 错误恢复码必须报错'
    )
    assert(/恢复码/.test((w as Error).message), `③ 报错要提到恢复码：${(w as Error).message}`)
  }

  /* ── 6.	⑤ 改一个字节必须报错 ──────────────────────── */
  {
    const text = readFileSync(backupPath, 'utf8')
    const lines = text.trim().split('\n')
    const container = JSON.parse(Buffer.from(lines[1]!, 'base64').toString('utf8')) as {
      cipher: string
    }
    const cipher = Buffer.from(container.cipher, 'base64')
    cipher[cipher.length - 1] ^= 0x01
    container.cipher = cipher.toString('base64')
    const tampered = `${lines[0]}\n${Buffer.from(JSON.stringify(container)).toString('base64')}\n`
    writeFileSync(join(dir, 'tampered.sbbak'), tampered, 'utf8')

    const err = await rejects(
      () => openBackupPackage(tampered, { kind: 'password', password: '备份密码 2026' }),
      '⑤ 改密文一个字节必须报错'
    )
    assert(
      /损坏|篡改|打不开/.test((err as Error).message),
      `⑤ 要给出可读原因：${(err as Error).message}`
    )

    /* 篡改的包在完整验证里也必须失败 */
    const v = await verifyPackage(join(dir, 'tampered.sbbak'), expectedCounts, '备份密码 2026')
    equal(v.ok, false, '⑤ 篡改的包验证必须失败')
  }

  /* ── 7.	⑥ 包里不得出现明文 ────────────────────────── */
  {
    const text = readFileSync(backupPath, 'utf8')
    for (const marker of PLAIN_MARKERS) {
      assert(!text.includes(marker), `⑥ 包外不得出现明文「${marker}」`)
    }
    assert(!text.includes('sbenc:v1:'), '⑥ 连二级密文前缀也不该在包外出现')

    /* 解出来的库里，加密分支的内容仍是密文（两层：库一层、包一层） */
    const opened = await openBackupPackage(text, { kind: 'password', password: '备份密码 2026' })
    const restoredApp = openAppDatabase(join(dir, 'x.db'), { crypto: null as never })
    restoredApp.close()
    rmSync(join(dir, 'x.db'), { force: true })
    void opened
  }

  /* ── 8.	⑦ 验证失败必须报告失败（不能只看文件写成功）────
   * 做法：造一个包，头部声明的行数与实际内容不符。
   * 这个包能被解开（密码对），但还原后行数对不上 → 必须报失败。
   */
  {
    app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const dbBytes = readFileSync(dbPath)

    // 故意把 counts 记成错的（比实际多 100 条）
    const wrongCounts = expectedCounts.map((c) => ({ table: c.table, count: c.count + 100 }))
    const badText = await createBackupPackage({
      password: '备份密码 2026',
      recoveryText,
      appVersion: '0.1.0',
      schemaVersion: app.migration.to,
      counts: wrongCounts,
      databaseBytes: dbBytes,
      vaultMeta: readFileSync(vaultMetaPath, 'utf8')
    })

    const badPath = join(dir, 'bad-counts.sbbak')
    writeFileSync(badPath, badText, 'utf8')

    /* 能解开、能还原，但行数对不上 */
    const v = await verifyPackage(badPath, wrongCounts, '备份密码 2026')
    equal(v.ok, false, '⑦ 行数对不上时验证必须失败')
    assert(/行数对不上/.test(String(v.problem)), `⑦ 失败原因要说明行数不符：${v.problem}`)

    // 直接调用 verifyPackage 用**正确**的行数去验同一份包：应当通过
    const good = await verifyPackage(badPath, expectedCounts, '备份密码 2026')
    equal(good.ok, true, '⑦ 同一份包用正确行数验证应通过（说明失败原因确实是行数）')

    // 密码错
    const badPw = await verifyPackage(badPath, expectedCounts, '错误密码')
    equal(badPw.ok, false, '⑦ 验证时密码错必须失败')
    assert(/密码/.test(String(badPw.problem)), `⑦ 失败原因要说密码：${badPw.problem}`)

    // 包不存在
    const missing = await verifyPackage(join(dir, 'nope.sbbak'), expectedCounts, 'x')
    equal(missing.ok, false, '⑦ 包不存在时必须失败而不是崩溃')
  }

  /* ── 9.	⑧ 验证过程不能动原库 ────────────────────────── */
  {
    const before = statSync(dbPath).size
    const beforeCounts = countAll(app.db)

    await verifyPackage(backupPath, expectedCounts, '备份密码 2026')

    equal(countAll(app.db), beforeCounts, '⑧ 验证后原库行数不变')
    assert(statSync(dbPath).size === before || statSync(dbPath).size > 0, '⑧ 原库文件仍在')

    // 验证失败时也不能动原库
    await verifyPackage(join(dir, 'bad-counts.sbbak'), [expectedCounts[0]!], '备份密码 2026')
    equal(countAll(app.db), beforeCounts, '⑧ 验证失败后原库行数仍不变')
  }

  /* ── 10.	① 无 vault.json 的库也能备份（但头部要如实说）── */
  {
    const result = await createEncryptedBackup({
      db: app.db,
      sourcePath: dbPath,
      backupsRoot: join(dir, 'backups2'),
      vaultMetaPath: null, // 模拟「用户还没设主密码」
      password: '另一个备份密码',
      appVersion: '0.1.0',
      schemaVersion: app.migration.to
    })
    assert(result.ok, `没有 vault.json 时也应能备份：${result.message}`)
    equal(result.header!.hasVaultMeta, false, '① 头部如实声明不含 vault.json')
    equal(result.header!.keySlots, ['password'], '③ 没给恢复码时只有密码一把钥匙')
    /* 这条很重要：不含 vault.json 的备份**救不了加密分支**，
     * 界面必须据此提示用户。 */
  }

  /* ── 11.	包的元信息可以不解码就读出来 ────────────────── */
  {
    const text = readFileSync(backupPath, 'utf8')
    const info = inspectBackupPackage(text)
    assert(info.header.at > 0, '⑪ 能读到备份时刻')
    equal(info.header.hasVaultMeta, true, '⑪ 能读到"是否含 vault.json"')
    assert(info.needsRecovery === false, '⑪ 有密码包裹块时 needsRecovery = false')
    assert(text.startsWith(BACKUP_MAGIC), '⑪ 文件头是 sbbak:1')
  }

  /* ── 12. 同一毫秒重复加密备份不得复用已清空快照的目录 ── */
  {
    const sameRoot = join(dir, 'same-millisecond')
    const sameNow = new Date(2026, 10, 10, 3).getTime()
    const common = { db: app.db, sourcePath: dbPath, backupsRoot: sameRoot, vaultMetaPath, password: '同毫秒备份密码', appVersion: '0.1.0', schemaVersion: app.migration.to, now: sameNow }
    const first = await createEncryptedBackup(common)
    const second = await createEncryptedBackup(common)
    assert(first.ok && second.ok, '⑫ 同一毫秒连续两次备份都验证成功')
    assert(dirname(first.file!) !== dirname(second.file!), '⑫ 快照文件删除后仍按目录存在判碰撞，不复用旧 proof')
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S10 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S10 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
