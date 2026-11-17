/**
 * S8.0 验收：备份必须**验证可还原**（AGENTS §6：只备份不验证等于没备份）。
 *
 * 这里的断言不是「文件存在、大小 > 0」这种假测试——
 * 文件存在证明不了它能被打开，也证明不了内容对得上。
 * 所以每条都真的去打开副本、数行数、或者故意破坏再验证会红。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { LATEST_VERSION } from '../main/db/migrations'
import { createTestEntryCrypto } from './lib/test-entry-crypto'
import { verifyDatabaseOpening } from './fixtures/s80-database-opening'
import {
  backupAndVerify,
  backupDatabase,
  countAll,
  listBackups,
  pruneBackups,
  verifyBackup
} from '../main/backup/index'

let checks = 0

function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s80-'))
  const dbPath = join(dir, 'second-brain.db')
  const backupsRoot = join(dir, 'backups')

  /* 加密分支里的条目需要加密层（S8.4）。快速适配器：真 AES-GCM，跳过 scrypt。 */
  const entryCrypto = createTestEntryCrypto()
  const app = openAppDatabase(dbPath, { crypto: entryCrypto })
  equal(app.migration.from, 0, '新库仍然从空版本开始迁移')
  equal(app.migration.to, LATEST_VERSION, '新库仍然迁移到最新版本')
  const { roles, branches, entries, templates, refs } = app.repos

  /* ── 造一点真实数据（空库备份没有意义，验证也会拒绝）── */
  const gamer = roles.create({ name: 'gamer' })
  const game = branches.create({ roleId: gamer.id, name: '游戏' })
  const gacha = branches.create({ roleId: gamer.id, parentId: game.id, name: '抽卡' })
  const secret = branches.create({ roleId: gamer.id, name: '严密', securityOverride: 'encrypted' })
  const tpl = templates.create({ name: '抽卡记录', fields: [{ key: 'pulls', type: 'number' }] })
  const e1 = entries.create({
    primaryBranchId: gacha.id,
    title: '胡桃池 80 抽',
    bodyMd: '歪了一次七七',
    roleIds: [gamer.id],
    templateId: tpl.id,
    fields: { pulls: 80 }
  })
  entries.create({ primaryBranchId: secret.id, title: '不该外泄', roleIds: [gamer.id] })
  refs.add({ entryId: e1.id, branchId: game.id, note: '跨分支聚合' })

  const expectedCounts = countAll(app.db)
  assert(expectedCounts.find((c) => c.table === 'entry')!.count === 2, '源库有 2 条条目')
  assert(expectedCounts.find((c) => c.table === 'branch')!.count === 3, '源库有 3 个分支')

  /* ── 1. 备份 + 验证一次通过 ─────────────────────────────── */
  const first = backupAndVerify({ db: app.db, sourcePath: dbPath, backupsRoot })
  assert(first.ok, `备份并验证应通过，实际问题：${first.verify.problem}`)
  assert(existsSync(first.result.manifest.file), '备份文件已落盘')
  assert(first.result.manifest.bytes > 0, '备份文件大小 > 0')
  equal(first.result.manifest.counts, expectedCounts, 'manifest 里记下行数')
  /*\n   * schema 版本别写死：这条验的是「manifest 有没有如实记下库的版本」，\n   * 不是「版本恰好是 1」。写死 1 的话每次加迁移这条就红一次，而红的原因\n   * 和它在测的东西无关（迁移 v2 上线时正是这样）。\n   */
equal(first.result.manifest.schemaVersion, LATEST_VERSION, 'manifest 里记下 schema 版本')

  /* ── 2. 副本真的能打开、行数真的对得上（不是只看文件存在）── */
  {
    const copy = openAppDatabase(first.result.manifest.file)
    const entryCount = copy.db.prepare('SELECT COUNT(*) AS n FROM entry').get<{ n: number }>()!.n
    equal(Number(entryCount), 2, '副本里条目数 = 2')
    const title = copy.db
      .prepare('SELECT title FROM entry WHERE id = :id')
      .get<{ title: string }>({ id: e1.id })
    equal(title?.title, '胡桃池 80 抽', '副本里能按 id 查到原始标题')
    const refCount = copy.db.prepare('SELECT COUNT(*) AS n FROM ref').get<{ n: number }>()!.n
    equal(Number(refCount), 1, '副本里旁支引用还在')
    copy.close()
  }

  /* ── 3. WAL 里未 checkpoint 的数据也要带上 ───────────────
   * 这是 fs.copyFile 最容易失败的地方：新写的还在 -wal 里，
   * 直接复制 .db 会得到「少几条」的快照。VACUUM INTO 不受影响。
   */
  {
    entries.create({ primaryBranchId: gacha.id, title: '备份后新增', roleIds: [gamer.id] })
    const after = backupAndVerify({ db: app.db, sourcePath: dbPath, backupsRoot, now: Date.now() + 1000 })
    assert(after.ok, `增量数据后备份应通过，实际问题：${after.verify.problem}`)
    equal(
      after.result.manifest.counts.find((c) => c.table === 'entry')!.count,
      3,
      '新备份带上了 WAL 里刚写的那条'
    )
    const copy = openAppDatabase(after.result.manifest.file)
    const n = copy.db.prepare('SELECT COUNT(*) AS n FROM entry').get<{ n: number }>()!.n
    equal(Number(n), 3, '副本里是 3 条')
    copy.close()
  }

  /* ── 4. 破坏副本 → 验证必须报错（防止「验证」形同虚设）──── */
  {
    const r = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: Date.now() + 2000 })
    // 把副本内容改成垃圾
    writeFileSync(r.manifest.file, 'this is not a sqlite file at all')
    const v = verifyBackup(r.manifest)
    assert(v.ok === false, '副本损坏时必须验证失败')
    assert(typeof v.problem === 'string' && v.problem.length > 0, '失败时给出可读原因')
    assert(/打不开|损坏/.test(v.problem!), `失败原因应说明打不开：${v.problem}`)
  }

  /* ── 5. 副本不存在 → 验证必须报错 ─────────────────────── */
  {
    const r = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: Date.now() + 3000 })
    unlinkSync(r.manifest.file)
    const v = verifyBackup(r.manifest)
    assert(v.ok === false, '副本被删后验证必须失败')
    assert(/不见了/.test(v.problem!), `失败原因应说明文件不见了：${v.problem}`)
  }

  /* ── 6. 副本行数被篡改 → 验证必须发现对不上 ───────────────
   * 这是最容易被漏掉的一条：文件能打开、表结构对、但不是同一个快照。
   */
  {
    const r = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: Date.now() + 4000 })
    // 打开副本删掉一条，模拟「备份不完整」
    // 注意先删子表（entry_role 有外键指向 entry），否则外键约束会拦住
    const tampered = openAppDatabase(r.manifest.file)
    const victim = tampered.db
      .prepare('SELECT id FROM entry WHERE title = :t')
      .get<{ id: string }>({ t: '备份后新增' })
    tampered.db.prepare('DELETE FROM entry_role WHERE entry_id = :id').run({ id: victim!.id })
    tampered.db.prepare('DELETE FROM entry WHERE id = :id').run({ id: victim!.id })
    tampered.close()
    const v = verifyBackup(r.manifest)
    assert(v.ok === false, '副本少了一条时验证必须失败')
    assert(/对不上/.test(v.problem!), `失败原因应说明对不上：${v.problem}`)
    assert(/entry/.test(v.problem!), `失败原因应点名是哪张表：${v.problem}`)
  }

  /* ── 7. 空库备份 → 验证拒绝（0 行「一致」不算可用备份）──── */
  {
    const emptyPath = join(dir, 'empty.db')
    writeFileSync(emptyPath, '')
    const emptyApp = openAppDatabase(emptyPath)
    const r = backupDatabase({ db: emptyApp.db, sourcePath: emptyPath, backupsRoot, now: Date.now() + 5000 })
    const v = verifyBackup(r.manifest)
    assert(v.ok === false, '空库备份验证必须失败')
    assert(/空的/.test(v.problem!), `失败原因应说明副本是空的：${v.problem}`)
    emptyApp.close()
  }

  /* ── 8. 同毫秒重复备份不覆盖 ─────────────────────────── */
  {
    const fixed = Date.now() + 6000
    const a = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: fixed })
    const b = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: fixed })
    assert(a.dir !== b.dir, '同一毫秒的两次备份落在不同目录')
    assert(existsSync(a.manifest.file) && existsSync(b.manifest.file), '两份备份都在')
  }

  /* ── 9. 备份不修改源库 ───────────────────────────────── */
  {
    const before = countAll(app.db)
    backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot, now: Date.now() + 7000 })
    equal(countAll(app.db), before, '备份前后源库行数不变')
    assert(app.db.prepare('PRAGMA journal_mode').get<{ journal_mode: string }>()!.journal_mode === 'wal',
      '备份后源库仍是 WAL 模式（没被 VACUUM INTO 副作用改掉）')
  }

  /* ── 10.	列表与滚动保留 ───────────────────────────────
   * 用独立的备份目录：前面的用例会故意制造「残缺备份」（删掉 .db），
   * 若和这里共用目录，计数就会被那些残缺目录带偏 —— 断言时红时绿。
   * 测试之间不该通过文件系统共享状态。
   */
  {
    const listRoot = join(dir, 'backups-list')
    const base = Date.now() + 8000
    for (let i = 0; i < 6; i += 1) {
      backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot: listRoot, now: base + i * 1000 })
    }

    const all = listBackups(listRoot)
    equal(all.length, 6, '六次备份全部列出')
    for (let i = 1; i < all.length; i += 1) {
      assert(all[i - 1]!.at >= all[i]!.at, '备份列表按时间倒序')
    }

    const removed = pruneBackups(listRoot, 3)
    equal(removed.length, 3, '滚动保留删掉 3 份')
    equal(listBackups(listRoot).length, 3, '保留 3 份后列表长度为 3')
    for (const path of removed) assert(!existsSync(path), `被清理的目录应消失：${path}`)
  }

  /* ── 11.	残缺备份（manifest 在但 .db 丢了）不出现在列表里 ──
   * 这是上面那个偶发失败的根因：这类目录若被算作备份，
   * 设置面板会显示一份假备份，滚动保留的计数也会被带偏。
   */
  {
    const orphanRoot = join(dir, 'backups-orphan')
    const r = backupDatabase({ db: app.db, sourcePath: dbPath, backupsRoot: orphanRoot, now: Date.now() + 20000 })
    equal(listBackups(orphanRoot).length, 1, '刚备份时列表里有 1 份')
    unlinkSync(r.manifest.file)
    equal(listBackups(orphanRoot).length, 0, '文件被删后不再出现在列表里（不显示假备份）')
  }

  assert(statSync(dbPath).size > 0, '源库仍然存在')

  const countsBeforeReopen = countAll(app.db)
  app.close()
  const beforeReopen = readFileSync(dbPath)
  const reopened = openAppDatabase(dbPath, { crypto: entryCrypto })
  try {
    equal(reopened.migration.applied, [], '重新打开合法现有库时不重复迁移')
    equal(countAll(reopened.db), countsBeforeReopen, '重新打开合法现有库时保留此前数据')
  } finally {
    reopened.close()
  }
  assert(readFileSync(dbPath).equals(beforeReopen), '重新打开合法现有库时不改变文件字节')
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.0 验收通过：${checks} 项断言`)
}

try {
  checks += verifyDatabaseOpening()
  main()
} catch (err) {
  console.error('\n❌ S8.0 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
}
